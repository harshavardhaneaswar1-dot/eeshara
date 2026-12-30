import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  setAudioModeAsync,
  useAudioPlayer,
  useAudioPlayerStatus,
  type AudioPlayer,
} from 'expo-audio';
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
import { AppState } from 'react-native';

import { getJioSaavnSuggestions } from '@/api/jiosaavn';
import { resolveStreamUrl } from '@/api/stream';
import type { Track } from '@/api/types';
import { getYouTubeRelatedForTrack } from '@/api/youtube';
import { useFavorites } from '@/state/favorites';
import { addPlayHistory, clearPlayHistory, loadPlayHistory } from '@/state/play-history';
import { usePlayStats } from '@/state/play-stats';
import {
  clearPlayerSession,
  loadPlayerPosition,
  loadPlayerQueue,
  loadPlayerSession,
  savePlayerPosition,
  savePlayerQueue,
  savePlayerSession,
} from '@/state/player-session';
import { getAutoplay, getLanguage, languageLabel } from '@/state/preferences';
import { registerReset } from '@/state/reset';
import { recordError } from '@/state/diagnostics';
import { dedupeTracks, normalizeText } from '@/utils/track-text';
import {
  activateForLockScreen,
  addRemoteControlListeners,
  updateLockScreenMetadata,
} from '@/utils/expo-audio-notification';

export type PlayerPhase = 'idle' | 'loading' | 'ready' | 'error';
export type RepeatMode = 'off' | 'all' | 'one';

/** Cap on the auto-built recommendations list behind the current song. */
const MAX_RECS = 25;

/** Ask for a few extra YouTube rows so filtering still leaves a full queue. */
const RELATED_FETCH_LIMIT = 30;

/** Distance between resumable-position writes while audio is playing. */
const POSITION_SAVE_INTERVAL_MS = 5000;

/** Coalesce queue/mode writes so a drag can't serialize the order mid-move. */
const SESSION_SAVE_DEBOUNCE_MS = 350;

/** Persisted playback-speed choice. Reset App wipes every `@music` key. */
const PLAYBACK_RATE_KEY = '@music/playbackRate-v1';

/** expo-audio supports 0.1–2.0 on Android and 0.0–2.0 on iOS. */
const MIN_PLAYBACK_RATE = 0.5;
const MAX_PLAYBACK_RATE = 2;

/**
 * Timed sleep sessions ramp the ACTUAL output volume down over their final
 * minute, then pause at the deadline. The stored/displayed volume never moves.
 */
const SLEEP_FADE_MS = 60_000;
/** 10 updates a second reads as a continuous fade without native churn. */
const SLEEP_FADE_STEP_MS = 100;

/** Clearly non-song rows that occasionally appear in a YouTube Music mix. */
const RELATED_NON_SONG =
  /\b(full movie|movie scene|trailer|teaser|rhymes|kids|children|episode|podcast|reaction|status|whatsapp)\b/i;

/** Written script is the fallback language signal for YouTube rows. */
function trackScript(track: Track): string | null {
  const text = `${track.title} ${track.artist}`;
  if (/[\u0C00-\u0C7F]/.test(text)) return 'Telugu';
  if (/[\u0C80-\u0CFF]/.test(text)) return 'Kannada';
  if (/[\u0B80-\u0BFF]/.test(text)) return 'Tamil';
  if (/[\u0D00-\u0D7F]/.test(text)) return 'Malayalam';
  if (/[\u0A00-\u0A7F]/.test(text)) return 'Punjabi';
  if (/[\u0900-\u097F]/.test(text)) return 'Hindi';
  return null;
}

const LANGUAGE_WORDS: { label: string; pattern: RegExp }[] = [
  { label: 'Telugu', pattern: /\btelugu\b/i },
  { label: 'Tamil', pattern: /\btamil\b/i },
  { label: 'Hindi', pattern: /\bhindi\b/i },
  { label: 'Malayalam', pattern: /\bmalayalam\b/i },
  { label: 'Kannada', pattern: /\bkannada\b/i },
  { label: 'Punjabi', pattern: /\bpunjabi\b/i },
  { label: 'English', pattern: /\benglish\b/i },
];

/** JioSaavn carries an authoritative language tag; YouTube only has script. */
function trackLanguage(track: Track): string | null {
  const tag = normalizeText(track.language ?? '');
  if (tag) {
    for (const { label, pattern } of LANGUAGE_WORDS) {
      if (pattern.test(tag)) return label;
    }
  }
  return trackScript(track);
}

