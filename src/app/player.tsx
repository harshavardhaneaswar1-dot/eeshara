import { RouteErrorFallback } from '@/components/route-error-fallback';
import {
  type ThemeColors,
  useThemedColors,
  useThemedStyles,
  useThemeMode,
  withAlpha,
} from '@/theme';
import * as Clipboard from 'expo-clipboard';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { router, useIsFocused, useLocalSearchParams } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  Easing,
  FadeInDown,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
  ZoomIn
} from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';

import { formatTime } from '@/api/jiosaavn';
import { isLocalTrack } from '@/api/types';
import { getYouTubeStats, type YouTubeStats } from '@/api/youtube';
import { AnimatedSheet } from '@/components/animated-sheet';
import { ArtworkVisibilityProvider, VisibleArtworkImage } from '@/components/artwork-visibility';
import { DownloadButton } from '@/components/download-button';
import { SleepTimerSheet } from '@/components/home/sleep-timer-sheet';
import { PlayerBackdrop } from '@/components/player-backdrop';
import { PlayerShell } from '@/components/player-skeleton';
import { LyricsPanel } from '@/components/player/lyrics-panel';
import {
  describePlaybackRate,
  formatPlaybackRate,
  PlaybackSpeedSheet
} from '@/components/player/playback-speed-sheet';
import { QueuePanel } from '@/components/player/queue-panel';
import { PlaylistPickerSheet } from '@/components/playlist-picker-sheet';
import { PressableScale } from '@/components/pressable-scale';
import { useToast } from '@/components/toast';
import { Button } from '@/components/ui';
import {
  control,
  icon,
  motion,
  overlay,
  radius,
  shadow,
  spacing,
  springs,
  type
} from '@/constants/tokens';

import { useAppActive } from '@/hooks/use-app-active';
import { useClearImagesOnBlur } from '@/hooks/use-clear-images-on-blur';
import { useFavorites } from '@/state/favorites';
import { usePlayer, usePlayerPlayback } from '@/state/player';
import { stampPlayerReturn } from '@/state/player-return';
import { formatCount } from '@/utils/format-count';
import { haptics } from '@/utils/haptics';

/**
 * Full-bleed player:
 *
 * - Background is a full-page wash of the track's own cover: the 150px thumb,
 *   blurred, overscaled and graded with the active palette. Scenes crossfade
 *   on track change, an accent bloom breathes behind the artwork and a slow
 *   drift keeps the page alive while playing. Auto off runs the same motion on
 *   the selected theme's colours instead. See `player-backdrop.tsx`.
 * - Scrubber is a 52-bar waveform (seeded per track, same family as the mini
 *   player) with the same optimistic seek-hold as the mini player. The bar
 *   row is memoized so the 1s playback tick doesn't reconcile it.
 * - The whole page slides down to dismiss and up to open the queue; a pair of
 *   committed flags keeps the gesture's finalize from springing the page back
 *   over a transition it already committed to. The console and queue bar also
 *   accept a bare upward swipe, so the queue is reachable without aiming for
 *   the handle.
 * - Bottom slim QUEUE bar is a second doorway to the same queue page (tap).
 */

type Gradient = [string, string, string];

/**
 * Upward travel (px) that commits to opening the queue. A flick faster than
 * QUEUE_FLICK_VELOCITY commits regardless of distance, so a short throw works
 * as well as a long drag.
 *
 * Both are deliberately low. The follow animation is rubber-banded, so the
 * page visibly moves roughly RUBBER_CONSTANT × the finger distance — commit at
 * 90px of raw travel needed ~165px of finger movement to feel right, and
 * anything shorter silently sprang back and read as "nothing happened".
 */
const QUEUE_COMMIT = 55;
const QUEUE_FLICK_VELOCITY = -650;
/** Fraction of page height over which the dim/scale ramp saturates. */
const QUEUE_FADE_SPAN = 0.45;

const ART_SWIPE_COMMIT = 64;
const ART_SWIPE_FOLLOW = 0.35;
const SPRING_BACK = { mass: 0.8, damping: 18, stiffness: 220 } as const;
/**
 * The downward share of the screen at which a page-down drag commits the
 * close. The page then carries itself the rest of the way down while the
 * route pops — the arrival's own motion, reversed.
 */
const DISMISS_COMMIT_FRACTION = 0.1;
const WAVE_BARS = 52;

/**
 * iOS rubber-band constant for the swipe-up follow: the further the page is
 * pulled, the less it moves per pixel, so a long swipe stays anchored to the
 * finger instead of running away from it.
 *
 * The curve itself is inlined into `pageStyle` below rather than living in a
 * helper function — a module-level function called from a worklet is exactly
 * the shape that triggers "tried to synchronously call a non-worklet function
 * on the UI thread", which crashed the page on every swipe.
 *
 * 0.85 rather than the iOS 0.55: at 0.55 the page crawls at roughly half finger
 * speed, which reads as broken rather than elastic. At 0.85 it tracks closely
 * and still eases off as travel grows.
 */
const RUBBER_CONSTANT = 0.85;

/**
 * Deterministic per-track waveform. A sine envelope keeps the ends lower
 * than the middle, which is what makes the row read as a waveform at a
 * glance instead of a bar chart.
 */
function seededBars(seedText: string): number[] {
  let seed = 2166136261;
  for (let i = 0; i < seedText.length; i += 1) {
    seed ^= seedText.charCodeAt(i);
    seed = Math.imul(seed, 16777619);
  }
  const rand = () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const bars: number[] = [];
  for (let i = 0; i < WAVE_BARS; i += 1) {
    const envelope = 0.55 + 0.45 * Math.sin((i / (WAVE_BARS - 1)) * Math.PI);
    bars.push(Math.round(6 + rand() * 22 * envelope));
  }
  return bars;
}

/**
 * One static row of waveform bars. Memoized so the 1-second playback tick
 * (and every other parent re-render) never reconciles the ~80 views — only
 * a new track's bar heights or a measured width can re-render it.
 */
const WaveBars = memo(function WaveBars({
  bars,
  fill = false,
  width,
}: {
  bars: number[];
  fill?: boolean;
  width?: number;
}) {
  const styles = useThemedStyles(stylesFactory);
  return (
    <View style={[styles.waveRow, fill ? { width } : null]}>
      {bars.map((barHeight, index) => (
        <View
          key={index}
          style={[styles.waveBar, fill && styles.waveBarFill, { height: barHeight }]}
        />
      ))}
    </View>
  );
});

/**
 * Full-screen player. When Settings → Appearance → Auto is on, the app-wide
 * palette follows the current song's artwork, so this page (and every panel
 * inside it) recolours with the song; with Auto off it uses the chosen theme.
 */
