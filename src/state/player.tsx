import { setAudioModeAsync, useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import Constants, { AppOwnership } from 'expo-constants';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

import { resolveStreamUrl } from '@/api/stream';
import type { Track } from '@/api/types';
import { useFavorites } from '@/state/favorites';
import { addPlayHistory, clearPlayHistory, loadPlayHistory } from '@/state/play-history';
import { usePlayStats } from '@/state/play-stats';
import { registerReset } from '@/state/reset';
import {
  activateForLockScreen,
  addRemoteControlListeners,
  updateLockScreenMetadata,
} from '@/utils/expo-audio-notification';

export type PlayerPhase = 'idle' | 'loading' | 'ready' | 'error';
export type RepeatMode = 'off' | 'all' | 'one';

/** Cap on the auto-built recommendations list behind the current song. */
const MAX_RECS = 25;

/**
 * Offline recommendations for a seed track, ranked from local signals only:
 * same-artist tracks first (favorites, then most-played, then recent),
 * then everything else in that same source order. Deduped by id, seed
 * excluded, capped. Deterministic — no network, no shuffle.
 */
function buildRecommendations(
  seed: Track,
  favorites: Track[],
  topTracks: Track[],
  history: Track[],
): Track[] {
  const seen = new Set<string>([seed.id]);
  const sameArtist: Track[] = [];
  const rest: Track[] = [];
  for (const track of [...favorites, ...topTracks, ...history]) {
    if (seen.has(track.id)) continue;
    seen.add(track.id);
    if (track.artist === seed.artist) sameArtist.push(track);
    else rest.push(track);
  }
  return [...sameArtist, ...rest].slice(0, MAX_RECS);
}

/**
 * Stall watchdog windows. The first window is short: a link the player accepted
 * is either flowing audio by now or it is dead (the CDN refusing it), so the
 * first miss re-resolves immediately instead of leaving the user on a silent
 * screen. Anything still silent after a retry gets the full window before the
 * error surfaces.
 */
const STALL_RETRY_MS = 7000;
const STALL_FAIL_MS = 15000;
const MAX_STALL_RETRIES = 2;

/**
 * Quality-upgrade gate. expo-audio exposes no byte counter, so "how fast is
 * this network" is measured where it actually matters: how long the song
 * took to start making sound. Inside FLOW_GOOD_MS the link is comfortably
 * ahead of the low-bitrate copy's needs and the upgrade is free; past it the
 * link is already struggling, so swapping to a bigger file would only buy a
 * mid-song buffer. Those songs simply stay on 96kbps with no hiccup at all.
 */
const FLOW_GOOD_MS = 2500;
/** Give up watching after this long — a song still silent is stalled, not slow. */
const FLOW_WATCH_MS = 4500;
const FLOW_SAMPLE_MS = 400;

// Expo Go does not ship the expo-audio foreground playback service (the config
// plugin only applies in dev/production builds), so lock-screen controls must
// be skipped there to avoid native binding errors.
const supportsBackgroundService = Constants.appOwnership !== AppOwnership.Expo;

/** Seek ±10s in the notification, plus track skip when the native patch is applied. */
const LOCK_SCREEN_OPTIONS = {
  showSeekForward: false,
  showSeekBackward: false,
  showNextTrack: true,
  showPreviousTrack: true,
  showShuffle: true,
  showRepeat: true,
} as const;

/**
 * The player is split across four contexts rather than one.
 *
 * `useAudioPlayerStatus` ticks once a second, so anything holding `currentTime`
 * changes identity every second. With a single context that forced all twelve
 * consumers to re-render every second — and because each one feeds inline
 * `renderItem` arrows into `FlatList`, that cascaded into every mounted card.
 *
 * Callers now take the narrowest slice they need:
 * - `usePlayerActions`  — callbacks only; identity never changes
 * - `usePlayerQueue`    — order/upNext/history/shuffle/repeat
 * - `usePlayerTransport`— track/phase/playing/currentTime (the 1 Hz slice)
 * - `usePlayerPrefs`    — volume and sleep timer
 *
 * `usePlayer()` still returns everything, but it subscribes to all four and so
 * re-renders on every tick. It is meant for the three screens that genuinely
 * display playback progress.
 */

/** Every callback the player exposes. Identity is stable across renders. */
type PlayerActions = {
  playTrack: (track: Track, opts?: { seedYouTube?: boolean }) => void;
  playFromList: (list: Track[], index: number) => void;
  /** Reorder two slots by ABSOLUTE order positions. The current song follows
   *  by object identity, so the highlight can't detach. */
  moveOrder: (from: number, to: number) => void;
  togglePlay: () => void;
  stop: () => void;
  next: () => void;
  previous: () => void;
  toggleShuffle: () => void;
  cycleRepeat: () => void;
  /** Jump to a track in the live order — resolved by id at call time. */
  playAt: (track: Track) => void;
  moveUpNext: (from: number, to: number) => void;
  /** Append to the end. False if the track is already in the order. */
  addToQueue: (track: Track) => boolean;
  /** Insert straight after the current song. False if already in the order. */
  playNext: (track: Track) => boolean;
  /** Drop one upcoming track — resolved by id at call time. */
  removeFromQueue: (track: Track) => void;
  clearQueue: () => void;
  seek: (seconds: number) => void;
  setVolume: (value: number) => void;
  setSleepTimer: (minutes: number) => void;
  setSleepEndOfTrack: () => void;
  clearSleepTimer: () => void;
  clearHistory: () => void;
};

/** Queue and library state — changes only when the order or history changes. */
type PlayerQueueState = {
  history: Track[];
  /** Local recommendations behind the current song (excludes it). */
  upNext: Track[];
  /** Full play order — played songs, current track, and the tail.
   *  The queue screen renders this; `upNextIndex` marks the current row. */
  order: Track[];
  /** Position of the current track inside `order`. */
  upNextIndex: number;
  shuffle: boolean;
  repeat: RepeatMode;
};

/** Playback transport — this is the slice that changes every second. */
type PlayerTransportState = {
  track: Track | null;
  phase: PlayerPhase;
  error: string | null;
  playing: boolean;
  buffering: boolean;
  currentTime: number;
  duration: number;
};

/** User preferences that gate playback rather than describe it. */
type PlayerPrefsState = {
  sleepUntil: number | null;
  sleepEndOfTrack: boolean;
  volume: number;
};

type PlayerContextValue = PlayerTransportState &
  PlayerQueueState &
  PlayerPrefsState &
  PlayerActions;

const PlayerActionsContext = createContext<PlayerActions | null>(null);
const PlayerQueueContext = createContext<PlayerQueueState | null>(null);
const PlayerTransportContext = createContext<PlayerTransportState | null>(null);
const PlayerPrefsContext = createContext<PlayerPrefsState | null>(null);

export function PlayerProvider({ children }: { children: ReactNode }) {
  // 1s status ticks: progress interpolates between ticks on the UI thread,
  // so 2x/sec updates only add JS churn (seen as slow heap growth in dev).
  const player = useAudioPlayer(null, { updateInterval: 1000 });
  const status = useAudioPlayerStatus(player);
  const [track, setTrack] = useState<Track | null>(null);
  const [phase, setPhase] = useState<PlayerPhase>('idle');
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<Track[]>([]);
  const [upNext, setUpNext] = useState<Track[]>([]);
  // Full-order mirror of listRef. Refs can't drive renders, and upNext drops
  // played rows on merges — the queue screen needs everything, so every
  // listRef assignment below syncs this too.
  const [order, setOrder] = useState<Track[]>([]);
  const [upNextIndex, setUpNextIndex] = useState(0);
  const [shuffle, setShuffleState] = useState(false);
  const [repeat, setRepeat] = useState<RepeatMode>('off');
  const [sleepUntil, setSleepUntil] = useState<number | null>(null);
  const [sleepEndOfTrack, setSleepEndOfTrackState] = useState(false);
  const [volume, setVolumeState] = useState(1);
  // PlayStatsProvider and FavoritesProvider both wrap this provider in the
  // root layout, so play recording and the favorites list are available here
  // without the player needing to know how they are stored.
  const { recordPlay, topTracks } = usePlayStats();
  const { favorites } = useFavorites();
  const seqRef = useRef(0);
  const trackRef = useRef<Track | null>(null);
  // Internal play order: [current, ...upNext]. Rebuilt on every playTrack,
  // stepped by next()/previous() — the only navigation model left.
  const listRef = useRef<Track[]>([]);
  const indexRef = useRef(0);
  const shuffleRef = useRef(false);
  const repeatRef = useRef<RepeatMode>('off');
  // Pre-shuffle order so toggling shuffle off restores it exactly.
  const unshuffledRef = useRef<Track[] | null>(null);
  const finishedRef = useRef(false);
  const sleepEndOfTrackRef = useRef(false);
  // Latest audio status for the stall watchdog (synced below, never read
  // during render). `seq` is the seqRef epoch this sample belongs to, and stays
  // null between startTrack and the moment the new source is actually installed
  // — until then the 1 Hz tick still reports the previous song, and a stale
  // currentTime>0 would make the flow sampler judge the new song by the old
  // one's timing (and seek its fresh source to the old position).
  const statusRef = useRef<{ seq: number | null; playing: boolean; currentTime: number }>({
    seq: null,
    playing: false,
    currentTime: 0,
  });
  // True while a stall should surface as an error: set on auto-play, cleared
  // on any user pause/stop/skip so an intentional pause never reads as stuck.
  const expectPlayingRef = useRef(false);
  // Tracks already swapped up to full quality, so a stall retry or a pause
  // can never swap the same song twice.
  const upgradedRef = useRef<string | null>(null);
  // Live flow sampler, cleared whenever the song changes so a leftover tick
  // from the previous track can never fire an upgrade.
  const flowTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  // Stall watchdog timer, cleared on every track change/stop so fast skips
  // never pile up fire-and-forget timeouts from superseded songs.
  const stallTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const stopFlowWatch = useCallback(() => {
    if (flowTimerRef.current !== null) {
      clearInterval(flowTimerRef.current);
      flowTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    // Drop ticks while no source is armed for the current epoch — they belong
    // to the previous track and would resurrect the position startTrack reset.
    if (statusRef.current.seq === null) return;
    const seq = seqRef.current;
    statusRef.current = { seq, playing: status.playing, currentTime: status.currentTime };
  }, [status.playing, status.currentTime]);

  // The notification shows 00:00 until media3 knows the duration. `play()`
  // resolves before buffering finishes, so the real length only appears on a
  // later status tick — push it across once, then leave it alone.
  const pushedDurationRef = useRef(0);
  useEffect(() => {
    if (!supportsBackgroundService || !track) return;
    const decoded = status.duration;
    if (decoded <= 0 || decoded === pushedDurationRef.current) return;
    pushedDurationRef.current = decoded;
    try {
      updateLockScreenMetadata(player, {
        title: track.title,
        artist: track.artist,
        albumTitle: track.album,
        artworkUrl: track.artwork || undefined,
        duration: decoded,
      });
    } catch {
      // lock-screen metadata is non-essential
    }
  }, [player, status.duration, track]);

  // Shuffle/repeat are deliberately NOT mirrored onto the native player. media3
  // reads both from the underlying player, but the queue lives in JS — the
  // native timeline holds exactly one item. REPEAT_MODE_ALL/ONE on a one-item
  // timeline makes ExoPlayer re-seek to the default position instead of
  // reaching STATE_ENDED, so `status.didJustFinish` never fires and
  // advanceOnFinish — the only sequencing handler — never runs, leaving
  // "repeat all" looping a single song forever. JS state stays the single
  // source of truth; the notification's own toggles are handled in onShuffle
  // and onRepeat below.

  useEffect(() => {
    let cancelled = false;
    loadPlayHistory().then((items) => {
      if (!cancelled) setHistory(items);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    setAudioModeAsync({
      playsInSilentMode: true,
      // Must stay true or expo-audio pauses playback when the app is
      // backgrounded. Note: in Expo Go the Android lock-screen service is
      // unavailable, so background audio stops after a few minutes (OS limit).
      shouldPlayInBackground: true,
      interruptionMode: 'doNotMix',
    }).catch(() => {
      // audio mode is best-effort — playback still works without it
    });
  }, []);

  // Volume applies straight to the native player — no reload needed.
  useEffect(() => {
    try {
      // The audio player is a native handle, not React state — assigning its
      // volume is the documented API (player.volume = 0.0–1.0).
      // eslint-disable-next-line react-hooks/immutability
      player.volume = Math.min(Math.max(volume, 0), 1);
    } catch {
      // volume is best-effort
    }
  }, [player, volume]);

  const setVolume = useCallback((value: number) => {
    setVolumeState(Math.min(Math.max(value, 0), 1));
  }, []);

  // Starts playback of one track without touching the play order.
  // playTrack/next()/previous() own the list; this owns the audio.
  const startTrack = useCallback(
    (next: Track) => {
      // TEMP DIAGNOSTIC: see the remote-control listener below.
      console.log('[remote] startTrack called', JSON.stringify({ title: next.title }));
      const seq = ++seqRef.current;
      trackRef.current = next;
      setTrack(next);
      setPhase('loading');
      setError(null);
      // New song starts silent: without this the FLOW_GOOD_MS gate reads the
      // previous song's currentTime>0 and misjudges the network. Left unarmed
      // (seq: null) so the sync effect keeps dropping the previous song's ticks
      // until the new source is really in place.
      statusRef.current = { seq: null, playing: false, currentTime: 0 };
      // Superseded stall timeouts must never fire into the new song.
      if (stallTimerRef.current !== null) {
        clearTimeout(stallTimerRef.current);
        stallTimerRef.current = null;
      }

      addPlayHistory(next)
        .then((items) => setHistory(items))
        .catch(() => {
          // history persistence is best-effort
        });
      recordPlay(next);

      upgradedRef.current = null;
      stopFlowWatch();

      /**
       * Watches the song start and swaps to the full-quality link only when
       * the network proved it could. replace() restarts at 0:00, so the
       * position is restored after it — that one short hiccup is the entire
       * price, and it is only paid when the upgrade is actually worth it.
       */
      const upgradeIfFlowing = (upgradeUrl: string) => {
        if (upgradedRef.current === next.id) return;
        const startedAt = Date.now();
        stopFlowWatch();
        flowTimerRef.current = setInterval(() => {
          const elapsed = Date.now() - startedAt;
          const flowing = statusRef.current.currentTime > 0;
          if (!flowing && elapsed < FLOW_WATCH_MS) return;
          stopFlowWatch();
          // Silent all the way through the window — a stall, not a slow
          // network. The watchdog owns that song.
          if (!flowing) return;
          if (seq !== seqRef.current || !expectPlayingRef.current) return;
          if (upgradedRef.current === next.id) return;
          if (elapsed > FLOW_GOOD_MS) return;
          const at = statusRef.current.currentTime;
          upgradedRef.current = next.id;
          // Mute the watchdog across the swap, otherwise the 0:00 restart
          // reads as a dead stream.
          expectPlayingRef.current = false;
          Promise.resolve()
            .then(() => player.replace(upgradeUrl))
            .then(() => player.seekTo(at))
            .then(() => player.play())
            .then(() => {
              if (seq === seqRef.current) expectPlayingRef.current = true;
            })
            .catch(() => {
              // The low-bitrate copy is still loaded — just keep it playing
              // and re-arm the watchdog.
              player.play();
              if (seq === seqRef.current) expectPlayingRef.current = true;
            });
        }, FLOW_SAMPLE_MS);
      };

      const attemptStart = (stallAttempt: number) => {
        // A retry passes refresh so a cached URL the CDN just refused is
        // dropped and a genuinely new one is asked for.
        resolveStreamUrl(next, { refresh: stallAttempt > 0 })
          .then((info) => {
            if (seq !== seqRef.current) return;
            return Promise.resolve()
              .then(() => player.replace(info.url))
              .then(() => player.play())
              .then(() => {
                if (seq !== seqRef.current) return;
                // The new source is installed: arm the status ref so ticks are
                // accepted again. Everything before this point was still the
                // previous song.
                statusRef.current = { seq, playing: false, currentTime: 0 };
                if (supportsBackgroundService) {
                  try {
                    // `player.play()` resolves before the source finishes
                    // buffering, so the decoded duration is still 0 here. Seed
                    // the session with the catalog duration so the notification
                    // is never stuck at 00:00; the effect above swaps in the
                    // real value once the player reports it.
                    activateForLockScreen(
                      player,
                      {
                        title: next.title,
                        artist: next.artist,
                        albumTitle: next.album,
                        artworkUrl: next.artwork || undefined,
                        duration: next.duration > 0 ? next.duration : undefined,
                      },
                      LOCK_SCREEN_OPTIONS,
                    );
                  } catch {
                    // lock-screen controls are non-essential
                  }
                }
                setPhase('ready');
                expectPlayingRef.current = true;
                if (info.upgradeUrl) upgradeIfFlowing(info.upgradeUrl);
                if (stallTimerRef.current !== null) {
                  clearTimeout(stallTimerRef.current);
                  stallTimerRef.current = null;
                }
                stallTimerRef.current = setTimeout(() => {
                  stallTimerRef.current = null;
                  if (seq !== seqRef.current || !expectPlayingRef.current) return;
                  const live = statusRef.current;
                  if (live.playing || live.currentTime >= 1) return;
                  // The flow watcher stands down once audio is moving — it has
                  // either already upgraded or already decided not to.
                  stopFlowWatch();
                  if (stallAttempt < MAX_STALL_RETRIES) {
                    attemptStart(stallAttempt + 1);
                    return;
                  }
                  expectPlayingRef.current = false;
                  setError('Stream stalled — tap play to retry.');
                  setPhase('error');
                }, stallAttempt === 0 ? STALL_RETRY_MS : STALL_FAIL_MS);
              });
          })
          .catch((err: unknown) => {
            if (seq !== seqRef.current) return;
            expectPlayingRef.current = false;
            setError(err instanceof Error ? err.message : 'Playback unavailable.');
            setPhase('error');
          });
      };

      attemptStart(0);
    },
    [player, recordPlay, stopFlowWatch],
  );

  // Fresh selection: the order becomes [track, ...recommendations].
  // A lit shuffle shuffles the fresh recs too — the icon promises an order
  // the list actually plays. `opts.seedYouTube` is accepted but inert — home
  // screens still pass it; recs come from the offline build below.
  const playTrack = useCallback(
    (next: Track, opts?: { seedYouTube?: boolean }) => {
      const base = buildRecommendations(next, favorites, topTracks, history);
      unshuffledRef.current = null;
      let recs = base;
      if (shuffleRef.current && base.length > 1) {
        recs = [...base];
        for (let i = recs.length - 1; i > 0; i -= 1) {
          const j = Math.floor(Math.random() * (i + 1));
          const swap = recs[i];
          recs[i] = recs[j];
          recs[j] = swap;
        }
      }
      listRef.current = [next, ...recs];
      setOrder([next, ...recs]);
      indexRef.current = 0;
      setUpNext(recs);
      setUpNextIndex(0);
      startTrack(next);
    },
    [favorites, topTracks, history, startTrack],
  );

  // A song inside an explicit list (playlist, artist top tracks): the queue
  // becomes that list from the tapped index, the way Spotify/Apple Music
  // behave — not the tapped song plus unrelated recommendations.
  const playFromList = useCallback(
    (list: Track[], index: number) => {
      if (list.length === 0) return;
      const from = index >= 0 && index < list.length ? index : 0;
      const rest = list.slice(from);
      unshuffledRef.current = null;
      let ordered = rest;
      if (shuffleRef.current && rest.length > 1) {
        ordered = [...rest.slice(0, 1)];
        const tail = [...rest.slice(1)];
        for (let i = tail.length - 1; i > 0; i -= 1) {
          const j = Math.floor(Math.random() * (i + 1));
          const swap = tail[i];
          tail[i] = tail[j];
          tail[j] = swap;
        }
        ordered = [ordered[0], ...tail];
      }
      listRef.current = ordered;
      setOrder(ordered);
      indexRef.current = 0;
      setUpNext(ordered.slice(1));
      setUpNextIndex(0);
      startTrack(ordered[0]);
    },
    [startTrack],
  );

  const next = useCallback(() => {
    // TEMP DIAGNOSTIC: see the remote-control listener above.
    console.log('[remote] next() called', JSON.stringify({ idx: indexRef.current, listLen: listRef.current.length, hasTarget: Boolean(listRef.current[indexRef.current + 1]) }));
    const at = indexRef.current + 1;
    const target = listRef.current[at];
    // End of recommendations: stop rather than loop or replay.
    if (!target) {
      // TEMP DIAGNOSTIC: distinguishes "event never arrived" from "arrived but
      // there was nothing to step to".
      console.log('[remote] next() reached END OF LIST -> pausing');
      player.pause();
      return;
    }
    indexRef.current = at;
    setUpNextIndex(at);
    startTrack(target);
  }, [player, startTrack]);

  // Step back through the order; at the head, restart the current song.
  const previous = useCallback(() => {
    if (indexRef.current > 0) {
      const at = indexRef.current - 1;
      const target = listRef.current[at];
      if (target) {
        indexRef.current = at;
        setUpNextIndex(at);
        startTrack(target);
        return;
      }
    }
    player.seekTo(0).catch(() => {
      // seek is best-effort
    });
  }, [player, startTrack]);

  // Jump to a queued track. Position resolves by id against the live order at
  // call time — queue rows hold track objects, not indices, so their props
  // stay identical through every queue mutation and memo can skip them.
  const playAt = useCallback(
    (target: Track) => {
      const list = listRef.current;
      const at = list.findIndex((t) => t.id === target.id);
      if (at < 0) return;
      indexRef.current = at;
      setUpNextIndex(at);
      // Play the canonical list entry, not the caller's object: moveOrder
      // re-anchors the highlight by reference.
      startTrack(list[at]);
    },
    [startTrack],
  );

  // Reorder two Up Next slots (0-based tail indices from the drag list).
  // Absolute-index reorder for the full-order queue screen. Unlike moveUpNext
  // (tail indices, position 0 guarded), every slot is movable here — the UI
  // locks the current row's grip, and the playing index re-anchors by object
  // identity so dragging a played song back down re-queues it naturally.
  const moveOrder = useCallback((from: number, to: number) => {
    const list = listRef.current;
    if (from < 0 || from >= list.length || to < 0 || to >= list.length || from === to) {
      return;
    }
    const nextList = [...list];
    const [moved] = nextList.splice(from, 1);
    nextList.splice(to, 0, moved);
    listRef.current = nextList;
    setOrder(nextList);
    const current = trackRef.current;
    const at = current ? nextList.indexOf(current) : 0;
    indexRef.current = Math.max(at, 0);
    setUpNext(nextList.slice(indexRef.current + 1));
    setUpNextIndex(indexRef.current);
  }, []);

  // Single verbatim commit: splice the live order, re-anchor the playing
  // index by object identity, sync state once. No copies, no handover.
  const moveUpNext = useCallback((from: number, to: number) => {
    const list = listRef.current;
    const a = from + 1;
    const b = to + 1;
    if (a < 1 || a >= list.length || b < 1 || b >= list.length || a === b) return;
    const nextList = [...list];
    const [moved] = nextList.splice(a, 1);
    nextList.splice(b, 0, moved);
    listRef.current = nextList;
    setOrder(nextList);
    const current = trackRef.current;
    const at = current ? nextList.indexOf(current) : 0;
    indexRef.current = Math.max(at, 0);
    setUpNext(nextList.slice(indexRef.current + 1));
    setUpNextIndex(indexRef.current);
  }, []);

  // Append a track to the end of the play order. With nothing playing yet it
  // seeds the list without auto-playing; the first playTrack rebuilds it.
  // Tracks already in the order are ignored — the queue screen keys rows by
  // track id so the drag library can resolve drop targets, and a second copy of
  // the same id would collide.
  const addToQueue = useCallback((track: Track): boolean => {
    const list = listRef.current;
    if (list.some((t) => t.id === track.id)) return false;
    if (list.length === 0) {
      listRef.current = [track];
      setOrder([track]);
      setUpNext([]);
      setUpNextIndex(0);
      return true;
    }
    const nextList = [...list, track];
    listRef.current = nextList;
    setOrder(nextList);
    setUpNext(nextList.slice(indexRef.current + 1));
    return true;
  }, []);

  // Insert a track immediately after the current one (plays next). Same
  // duplicate rule as addToQueue — re-queuing a track already in the order is a
  // no-op rather than a second row sharing an id.
  const playNext = useCallback((track: Track): boolean => {
    const list = listRef.current;
    if (list.some((t) => t.id === track.id)) return false;
    if (list.length === 0) {
      listRef.current = [track];
      setOrder([track]);
      setUpNext([]);
      setUpNextIndex(0);
      return true;
    }
    const insertAt = indexRef.current + 1;
    const nextList = [...list.slice(0, insertAt), track, ...list.slice(insertAt)];
    listRef.current = nextList;
    setOrder(nextList);
    setUpNext(nextList.slice(indexRef.current + 1));
    return true;
  }, []);

  // Drop one upcoming track. Position resolves by id against the live order
  // at removal time (a row may have shifted since it rendered), and anything
  // at or before the current song is refused so playback can't be orphaned.
  const removeFromQueue = useCallback((target: Track) => {
    const list = listRef.current;
    const at = list.findIndex((t) => t.id === target.id);
    if (at <= indexRef.current) return;
    const nextList = list.filter((t) => t.id !== target.id);
    listRef.current = nextList;
    setOrder(nextList);
    setUpNext(nextList.slice(indexRef.current + 1));
  }, []);

  // Keep the current track, drop everything after it.
  const clearQueue = useCallback(() => {
    const current = trackRef.current;
    if (!current) {
      listRef.current = [];
      setOrder([]);
      setUpNext([]);
      setUpNextIndex(0);
      return;
    }
    listRef.current = [current];
    setOrder([current]);
    indexRef.current = 0;
    setUpNext([]);
    setUpNextIndex(0);
  }, []);

  // Absolute shuffle state. The notification's shuffle button is a real player
  // command (`setShuffleModeEnabled`), so it sends a SET rather than a toggle —
  // flipping on every press would leave the icon and the queue disagreeing.
  // Re-ordering a live shuffle, or restoring the pre-shuffle order, only makes
  // sense when the mode actually changes.
  const setShuffle = useCallback((enabled: boolean) => {
    if (enabled === shuffleRef.current) return;
    shuffleRef.current = enabled;
    setShuffleState(enabled);
    const current = trackRef.current;
    if (!current) return;
    if (enabled) {
      const pool = listRef.current.filter((t) => t.id !== current.id);
      unshuffledRef.current = [...pool];
      for (let i = pool.length - 1; i > 0; i -= 1) {
        const j = Math.floor(Math.random() * (i + 1));
        const swap = pool[i];
        pool[i] = pool[j];
        pool[j] = swap;
      }
      listRef.current = [current, ...pool];
      setOrder([current, ...pool]);
    } else {
      const restored =
        unshuffledRef.current ?? listRef.current.filter((t) => t.id !== current.id);
      unshuffledRef.current = null;
      listRef.current = [current, ...restored];
      setOrder([current, ...restored]);
    }
    indexRef.current = 0;
    setUpNext(listRef.current.slice(1));
    setUpNextIndex(0);
  }, []);

  const toggleShuffle = useCallback(() => {
    setShuffle(!shuffleRef.current);
  }, [setShuffle]);

  // Absolute repeat mode. The notification's repeat button is a real player
  // command (`setRepeatModeEnabled`), so it sends a SET rather than a toggle —
  // cycling on every press would drift from the mode Android just applied.
  const setRepeatMode = useCallback((mode: RepeatMode) => {
    if (mode === repeatRef.current) return;
    repeatRef.current = mode;
    setRepeat(mode);
  }, []);

  const cycleRepeat = useCallback(() => {
    const mode: RepeatMode =
      repeatRef.current === 'off' ? 'all' : repeatRef.current === 'all' ? 'one' : 'off';
    setRepeatMode(mode);
  }, [setRepeatMode]);

  /** Maps the native repeat payload (`'off' | 'all' | 'one'`) onto RepeatMode. */
  const setRepeatModeFromString = useCallback(
    (value: string) => {
      if (value === 'off' || value === 'all' || value === 'one') setRepeatMode(value);
    },
    [setRepeatMode],
  );

  // Notification / headset / Bluetooth controls. Without the native patch these
  // events never fire, so the listeners stay inert — the same code starts
  // working the moment expo-audio is patched.
  useEffect(() => {
    if (!supportsBackgroundService) return;
    const sub = addRemoteControlListeners(player, {
      // TEMP DIAGNOSTIC: the notification's previous button works but next does
      // nothing, despite identical native emit patterns. These logs say which
      // remote events actually arrive, and let next()/startTrack below narrate
      // what they decide. Logging only — remove once next() is fixed.
      onNext: (payload?: { enabled?: unknown }) => {
        console.log('[remote] onRemoteNextTrack fired', JSON.stringify(payload ?? null));
        next();
      },
      onPrevious: (payload?: { enabled?: unknown }) => {
        console.log('[remote] onRemotePreviousTrack fired', JSON.stringify(payload ?? null));
        previous();
      },
      // Honour the absolute `enabled` the patched command sends; a payload-less
      // event (older native side) still toggles.
      onShuffle: (payload?: { enabled?: unknown }) =>
        payload && typeof payload.enabled === 'boolean'
          ? setShuffle(payload.enabled)
          : toggleShuffle(),
      // Same for repeat, which the patched command reports as a mode string.
      onRepeat: (payload?: { mode?: unknown }) =>
        payload && typeof payload.mode === 'string'
          ? setRepeatModeFromString(payload.mode)
          : cycleRepeat(),
    });
    return sub.remove;
  }, [next, player, previous, setShuffle, toggleShuffle, cycleRepeat, setRepeatModeFromString]);

  // Track end: nothing else listens for playback ending, so mirror the
  // status flag through a fire-once ref (status.didJustFinish stays true
  // across re-renders until the next source takes over). Repeat-one replays
  // in place, repeat-all wraps to the head, otherwise stepping stops at the
  // end of the recommendations.
  const advanceOnFinish = useCallback(() => {
    if (sleepEndOfTrackRef.current) {
      sleepEndOfTrackRef.current = false;
      setSleepEndOfTrackState(false);
      player.pause();
      return;
    }
    const mode = repeatRef.current;
    if (mode === 'one' && trackRef.current) {
      player
        .seekTo(0)
        .then(() => player.play())
        .then(() => {
          // Same source replays in place: without this the fire-once ref
          // stays true and the second ending never advances.
          finishedRef.current = false;
        })
        .catch(() => {
          // replay is best-effort — fall through to stop if the seek fails
          player.pause();
        });
      return;
    }
    const at = indexRef.current + 1;
    const target = listRef.current[at];
    if (target) {
      indexRef.current = at;
      setUpNextIndex(at);
      startTrack(target);
      return;
    }
    if (mode === 'all' && listRef.current.length > 0) {
      indexRef.current = 0;
      setUpNextIndex(0);
      startTrack(listRef.current[0]);
      return;
    }
    player.pause();
  }, [player, startTrack]);

  useEffect(() => {
    if (!status.didJustFinish) {
      finishedRef.current = false;
      return;
    }
    if (finishedRef.current) return;
    finishedRef.current = true;
    advanceOnFinish();
  }, [status.didJustFinish, advanceOnFinish]);

  const seek = useCallback(
    (seconds: number) => {
      if (!track) return;
      const total = status.duration || track.duration || 0;
      const clamped = total > 0 ? Math.min(Math.max(seconds, 0), total) : Math.max(seconds, 0);
      player.seekTo(clamped).catch(() => {
        // seek is best-effort
      });
    },
    [player, track, status.duration],
  );

  const setSleepTimer = useCallback((minutes: number) => {
    const ms = minutes * 60 * 1000;
    sleepEndOfTrackRef.current = false;
    setSleepEndOfTrackState(false);
    setSleepUntil(ms > 0 ? Date.now() + ms : null);
  }, []);

  const setSleepEndOfTrack = useCallback(() => {
    sleepEndOfTrackRef.current = true;
    setSleepEndOfTrackState(true);
    setSleepUntil(null);
  }, []);

  const clearSleepTimer = useCallback(() => {
    sleepEndOfTrackRef.current = false;
    setSleepEndOfTrackState(false);
    setSleepUntil(null);
  }, []);

  // Pause playback the moment the sleep deadline passes; the UI derives its
  // countdown from sleepUntil, so no per-second state lives in here.
  useEffect(() => {
    if (sleepUntil === null) return;
    const remaining = sleepUntil - Date.now();
    const timer = setTimeout(() => {
      player.pause();
      setSleepUntil(null);
    }, Math.max(remaining, 0));
    return () => clearTimeout(timer);
  }, [sleepUntil, player]);

  // Deadline re-check on every 1s status tick: a plain setTimeout for the
  // full duration can die when the OS suspends background timers, so the
  // tick path enforces the deadline even if the timer never fired.
  useEffect(() => {
    if (sleepUntil === null) return;
    if (Date.now() < sleepUntil) return;
    // Deferred: firing pause+clear from a callback keeps this effect from
    // setting state synchronously in its body (cascading render).
    const timer = setTimeout(() => {
      try {
        const result = player.pause() as unknown as Promise<void> | void;
        if (result instanceof Promise) result.catch(() => {});
      } catch {
        // pause is best-effort
      }
      setSleepUntil(null);
    }, 0);
    return () => clearTimeout(timer);
  }, [status.currentTime, sleepUntil, player]);

  const clearHistory = useCallback(() => {
    setHistory([]);
    clearPlayHistory().catch(() => {
      // history clear is best-effort
    });
  }, []);

  const togglePlay = useCallback(() => {
    // Retry restarts the failed song in place. playTrack is the fresh-selection
    // path: it would throw away the user's queue, rebuild it from offline
    // recommendations and reset the cursor every time recovery was needed.
    if (phase === 'error' && track) {
      startTrack(track);
      return;
    }
    if (status.playing) {
      expectPlayingRef.current = false;
      try {
        const result = player.pause() as unknown as Promise<void> | void;
        if (result instanceof Promise) result.catch(() => {});
      } catch {
        // pause is best-effort
      }
    } else {
      // Resume re-arms the stall/upgrade guards; without this they bail
      // after every pause→resume because the pause cleared the flag.
      expectPlayingRef.current = true;
      try {
        const result = player.play() as unknown as Promise<void> | void;
        if (result instanceof Promise) result.catch(() => {});
      } catch {
        // play is best-effort
      }
    }
  }, [phase, track, startTrack, status.playing, player]);

  // Stop clears the now-playing track (the mini-player hides).
  const stop = useCallback(() => {
    seqRef.current += 1;
    stopFlowWatch();
    if (stallTimerRef.current !== null) {
      clearTimeout(stallTimerRef.current);
      stallTimerRef.current = null;
    }
    expectPlayingRef.current = false;
    try {
      const result = player.pause() as unknown as Promise<void> | void;
      if (result instanceof Promise) result.catch(() => {});
    } catch {
      // pause is best-effort
    }
    trackRef.current = null;
    setTrack(null);
    setPhase('idle');
    setError(null);
  }, [player, stopFlowWatch]);

  // "Reset app" wipes `@music/playHistory` on disk, but this provider is mounted
  // in the root layout and outlives the `router.replace('/')` that follows.
  // Left alone, the Home history shelf keeps rendering the old rows and the
  // next `addPlayHistory` writes the pre-reset list straight back over the
  // wipe.
  //
  // Playback stops too, and the queue goes with it: otherwise the queue screen
  // opens onto tracks the user just erased and a stale `unshuffledRef` could
  // restore them later if shuffle got toggled.
  useEffect(
    () =>
      registerReset(() => {
        stop();
        clearHistory();
        clearQueue();
        listRef.current = [];
        indexRef.current = 0;
        unshuffledRef.current = null;
        setOrder([]);
        setUpNext([]);
        setUpNextIndex(0);
      }),
    [clearHistory, clearQueue, stop],
  );

  // Each slice is memoized separately so a 1 Hz transport tick only wakes
  // components that actually read playback progress. The actions slice is built
  // here rather than in an object literal above: a literal would be a new
  // dependency on every render, which changes this memo's identity every render
  // and hands every usePlayerActions consumer a fresh context value.
  const actionsValue = useMemo<PlayerActions>(
    () => ({
      playTrack,
      playFromList,
      moveOrder,
      togglePlay,
      stop,
      next,
      previous,
      toggleShuffle,
      cycleRepeat,
      playAt,
      moveUpNext,
      addToQueue,
      playNext,
      removeFromQueue,
      clearQueue,
      seek,
      setVolume,
      setSleepTimer,
      setSleepEndOfTrack,
      clearSleepTimer,
      clearHistory,
    }),
    [
      playTrack,
      playFromList,
      moveOrder,
      togglePlay,
      stop,
      next,
      previous,
      toggleShuffle,
      cycleRepeat,
      playAt,
      moveUpNext,
      addToQueue,
      playNext,
      removeFromQueue,
      clearQueue,
      seek,
      setVolume,
      setSleepTimer,
      setSleepEndOfTrack,
      clearSleepTimer,
      clearHistory,
    ],
  );
  const queueValue = useMemo<PlayerQueueState>(
    () => ({ history, upNext, order, upNextIndex, shuffle, repeat }),
    [history, upNext, order, upNextIndex, shuffle, repeat],
  );
  const transportValue = useMemo<PlayerTransportState>(
    () => ({
      track,
      phase,
      error,
      playing: status.playing,
      buffering: status.isBuffering,
      currentTime: status.currentTime,
      duration: status.duration || track?.duration || 0,
    }),
    [
      track,
      phase,
      error,
      status.playing,
      status.isBuffering,
      status.currentTime,
      status.duration,
    ],
  );
  const prefsValue = useMemo<PlayerPrefsState>(
    () => ({ sleepUntil, sleepEndOfTrack, volume }),
    [sleepUntil, sleepEndOfTrack, volume],
  );

  return (
    <PlayerActionsContext.Provider value={actionsValue}>
      <PlayerQueueContext.Provider value={queueValue}>
        <PlayerPrefsContext.Provider value={prefsValue}>
          <PlayerTransportContext.Provider value={transportValue}>
            {children}
          </PlayerTransportContext.Provider>
        </PlayerPrefsContext.Provider>
      </PlayerQueueContext.Provider>
    </PlayerActionsContext.Provider>
  );
}

function useRequiredContext<T>(context: React.Context<T | null>, name: string): T {
  const value = useContext(context);
  if (!value) {
    throw new Error(`${name} must be used within PlayerProvider`);
  }
  return value;
}

/** Callbacks only. Identity never changes, so this never triggers a re-render. */
export function usePlayerActions(): PlayerActions {
  return useRequiredContext(PlayerActionsContext, 'usePlayerActions');
}

/** Queue, history and mode toggles. */
export function usePlayerQueue(): PlayerQueueState {
  return useRequiredContext(PlayerQueueContext, 'usePlayerQueue');
}

/** Playback transport — re-renders once per second while audio plays. */
export function usePlayerTransport(): PlayerTransportState {
  return useRequiredContext(PlayerTransportContext, 'usePlayerTransport');
}

/** Volume and sleep-timer state. */
export function usePlayerPrefs(): PlayerPrefsState {
  return useRequiredContext(PlayerPrefsContext, 'usePlayerPrefs');
}

/**
 * Every slice at once. Subscribes to all four contexts, so it re-renders on
 * each transport tick — reserve it for screens that show playback progress and
 * use the targeted hooks everywhere else.
 */
export function usePlayer(): PlayerContextValue {
  return {
    ...usePlayerTransport(),
    ...usePlayerQueue(),
    ...usePlayerPrefs(),
    ...usePlayerActions(),
  };
}