/** Explicit language words in a YouTube title, then the written script. */
function trackLanguageHint(track: Track): string | null {
  const text = `${track.title} ${track.artist}`;
  // Keep words inside `(From "… - Tamil")`; normalizeText would strip the whole
  // soundtrack tag before the hint could see them.
  const folded = text
    .toLowerCase()
    .replace(/[^a-z]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  for (const { label, pattern } of LANGUAGE_WORDS) {
    if (pattern.test(folded)) return label;
  }
  return trackScript(track);
}

/** True when two credits describe the same artist or one extends the other. */
function sameArtistName(left: string, right: string): boolean {
  const a = normalizeText(left);
  const b = normalizeText(right);
  if (!a || !b || a === 'unknown artist' || b === 'unknown artist') return false;
  return a === b || a.includes(b) || b.includes(a);
}

/** True when two album names are the same after soundtrack tags are removed. */
function sameAlbumName(left: string, right: string): boolean {
  const a = normalizeText(left);
  const b = normalizeText(right);
  if (!a || !b) return false;
  if (a === b) return true;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  return short.length >= 4 && long.includes(short);
}

/** Fisher–Yates copy used for the initial queue and a late-arriving mix. */
function shuffleTracks(input: Track[]): Track[] {
  const tracks = [...input];
  for (let i = tracks.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const swap = tracks[i];
    tracks[i] = tracks[j];
    tracks[j] = swap;
  }
  return tracks;
}

/**
 * Drops clips and explicit wrong-language rows from a YouTube related mix.
 * Latin-script rows stay because they may be transliterations of the right
 * language; the mix's own explicit-language majority fills that gap.
 */
function filterRelatedTracks(seed: Track, related: Track[]): Track[] {
  const candidates = related.filter((track) => {
    if (!track.title) return false;
    if (track.duration > 0 && track.duration < 45) return false;
    if (track.duration > 20 * 60) return false;
    if (RELATED_NON_SONG.test(track.title)) return false;
    return true;
  });

  const preferred = languageLabel(getLanguage());
  const counts = new Map<string, number>();
  for (const track of candidates) {
    const language = trackLanguageHint(track);
    if (language) counts.set(language, (counts.get(language) ?? 0) + 1);
  }
  const total = [...counts.values()].reduce((sum, count) => sum + count, 0);
  if (total === 0) return candidates;

  let target = trackLanguage(seed);
  if (!target) {
    const preferredCount = counts.get(preferred) ?? 0;
    if (preferredCount / total >= 0.5) {
      target = preferred;
    } else {
      const dominant = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
      if (dominant && dominant[1] / total >= 0.6) target = dominant[0];
    }
  }
  if (!target) return candidates;

  return candidates.filter((track) => {
    const language = trackLanguageHint(track);
    return !language || language === target;
  });
}

/**
 * Merges local recommendations with the YouTube mix. Local same-artist tracks
 * stay first, then the mix's same-artist and same-album rows, then the rest.
 */
function mergeRelatedRecommendations(seed: Track, local: Track[], related: Track[]): Track[] {
  const buckets: Track[][] = [[], [], [], [], [], []];
  const seen = new Set<string>([seed.id]);
  const seedTitle = normalizeText(seed.title);
  const add = (track: Track, bucket: number) => {
    if (seen.has(track.id)) return;
    // A re-upload of the seed can carry a different video id but the same
    // recording; never queue the current song again.
    if (
      seedTitle &&
      normalizeText(track.title) === seedTitle &&
      sameArtistName(track.artist, seed.artist)
    ) {
      return;
    }
    seen.add(track.id);
    buckets[bucket].push(track);
  };

  for (const track of local) {
    if (sameArtistName(track.artist, seed.artist)) add(track, 0);
    else if (sameAlbumName(track.album, seed.album)) add(track, 1);
    else add(track, 4);
  }
  for (const track of related) {
    if (sameArtistName(track.artist, seed.artist)) add(track, 2);
    else if (sameAlbumName(track.album, seed.album)) add(track, 3);
    else add(track, 5);
  }

  const ordered = buckets.reduce<Track[]>((all, bucket) => all.concat(bucket), []);
  return dedupeTracks(ordered).slice(0, MAX_RECS);
}

/**
 * Offline recommendations for a seed track, ranked from local signals only:
 * same-artist tracks first (favorites, then recent), then same-album tracks,
 * then everything else. Deduped by id, seed excluded, capped. Deterministic —
 * no network, no shuffle.
 *
 * Deliberately excludes the all-time Top 50: playing one song must not dump
 * the user's entire most-played shelf into the queue. YouTube seeds swap in
 * the YouTube related mix; JioSaavn seeds skip this list entirely and use
 * JioSaavn's own song suggestions for the tail.
 */
function buildRecommendations(seed: Track, favorites: Track[], history: Track[]): Track[] {
  const seen = new Set<string>([seed.id]);
  const sameArtist: Track[] = [];
  const sameAlbum: Track[] = [];
  const rest: Track[] = [];
  for (const track of [...favorites, ...history]) {
    if (seen.has(track.id)) continue;
    seen.add(track.id);
    if (sameArtistName(track.artist, seed.artist)) sameArtist.push(track);
    else if (sameAlbumName(track.album, seed.album)) sameAlbum.push(track);
    else rest.push(track);
  }
  return [...sameArtist, ...sameAlbum, ...rest].slice(0, MAX_RECS);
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
 * Preferred decoded-ahead audio. iOS honors this (AVPlayerItem); ExoPlayer
 * clamps its max buffer to a 50 s floor, so Android keeps its default.
 */
const FORWARD_BUFFER_SECONDS = 20;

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

/**
 * Native volume is a settable property, not a method. Kept at module scope
 * because the React Compiler's immutability rule can't distinguish a native
 * handle write inside an effect from render-phase state mutation.
 */
function setNativeVolume(player: AudioPlayer, value: number): void {
  try {
    player.volume = Math.min(Math.max(value, 0), 1);
  } catch {
    // volume is best-effort
  }
}

/** Fire-and-forget pause that tolerates the native call returning nothing. */
function pauseNativePlayer(player: AudioPlayer): void {
  try {
    const result = player.pause() as unknown as Promise<void> | void;
    if (result instanceof Promise) result.catch(() => {});
  } catch {
    // pause is best-effort
  }
}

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
 * The player is split across focused contexts rather than one.
 *
 * `useAudioPlayerStatus` ticks once a second, so anything holding `currentTime`
 * changes identity every second. With a single context that forced all twelve
 * consumers to re-render every second — and because each one feeds inline
 * `renderItem` arrows into `FlatList`, that cascaded into every mounted card.
 *
 * Callers now take the narrowest slice they need:
 * - `usePlayerActions`  — callbacks only; identity never changes
 * - `usePlayerQueue`    — order/upNext/history/shuffle/repeat
 * - `usePlayerTrack`    — the current song only; no per-second progress
 * - `usePlayerTransport`— track/phase/playing/currentTime (the 1 Hz slice)
 * - `usePlayerPrefs`    — volume and sleep timer
 *
 * `usePlayer()` still returns everything, but it subscribes to the transport
 * slice and so re-renders on every tick. It is meant for the screens that
 * genuinely display playback progress.
 */

/** One-shot live read for chat tools. Reading refs keeps Home off the 1 Hz
 *  transport slice while still answering "what is playing?" accurately. */
export type PlayerSnapshot = {
  current: Track | null;
  isPlaying: boolean;
  phase: PlayerPhase;
  position: number;
  duration: number;
  queue: Track[];
  currentIndex: number;
  shuffle: boolean;
  repeat: RepeatMode;
};

/** Every callback the player exposes. Identity is stable across renders. */
type PlayerActions = {
  /** Live snapshot for chat/tools; does not subscribe to transport state. */
  getState: () => PlayerSnapshot;
  /** Fresh selection: starts the track and builds its queue. JioSaavn seeds
   *  take their tail from JioSaavn's own song suggestions (using the seed's
   *  id/title/language), not from local history; YouTube seeds keep the
   *  related mix unless `seedYouTube` is false. Pass
   *  `withRecommendations: false` to queue only the tapped track (no tail of
   *  any kind) — used by Home manual taps. Pass `forceYouTubeRelated: true`
   *  to seed the YouTube suggestions even when the autoplay preference is off
   *  — used when the Assistant starts a song. */
  playTrack: (
    track: Track,
    opts?: {
      seedYouTube?: boolean;
      withRecommendations?: boolean;
      forceYouTubeRelated?: boolean;
    },
  ) => void;
  playFromList: (list: Track[], index: number) => void;
  /** Reorder two slots by ABSOLUTE order positions. The current song follows
   *  by object identity, so the highlight can't detach. */
  moveOrder: (from: number, to: number) => void;
  togglePlay: () => void;
  pause: () => void;
  resume: () => void;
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
  /** Add several tracks in order, skipping duplicates. Returns the count added. */
  queueTracks: (tracks: Track[], position: 'next' | 'end') => number;
  /**
   * Drop one upcoming track — resolved by id at call time. Returns the index
   * the track held in the live order, or null when it can't be removed
   * (history or the playing song). The index is what Undo passes back to
   * `restoreToQueue`.
   */
  removeFromQueue: (track: Track) => number | null;
  /**
   * Put a removed track back at (roughly) its old position. Clamps to the
   * live order, so an Undo after later edits can't resurrect it before the
   * playing song. False if the track is already queued again.
   */
  restoreToQueue: (track: Track, index: number) => boolean;
  clearQueue: () => void;
  seek: (seconds: number) => void;
  setVolume: (value: number) => void;
  /** Clamped to 0.5–2.0 and persisted across launches. */
  setPlaybackRate: (value: number) => void;
  setSleepTimer: (minutes: number) => void;
  setSleepEndOfTrack: () => void;
  clearSleepTimer: () => void;
  clearHistory: () => void;
};

/** Queue and library state — changes only when the order or history changes. */
type PlayerQueueState = {
  history: Track[];
  /** Recommendations behind the current song — local plus YouTube related. */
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

/**
 * Everything in the transport EXCEPT the 1 Hz clock, plus the chosen speed.
 *
 * The mini-player draws the artwork, title and play glyph, so it needs the
 * play/pause/buffering flags — but not the timeline. Subscribing to the full
 * transport made the entire floating card reconcile once a second, including
 * its image and gesture tree. This slice changes only when playback actually
 * changes state (or the user picks a new rate).
 */
type PlayerPlaybackState = Omit<PlayerTransportState, 'currentTime' | 'duration'> & {
  /** Chosen playback speed. Changes only when the user picks a new rate. */
  playbackRate: number;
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
const PlayerTrackContext = createContext<Track | null | undefined>(undefined);
const PlayerTransportContext = createContext<PlayerTransportState | null>(null);
const PlayerPlaybackContext = createContext<PlayerPlaybackState | null>(null);
const PlayerPrefsContext = createContext<PlayerPrefsState | null>(null);
/** Current track id + its known length; changes only when the real duration arrives. */
const PlayerTrackDurationContext = createContext<{ trackId: string | null; duration: number }>({
  trackId: null,
  duration: 0,
});

export function PlayerProvider({ children }: { children: ReactNode }) {
  // 1s status ticks: progress interpolates between ticks on the UI thread,
  // so 2x/sec updates only add JS churn (seen as slow heap growth in dev).
  const player = useAudioPlayer(null, {
    updateInterval: 1000,
    preferredForwardBufferDuration: FORWARD_BUFFER_SECONDS,
  });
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
  const [playbackRate, setPlaybackRateState] = useState(1);
  // Restored-from-disk position, held until the stream is actually loaded.
  // `null` means there is no resume pending (or a source is live).
  const [resumePosition, setResumePosition] = useState<number | null>(null);
  // PlayStatsProvider and FavoritesProvider both wrap this provider in the
  // root layout, so play recording and the favorites list are available here
  // without the player needing to know how they are stored.
  const { recordPlay } = usePlayStats();
  const { favorites } = useFavorites();
  const seqRef = useRef(0);
  const trackRef = useRef<Track | null>(null);
  // Mirror of the phase state for getState(). Kept in a ref so the snapshot
  // callback can stay identity-stable and avoid a render dependency.
  const phaseRef = useRef<PlayerPhase>('idle');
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
  // YouTube-related request epoch. Bumped on every new selection, navigation,
  // or manual queue edit so a late response can never overwrite the live queue.
  const relatedTokenRef = useRef(0);
  // True once the user has touched the queue; a late related response then
  // leaves their order alone instead of replacing the tail.
  const queueTouchedRef = useRef(false);

  // Resume-before-load mirrors `resumePosition` for callbacks that must not
  // depend on render state (seek, background flush, togglePlay).
  const resumePositionRef = useRef<number | null>(null);
  // The saved session is one-shot: the mount effect reads and deletes it, then
  // writes stay off until playback/queue activity or a background flush. That
  // keeps a restore from immediately re-saving what it just consumed.
  const sessionReadyRef = useRef(false);
  const sessionSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const positionSaveAtRef = useRef(0);
  const wasPlayingRef = useRef(false);
  // The exact queue array known to be on disk. Arrays are replaced, never
  // mutated, so identity lets a skip skip the big queue write entirely.
  const savedOrderRef = useRef<Track[] | null>(null);
  // Decoded media length. YouTube rows carry duration 0 in their metadata, so
  // the resume record also stores the real length seen by the player. That
  // keeps the restored progress bar useful before the stream is loaded.
  const durationRef = useRef(0);
  // Native-parameter mirror. Effects re-assert the chosen level after a
  // player/track change without reading render state from timer callbacks.
  const volumeRef = useRef(1);
  // Set by a user pick so a slow storage read cannot clobber a fresh choice.
  const playbackRateChosenRef = useRef(false);
  // Sleep-fade multiplier on the native volume. The user's stored volume stays
  // untouched; 1 means no fade is running.
  const sleepFadeFactorRef = useRef(1);

  const stopFlowWatch = useCallback(() => {
    if (flowTimerRef.current !== null) {
      clearInterval(flowTimerRef.current);
      flowTimerRef.current = null;
    }
  }, []);

  // Persistence helpers read refs, not render state: they run from timers and
  // AppState callbacks that can fire between commits, and the 1 Hz status tick
  // must not turn into a React dependency.
  const persistQueue = useCallback(() => {
    if (!sessionReadyRef.current) return;
    const list = listRef.current;
    if (list.length === 0) return;
    if (savedOrderRef.current === list) return;
    savedOrderRef.current = list;
    savePlayerQueue({
      version: 1,
      savedAt: Date.now(),
      order: list,
    }).catch(() => {
      // Let the next save retry — but only if no newer queue was queued while
      // this write was in flight.
      if (savedOrderRef.current === list) savedOrderRef.current = null;
    });
  }, []);

  const persistSession = useCallback(() => {
    if (!sessionReadyRef.current) return;
    const current = trackRef.current;
    const list = listRef.current;
    if (!current || list.length === 0) return;
    // indexRef is authoritative and survives duplicate ids in a playlist;
    // findIndex is only the fallback when a ref and the live order disagree.
    const at = indexRef.current;
    const index =
      at >= 0 && at < list.length && list[at]?.id === current.id
        ? at
        : list.findIndex((item) => item.id === current.id);
    if (index < 0) return;
    savePlayerSession({
      version: 1,
      savedAt: Date.now(),
      index,
      trackId: current.id,
      shuffle: shuffleRef.current,
      repeat: repeatRef.current,
    }).catch(() => {
      // session persistence is best-effort
    });
  }, []);

  const persistPosition = useCallback((seconds?: number) => {
    if (!sessionReadyRef.current) return;
    const current = trackRef.current;
    if (!current) return;
    const at =
      seconds ??
      resumePositionRef.current ??
      (statusRef.current.seq !== null ? statusRef.current.currentTime : 0);
    savePlayerPosition({
      savedAt: Date.now(),
      trackId: current.id,
      position: Math.max(at, 0),
      duration: Math.max(durationRef.current, 0),
    }).catch(() => {
      // position persistence is best-effort
    });
  }, []);

  /**
   * Re-arms persistence after the consume-on-launch restore. The first real
   * interaction must write the queue again, not just the position — otherwise
   * a seek followed by a force-close would leave a position with no playlist.
   * `persistQueue` itself skips the write when the order is unchanged, so a
   * normal skip only updates the tiny cursor.
   */
  const markSessionActive = useCallback(() => {
    sessionReadyRef.current = true;
    persistQueue();
    persistSession();
    persistPosition();
  }, [persistQueue, persistSession, persistPosition]);

  useEffect(() => {
    // Drop ticks while no source is armed for the current epoch — they belong
    // to the previous track and would resurrect the position startTrack reset.
    if (statusRef.current.seq === null) return;
    const seq = seqRef.current;
    statusRef.current = { seq, playing: status.playing, currentTime: status.currentTime };
    // The real media length arrives after the source loads. Read it here, not
    // in a `[status.duration]` effect: two consecutive tracks can have the
    // same length, so the dependency alone would miss the second one after
    // startTrack resets durationRef to the row metadata (0 for YouTube).
    if (status.duration > 0) durationRef.current = status.duration;
  }, [status.playing, status.currentTime, status.duration]);

  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);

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

  // Consume the saved session once per launch: read all three records, restore
  // the queue/current row/saved second, then delete the keys. Writes stay off
  // until playback, a seek, a queue edit, or a background flush (see
  // markSessionActive), so a restore never immediately re-creates the file it
  // just consumed.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [queue, session, savedPosition] = await Promise.all([
        loadPlayerQueue(),
        loadPlayerSession(),
        loadPlayerPosition(),
      ]);
      if (cancelled) return;
      // The user beat the disk read (or playback was already live): their
      // fresh state wins. Don't clear here — a new write could be racing in.
      if (trackRef.current !== null || listRef.current.length > 0) return;
      if (!queue || !session) {
        void clearPlayerSession();
        return;
      }
      // The cursor may point past a queue save that lost the race; resolve the
      // current row by id first so a lagging queue write can't start the wrong
      // song.
      const index =
        queue.order[session.index]?.id === session.trackId
          ? session.index
          : queue.order.findIndex((item) => item.id === session.trackId);
      if (index < 0) {
        void clearPlayerSession();
        return;
      }
      const current = queue.order[index];
      const savedRecord =
        savedPosition && savedPosition.trackId === current.id ? savedPosition : null;
      const saved = savedRecord?.position ?? 0;
      // YouTube rows carry duration 0 until the stream loads. The saved record
      // holds the decoded length, which restores a usable progress bar and the
      // end-of-track guard before the first play.
      const restorableDuration =
        current.duration > 0 ? current.duration : (savedRecord?.duration ?? 0);
      const restoredTrack =
        restorableDuration > 0 && current.duration <= 0
          ? { ...current, duration: restorableDuration }
          : current;
      // Put that same object in the live order. Queue drags re-anchor the
      // playing index with `indexOf(track)`, so the current row must be the
      // exact object the player holds — a clone only in trackRef would read as
      // missing after the first reorder.
      const restoredOrder = queue.order.slice();
      restoredOrder[index] = restoredTrack;
      // A position at the very end would finish the song on the first tick.
      const resumable =
        restorableDuration > 0 && saved >= restorableDuration - 1 ? 0 : saved;

      durationRef.current = restorableDuration;
      trackRef.current = restoredTrack;
      listRef.current = restoredOrder;
      indexRef.current = index;
      shuffleRef.current = session.shuffle;
      repeatRef.current = session.repeat;
      resumePositionRef.current = resumable;
      // The stored queue is about to be deleted, so nothing is "already on
      // disk" until the next interaction writes it back.
      savedOrderRef.current = null;
      setTrack(restoredTrack);
      setOrder(restoredOrder);
      setUpNext(restoredOrder.slice(index + 1));
      setUpNextIndex(index);
      setShuffleState(session.shuffle);
      setRepeat(session.repeat);
      setResumePosition(resumable);
      setPhase('ready');
      setError(null);

      // The stored copy has been consumed. A fresh write starts when the user
      // plays/seeks/edits (or when the app backgrounds).
      void clearPlayerSession();
    })().catch(() => {
      // A failed read must not stop the app from starting empty.
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // The queue is the big record, so it is written on queue edits only, after
  // a short debounce (a drag commits once). Cursor/mode changes never touch
  // this key.
  useEffect(() => {
    if (!sessionReadyRef.current) return;
    if (order.length === 0) return;
    if (sessionSaveTimerRef.current !== null) {
      clearTimeout(sessionSaveTimerRef.current);
    }
    sessionSaveTimerRef.current = setTimeout(() => {
      sessionSaveTimerRef.current = null;
      persistQueue();
    }, SESSION_SAVE_DEBOUNCE_MS);
    return () => {
      if (sessionSaveTimerRef.current !== null) {
        clearTimeout(sessionSaveTimerRef.current);
        sessionSaveTimerRef.current = null;
      }
    };
  }, [order, persistQueue]);

  // Cursor/mode writes are tiny. The action callbacks already write them, but
  // this catches state changes that arrive from effects (e.g. the late related
  // mix) without paying for a queue rewrite.
  useEffect(() => {
    if (!sessionReadyRef.current || !track || order.length === 0) return;
    persistSession();
  }, [upNextIndex, shuffle, repeat, track, order.length, persistSession]);

  // The position is tiny and lives on its own key, so it can be written much
  // more often than the queue. One write per 5 s bounds a force-close loss to
  // a few seconds without churning storage every tick.
  useEffect(() => {
    if (!track || phase !== 'ready' || resumePosition !== null) return;
    if (!sessionReadyRef.current) return;
    const now = Date.now();
    if (now - positionSaveAtRef.current < POSITION_SAVE_INTERVAL_MS) return;
    positionSaveAtRef.current = now;
    // Read through statusRef: the sync effect above drops ticks from the old
    // source while the new one is loading, and runs before this one.
    persistPosition();
  }, [status.currentTime, track, phase, resumePosition, persistPosition]);

  // Pause is a high-value save point: the user may force-close from recents
  // right after pausing, and a pause is also what precedes most app exits.
  useEffect(() => {
    const wasPlaying = wasPlayingRef.current;
    wasPlayingRef.current = status.playing;
    if (!wasPlaying || status.playing || !track) return;
    if (resumePositionRef.current !== null) return;
    // statusRef was refreshed by the sync effect above, so this is the exact
    // pause second even if the pause came from a notification.
    persistPosition();
  }, [status.playing, track, persistPosition]);

  // Backgrounding is the last reliable JS moment before Android may kill the
  // process. A no-op on a fresh install; after a restore it re-arms saving so
  // even an untouched session survives being closed again.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') return;
      markSessionActive();
    });
    return () => subscription.remove();
  }, [markSessionActive]);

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

  // Volume applies straight to the native player — no reload needed. During a
  // sleep fade the multiplier keeps the output under the ramp, so moving the
  // volume mid-fade can't jump back to full loudness.
  useEffect(() => {
    volumeRef.current = Math.min(Math.max(volume, 0), 1);
    setNativeVolume(player, volumeRef.current * sleepFadeFactorRef.current);
  }, [player, volume]);

  const setVolume = useCallback((value: number) => {
    const clamped = Math.min(Math.max(value, 0), 1);
    volumeRef.current = clamped;
    setVolumeState(clamped);
  }, []);

  // Speed applies straight to the native player. iOS stores it as currentRate
  // even while paused, so a later play() starts at the right speed; Android
  // keeps the ExoPlayer parameters across replace(). Re-asserting on a track
  // change covers an engine that drops either parameter while loading, and
  // re-writes the volume under any live fade envelope at the same time.
  const currentTrackId = track?.id;
  useEffect(() => {
    try {
      player.setPlaybackRate(playbackRate);
    } catch {
      // rate is best-effort until a source is attached
    }
    setNativeVolume(player, volumeRef.current * sleepFadeFactorRef.current);
  }, [player, playbackRate, currentTrackId]);

  // Restore the saved speed once per launch. Deferred through a ref flag so a
  // fast tap on the speed sheet is never overwritten by the disk read.
  useEffect(() => {
    let cancelled = false;
    AsyncStorage.getItem(PLAYBACK_RATE_KEY)
      .then((raw) => {
        if (cancelled || raw === null || playbackRateChosenRef.current) return;
        const stored = Number(raw);
        if (!Number.isFinite(stored)) return;
        const clamped = Math.min(Math.max(stored, MIN_PLAYBACK_RATE), MAX_PLAYBACK_RATE);
        setPlaybackRateState(clamped);
      })
      .catch(() => {
        // speed persistence is best-effort
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const setPlaybackRate = useCallback(
    (value: number) => {
      const clamped = Math.min(Math.max(value, MIN_PLAYBACK_RATE), MAX_PLAYBACK_RATE);
      playbackRateChosenRef.current = true;
      setPlaybackRateState(clamped);
      try {
        player.setPlaybackRate(clamped);
      } catch {
        // rate is best-effort
      }
      AsyncStorage.setItem(PLAYBACK_RATE_KEY, String(clamped)).catch(() => {
        // speed persistence is best-effort
      });
    },
    [player],
  );

  // Starts playback of one track without touching the play order.
  // playTrack/next()/previous() own the list; this owns the audio.
  const startTrack = useCallback(
    (next: Track, opts?: { position?: number }) => {
      if (__DEV__) {
        console.log('[remote] startTrack called', JSON.stringify({ title: next.title }));
      }
      const seq = ++seqRef.current;
      // Only a restored session passes a position. Cleared before the write
      // below so a failed source doesn't leave the next Play resuming again.
      const startAt = opts?.position !== undefined ? Math.max(opts.position, 0) : 0;
      trackRef.current = next;
      durationRef.current = next.duration > 0 ? next.duration : 0;
      resumePositionRef.current = null;
      setResumePosition(null);
      setTrack(next);
      setPhase('loading');
      setError(null);
      // New song starts silent: without this the FLOW_GOOD_MS gate reads the
      // previous song's currentTime>0 and misjudges the network. Left unarmed
      // (seq: null) so the sync effect keeps dropping the previous song's ticks
      // until the new source is really in place.
      statusRef.current = { seq: null, playing: false, currentTime: 0 };
      // Re-arm the one-shot session immediately: a force-close while the
      // stream is still resolving must still remember this selection.
      markSessionActive();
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
            // The stream resolver knows the real length even when the row's
            // metadata does not (YouTube rows often arrive with duration 0).
            // Seed it before loading so a resume seek and an immediate pause
            // both use the true length.
            const streamDuration = info.duration > 0 ? info.duration : next.duration;
            if (streamDuration > 0) durationRef.current = streamDuration;
            return Promise.resolve()
              .then(() => player.replace(info.url))
              .then(() => {
                if (startAt <= 0) return;
                const at =
                  streamDuration > 0
                    ? Math.min(startAt, Math.max(streamDuration - 1, 0))
                    : startAt;
                return player.seekTo(at).catch(() => {
                  // A failed seek must not block playback from 0:00.
                });
              })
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
                  void recordError('Audio playback', new Error('Stream stalled after retry attempts.'), 'error', 'playback');
                  setPhase('error');
                }, stallAttempt === 0 ? STALL_RETRY_MS : STALL_FAIL_MS);
              });
          })
          .catch((err: unknown) => {
            if (seq !== seqRef.current) return;
            expectPlayingRef.current = false;
            void recordError('Audio playback', err, 'error', 'playback');
            setError(err instanceof Error ? err.message : 'Playback unavailable.');
            setPhase('error');
          });
      };

      attemptStart(0);
    },
    [markSessionActive, player, recordPlay, stopFlowWatch],
  );

  // Fresh selection: the order becomes [track, ...recommendations].
  // A lit shuffle shuffles the fresh recs too — the icon promises an order
  // the list actually plays.
  //
  // JioSaavn seeds do NOT use local history/favorites: their tail is
  // JioSaavn's own song suggestions, seeded with the song's id/title and the
  // language extracted from that song. The queue starts as just the selected
  // song and the suggestions are appended when they arrive. No fallback — if
  // the request fails, the song stays alone.
  //
  // YouTube seeds keep the old flow: local recs immediately, then the related
  // mix swaps in when it arrives. A late response of either kind is ignored
  // once the user has edited the queue, skipped, or picked another song.
  // `seedYouTube: false` opts a caller out of the YouTube network mix.
  const playTrack = useCallback(
    (
      next: Track,
      opts?: {
        seedYouTube?: boolean;
        withRecommendations?: boolean;
        forceYouTubeRelated?: boolean;
      },
    ) => {
      const withRecs = opts?.withRecommendations !== false;
      // A JioSaavn seed owns the tail; local history is deliberately skipped.
      const jioSeed = next.source === 'jiosaavn' ? next : null;
      const base =
        withRecs && !jioSeed ? buildRecommendations(next, favorites, history) : [];
      const request = ++relatedTokenRef.current;
      queueTouchedRef.current = false;
      unshuffledRef.current = null;
      const recs = withRecs && shuffleRef.current && base.length > 1 ? shuffleTracks(base) : base;
      listRef.current = [next, ...recs];
      setOrder([next, ...recs]);
      indexRef.current = 0;
      setUpNext(recs);
      setUpNextIndex(0);
      startTrack(next);

      if (jioSeed) {
        if (!withRecs) return;
        getJioSaavnSuggestions(jioSeed, MAX_RECS)
          .then((suggestions) => {
            if (request !== relatedTokenRef.current) return;
            if (queueTouchedRef.current) return;
            if (trackRef.current?.id !== next.id) return;
            if (indexRef.current !== 0 || listRef.current[0]?.id !== next.id) return;
            if (suggestions.length === 0) return;

            const nextRecs =
              shuffleRef.current && suggestions.length > 1
                ? shuffleTracks(suggestions)
                : suggestions;
            if (shuffleRef.current && suggestions.length > 1) {
              unshuffledRef.current = suggestions;
            }
            listRef.current = [next, ...nextRecs];
            setOrder([next, ...nextRecs]);
            setUpNext(nextRecs);
            setUpNextIndex(0);
          })
          .catch(() => {
            // No fallback by design: JioSaavn suggestions are the tail, so a
            // failed request leaves the selected song alone in the queue.
          });
        return;
      }

      if (!withRecs || opts?.seedYouTube === false) return;
      // The Assistant's plays always fill the queue from YouTube suggestions,
      // even when the autoplay preference is off — the user asked the AI for
      // a song, not for a one-song queue.
      if (!opts?.forceYouTubeRelated && !getAutoplay()) return;
      getYouTubeRelatedForTrack(next, RELATED_FETCH_LIMIT)
        .then((related) => {
          if (request !== relatedTokenRef.current) return;
          if (queueTouchedRef.current) return;
          if (trackRef.current?.id !== next.id) return;
          if (indexRef.current !== 0 || listRef.current[0]?.id !== next.id) return;

          const filtered = filterRelatedTracks(next, related);
          if (filtered.length === 0) return;
          const merged = mergeRelatedRecommendations(next, base, filtered);
          if (merged.length === 0) return;

          const nextRecs =
            shuffleRef.current && merged.length > 1 ? shuffleTracks(merged) : merged;
          if (shuffleRef.current && merged.length > 1) unshuffledRef.current = merged;
          listRef.current = [next, ...nextRecs];
          setOrder([next, ...nextRecs]);
          setUpNext(nextRecs);
          setUpNextIndex(0);
        })
        .catch(() => {
          // Keep the local recommendations when the mix is unavailable.
        });
    },
    [favorites, history, startTrack],
  );

  // A song inside an explicit list (playlist, artist top tracks): the queue
  // becomes that whole list with playback starting at the tapped index, so
  // every track above the tap stays reachable — Previous walks up through
  // them and the queue page can show the full playlist, not just its tail.
  const playFromList = useCallback(
    (list: Track[], index: number) => {
      if (list.length === 0) return;
      relatedTokenRef.current += 1;
      queueTouchedRef.current = true;
      const from = index >= 0 && index < list.length ? index : 0;
      unshuffledRef.current = null;
      let ordered = list;
      let startIndex = from;
      if (shuffleRef.current && list.length > 1) {
        // Start with the tapped song, then shuffle everything else — tracks
        // above the tap included, so shuffle never drops part of the list.
        const pool = [...list.slice(0, from), ...list.slice(from + 1)];
        for (let i = pool.length - 1; i > 0; i -= 1) {
          const j = Math.floor(Math.random() * (i + 1));
          const swap = pool[i];
          pool[i] = pool[j];
          pool[j] = swap;
        }
        ordered = [list[from], ...pool];
        startIndex = 0;
      }
      listRef.current = ordered;
      setOrder(ordered);
      indexRef.current = startIndex;
      setUpNext(ordered.slice(startIndex + 1));
      setUpNextIndex(startIndex);
      startTrack(ordered[startIndex]);
    },
    [startTrack],
  );

  const next = useCallback(() => {
    if (__DEV__) {
      console.log(
        '[remote] next() called',
        JSON.stringify({
          idx: indexRef.current,
          listLen: listRef.current.length,
          hasTarget: Boolean(listRef.current[indexRef.current + 1]),
        }),
      );
    }
    const at = indexRef.current + 1;
    const target = listRef.current[at];
    // End of recommendations: stop rather than loop or replay.
    if (!target) {
      if (__DEV__) console.log('[remote] next() reached END OF LIST -> pausing');
      player.pause();
      return;
    }
    relatedTokenRef.current += 1;
    queueTouchedRef.current = true;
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
        relatedTokenRef.current += 1;
        queueTouchedRef.current = true;
        indexRef.current = at;
        setUpNextIndex(at);
        startTrack(target);
        return;
      }
    }
    // At the head of a restored session there is no source to seek yet;
    // rewind the remembered position instead of doing nothing.
    if (resumePositionRef.current !== null) {
      resumePositionRef.current = 0;
      setResumePosition(0);
      markSessionActive();
      return;
    }
    player.seekTo(0).catch(() => {
      // seek is best-effort
    });
  }, [markSessionActive, player, startTrack]);

  // Jump to a queued track. Position resolves by id against the live order at
  // call time — queue rows hold track objects, not indices, so their props
  // stay identical through every queue mutation and memo can skip them.
  const playAt = useCallback(
    (target: Track) => {
      const list = listRef.current;
      const at = list.findIndex((t) => t.id === target.id);
      if (at < 0) return;
      relatedTokenRef.current += 1;
      queueTouchedRef.current = true;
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
    relatedTokenRef.current += 1;
    queueTouchedRef.current = true;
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
    markSessionActive();
  }, [markSessionActive]);

  // Single verbatim commit: splice the live order, re-anchor the playing
  // index by object identity, sync state once. No copies, no handover.
  const moveUpNext = useCallback((from: number, to: number) => {
    const list = listRef.current;
    const a = from + 1;
    const b = to + 1;
    if (a < 1 || a >= list.length || b < 1 || b >= list.length || a === b) return;
    relatedTokenRef.current += 1;
    queueTouchedRef.current = true;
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
    markSessionActive();
  }, [markSessionActive]);

  // Append a track to the end of the play order. With nothing playing yet it
  // seeds the list without auto-playing; the first playTrack rebuilds it.
  // Tracks already in the order are ignored — the queue screen keys rows by
  // track id so the drag library can resolve drop targets, and a second copy of
  // the same id would collide.
  const addToQueue = useCallback((track: Track): boolean => {
    const list = listRef.current;
    if (list.some((t) => t.id === track.id)) return false;
    relatedTokenRef.current += 1;
    queueTouchedRef.current = true;
    if (list.length === 0) {
      listRef.current = [track];
      setOrder([track]);
      setUpNext([]);
      setUpNextIndex(0);
      markSessionActive();
      return true;
    }
    const nextList = [...list, track];
    listRef.current = nextList;
    setOrder(nextList);
    setUpNext(nextList.slice(indexRef.current + 1));
    markSessionActive();
    return true;
  }, [markSessionActive]);

  // Insert a track immediately after the current one (plays next). Same
  // duplicate rule as addToQueue — re-queuing a track already in the order is a
  // no-op rather than a second row sharing an id.
  const playNext = useCallback((track: Track): boolean => {
    const list = listRef.current;
    if (list.some((t) => t.id === track.id)) return false;
    relatedTokenRef.current += 1;
    queueTouchedRef.current = true;
    if (list.length === 0) {
      listRef.current = [track];
      setOrder([track]);
      setUpNext([]);
      setUpNextIndex(0);
      markSessionActive();
      return true;
    }
    const insertAt = indexRef.current + 1;
    const nextList = [...list.slice(0, insertAt), track, ...list.slice(insertAt)];
    listRef.current = nextList;
    setOrder(nextList);
    setUpNext(nextList.slice(indexRef.current + 1));
    markSessionActive();
    return true;
  }, [markSessionActive]);

  // Bulk version for a chat-queued playlist: one state commit instead of one
  // per track. Input order is preserved; duplicates against the live order (and
  // within the input) are skipped.
  const queueTracks = useCallback((tracks: Track[], position: 'next' | 'end'): number => {
    const list = listRef.current;
    const seen = new Set(list.map((t) => t.id));
    const additions = tracks.filter((track) => {
      if (seen.has(track.id)) return false;
      seen.add(track.id);
      return true;
    });
    if (additions.length === 0) return 0;
    relatedTokenRef.current += 1;
    queueTouchedRef.current = true;
    if (list.length === 0) {
      listRef.current = additions;
      setOrder(additions);
      setUpNext([]);
      setUpNextIndex(0);
      markSessionActive();
      return additions.length;
    }
    const insertAt = position === 'next' ? indexRef.current + 1 : list.length;
    const nextList = [
      ...list.slice(0, insertAt),
      ...additions,
      ...list.slice(insertAt),
    ];
    listRef.current = nextList;
    setOrder(nextList);
    setUpNext(nextList.slice(indexRef.current + 1));
    markSessionActive();
    return additions.length;
  }, [markSessionActive]);

  // Drop one upcoming track. Position resolves by id against the live order
  // at removal time (a row may have shifted since it rendered), and anything
  // at or before the current song is refused so playback can't be orphaned.
  // The removed index is returned so the queue screen can offer Undo.
  const removeFromQueue = useCallback((target: Track): number | null => {
    const list = listRef.current;
    const at = list.findIndex((t) => t.id === target.id);
    if (at <= indexRef.current) return null;
    relatedTokenRef.current += 1;
    queueTouchedRef.current = true;
    const nextList = list.filter((t) => t.id !== target.id);
    listRef.current = nextList;
    setOrder(nextList);
    setUpNext(nextList.slice(indexRef.current + 1));
    markSessionActive();
    return at;
  }, [markSessionActive]);

  // Undo counterpart: re-insert by id at the index the removal reported. The
  // clamp is defensive — a burst of edits between swipe and Undo may have
  // shortened the order or pushed the current song forward, and a track is
  // never allowed to land in the played section.
  const restoreToQueue = useCallback((track: Track, index: number): boolean => {
    const list = listRef.current;
    if (list.some((t) => t.id === track.id)) return false;
    relatedTokenRef.current += 1;
    queueTouchedRef.current = true;
    const insertAt = Math.min(Math.max(index, indexRef.current + 1), list.length);
    const nextList = [...list.slice(0, insertAt), track, ...list.slice(insertAt)];
    listRef.current = nextList;
    setOrder(nextList);
    setUpNext(nextList.slice(indexRef.current + 1));
    markSessionActive();
    return true;
  }, [markSessionActive]);

  // Keep the current track, drop everything after it.
  const clearQueue = useCallback(() => {
    relatedTokenRef.current += 1;
    queueTouchedRef.current = true;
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
    markSessionActive();
  }, [markSessionActive]);

  // Chat reads this on demand instead of subscribing Home to the transport
  // context. Everything comes from refs, so the callback never changes identity
  // and a snapshot is always current even between renders.
  const getState = useCallback((): PlayerSnapshot => ({
    current: trackRef.current,
    isPlaying: statusRef.current.playing,
    phase: phaseRef.current,
    position: statusRef.current.currentTime,
    duration: durationRef.current || trackRef.current?.duration || 0,
    queue: [...listRef.current],
    currentIndex: indexRef.current,
    shuffle: shuffleRef.current,
    repeat: repeatRef.current,
  }), []);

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
    markSessionActive();
  }, [markSessionActive]);

  const toggleShuffle = useCallback(() => {
    setShuffle(!shuffleRef.current);
  }, [setShuffle]);

  // Absolute repeat mode. The notification's repeat button is a real player
  // command (`setRepeatModeEnabled`), so it sends a SET rather than a toggle —
  // cycling on every press would drift from the mode Android just applied.
  const setRepeatMode = useCallback(
    (mode: RepeatMode) => {
      if (mode === repeatRef.current) return;
      repeatRef.current = mode;
      setRepeat(mode);
      markSessionActive();
    },
    [markSessionActive],
  );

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
      onNext: (payload?: { enabled?: unknown }) => {
        if (__DEV__) {
          console.log('[remote] onRemoteNextTrack fired', JSON.stringify(payload ?? null));
        }
        next();
      },
      onPrevious: (payload?: { enabled?: unknown }) => {
        if (__DEV__) {
          console.log('[remote] onRemotePreviousTrack fired', JSON.stringify(payload ?? null));
        }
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
      // End-of-track mode stops at the boundary instead of ramping volume.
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
      relatedTokenRef.current += 1;
      queueTouchedRef.current = true;
      indexRef.current = at;
      setUpNextIndex(at);
      startTrack(target);
      return;
    }
    if (mode === 'all' && listRef.current.length > 0) {
      relatedTokenRef.current += 1;
      queueTouchedRef.current = true;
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
      // Before the first play after a restore there is no audio source yet:
      // remember the new second and apply it when the stream loads.
      if (resumePositionRef.current !== null) {
        resumePositionRef.current = clamped;
        setResumePosition(clamped);
        markSessionActive();
        return;
      }
      player.seekTo(clamped).catch(() => {
        // seek is best-effort
      });
      persistPosition(clamped);
    },
    [player, track, status.duration, markSessionActive, persistPosition],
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

  /**
   * Owns the final-minute sleep ramp. Everything the fade touches lives in
   * this effect: starting, retiming or cancelling a timer (i.e. any change to
   * `sleepUntil`) runs the cleanup, which is the single restore point.
   *
   * Native volume is written on a 100 ms timer while the stored/displayed
   * volume never moves, so the UI shows the user's chosen level throughout.
   * The interval also owns the pause at the deadline, so volume is restored
   * under the pause instead of leaving the next manual play silent.
   */
  useEffect(() => {
    if (sleepUntil === null) return;
    const remaining = sleepUntil - Date.now();
    if (remaining <= 0) return;

    let stepTimer: ReturnType<typeof setInterval> | null = null;
    let startTimer: ReturnType<typeof setTimeout> | null = null;
    let faded = false;

    const restore = () => {
      if (stepTimer !== null) {
        clearInterval(stepTimer);
        stepTimer = null;
      }
      if (!faded) return;
      faded = false;
      sleepFadeFactorRef.current = 1;
      setNativeVolume(player, volumeRef.current);
    };

    const step = () => {
      const msLeft = sleepUntil - Date.now();
      if (msLeft <= 0) {
        pauseNativePlayer(player);
        restore();
        setSleepUntil(null);
        return;
      }
      const factor = Math.min(1, Math.max(0, msLeft / SLEEP_FADE_MS));
      sleepFadeFactorRef.current = factor;
      faded = true;
      setNativeVolume(player, volumeRef.current * factor);
    };

    if (remaining <= SLEEP_FADE_MS) {
      step();
      stepTimer = setInterval(step, SLEEP_FADE_STEP_MS);
    } else {
      startTimer = setTimeout(() => {
        startTimer = null;
        step();
        stepTimer = setInterval(step, SLEEP_FADE_STEP_MS);
      }, remaining - SLEEP_FADE_MS);
    }

    return () => {
      if (startTimer !== null) clearTimeout(startTimer);
      restore();
    };
  }, [sleepUntil, player]);

  // Deadline re-check on every 1s status tick: a plain setTimeout for the
  // full duration can die when the OS suspends background timers, so the
  // tick path enforces the deadline even if the timer never fired. Clearing
  // sleepUntil also tears down the fade and restores the chosen volume.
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
    // A restored session has metadata and a position but no audio source yet;
    // the first play resolves the stream and seeks before starting.
    if (resumePositionRef.current !== null && track) {
      startTrack(track, { position: resumePositionRef.current });
      return;
    }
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

  // Explicit transport verbs for chat and other non-toggle callers. They stay
  // idempotent so a stale tool call can't accidentally start or stop playback.
  const pause = useCallback(() => {
    if (status.playing) togglePlay();
  }, [status.playing, togglePlay]);

  const resume = useCallback(() => {
    if (!status.playing) togglePlay();
  }, [status.playing, togglePlay]);

  // Stop clears the now-playing track (the mini-player hides).
  const stop = useCallback(() => {
    seqRef.current += 1;
    relatedTokenRef.current += 1;
    queueTouchedRef.current = true;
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
    // An explicit stop is not a session to resume: drop the saved copy and
    // disarm writes until the next selection.
    if (sessionSaveTimerRef.current !== null) {
      clearTimeout(sessionSaveTimerRef.current);
      sessionSaveTimerRef.current = null;
    }
    sessionReadyRef.current = false;
    resumePositionRef.current = null;
    savedOrderRef.current = null;
    durationRef.current = 0;
    setResumePosition(null);
    positionSaveAtRef.current = 0;
    void clearPlayerSession();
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
      getState,
      playTrack,
      playFromList,
      moveOrder,
      togglePlay,
      pause,
      resume,
      stop,
      next,
      previous,
      toggleShuffle,
      cycleRepeat,
      playAt,
      moveUpNext,
      addToQueue,
      playNext,
      queueTracks,
      removeFromQueue,
      restoreToQueue,
      clearQueue,
      seek,
      setVolume,
      setPlaybackRate,
      setSleepTimer,
      setSleepEndOfTrack,
      clearSleepTimer,
      clearHistory,
    }),
    [
      getState,
      playTrack,
      playFromList,
      moveOrder,
      togglePlay,
      pause,
      resume,
      stop,
      next,
      previous,
      toggleShuffle,
      cycleRepeat,
      playAt,
      moveUpNext,
      addToQueue,
      playNext,
      queueTracks,
      removeFromQueue,
      restoreToQueue,
      clearQueue,
      seek,
      setVolume,
      setPlaybackRate,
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
      currentTime: resumePosition ?? status.currentTime,
      duration: status.duration || track?.duration || 0,
    }),
    [
      track,
      phase,
      error,
      resumePosition,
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
  // A stable object that only changes when the decoded length arrives, so list
  // rows showing the current track can display its real duration without
  // subscribing to the 1 Hz transport clock.
  const trackDurationValue = useMemo(
    () => ({
      trackId: track?.id ?? null,
      duration: track ? (track.duration > 0 ? track.duration : status.duration) : 0,
    }),
    [track, status.duration],
  );
  // Deliberately excludes currentTime/duration: this value must survive every
  // 1 Hz status tick so mini-player consumers do not re-render with it.
  const playbackValue = useMemo<PlayerPlaybackState>(
    () => ({
      track,
      phase,
      error,
      playing: status.playing,
      buffering: status.isBuffering,
      playbackRate,
    }),
    [track, phase, error, status.playing, status.isBuffering, playbackRate],
  );

  return (
    <PlayerActionsContext.Provider value={actionsValue}>
      <PlayerQueueContext.Provider value={queueValue}>
        <PlayerPrefsContext.Provider value={prefsValue}>
          <PlayerTrackContext.Provider value={track}>
            <PlayerTrackDurationContext.Provider value={trackDurationValue}>
              <PlayerPlaybackContext.Provider value={playbackValue}>
                <PlayerTransportContext.Provider value={transportValue}>
                  {children}
                </PlayerTransportContext.Provider>
              </PlayerPlaybackContext.Provider>
            </PlayerTrackDurationContext.Provider>
          </PlayerTrackContext.Provider>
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

/**
 * Playback state without the clock: track, phase, error, playing, buffering
 * and the chosen playback rate.
 *
 * Use this anywhere that draws the song but not its timeline (the mini-player,
 * docked bars, badges). It never re-renders on the 1 Hz tick.
 */
export function usePlayerPlayback(): PlayerPlaybackState {
  return useRequiredContext(PlayerPlaybackContext, 'usePlayerPlayback');
}

/**
 * The current track only. Unlike `usePlayerTransport`, this does not wake on
 * the 1 Hz progress tick, so screens that show the song but not its timeline
 * stay still while audio plays.
 */
export function usePlayerTrack(): Track | null {
  const value = useContext(PlayerTrackContext);
  if (value === undefined) {
    throw new Error('usePlayerTrack must be used within PlayerProvider');
  }
  return value;
}

/**
 * Known length in seconds for a track. Rows whose metadata says 0 (YouTube,
 * local files) pick up the decoded length once that exact track is playing.
 */
export function useTrackDuration(track: Track): number {
  const live = useContext(PlayerTrackDurationContext);
  if (track.duration > 0) return track.duration;
  return live.trackId === track.id ? live.duration : 0;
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