export default function PlayerScreen() {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const themeMode = useThemeMode();
  const appActive = useAppActive();
  // The More sheet's artwork track. Stable per palette, so the backdrop and
  // the sheet never rebuild on the 1 Hz transport tick.
  const pageGradient: Gradient = useMemo(
    () => [tc.ambientViolet, tc.ambientFade, tc.bg],
    [tc],
  );
  const {
    track,
    phase,
    error,
    playing,
    buffering,
    currentTime,
    duration,
    togglePlay,
    next,
    previous,
    seek,
    shuffle,
    toggleShuffle,
    repeat,
    cycleRepeat,
    sleepUntil,
    sleepEndOfTrack,
    clearSleepTimer,
    volume,
    setVolume,
    setPlaybackRate,
  } = usePlayer();
  // The rate lives outside the 1 Hz transport slice; reading it through the
  // playback hook means the chip updates on selection without extra ticks.
  const { playbackRate } = usePlayerPlayback();
  useClearImagesOnBlur();
  const { isFavorite, toggleFavorite } = useFavorites();
  const toast = useToast();
  const { width, height } = useWindowDimensions();
  // Downward travel a page-down drag needs before the close commits — a
  // fraction of the screen, per the same choreography the mini player's
  // own take-over mark follows.
  const dismissCommit = height * DISMISS_COMMIT_FRACTION;
  const [barWidth, setBarWidth] = useState(0);
  // Lyrics mode: the artwork/metadata block (image, title, artist, album,
  // YouTube likes·views chip) is replaced by the lyrics panel. Queue mode is
  // the same slot swap with the play order instead. They are mutually
  // exclusive; the transport and every other part of the page stay put.
  const routeParams = useLocalSearchParams<{ showLyrics?: string }>();
  const [lyricsOpen, setLyricsOpen] = useState(routeParams.showLyrics === '1');
  const [queueOpen, setQueueOpen] = useState(false);
  // Queue scroll priority: the list gets downward drags first. Only when the
  // queue is already at the top do we let a continued downward drag dismiss the
  // full player. Reset on open so a fresh queue can be pulled down to exit.
  const [queueAtTop, setQueueAtTop] = useState(true);
  // Stretched height of the content slot (viewport minus the transport),
  // measured off the content view. The lyrics box is capped with it: under
  // the page ScrollView a purely flex-resolved height lets the inner lyric
  // list measure unbounded and blow the panel out to full screen.
  const [slotHeight, setSlotHeight] = useState<number | null>(null);
  // Committed seek target (seconds) held after release until the native
  // position converges on it. While set, the fill and time label keep showing
  // the target instead of snapping back to the stale pre-seek position.
  const [seekTarget, setSeekTarget] = useState<number | null>(null);
  // Seconds shown while a finger owns the waveform. It changes only when the
  // whole-second label changes, so scrubbing stays shared-value-driven.
  const [previewTime, setPreviewTime] = useState<number | null>(null);
  // Dismiss committed (page is sliding away to close): the pan's onFinalize
  // must not spring the page back over a close it already committed to.
  // Seek committed (finger lifted after a real seek): the scrub pan's
  // onFinalize fires after onEnd too, and must not wipe the hold — only an
  // uncommitted (cancelled/failed) touch clears its preview.
  // Shared values, not refs: these flags are read inside gesture callbacks
  // created during render, where the refs lint forbids .current access.
  const dismissCommittedSV = useSharedValue(false);
  const scrubCommittedSV = useSharedValue(false);
  /** True while a finger owns the waveform; live ticks must stay out. */
  const scrubbingSV = useSharedValue(false);
  const [sleepNow, setSleepNow] = useState(() => Date.now());
  const [sleepSheetVisible, setSleepSheetVisible] = useState(false);
  const [pickerVisible, setPickerVisible] = useState(false);
  const [moreSheetVisible, setMoreSheetVisible] = useState(false);
  const [speedSheetVisible, setSpeedSheetVisible] = useState(false);
  const [detailsExpanded, setDetailsExpanded] = useState(false);
  // Last audible level, so mute is reversible without adding a slider dependency.
  const [lastAudibleVolume, setLastAudibleVolume] = useState(1);

  const closePlayer = useCallback(() => {
    // Stamp first: a returning mini player reads this moment on its fresh
    // mount and appears in the dock with NO arrival motion — see
    // state/player-return.
    stampPlayerReturn();
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/home');
    }
  }, []);

  // Raw upward travel from the page gesture — kept linear so the commit maths
  // in onEnd can compare it against QUEUE_COMMIT, and rubber-banded on read.
  const queueY = useSharedValue(0);
  const dismissY = useSharedValue(0);
  // The queue is an in-player mode now, not a pushed route: opening it swaps
  // the artwork/metadata slot for the play order — the same slot swap lyrics
  // mode does. It is mutually exclusive with lyrics, so opening one closes the
  // other. `showQueue` is the one-way opener the gestures use (swipe-up);
  // `toggleQueue`/`toggleLyrics` back the action-row pills.
  const showQueue = useCallback(() => {
    haptics.medium();
    setLyricsOpen(false);
    setQueueAtTop(true);
    setQueueOpen(true);
  }, []);
  const toggleQueue = useCallback(() => {
    haptics.medium();
    setLyricsOpen(false);
    // Reset before toggling: a reopened queue mounts fresh at the top, so the
    // dismiss gesture should be armed even if the last session was scrolled.
    setQueueAtTop(true);
    setQueueOpen((open) => !open);
  }, []);
  const toggleLyrics = useCallback(() => {
    haptics.medium();
    setQueueOpen(false);
    setLyricsOpen((open) => !open);
  }, []);

  const isFocused = useIsFocused();
  // One motion grant for every ambient layer: the transport must be running,
  // the route visible and the app foregrounded before the wash animates.
  const backdropActive = playing && isFocused && appActive;

  const [statsById, setStatsById] = useState<Record<string, YouTubeStats>>({});
  const artX = useSharedValue(0);
  const heartScale = useSharedValue(1);

  const progressSV = useSharedValue(0);
  const shufflePop = useSharedValue(1);
  const repeatPop = useSharedValue(1);
  const reducedMotion = useReducedMotion();
  // Scrubber affordance: the thumb grows while a finger owns it, a soft ring
  // pulses while the stream is buffering, and a throttled tick fires as the
  // playhead crosses whole seconds so the seek has tactile notches.
  const thumbScale = useSharedValue(1);
  const bufferPulse = useSharedValue(0);
  const scrubTickSecondSV = useSharedValue(-1);

  // Width-bound artwork that also takes a share of viewport height so the
  // transport keeps its place. The larger cap keeps a tall phone from leaving
  // a dead band between the metadata and the controls.
  const artworkSize = Math.min(width - 56, 340, Math.max(180, height * 0.34));
  const favorited = track ? isFavorite(track.id) : false;
  // YouTube's `hqdefault`/`sddefault` thumbnails are 4:3 frames with a 16:9
  // video letterboxed inside. Covering a square crops the bars off when the
  // image is zoomed by 4/3; cropped rather than shown with black bands.
  const artIsLetterboxed = /(?:hq|sd)default\.jpg/.test(track?.artwork ?? '');

  // Only real, source-provided links — never a synthesised URL for a track
  // that has no canonical page.
  const trackLink = useMemo(() => {
    if (!track) return null;
    if (isLocalTrack(track)) return null;
    if (track.source === 'youtube') {
      return track.videoId ? `https://music.youtube.com/watch?v=${track.videoId}` : null;
    }
    return track.permaUrl ? track.permaUrl : null;
  }, [track]);

  const trackDetails = useMemo(() => {
    if (!track) return [];
    const rows: { label: string; value: string }[] = [];
    if (track.title) rows.push({ label: 'Title', value: track.title });
    if (track.artist) rows.push({ label: 'Artist', value: track.artist });
    if (track.album) rows.push({ label: 'Album', value: track.album });
    if (track.year) rows.push({ label: 'Year', value: track.year });
    rows.push({
      label: 'Source',
      value: isLocalTrack(track)
        ? 'Saved file'
        : track.source === 'youtube'
          ? 'YouTube'
          : 'JioSaavn',
    });
    if (track.duration > 0) rows.push({ label: 'Duration', value: formatTime(track.duration) });
    if (typeof track.playCount === 'number') {
      rows.push({ label: 'Play count', value: formatCount(track.playCount) });
    }
    return rows;
  }, [track]);

  const openMoreSheet = useCallback(() => {
    haptics.medium();
    setDetailsExpanded(false);
    setMoreSheetVisible(true);
  }, [setDetailsExpanded, setMoreSheetVisible]);

  const shareTrack = useCallback(async () => {
    if (!track) return;
    haptics.medium();
    const message = trackLink
      ? `${track.title} by ${track.artist}\n${trackLink}`
      : `${track.title} by ${track.artist}`;
    try {
      await Share.share({ title: track.title, message });
    } catch {
      toast('Could not open the share sheet', 'error');
      return;
    }
    setMoreSheetVisible(false);
  }, [track, trackLink, toast, setMoreSheetVisible]);

  const copyTrackLink = useCallback(async () => {
    if (!trackLink) return;
    haptics.medium();
    try {
      const copied = await Clipboard.setStringAsync(trackLink);
      if (!copied) {
        toast('Could not copy link', 'error');
        return;
      }
    } catch {
      toast('Could not copy link', 'error');
      return;
    }
    // Close first so the toast lands on the player, not behind the modal.
    setMoreSheetVisible(false);
    toast('Link copied');
  }, [trackLink, toast, setMoreSheetVisible]);

  const adjustVolume = useCallback(
    (delta: number) => {
      haptics.select();
      const next = Math.round(Math.min(Math.max(volume + delta, 0), 1) * 10) / 10;
      setVolume(next);
      if (next > 0) setLastAudibleVolume(next);
    },
    [volume, setVolume],
  );

  const toggleMute = useCallback(() => {
    haptics.medium();
    if (volume > 0) {
      setLastAudibleVolume(volume);
      setVolume(0);
    } else {
      setVolume(Math.max(lastAudibleVolume, 0.1));
    }
  }, [volume, lastAudibleVolume, setVolume]);

  // YouTube likes/views
  const ytVideoId = track?.source === 'youtube' && !isLocalTrack(track) ? track.videoId : null;
  const ytStats = ytVideoId ? (statsById[ytVideoId] ?? null) : null;
  const statsLabel = ytStats
    ? `${formatCount(ytStats.likeCount)} likes, ${formatCount(ytStats.viewCount)} views on YouTube`
    : '';
  useEffect(() => {
    if (!ytVideoId) return;
    let cancelled = false;
    getYouTubeStats(ytVideoId)
      .then((stats) => {
        if (!cancelled) {
          setStatsById((prev) => (prev[ytVideoId] ? prev : { ...prev, [ytVideoId]: stats }));
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [ytVideoId]);

  // 1s tick for sleep countdown
  useEffect(() => {
    if (sleepUntil === null) return;
    const tick = () => setSleepNow(Date.now());
    const initialTick = setTimeout(tick, 0);
    const timer = setInterval(tick, 1000);
    return () => {
      clearTimeout(initialTick);
      clearInterval(timer);
    };
  }, [sleepUntil]);

  const favoritedRef = useRef<boolean | null>(null);
  useEffect(() => {
    if (favoritedRef.current === null) {
      favoritedRef.current = favorited;
      return;
    }
    if (favorited && !favoritedRef.current && !reducedMotion) {
      heartScale.value = withSequence(
        withSpring(1.3, { mass: 0.5, damping: 11, stiffness: 340 }),
        withSpring(1, { mass: 0.5, damping: 16, stiffness: 260 }),
      );
    }
    favoritedRef.current = favorited;
  }, [favorited, reducedMotion, heartScale]);

  // Smooth progress animation. A finger-owned scrub is written straight to
  // shared values by the gesture, so live ticks are ignored until release. A
  // committed seek then holds that same value until the native position
  // converges; only then does React state clear and the tick resumes. A failed
  // seek releases the hold immediately. No state is set per scrub frame.
  // Close enough counts: provider ticks are ~1s apart and the native seek
  // lands between them.
  const SEEK_LANDED_TOLERANCE = 1.5;
  useEffect(() => {
    if (scrubbingSV.value) return;
    if (seekTarget !== null) {
      const landed =
        error !== null || Math.abs(currentTime - seekTarget) < SEEK_LANDED_TOLERANCE;
      if (!landed) return;
      // Deferred a task (repo precedent for effect-driven state): the compiler
      // lint forbids synchronous setState here, and a task-later clear is
      // invisible — convergence already happened by the time this runs.
      const timer = setTimeout(() => setSeekTarget(null), 0);
      return () => clearTimeout(timer);
    }
    const frac = duration > 0 ? Math.min(Math.max(currentTime / duration, 0), 1) : 0;
    progressSV.value = withTiming(frac, { duration: motion.progress, easing: Easing.linear });
    // Shared values are stable — intentionally not dependencies.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentTime, duration, seekTarget, error]);

  // A new song must never inherit the previous song's seek hold. Deferred
  // (repo precedent for effect-driven state) to avoid synchronous setState
  // in the effect body. Shared values reset now so the first tick paints the
  // new song at zero rather than the old preview position.
  const trackId = track?.id;
  useEffect(() => {
    // eslint-disable-next-line react-hooks/immutability
    scrubbingSV.value = false;
    // eslint-disable-next-line react-hooks/immutability
    progressSV.value = 0;
    const timer = setTimeout(() => {
      setSeekTarget(null);
      setPreviewTime(null);
    }, 0);
    return () => clearTimeout(timer);
    // Shared values are stable — intentionally not dependencies.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trackId]);

  // Shuffle/repeat pops
  const shuffleSeen = useRef(shuffle);
  useEffect(() => {
    if (shuffleSeen.current === shuffle) return;
    shuffleSeen.current = shuffle;
    if (reducedMotion) return;
    shufflePop.value = withSequence(withSpring(1.3, springs.bouncy), withSpring(1, springs.gentle));
  }, [reducedMotion, shuffle, shufflePop]);

  const repeatSeen = useRef(repeat);
  useEffect(() => {
    if (repeatSeen.current === repeat) return;
    repeatSeen.current = repeat;
    if (reducedMotion) return;
    repeatPop.value = withSequence(withSpring(1.3, springs.bouncy), withSpring(1, springs.gentle));
  }, [reducedMotion, repeat, repeatPop]);

  // Buffered-state indicator: while the stream is fetching, a soft ring around
  // the playhead pulses. Reduced-motion users get the ring at a steady opacity
  // instead of a repeating pulse.
  useEffect(() => {
    if (buffering) {
      bufferPulse.value = reducedMotion
        ? withTiming(0.6, { duration: motion.fast })
        : withRepeat(withTiming(1, { duration: 900, easing: Easing.inOut(Easing.ease) }), -1, true);
    } else {
      bufferPulse.value = withTiming(0, { duration: motion.fast });
    }
    // Shared values are stable — intentionally not dependencies.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [buffering, reducedMotion]);

  const sleepRemainingMs = sleepUntil !== null ? Math.max(0, sleepUntil - sleepNow) : 0;
  const sleepActive = sleepEndOfTrack || (sleepUntil !== null && sleepRemainingMs > 0);

  // Stable JS-thread wrappers for the buzzes the page gesture fires. Defined
  // here so the worklet only ever captures a plain function reference — an
  // inline `() => haptics.light()` would drag the whole `haptics` object (a
  // bundle of functions) across the thread boundary and crash the UI thread.
  const buzzOpen = useCallback(() => haptics.light(), []);
  const buzzCommit = useCallback(() => haptics.light(), []);

  // Whole-page gesture, two directions:
  //   down → drag to dismiss
  //   up   → pull up to reveal the in-player queue mode
  // The two are mutually exclusive — onUpdate zeroes whichever axis it isn't
  // using — so one pan can never drive both. Upward travel is rubber-banded
  // (see RUBBER_CONSTANT) so the page stays anchored to the finger.
  //
  // Runs on the JS thread, like every other gesture in this file. A UI-thread
  // version tracked the finger more tightly but reached across the thread
  // boundary for `haptics` and a rubber-band helper, which killed the UI
  // thread on every swipe. The player is a fixed-column layout with no
  // ScrollView, so the difference is not visible — and it cannot crash.
  /*
   * Gesture worklets mutate Reanimated shared values by design. The React
   * Compiler lint cannot tell a shared value from a React prop. Same pattern
   * the other gestures here use.
   */
  const pageGesture = useMemo(
    () =>
      Gesture.Pan()
        .activeOffsetY([-12, 12])
        .failOffsetX([-16, 16])
        .onUpdate((e) => {
          'worklet';
          if (dismissCommittedSV.value) return;
          // Mirror the original dismiss line exactly and add an upward twin.
          // Each axis is clamped to its own sign, so they can never both be
          // non-zero and one pan can never drive both.
          dismissY.value = Math.max(0, e.translationY);
          queueY.value = Math.max(0, -e.translationY);
        })
        .onEnd((e) => {
          'worklet';
          if (dismissCommittedSV.value) return;
          const up = -e.translationY;
          if (up > 0 && (up > QUEUE_COMMIT || e.velocityY < QUEUE_FLICK_VELOCITY)) {
            // The queue is an in-player mode: reveal it and let the pull
            // spring home. No page fly-off — the panel swaps into the slot
            // the artwork leaves, right where the finger let go.
            buzzCommit();
            showQueue();
            queueY.value = withSpring(0, SPRING_BACK);
          } else if (e.translationY > dismissCommit) {
            dismissCommittedSV.value = true;
            dismissY.value = withSpring(height, { damping: 22, stiffness: 260 });
            buzzOpen();
            closePlayer();
          } else {
            queueY.value = withSpring(0, SPRING_BACK);
            dismissY.value = withSpring(0, SPRING_BACK);
          }
        })
        .onFinalize(() => {
          'worklet';
          // A committed dismiss is already running — a stale finalize must
          // never spring the page back over it.
          if (!dismissCommittedSV.value) {
            queueY.value = withSpring(0, SPRING_BACK);
            dismissY.value = withSpring(0, SPRING_BACK);
          }
        })
        .runOnJS(true),
    // Shared values are stable refs — the gesture never needs rebuilding for
    // them, and `height`/`dismissCommit` are the only changing inputs
    // (dismiss travel).
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [closePlayer, showQueue, height, dismissCommit, buzzOpen, buzzCommit],
  );

  // The close-anywhere detector — the downward twin of the mini player's
  // launch pad. It wraps the whole page, so a down-drag can START anywhere:
  // over content that can really scroll the native scroll gesture wins and
  // this pan loses silently (scrolling simply scrolls); over chrome, the
  // artwork and the transport it is the way home. It only follows downward
  // travel and commits at 10% of the screen — the page then carries itself
  // down while the route pops.
  //
  // Priority when a mode panel is open: the panel's list owns downward drags
  // first. For the queue, dismiss only becomes active once the list is already
  // at the top and the user keeps swiping down (overscroll-at-top exit). For
  // lyrics we disable this page-wide grab so the lyric scroll never loses.
  const closeDownGesture = useMemo(
    () =>
      Gesture.Pan()
        // Downward activation only; a horizontal start
        // keeps the waveform scrub in charge.
        .activeOffsetY(16)
        .failOffsetX([-12, 12])
        .enabled(!lyricsOpen && (!queueOpen || queueAtTop))
        .onUpdate((e) => {
          'worklet';
          dismissY.value = Math.max(0, e.translationY);
        })
        .onFinalize((e, success) => {
          'worklet';
          if (!success) return; // the scroll or another pan owns the drag
          if (e.translationY > dismissCommit) {
            dismissY.value = withSpring(height, { damping: 22, stiffness: 260 });
            buzzOpen();
            closePlayer();
          } else {
            dismissY.value = withSpring(0, SPRING_BACK);
          }
        })
        .runOnJS(true),
    // dismissY is a stable shared value; closePlayer/buzzOpen are stable
    // callbacks; height/dismissCommit are plain numbers. Gesture worklets
    // mutate Reanimated shared values by design — the compiler lint cannot
    // see past the worklet boundary.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [closePlayer, buzzOpen, height, dismissCommit, lyricsOpen, queueOpen, queueAtTop],
  );

  // The deck lives inside the body ScrollView. Without a simultaneous
  // relationship the native scroll wins every vertical drag before the queue
  // pan can activate, so the swipe silently scrolls instead. Attaching a
  // Native gesture to the ScrollView lets both recognise the same drag.
  const scrollGesture = useMemo(() => Gesture.Native(), []);

  // Bare upward swipe on the console. The deck lives inside a ScrollView, so
  // this pan ignores downward travel (the scroll owner keeps it) and
  // horizontal travel (the waveform's scrub gesture keeps it), and claims only
  // the up direction. It opens the in-player queue mode — no page exit to
  // animate, the panel simply swaps into the slot the artwork leaves.
  const queueSwipeGesture = useMemo(
    () =>
      Gesture.Pan()
        .simultaneousWithExternalGesture(scrollGesture)
        .activeOffsetY(-14)
        .failOffsetY(12)
        .failOffsetX([-24, 24])
        .onEnd((e) => {
          'worklet';
          const up = -e.translationY;
          if (up > QUEUE_COMMIT || e.velocityY < QUEUE_FLICK_VELOCITY) {
            showQueue();
          }
        })
        .runOnJS(true),
    [showQueue, scrollGesture],
  );

  // Re-arm the page gesture every time this screen regains focus. A committed
  // dismiss leaves the flags true, so without this reset a returning player's
  // gestures would stay parked mid-transition.
  useEffect(() => {
    if (!isFocused) return;
    dismissCommittedSV.value = false;
    queueY.value = 0;
    dismissY.value = 0;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isFocused]);

  // Waveform scrub: the finger writes the shared fill on every frame. The time
  // label uses a state preview that only changes on whole-second boundaries,
  // and the committed target stays up until the tick converges.
  const scrubGesture = useMemo(() => {
    const fracFromX = (x: number) => (barWidth > 0 ? Math.min(Math.max(x / barWidth, 0), 1) : 0);
    const preview = (frac: number) => {
      // eslint-disable-next-line react-hooks/immutability
      scrubbingSV.value = true;
      // eslint-disable-next-line react-hooks/immutability
      progressSV.value = frac;
      const seconds = Math.max(0, Math.round(frac * duration));
      const last = scrubTickSecondSV.value;
      if (seconds !== last) {
        scrubTickSecondSV.value = seconds;
        // One tactile notch per whole second crossed. A fast flick jumps
        // several seconds in a single frame, so only fire when the step from
        // the previous notch is small — that coalesces a storm of haptics
        // into silence while deliberate scrubbing still ticks once a second.
        if (last >= 0 && Math.abs(seconds - last) <= 1) {
          haptics.select();
        }
      }
      setPreviewTime((previous) => (previous === seconds ? previous : seconds));
    };
    const begin = (frac: number) => {
      setSeekTarget(null);
      scrubTickSecondSV.value = -1;
      thumbScale.value = withSpring(1.55, springs.pop);
      preview(frac);
    };
    const commit = (frac: number) => {
      haptics.select();
      const target = frac * duration;
      seek(target);
      // Land the UI on the release point NOW — don't wait for the 1s tick
      // and don't trust the last onUpdate position.
      // eslint-disable-next-line react-hooks/immutability
      scrubbingSV.value = false;
      // eslint-disable-next-line react-hooks/immutability
      progressSV.value = frac;
      scrubCommittedSV.value = true;
      thumbScale.value = withSpring(1, springs.press);
      setPreviewTime(null);
      setSeekTarget(target);
    };
    return Gesture.Pan()
      .activeOffsetX([-6, 6])
      .failOffsetY([-12, 12])
      .onBegin((e) => {
        if (duration > 0) begin(fracFromX(e.x));
      })
      .onUpdate((e) => {
        if (duration > 0) preview(fracFromX(e.x));
      })
      .onEnd((e) => {
        if (duration > 0) commit(fracFromX(e.x));
      })
      .onFinalize(() => {
        if (scrubCommittedSV.value) {
          scrubCommittedSV.value = false;
          return;
        }
        setSeekTarget(null);
        setPreviewTime(null);
        // eslint-disable-next-line react-hooks/immutability
        scrubbingSV.value = false;
        const frac = duration > 0 ? Math.min(Math.max(currentTime / duration, 0), 1) : 0;
        // eslint-disable-next-line react-hooks/immutability
        progressSV.value = withTiming(frac, { duration: motion.fast, easing: Easing.linear });
        thumbScale.value = withSpring(1, springs.press);
      })
      .runOnJS(true);
    // Shared values and setState fns are stable — intentionally omitted.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [barWidth, currentTime, duration, seek]);

  // Swipe artwork sideways to skip
  const artPanGesture = useMemo(
    () =>
      Gesture.Pan()
        .activeOffsetX([-48, 48])
        .failOffsetY([-16, 16])
        .onUpdate((e) => {
          if (reducedMotion) return;
          artX.value = e.translationX * ART_SWIPE_FOLLOW;
        })
        .onEnd((e) => {
          if (e.translationX > ART_SWIPE_COMMIT) {
            haptics.light();
            previous();
          } else if (e.translationX < -ART_SWIPE_COMMIT) {
            haptics.light();
            next();
          }
          artX.value = withSpring(0, SPRING_BACK);
        })
        .runOnJS(true),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [previous, next, reducedMotion],
  );

  // One style for the whole page. Downward travel dismisses, upward travel
  // opens the queue — the gesture guarantees only one axis is ever non-zero,
  // so a single translateY covers both. Two separate useAnimatedStyles writing
  // `transform` on one view would fight, last writer winning.
  const pageStyle = useAnimatedStyle(() => {
    'worklet';
    const dim = Math.max(height, 1);
    // Linear damping, NOT an asymptotic rubber band: the classic curve
    // approaches `height` but never reaches it, so a committed exit stalled
    // at ~46% of the screen instead of leaving. A straight multiplier keeps
    // the same 0.85 feel while letting the page actually clear the screen.
    const up = Math.max(0, queueY.value) * RUBBER_CONSTANT;
    const progress = Math.min(1, up / (dim * QUEUE_FADE_SPAN));
    return {
      opacity: 1 - progress * 0.35,
      transform: [{ translateY: dismissY.value - up }, { scale: 1 - progress * 0.06 }],
    };
  }, [height]);
  const artStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: artX.value }],
  }));
  const heartStyle = useAnimatedStyle(() => ({
    transform: [{ scale: heartScale.value }],
  }));
  const shufflePopStyle = useAnimatedStyle(() => ({
    transform: [{ scale: shufflePop.value }],
  }));
  const repeatPopStyle = useAnimatedStyle(() => ({
    transform: [{ scale: repeatPop.value }],
  }));
  // Preview, hold and live progress all write the same shared value, so the
  // fill never needs a React frame or a stale-state branch.
  const fillStyle = useAnimatedStyle(() => ({ width: `${progressSV.value * 100}%` }));
  // Playhead thumb — a small disc riding the fill edge so the waveform has a
  // visible position handle, not just a colour change. It springs larger while
  // a finger owns the scrubber to read as a grabbed handle.
  const thumbStyle = useAnimatedStyle(() => ({
    opacity: barWidth > 0 ? 1 : 0,
    transform: [
      { translateX: progressSV.value * barWidth - 6 },
      { scale: thumbScale.value },
    ],
  }));
  // Buffering ring — a soft halo that pulses around the playhead while the
  // stream is still fetching. Fades out to nothing when playback is ready.
  const bufferRingStyle = useAnimatedStyle(() => ({
    opacity: (barWidth > 0 ? 1 : 0) * bufferPulse.value,
    transform: [
      { translateX: progressSV.value * barWidth - 12 },
      { scale: 1 + bufferPulse.value * 0.6 },
    ],
  }));

  const bars = useMemo(() => (trackId ? seededBars(trackId) : []), [trackId]);
  const elapsed = previewTime ?? (seekTarget !== null ? seekTarget : currentTime);
  const showSpinner = phase === 'loading' || (buffering && !playing);

  if (!track) {
    return (
      <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
        <PlayerBackdrop cover={themeMode === 'auto'} active={backdropActive} />
        <View style={styles.header}>
          <PressableScale
            onPress={closePlayer}
            hitSlop={10}
            style={styles.headerButton}
            accessibilityRole="button"
            accessibilityLabel="Close player">
            <SymbolView
              name={{ ios: 'chevron.down', android: 'keyboard_arrow_down', web: 'expand_more' }}
              size={24}
              tintColor={tc.text}
            />
          </PressableScale>
          <View style={styles.headerCenter} pointerEvents="box-none">
            <Text style={styles.headerLabel}>NOW PLAYING</Text>
          </View>
          <View style={styles.headerButton} />
        </View>
        <View style={styles.emptyWrap}>
          <View style={styles.emptyDisc}>
            <LinearGradient
              colors={[tc.glassWeak, tc.fade.white]}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={StyleSheet.absoluteFill}
            />
            <View style={[styles.vinylGroove, styles.emptyGrooveA]} />
            <View style={[styles.vinylGroove, styles.emptyGrooveB]} />
            <View style={[styles.vinylGroove, styles.emptyGrooveC]} />
            <View style={styles.emptyDiscLabel}>
              <SymbolView
                name={{ ios: 'music.note', android: 'music_note', web: 'music_note' }}
                size={28}
                tintColor={tc.onAccent}
              />
            </View>
          </View>
          <Text style={styles.emptyText}>Nothing playing</Text>
          <Text style={styles.emptySubText}>
            Pick a track from Home or Charts and it will land here.
          </Text>
          <Button
            label="Browse Home"
            variant="secondary"
            onPress={() => router.replace('/home')}
            style={styles.emptyButton}
          />
        </View>
      </SafeAreaView>
    );
  }

  return (
    <ArtworkVisibilityProvider>
      <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
        {/* Phase 1 — the standing structure. The silhouette mirrors everything
            the page paints that needs no playback data: the colourwash, the
            grab handle, the header chrome, the artwork frame standing empty
            at its real geometry. Content fades in over it — artwork through
            its own decode transition, titles through the entering staggers
            below — so no frame is ever blank while something loads. The
            expansion overlay carries this same component as the hand-off
            skeleton, which is why card → page reads as one page arriving. */}
        <PlayerShell />
        <PlayerBackdrop
          artwork={track.artwork}
          cover={themeMode === 'auto'}
          active={backdropActive}
        />

      <GestureDetector gesture={closeDownGesture}>
      <Animated.View style={[styles.flex, pageStyle]}>
          {/* Top Dismiss Grab Handle — owns the page's UP strokes on this
              zone and shares the down-close with the page-wide detector
              that wraps everything below. Previously the gesture wrapped
              the whole page AND claimed both directions, so a vertical
              drag anywhere (including a scrub attempt on the waveform)
              dismissed the player or opened the queue. */}
          <GestureDetector gesture={pageGesture}>
            <View
              style={styles.dragHandleZone}
              accessibilityRole="adjustable"
              accessibilityLabel="Player position"
              accessibilityHint="Swipe down to close, swipe up to open the queue">
              <View style={styles.dragHandle} />
            </View>
          </GestureDetector>

          {/* Header. Bare glyphs, no floating bubbles: the artwork is the only
              loud object on screen. */}
          <View style={styles.header}>
            <PressableScale
              onPress={closePlayer}
              hitSlop={10}
              style={styles.headerButton}
              accessibilityRole="button"
              accessibilityLabel="Close player">
              <SymbolView
                name={{ ios: 'chevron.down', android: 'keyboard_arrow_down', web: 'expand_more' }}
                size={26}
                tintColor={tc.text}
              />
            </PressableScale>

            <View style={styles.headerCenter} pointerEvents="box-none">
              {sleepActive ? (
                <PressableScale
                  onPress={() => {
                    haptics.medium();
                    clearSleepTimer();
                  }}
                  hitSlop={10}
                  style={styles.sleepChip}
                  accessibilityRole="button"
                  accessibilityLabel={
                    sleepEndOfTrack
                      ? 'Sleep timer, stops at end of track. Tap to cancel.'
                      : `Sleep timer, ${formatTime(
                          Math.ceil(sleepRemainingMs / 1000),
                        )} remaining. Tap to cancel.`
                  }>
                  <SymbolView
                    name={{ ios: 'moon.fill', android: 'dark_mode', web: 'dark_mode' }}
                    size={12}
                    tintColor={tc.accent}
                  />
                  <Text style={styles.sleepChipText}>
                    {sleepEndOfTrack
                      ? 'SLEEP · TRACK END'
                      : `SLEEP ${formatTime(Math.ceil(sleepRemainingMs / 1000))}`}
                  </Text>
                </PressableScale>
              ) : (
                <View style={styles.nowPlaying}>
                  <View style={styles.liveDot} />
                  <Text style={styles.headerLabel}>NOW PLAYING</Text>
                </View>
              )}
            </View>

            <View style={styles.headerActions}>
              <PressableScale
                onPress={openMoreSheet}
                hitSlop={10}
                style={styles.headerButton}
                accessibilityRole="button"
                accessibilityLabel={`More options for ${track.title}`}
                accessibilityHint="Opens sharing, track details and volume controls">
                <SymbolView
                  name={{ ios: 'ellipsis', android: 'more_horiz', web: 'more_horiz' }}
                  size={22}
                  tintColor={tc.textSecondary}
                />
              </PressableScale>
              <PressableScale
                onPress={() => setSleepSheetVisible(true)}
                hitSlop={10}
                style={styles.headerButton}
                accessibilityRole="button"
                accessibilityLabel={
                  sleepActive ? 'Change or cancel sleep timer' : 'Set sleep timer'
                }>
                <SymbolView
                  name={
                    sleepActive
                      ? { ios: 'moon.fill', android: 'dark_mode', web: 'dark_mode' }
                      : { ios: 'moon', android: 'dark_mode', web: 'dark_mode' }
                  }
                  size={20}
                  tintColor={sleepActive ? tc.accent : tc.textSecondary}
                />
              </PressableScale>
            </View>
          </View>

          {/* Scrollable body. The old fixed column clipped the transport and
              queue bar on short screens and at large text sizes. */}
          <GestureDetector gesture={scrollGesture}>
          <ScrollView
            style={styles.flex}
            contentContainerStyle={styles.scrollContent}
            showsVerticalScrollIndicator={false}
            bounces={false}
            // Mode boxes: the page itself never scrolls while the lyrics or
            // queue panel is up (the box is capped to its slot), so the inner
            // list owns vertical drags instead of fighting the page
            // ScrollView for the gesture.
            scrollEnabled={!lyricsOpen && !queueOpen}>

          {/* Artwork + metadata — or, in lyrics/queue mode, the panel box.
              The box fills the same slot edge-to-edge (matching the deck
              card's radius and glass surface below it), so the transport does
              not move and the page keeps its default background. The lyrics
              panel mounts inside it, keyed by track so a song change remounts
              it: offset, follow mode and measured lines reset. */}
          <View
            style={styles.content}
            onLayout={(event) => {
              const h = event.nativeEvent.layout.height;
              setSlotHeight((prev) => (prev !== null && Math.abs(prev - h) < 2 ? prev : h));
            }}>
            {lyricsOpen ? (
              <Animated.View
                entering={reducedMotion ? undefined : FadeInDown.duration(motion.base)}
                style={[
                  styles.modeBox,
                  {
                    // Hard pixel cap. In the bounded layout flex already
                    // resolves the box to exactly this size; the cap only
                    // kicks in while the page ScrollView would otherwise
                    // measure the inner list unbounded and blow it up.
                    maxHeight: (slotHeight ?? height * 0.5) - spacing.sm * 2,
                  },
                ]}>
                <LyricsPanel key={track ? `${track.source}:${track.id}` : 'none'} />
              </Animated.View>
            ) : queueOpen ? (
              <Animated.View
                entering={reducedMotion ? undefined : FadeInDown.duration(motion.base)}
                style={[
                  styles.modeBox,
                  { maxHeight: (slotHeight ?? height * 0.5) - spacing.sm * 2 },
                ]}>
                <QueuePanel onAtTopChange={setQueueAtTop} />
              </Animated.View>
            ) : (
              <>
            <GestureDetector gesture={artPanGesture}>
              <Animated.View
                entering={
                  reducedMotion ? undefined : ZoomIn.springify().damping(16).mass(0.7)
                }>
                <View style={styles.artStack}>
                <Animated.View
                  style={[styles.artWrap, { width: artworkSize, height: artworkSize }, artStyle]}>
                  <Animated.View style={styles.artFill}>
                    {track.artwork ? (
                      <VisibleArtworkImage
                        uri={track.artwork}
                        style={[styles.art, artIsLetterboxed && styles.artCrop]}
                        contentFit="cover"
                        transition={200}
                        cachePolicy="disk"
                      />
                    ) : (
                      <View style={[styles.art, styles.artFallback]}>
                        <SymbolView
                          name={{ ios: 'music.note', android: 'music_note', web: 'music_note' }}
                          size={56}
                          tintColor={tc.textSecondary}
                        />
                      </View>
                    )}
                  </Animated.View>

                  {/* Diagonal sheen: a single translucent gradient over the
                      top half, the way a printed sleeve catches light. */}
                  <LinearGradient
                    colors={[tc.glass, tc.fade.white]}
                    start={{ x: 0, y: 0 }}
                    end={{ x: 0.7, y: 1 }}
                    style={styles.artSheen}
                    pointerEvents="none"
                  />

                  {/* Frosted Floating Favorite Heart Button */}
                  <PressableScale
                    onPress={() => {
                      haptics.medium();
                      toggleFavorite(track);
                    }}
                    hitSlop={10}
                    scaleTo={0.92}
                    style={[styles.likeButton, favorited && styles.likeButtonFavorited]}
                    accessibilityRole="button"
                    accessibilityLabel={favorited ? 'Remove from favorites' : 'Add to favorites'}
                    accessibilityState={{ checked: favorited }}>
                    <Animated.View style={heartStyle}>
                      <SymbolView
                        name={
                          favorited
                            ? { ios: 'heart.fill', android: 'favorite', web: 'favorite' }
                            : { ios: 'heart', android: 'favorite_border', web: 'favorite_border' }
                        }
                        size={20}
                        tintColor={favorited ? tc.accent : tc.text}
                      />
                    </Animated.View>
                  </PressableScale>
                </Animated.View>
                </View>
              </Animated.View>
            </GestureDetector>

            {/* Track Metadata & YouTube Stats Chip */}
            <Animated.View
              key={track.id}
              entering={
                reducedMotion ? undefined : FadeInDown.delay(80).duration(motion.entrance)
              }
              style={styles.meta}
              accessibilityLiveRegion="polite">
              <Text numberOfLines={2} style={styles.title} accessibilityRole="header">
                {track.title}
              </Text>
              {error ? (
                <View style={styles.playbackError} accessibilityLiveRegion="polite">
                  <View style={styles.playbackErrorHead}>
                    <SymbolView
                      name={{
                        ios: 'exclamationmark.triangle.fill',
                        android: 'warning',
                        web: 'warning',
                      }}
                      size={13}
                      tintColor={tc.danger}
                    />
                    <Text style={styles.playbackErrorTitle}>Playback failed</Text>
                  </View>
                  <Text style={styles.playbackErrorBody}>{error}</Text>
                  <PressableScale
                    onPress={togglePlay}
                    hitSlop={6}
                    style={styles.playbackErrorRetry}
                    accessibilityRole="button"
                    accessibilityLabel="Retry playback">
                    <SymbolView
                      name={{ ios: 'arrow.clockwise', android: 'refresh', web: 'refresh' }}
                      size={13}
                      tintColor={tc.accent}
                    />
                    <Text style={styles.playbackErrorRetryText}>Retry</Text>
                  </PressableScale>
                </View>
              ) : phase === 'loading' ? (
                <Text numberOfLines={1} style={styles.artist}>
                  Loading…
                </Text>
              ) : (
                <PressableScale
                  onPress={() =>
                    router.push({ pathname: '/artist', params: { name: track.artist } })
                  }
                  hitSlop={8}
                  style={styles.artistLink}
                  accessibilityRole="link"
                  accessibilityLabel={`Open artist ${track.artist}`}>
                  <Text numberOfLines={1} style={styles.artist}>
                    {track.artist}
                  </Text>
                </PressableScale>
              )}
              {!error && phase !== 'loading' && (track.album || track.year) && (
                <Text numberOfLines={1} style={styles.album}>
                  {[track.album, track.year].filter(Boolean).join('  ·  ')}
                </Text>
              )}
              {ytStats && (ytStats.likeCount > 0 || ytStats.viewCount > 0) && !error && (
                <View style={styles.statsRow} accessibilityLabel={statsLabel}>
                  <SymbolView
                    name={{ ios: 'waveform', android: 'graphic_eq', web: 'graphic_eq' }}
                    size={12}
                    tintColor={tc.accent}
                  />
                  <Text numberOfLines={1} style={styles.statsText}>
                    {ytStats.likeCount > 0 ? `${formatCount(ytStats.likeCount)} likes` : ''}
                    {ytStats.likeCount > 0 && ytStats.viewCount > 0 ? '  ·  ' : ''}
                    {ytStats.viewCount > 0 ? `${formatCount(ytStats.viewCount)} views` : ''}
                  </Text>
                </View>
              )}
            </Animated.View>
              </>
            )}
          </View>

          {/* Control deck. Anchored to the bottom of the viewport so the
              artwork floats above and the transport never leaves a dead band
              under the actions. Scrolls as one unit on short screens. An
              upward swipe anywhere on the console opens the queue. */}
          <GestureDetector gesture={queueSwipeGesture}>
          <View style={styles.deck}>
          <LinearGradient
            colors={[tc.fade.accent, withAlpha(tc.accent, 0.55), tc.fade.accent]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 0 }}
            style={styles.deckSeam}
            pointerEvents="none"
          />
          {/* Waveform scrubber — tap or drag to seek. Vertical drags here fail out of
              the scrub gesture (failOffsetY) and fall through to the page
              gesture, so a swipe up from the waveform opens the queue too. */}
          <View style={styles.waveArea}>
            <GestureDetector gesture={scrubGesture}>
              <View
                style={styles.waveHit}
                onLayout={(e) => setBarWidth(e.nativeEvent.layout.width)}
                accessibilityRole="adjustable"
                accessibilityLabel="Playback position"
                accessibilityHint="Tap or drag to skip to a point in the song"
                accessibilityValue={{
                  min: 0,
                  max: Math.round(duration),
                  now: Math.round(elapsed),
                  text: `${formatTime(Math.max(elapsed, 0))} of ${formatTime(duration)}`,
                }}
                // An adjustable control without these forces VoiceOver users to
                // "swipe up/down" — which on iOS maps to a 1-unit change on a
                // 0–200 scale. Explicit ±10 s actions are the only usable path.
                accessibilityActions={[
                  { name: 'increment', label: 'Forward 10 seconds' },
                  { name: 'decrement', label: 'Back 10 seconds' },
                ]}
                onAccessibilityAction={(event) => {
                  const step = 10;
                  const action = event.nativeEvent.actionName;
                  if (action === 'increment') {
                    seek(Math.max(0, Math.min(duration, elapsed + step)));
                  } else if (action === 'decrement') {
                    seek(Math.max(0, Math.min(duration, elapsed - step)));
                  }
                }}>
                <WaveBars bars={bars} />
                <Animated.View style={[styles.waveFillLayer, fillStyle]} pointerEvents="none">
                  <WaveBars bars={bars} fill width={barWidth} />
                </Animated.View>
                <Animated.View style={[styles.waveThumbRing, bufferRingStyle]} pointerEvents="none" />
                <Animated.View style={[styles.waveThumb, thumbStyle]} pointerEvents="none" />
              </View>
            </GestureDetector>
            <View style={styles.timeRow}>
              <Text style={styles.time}>{formatTime(Math.max(elapsed, 0))}</Text>
              <Text style={styles.time}>{formatTime(duration)}</Text>
            </View>
          </View>

          {/* Transport — the five standard controls, one visual tier each:
              quiet toggles, solid skip, filled play. ±10s stays available as
              the scrubber's accessibility actions; keeping those on-screen
              as well forced seven targets into one row and none of them could
              hold a comfortable size on a narrow phone. */}
          <Animated.View
            entering={
              reducedMotion ? undefined : FadeInDown.delay(140).duration(motion.entrance)
            }
            style={styles.controls}>
            <PressableScale
              onPress={() => {
                haptics.select();
                toggleShuffle();
              }}
              haptic={false}
              hitSlop={10}
              style={[styles.controlGhost, shuffle && styles.controlGhostActive]}
              accessibilityRole="button"
              accessibilityLabel={shuffle ? 'Shuffle on' : 'Shuffle off'}
              accessibilityHint="Double tap to toggle shuffle">
              <Animated.View style={shufflePopStyle}>
                <SymbolView
                  name={{ ios: 'shuffle', android: 'shuffle', web: 'shuffle' }}
                  size={icon.md}
                  tintColor={shuffle ? tc.accent : tc.textSecondary}
                />
              </Animated.View>
            </PressableScale>

            <PressableScale
              onPress={() => {
                haptics.light();
                previous();
              }}
              haptic={false}
              hitSlop={10}
              style={styles.controlSide}
              accessibilityRole="button"
              accessibilityLabel="Previous song">
              <SymbolView
                name={{ ios: 'backward.fill', android: 'skip_previous', web: 'skip_previous' }}
                size={icon.xl}
                tintColor={tc.text}
              />
            </PressableScale>

            <View style={styles.playHalo}>
              <PressableScale
                onPress={() => {
                  haptics.medium();
                  togglePlay();
                }}
                haptic={false}
                style={styles.playButton}
                accessibilityRole="button"
                accessibilityLabel={playing ? 'Pause' : error ? 'Retry' : 'Play'}>
                {showSpinner ? (
                  <ActivityIndicator size="large" color={tc.onAccent} />
                ) : (
                  <Animated.View
                    key={error ? 'retry' : playing ? 'pause' : 'play'}
                    entering={
                      reducedMotion ? undefined : ZoomIn.springify().damping(14).mass(0.6)
                    }>
                    <SymbolView
                      name={
                        error
                          ? { ios: 'arrow.clockwise', android: 'replay', web: 'replay' }
                          : playing
                            ? { ios: 'pause.fill', android: 'pause', web: 'pause' }
                            : { ios: 'play.fill', android: 'play_arrow', web: 'play_arrow' }
                      }
                      size={icon.xl}
                      tintColor={tc.onAccent}
                    />
                  </Animated.View>
                )}
              </PressableScale>
            </View>

            <PressableScale
              onPress={() => {
                haptics.light();
                next();
              }}
              haptic={false}
              hitSlop={10}
              style={styles.controlSide}
              accessibilityRole="button"
              accessibilityLabel="Next song">
              <SymbolView
                name={{ ios: 'forward.fill', android: 'skip_next', web: 'skip_next' }}
                size={icon.xl}
                tintColor={tc.text}
              />
            </PressableScale>

            <PressableScale
              onPress={() => {
                haptics.select();
                cycleRepeat();
              }}
              haptic={false}
              hitSlop={10}
              style={[styles.controlGhost, repeat !== 'off' && styles.controlGhostActive]}
              accessibilityRole="button"
              accessibilityLabel={
                repeat === 'off' ? 'Repeat off' : repeat === 'all' ? 'Repeat all' : 'Repeat one'
              }
              accessibilityHint="Double tap to cycle repeat mode">
              <Animated.View style={repeatPopStyle}>
                <SymbolView
                  name={
                    repeat === 'one'
                      ? { ios: 'repeat.1', android: 'repeat_one', web: 'repeat_one' }
                      : { ios: 'repeat', android: 'repeat', web: 'repeat' }
                  }
                  size={icon.md}
                  tintColor={repeat === 'off' ? tc.textSecondary : tc.accent}
                />
              </Animated.View>
            </PressableScale>
          </Animated.View>

          {/* Floating action pill — the old glass bar, kept because it groups
              the three secondary actions into one tactile object instead of
              another full-width row competing with the transport. */}
          <Animated.View
            entering={reducedMotion ? undefined : FadeInDown.delay(40).duration(motion.entrance)}
            style={styles.actionsBar}>
            <DownloadButton track={track} size={36} label="Save" />

            <PressableScale
              onPress={() => {
                haptics.medium();
                setPickerVisible(true);
              }}
              hitSlop={8}
              style={styles.actionPillItem}
              accessibilityRole="button"
              accessibilityLabel={`Add ${track.title} to a playlist`}>
              <SymbolView
                name={{ ios: 'plus.circle', android: 'add_circle', web: 'add_circle' }}
                size={icon.md}
                tintColor={tc.textSecondary}
              />
              <Text style={styles.actionPillText}>Playlist</Text>
            </PressableScale>

            <PressableScale
              onPress={toggleQueue}
              hitSlop={8}
              style={styles.actionPillItem}
              accessibilityRole="button"
              accessibilityLabel={`Queue for ${track.title}`}
              accessibilityState={{ selected: queueOpen }}>
              <SymbolView
                name={{ ios: 'list.bullet', android: 'queue_music', web: 'queue_music' }}
                size={icon.md}
                tintColor={queueOpen ? tc.accent : tc.textSecondary}
              />
              <Text style={[styles.actionPillText, queueOpen && styles.actionPillTextActive]}>
                Queue
              </Text>
            </PressableScale>

            <PressableScale
              onPress={toggleLyrics}
              hitSlop={8}
              style={styles.actionPillItem}
              accessibilityRole="button"
              accessibilityLabel={`Lyrics for ${track.title}`}
              accessibilityState={{ selected: lyricsOpen }}>
              <SymbolView
                name={{ ios: 'text.quote', android: 'lyrics', web: 'lyrics' }}
                size={icon.md}
                tintColor={lyricsOpen ? tc.accent : tc.textSecondary}
              />
              <Text style={[styles.actionPillText, lyricsOpen && styles.actionPillTextActive]}>
                Lyrics
              </Text>
            </PressableScale>
          </Animated.View>
          </View>
          </GestureDetector>

          </ScrollView>
          </GestureDetector>
        </Animated.View>
        </GestureDetector>
      <AnimatedSheet
        visible={moreSheetVisible}
        onClose={() => setMoreSheetVisible(false)}
        maxHeight="85%">
        <View style={styles.moreHead}>
          <SymbolView
            name={{ ios: 'ellipsis', android: 'more_horiz', web: 'more_horiz' }}
            size={icon.md}
            tintColor={tc.accent}
          />
          <Text style={styles.moreTitle} accessibilityRole="header">
            More
          </Text>
        </View>
        <LinearGradient
          colors={pageGradient}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={styles.moreTrack}>
          {track.artwork ? (
            <Image
              source={{ uri: track.artwork }}
              style={styles.moreArt}
              contentFit="cover"
              cachePolicy="disk"
              transition={150}
            />
          ) : (
            <View style={[styles.moreArt, styles.moreArtFallback]}>
              <SymbolView
                name={{ ios: 'music.note', android: 'music_note', web: 'music_note' }}
                size={icon.md}
                tintColor={tc.textSecondary}
              />
            </View>
          )}
          <View style={styles.moreTrackText}>
            <Text numberOfLines={1} style={styles.moreTrackTitle}>
              {track.title}
            </Text>
            <Text numberOfLines={1} style={styles.moreTrackArtist}>
              {track.artist}
            </Text>
          </View>
        </LinearGradient>

        <ScrollView
          // The sheet's numeric/percentage maxHeight is the only cap. Letting
          // this flex-shrink inside it keeps tall detail rows scrollable on
          // short screens without a second, magic 60%-of-window ceiling.
          style={styles.moreScroll}
          contentContainerStyle={styles.moreScrollContent}
          showsVerticalScrollIndicator={false}
          bounces={false}>
          <Text style={styles.moreSectionLabel}>Share &amp; info</Text>
          <View style={styles.moreActions}>
            <PressableScale
              onPress={() => {
                void shareTrack();
              }}
              style={styles.sheetAction}
              accessibilityRole="button"
              accessibilityLabel={`Share ${track.title}`}
              accessibilityHint="Opens the system share sheet">
              <View style={styles.sheetActionIcon}>
                <SymbolView
                  name={{ ios: 'square.and.arrow.up', android: 'share', web: 'share' }}
                  size={icon.md}
                  tintColor={tc.accent}
                />
              </View>
              <Text style={styles.sheetActionLabel}>Share track</Text>
            </PressableScale>

            {trackLink ? (
              <PressableScale
                onPress={() => {
                  void copyTrackLink();
                }}
                style={styles.sheetAction}
                accessibilityRole="button"
                accessibilityLabel={`Copy link to ${track.title}`}
                accessibilityHint="Copies the track link to the clipboard">
                <View style={styles.sheetActionIcon}>
                  <SymbolView
                    name={{ ios: 'link', android: 'link', web: 'link' }}
                    size={icon.md}
                    tintColor={tc.accent}
                  />
                </View>
                <Text style={styles.sheetActionLabel}>Copy link</Text>
              </PressableScale>
            ) : null}

            <PressableScale
              onPress={() => {
                haptics.select();
                setDetailsExpanded((open) => !open);
              }}
              style={styles.sheetAction}
              accessibilityRole="button"
              accessibilityLabel="Track details"
              accessibilityHint={
                detailsExpanded ? 'Collapses track information' : 'Expands track information'
              }
              accessibilityState={{ expanded: detailsExpanded }}>
              <View style={styles.sheetActionIcon}>
                <SymbolView
                  name={{ ios: 'info.circle', android: 'info', web: 'info' }}
                  size={icon.md}
                  tintColor={tc.accent}
                />
              </View>
              <Text style={styles.sheetActionLabel}>Track details</Text>
              <SymbolView
                name={
                  detailsExpanded
                    ? { ios: 'chevron.up', android: 'expand_less', web: 'expand_less' }
                    : { ios: 'chevron.down', android: 'expand_more', web: 'expand_more' }
                }
                size={icon.sm}
                tintColor={tc.textSecondary}
              />
            </PressableScale>

            {detailsExpanded ? (
              <View style={styles.detailsPanel}>
                {trackDetails.map((row, index) => (
                  <View
                    key={row.label}
                    accessible
                    accessibilityLabel={`${row.label}: ${row.value}`}
                    style={[styles.detailRow, index > 0 && styles.detailRowDivider]}>
                    <Text style={styles.detailLabel}>{row.label}</Text>
                    <Text numberOfLines={3} style={styles.detailValue}>
                      {row.value}
                    </Text>
                  </View>
                ))}
              </View>
            ) : null}
          </View>

          <Text style={styles.moreSectionLabel}>Playback</Text>
          <View style={styles.moreActions}>
            <PressableScale
              onPress={() => {
                haptics.select();
                setSpeedSheetVisible(true);
              }}
              style={styles.sheetAction}
              accessibilityRole="button"
              accessibilityLabel={`Playback speed, ${describePlaybackRate(playbackRate)}`}
              accessibilityHint="Opens playback speed options">
              <View style={styles.sheetActionIcon}>
                <SymbolView
                  name={{ ios: 'speedometer', android: 'speed', web: 'speed' }}
                  size={icon.md}
                  tintColor={tc.accent}
                />
              </View>
              <Text style={styles.sheetActionLabel}>Playback speed</Text>
              <Text style={styles.sheetActionValue}>{formatPlaybackRate(playbackRate)}</Text>
            </PressableScale>
          </View>

          <View style={styles.volumePanel}>
            <View style={styles.volumeHead}>
              <PressableScale
                onPress={toggleMute}
                hitSlop={4}
                style={styles.volumeStep}
                accessibilityRole="button"
                accessibilityLabel={volume > 0 ? 'Mute' : 'Unmute'}
                accessibilityHint={
                  volume > 0 ? 'Mutes playback' : 'Restores the previous volume'
                }>
                <SymbolView
                  name={
                    volume > 0
                      ? { ios: 'speaker.wave.2.fill', android: 'volume_up', web: 'volume_up' }
                      : { ios: 'speaker.slash.fill', android: 'volume_off', web: 'volume_off' }
                  }
                  size={icon.md}
                  tintColor={volume > 0 ? tc.text : tc.textSecondary}
                />
              </PressableScale>
              <View style={styles.volumeText}>
                <Text style={styles.volumeLabel}>Volume</Text>
                <Text style={styles.volumeValue}>
                  {volume > 0 ? `${Math.round(volume * 100)}%` : 'Muted'}
                </Text>
              </View>
              <PressableScale
                onPress={() => adjustVolume(-0.1)}
                disabled={volume <= 0}
                hitSlop={4}
                style={[styles.volumeStep, volume <= 0 && styles.volumeStepDisabled]}
                accessibilityRole="button"
                accessibilityLabel="Volume down by 10 percent">
                <Text style={styles.volumeStepText}>−</Text>
              </PressableScale>
              <PressableScale
                onPress={() => adjustVolume(0.1)}
                disabled={volume >= 1}
                hitSlop={4}
                style={[styles.volumeStep, volume >= 1 && styles.volumeStepDisabled]}
                accessibilityRole="button"
                accessibilityLabel="Volume up by 10 percent">
                <Text style={styles.volumeStepText}>+</Text>
              </PressableScale>
            </View>
            <View
              style={styles.volumeMeter}
              accessible
              accessibilityRole="progressbar"
              accessibilityLabel="Volume level"
              accessibilityValue={{ min: 0, max: 100, now: Math.round(volume * 100) }}>
              <View style={[styles.volumeMeterFill, { width: `${volume * 100}%` }]} />
            </View>
          </View>
        </ScrollView>
      </AnimatedSheet>
      <SleepTimerSheet visible={sleepSheetVisible} onClose={() => setSleepSheetVisible(false)} />
      <PlaybackSpeedSheet
        visible={speedSheetVisible}
        rate={playbackRate}
        onSelect={setPlaybackRate}
        onClose={() => setSpeedSheetVisible(false)}
      />
      <PlaylistPickerSheet
        track={track}
        visible={pickerVisible}
        onClose={() => setPickerVisible(false)}
      />
      </SafeAreaView>
    </ArtworkVisibilityProvider>
  );
}

const stylesFactory = (c: ThemeColors) => StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: c.bg,
  },
  flex: {
    flex: 1,
  },
  dragHandleZone: {
    alignItems: 'center',
    paddingTop: spacing.sm,
    paddingBottom: spacing.xs,
  },
  dragHandle: {
    width: 36,
    height: 5,
    borderRadius: 2.5,
    backgroundColor: c.surface2,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    minHeight: 46,
    position: 'relative',
  },
  headerButton: {
    width: control.md,
    height: control.md,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.pill,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  headerCenter: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    pointerEvents: 'box-none',
  },
  nowPlaying: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  liveDot: {
    width: 5,
    height: 5,
    borderRadius: radius.dot,
    backgroundColor: c.accent,
  },
  headerLabel: {
    ...type.overline,
    color: c.textSecondary,
    letterSpacing: 1.8,
  },
  sleepChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    height: 28,
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    backgroundColor: c.accentSoft,
    borderWidth: 1,
    borderColor: c.accent,
  },
  sleepChipText: {
    ...type.micro,
    color: c.accent,
    letterSpacing: 1,
    fontVariant: ['tabular-nums'],
  },
  content: {
    flexGrow: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    gap: spacing.md,
  },
  // Mode-box container, shared by the lyrics and queue panels. Same surface
  // and radius as the deck card below, so the two read as one console: a glass
  // box with a hairline border that fills the slot the artwork left.
  modeBox: {
    flex: 1,
    alignSelf: 'stretch',
    borderRadius: radius.xl,
    backgroundColor: c.glass,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
    marginBottom: spacing.sm,
    overflow: 'hidden',
  },
  scrollContent: {
    flexGrow: 1,
    paddingBottom: 0,
  },
  deck: {
    // Pushed to the floor of the viewport by the hero above it, so the
    // transport reads as a console instead of a column with dead air under it.
    paddingTop: spacing.xl,
    paddingBottom: spacing.lg,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    borderTopWidth: 1,
    borderColor: c.hairlineSoft,
    backgroundColor: c.glass,
  },
  deckSeam: {
    position: 'absolute',
    top: 0,
    left: spacing.xl,
    right: spacing.xl,
    height: 1.5,
    borderTopLeftRadius: radius.pill,
    borderTopRightRadius: radius.pill,
  },
  artStack: {
    alignItems: 'center',
    justifyContent: 'center',
    ...shadow.art,
  },
  vinylGroove: {
    position: 'absolute',
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: c.glassWeak,
  },
  artWrap: {
    borderRadius: radius.lg,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: c.hairlineSoft,
  },
  artSheen: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    height: '42%',
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
  },
  artFill: {
    width: '100%',
    height: '100%',
  },
  art: {
    width: '100%',
    height: '100%',
    backgroundColor: c.surface1,
  },
  /** Trims the 12.5% black bars baked into YouTube's 4:3 thumbnails. */
  artCrop: {
    transform: [{ scale: 1.35 }],
  },
  artFallback: {
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: c.hairline,
  },
  likeButton: {
    position: 'absolute',
    right: spacing.md,
    bottom: spacing.md,
    width: control.md,
    height: control.md,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: overlay.sheet,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
  },
  likeButtonFavorited: {
    borderColor: c.accent,
    backgroundColor: c.onAccent,
  },
  meta: {
    alignItems: 'center',
    alignSelf: 'center',
    gap: spacing.xs,
    maxWidth: '100%',
    paddingHorizontal: spacing.md,
  },
  title: {
    ...type.displayLg,
    color: c.text,
    textAlign: 'center',
    textShadowColor: c.scrim,
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 10,
  },
  artist: {
    ...type.body,
    color: c.textSecondary,
    textAlign: 'center',
    textShadowColor: c.scrim,
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 5,
  },
  artistLink: {
    alignSelf: 'center',
    maxWidth: '100%',
  },
  album: {
    ...type.bodySm,
    color: c.textSecondary,
    textAlign: 'center',
  },
  statsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    marginTop: spacing.xs,
    paddingHorizontal: spacing.md,
    paddingVertical: 5,
    borderRadius: radius.pill,
    backgroundColor: c.glass,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
  },
  statsText: {
    ...type.micro,
    color: c.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  playbackError: {
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.md,
    backgroundColor: c.dangerSoft,
    borderWidth: 1,
    borderColor: c.dangerBorder,
    maxWidth: 320,
  },
  playbackErrorHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  playbackErrorTitle: {
    ...type.bodySemiBold,
    color: c.danger,
  },
  playbackErrorBody: {
    ...type.bodySm,
    color: c.text,
    textAlign: 'center',
  },
  playbackErrorRetry: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 32,
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    backgroundColor: c.accentFaint,
    borderWidth: 1,
    borderColor: c.accentLine,
  },
  playbackErrorRetryText: {
    ...type.label,
    color: c.accent,
  },
  waveArea: {
    width: '100%',
    paddingHorizontal: spacing.lg,
    // Lifts the waveform (and its time labels) clear of the transport row,
    // which itself keeps its 8px top margin.
    marginBottom: spacing.lg,
  },
  waveHit: {
    height: 40,
    justifyContent: 'center',
  },
  waveRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 1.5,
    height: '100%',
  },
  waveBar: {
    flex: 1,
    borderRadius: 2,
    backgroundColor: c.hairlineSoft,
  },
  waveBarFill: {
    backgroundColor: c.accent,
  },
  // Clipped to the animated width — the inner row is pinned to the measured
  // wave width so its bars align with the base layer underneath.
  waveFillLayer: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    overflow: 'hidden',
  },
  waveThumb: {
    position: 'absolute',
    top: 14,
    left: 0,
    width: 12,
    height: 12,
    borderRadius: radius.pill,
    backgroundColor: c.accent,
    borderWidth: 2,
    borderColor: c.bg,
  },
  // Buffering halo around the playhead. Sized so it stays concentric with the
  // 12px thumb (both offset so their centres land on the progress position).
  waveThumbRing: {
    position: 'absolute',
    top: 8,
    left: 0,
    width: 24,
    height: 24,
    borderRadius: radius.pill,
    borderWidth: 2,
    borderColor: c.accent,
    backgroundColor: c.accentFaint,
  },
  timeRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 2,
    paddingHorizontal: spacing.lg,
  },
  time: {
    ...type.micro,
    color: c.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  controls: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    width: '100%',
    paddingHorizontal: spacing.lg,
    marginTop: spacing.md,
    marginBottom: spacing.sm,
  },
  controlGhost: {
    width: control.md,
    height: control.md,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.pill,
  },
  controlGhostActive: {
    backgroundColor: c.accentSoft,
  },
  controlSide: {
    width: control.md,
    height: control.touch,
    alignItems: 'center',
    justifyContent: 'center',
  },
  playHalo: {
    padding: 5,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: c.accentBorder,
    backgroundColor: c.accentFaint,
  },
  playButton: {
    width: control.xl,
    height: control.xl,
    borderRadius: radius.pill,
    backgroundColor: c.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionsBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    rowGap: spacing.xs,
    columnGap: spacing.xs,
    marginTop: spacing.sm,
    marginHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    borderRadius: radius.lg,
    backgroundColor: c.glassWeak,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
  },
  actionPillItem: {
    minHeight: control.touch,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.sm,
  },
  actionPillText: {
    ...type.label,
    color: c.textSecondary,
  },
  actionPillTextActive: {
    color: c.accent,
  },
  moreSectionLabel: {
    ...type.label,
    color: c.textSecondary,
    textTransform: 'uppercase',
    marginTop: spacing.xs,
    paddingHorizontal: spacing.xs,
  },
  moreHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  moreTitle: {
    ...type.heading,
    color: c.text,
    flex: 1,
  },
  moreTrack: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.sm,
    borderRadius: radius.md2,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
  },
  moreArt: {
    width: 44,
    height: 44,
    borderRadius: radius.sm,
    backgroundColor: c.surface3,
  },
  moreArtFallback: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  moreTrackText: {
    flex: 1,
    minWidth: 0,
    gap: 1,
  },
  moreTrackTitle: {
    ...type.bodySemiBold,
    color: c.text,
  },
  moreTrackArtist: {
    ...type.bodySm,
    color: c.textSecondary,
  },
  moreScroll: {
    flexGrow: 0,
    flexShrink: 1,
  },
  moreScrollContent: {
    gap: spacing.sm,
    paddingBottom: spacing.xs,
  },
  moreActions: {
    gap: spacing.sm,
  },
  sheetAction: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: control.touch,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md2,
    backgroundColor: c.surface1,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
  },
  sheetActionIcon: {
    width: 32,
    height: 32,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.accentFaint,
    borderWidth: 1,
    borderColor: c.accentLine,
  },
  sheetActionLabel: {
    ...type.bodyMedium,
    color: c.text,
    flex: 1,
  },
  sheetActionValue: {
    ...type.bodyMedium,
    color: c.accent,
    fontVariant: ['tabular-nums'],
  },
  detailsPanel: {
    borderRadius: radius.md2,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
    backgroundColor: c.surface1,
    paddingHorizontal: spacing.md,
  },
  detailRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: spacing.lg,
    paddingVertical: spacing.sm,
  },
  detailRowDivider: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: c.hairlineSoft,
  },
  detailLabel: {
    ...type.bodySm,
    color: c.textSecondary,
    minWidth: 68,
  },
  detailValue: {
    ...type.bodyMedium,
    color: c.text,
    flex: 1,
    textAlign: 'right',
  },
  volumePanel: {
    padding: spacing.md,
    borderRadius: radius.md2,
    backgroundColor: c.surface1,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
    gap: spacing.sm,
  },
  volumeHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  volumeStep: {
    width: control.md,
    height: control.md,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.pill,
    backgroundColor: c.surface1,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
  },
  volumeStepDisabled: {
    opacity: 0.4,
  },
  volumeStepText: {
    ...type.title,
    color: c.text,
  },
  volumeText: {
    flex: 1,
    minWidth: 0,
  },
  volumeLabel: {
    ...type.bodyMedium,
    color: c.text,
  },
  volumeValue: {
    ...type.bodySm,
    color: c.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  volumeMeter: {
    height: 4,
    borderRadius: radius.progress,
    backgroundColor: c.hairlineSoft,
    overflow: 'hidden',
  },
  volumeMeterFill: {
    height: '100%',
    borderRadius: radius.progress,
    backgroundColor: c.accent,
  },
  emptyWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.xl,
    paddingBottom: spacing.xxl,
  },
  emptyDisc: {
    width: 176,
    height: 176,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.bg,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
    overflow: 'hidden',
    marginBottom: spacing.lg,
    ...shadow.art,
  },
  emptyGrooveA: { top: '14%', left: '14%', right: '14%', bottom: '14%' },
  emptyGrooveB: { top: '26%', left: '26%', right: '26%', bottom: '26%' },
  emptyGrooveC: { top: '38%', left: '38%', right: '38%', bottom: '38%' },
  emptyDiscLabel: {
    width: 64,
    height: 64,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.accent,
  },
  emptyText: {
    ...type.displayLg,
    color: c.text,
    textAlign: 'center',
  },
  emptySubText: {
    ...type.body,
    color: c.textSecondary,
    textAlign: 'center',
    maxWidth: 300,
  },
  emptyButton: {
    marginTop: spacing.lg,
    minWidth: 180,
  },
});


export function ErrorBoundary({ error, retry }: { error: Error; retry: () => void }) {
  return <RouteErrorFallback error={error} retry={retry} screen="player" />;
}
