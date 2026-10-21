import { LinearGradient } from 'expo-linear-gradient';
import { router, useFocusEffect, useIsFocused } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  Easing,
  FadeInDown,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
  ZoomIn,
} from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';

import { formatTime } from '@/api/jiosaavn';
import { getYouTubeStats, type YouTubeStats } from '@/api/youtube';
import { ArtworkVisibilityProvider, VisibleArtworkImage } from '@/components/artwork-visibility';
import { DownloadButton } from '@/components/download-button';
import { SleepTimerSheet } from '@/components/home/sleep-timer-sheet';
import { PlaylistPickerSheet } from '@/components/playlist-picker-sheet';
import { PressableScale } from '@/components/pressable-scale';
import { colors, fonts, motion, radius, spacing, springs, type } from '@/constants/tokens';
import { useClearImagesOnBlur } from '@/hooks/use-clear-images-on-blur';
import { useFavorites } from '@/state/favorites';
import { usePlayer } from '@/state/player';
import { formatCount } from '@/utils/format-count';
import { haptics } from '@/utils/haptics';

/**
 * Full-bleed player:
 *
 * - Background is the track artwork itself, blurred and scaled past its
 *   edges, washed with brand-only scrims. No artwork-color extraction. It
 *   renders at a third of screen size and scales back up, so the decoded
 *   bitmap stays thumbnail-sized on every track change.
 * - Scrubber is a 40-bar waveform (seeded per track, same family as the mini
 *   player) with the same optimistic seek-hold as the mini player. The bar
 *   row is memoized so the 1s playback tick doesn't reconcile it.
 * - The whole page slides down to dismiss and up to open the queue; a pair of
 *   committed flags keeps the gesture's finalize from springing the page back
 *   over a transition it already committed to.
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
/** Spring that flies the page off the top once the queue is committed. */
const QUEUE_EXIT_SPRING = { damping: 26, stiffness: 420, mass: 0.6 } as const;

const DEFAULT_GRADIENT: Gradient = [colors.ambientViolet, colors.ambientFade, colors.bg];
const BOTTOM_SCRIM: [string, string] = ['rgba(5, 8, 18, 0)', colors.scrim];
const ART_SWIPE_COMMIT = 64;
const ART_SWIPE_FOLLOW = 0.35;
const SPRING_BACK = { mass: 0.8, damping: 18, stiffness: 220 } as const;
const DISMISS_COMMIT = 80;
const WAVE_BARS = 40;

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

export default function PlayerScreen() {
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
    order,
    upNextIndex,
    sleepUntil,
    sleepEndOfTrack,
    clearSleepTimer,
  } = usePlayer();
  // Songs after the current one — the badge counts these, not the whole order.
  const upcomingCount = Math.max(0, order.length - upNextIndex - 1);
  useClearImagesOnBlur();
  const { isFavorite, toggleFavorite } = useFavorites();
  const { width, height } = useWindowDimensions();
  const [barWidth, setBarWidth] = useState(0);
  const [scrubFrac, setScrubFrac] = useState<number | null>(null);
  // Committed seek target (seconds) held after release until the native
  // position converges on it. While set, the fill and time label keep showing
  // the target instead of snapping back to the stale pre-seek position.
  const [seekTarget, setSeekTarget] = useState<number | null>(null);
  // Dismiss committed (page is sliding away to close): the pan's onFinalize
  // must not spring the page back over a close it already committed to.
  // Queue committed (page is flying off the top to open the queue): same
  // reason — the finalize must not undo a transition already under way.
  // Seek committed (finger lifted after a real seek): the scrub pan's
  // onFinalize fires after onEnd too, and must not wipe the hold — only an
  // uncommitted (cancelled/failed) touch clears its preview.
  // Shared values, not refs: these flags are read inside gesture callbacks
  // created during render, where the refs lint forbids .current access.
  const dismissCommittedSV = useSharedValue(false);
  const queueCommittedSV = useSharedValue(false);
  const scrubCommittedSV = useSharedValue(false);
  const [sleepNow, setSleepNow] = useState(() => Date.now());
  const [sleepSheetVisible, setSleepSheetVisible] = useState(false);
  const [pickerVisible, setPickerVisible] = useState(false);

  const closePlayer = useCallback(() => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/home');
    }
  }, []);

  // The queue has two open paths (the bar's tap, and the page gesture's
  // swipe-up onEnd), and a short swipe or fast double-tap can fire both —
  // stacking duplicate /queue modals. The flag collapses them into one push
  // per visit; regaining focus re-arms it for the next open.
  const queueNavRef = useRef(false);
  // Raw upward travel from the page gesture — kept linear so the commit maths
  // in onEnd can compare it against QUEUE_COMMIT, and rubber-banded on read.
  const queueY = useSharedValue(0);
  const dismissY = useSharedValue(0);
  const openQueuePage = useCallback(() => {
    if (queueNavRef.current) return;
    queueNavRef.current = true;
    haptics.medium();
    router.push('/queue');
  }, []);
  useFocusEffect(
    useCallback(() => {
      queueNavRef.current = false;
    }, []),
  );

  const isFocused = useIsFocused();

  const [statsById, setStatsById] = useState<Record<string, YouTubeStats>>({});
  const artX = useSharedValue(0);
  const heartScale = useSharedValue(1);

  const progressSV = useSharedValue(0);
  const scrubSV = useSharedValue(0);
  const shufflePop = useSharedValue(1);
  const repeatPop = useSharedValue(1);
  const reducedMotion = useReducedMotion();

  // Fixed-column layout (no ScrollView): width-bound artwork that also takes
  // a share of viewport height so the transport keeps its place.
  const artworkSize = Math.min(width - 48, 300, Math.max(180, height * 0.3));
  const favorited = track ? isFavorite(track.id) : false;

  // YouTube likes/views
  const ytVideoId = track?.source === 'youtube' ? track.videoId : null;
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

  // Smooth progress animation. While scrubbing (finger down, no target yet)
  // or while a committed seek is still landing, live ticks stay out of the
  // way. The pending target hands back to live progress the first tick the
  // native position converges on it — never before, so the fill can't snap
  // back. A failed (error) seek releases the hold immediately.
  // Close enough counts: provider ticks are ~1s apart and the native seek
  // lands between them.
  const SEEK_LANDED_TOLERANCE = 1.5;
  useEffect(() => {
    if (scrubFrac === null) {
      const frac = duration > 0 ? Math.min(currentTime / duration, 1) : 0;
      progressSV.value = withTiming(frac, { duration: 320, easing: Easing.linear });
      return;
    }
    // Deferred a task (repo precedent for effect-driven state): the compiler
    // lint forbids synchronous setState here, and a task-later clear is
    // invisible — convergence already happened by the time this runs.
    // Finger-down scrubbing (no target yet) never releases — only a landed
    // seek or a failed one does.
    const landed = seekTarget !== null && Math.abs(currentTime - seekTarget) < SEEK_LANDED_TOLERANCE;
    if (error !== null || landed) {
      const timer = setTimeout(() => {
        setSeekTarget(null);
        setScrubFrac(null);
      }, 0);
      return () => clearTimeout(timer);
    }
    // progressSV is a stable shared value — intentionally not a dependency.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentTime, duration, scrubFrac, seekTarget, error]);

  // A new song must never inherit the previous song's seek hold. Deferred
  // (repo precedent for effect-driven state) to avoid synchronous setState
  // in the effect body.
  const trackId = track?.id;
  useEffect(() => {
    const timer = setTimeout(() => {
      setSeekTarget(null);
      setScrubFrac(null);
    }, 0);
    return () => clearTimeout(timer);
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

  const skipBy = (deltaSeconds: number) => {
    const total = duration || 0;
    const base = seekTarget ?? currentTime;
    const target =
      total > 0
        ? Math.min(Math.max(base + deltaSeconds, 0), total)
        : Math.max(base + deltaSeconds, 0);
    haptics.light();
    // Optimistic hold: the native tick is up to 1s stale, so show the target
    // immediately instead of sitting on the old time and then sliding.
    if (total > 0) {
      const frac = Math.min(Math.max(target / total, 0), 1);
      scrubSV.value = frac;
      // eslint-disable-next-line react-hooks/immutability
      progressSV.value = frac;
      setScrubFrac(frac);
      setSeekTarget(target);
    }
    seek(target);
  };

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
  //   up   → drag the player off the top to open the queue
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
   * Compiler lint cannot tell a shared value from a React prop; the refs rule
   * cannot see that openQueuePage/closePlayer touch queueNavRef only when the
   * gesture actually fires. Same pattern the other gestures here use.
   */
  const pageGesture = useMemo(
    () =>
      Gesture.Pan()
        .activeOffsetY([-12, 12])
        .failOffsetX([-16, 16])
        .onUpdate((e) => {
          'worklet';
          if (dismissCommittedSV.value || queueCommittedSV.value) return;
          // Mirror the original dismiss line exactly and add an upward twin.
          // Each axis is clamped to its own sign, so they can never both be
          // non-zero and one pan can never drive both.
          dismissY.value = Math.max(0, e.translationY);
          queueY.value = Math.max(0, -e.translationY);
        })
        // openQueuePage/closePlayer reach a ref (queueNavRef) and the router,
        // but only ever when the gesture actually fires — the lint can't see
        // past the worklet boundary that these are not render.
        // eslint-disable-next-line react-hooks/refs
        .onEnd((e) => {
          'worklet';
          if (dismissCommittedSV.value || queueCommittedSV.value) return;
          const up = -e.translationY;
          if (up > 0 && (up > QUEUE_COMMIT || e.velocityY < QUEUE_FLICK_VELOCITY)) {
            queueCommittedSV.value = true;
            buzzCommit();
            // Travel far enough that the damped offset clears the screen
            // (pageStyle multiplies by RUBBER_CONSTANT).
            queueY.value = withSpring(height / RUBBER_CONSTANT, QUEUE_EXIT_SPRING);
            // Navigate NOW, not on the spring's completion callback — that
            // callback proved unreliable from a runOnJS gesture. Waiting a
            // beat for the exit to play was worse still: it left ~540ms of
            // dead air before the queue appeared. The queue modal covers the
            // exit immediately, and its own staggered rows carry the reveal.
            openQueuePage();
          } else if (e.translationY > DISMISS_COMMIT) {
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
          // A committed transition is already running — a stale finalize must
          // never spring the page back over it.
          if (!dismissCommittedSV.value && !queueCommittedSV.value) {
            queueY.value = withSpring(0, SPRING_BACK);
            dismissY.value = withSpring(0, SPRING_BACK);
          }
        })
        .runOnJS(true),
    // Shared values are stable refs — the gesture never needs rebuilding for
    // them, and `height` is the only changing input (dismiss travel + queue
    // exit distance).
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [closePlayer, openQueuePage, height, buzzOpen, buzzCommit],
  );

  // Re-arm the page gesture every time this screen regains focus. The queue is
  // opened with push(), so the player stays MOUNTED underneath it: without
  // this reset the committed flags stay true and every later swipe is ignored,
  // and the page stays parked off-screen after coming back.
  useEffect(() => {
    if (!isFocused) return;
    queueCommittedSV.value = false;
    dismissCommittedSV.value = false;
    queueY.value = 0;
    dismissY.value = 0;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isFocused]);

  // Waveform scrub: tap or drag to preview, release to commit and HOLD the
  // preview until the native position converges (see the tick effect).
  const scrubGesture = useMemo(() => {
    const fracFromX = (x: number) => (barWidth > 0 ? Math.min(Math.max(x / barWidth, 0), 1) : 0);
    const preview = (frac: number) => {
      scrubCommittedSV.value = false;
      scrubSV.value = frac;
      setSeekTarget(null);
      setScrubFrac(frac);
    };
    const commit = (frac: number) => {
      haptics.select();
      const target = frac * duration;
      seek(target);
      // Land the UI on the release point NOW — don't wait for the 1s tick
      // and don't trust the last onUpdate position.
      scrubSV.value = frac;
      // eslint-disable-next-line react-hooks/immutability
      progressSV.value = frac;
      scrubCommittedSV.value = true;
      setScrubFrac(frac);
      setSeekTarget(target);
    };
    return Gesture.Pan()
      .activeOffsetX([-6, 6])
      .failOffsetY([-12, 12])
      .onBegin((e) => {
        if (duration > 0) preview(fracFromX(e.x));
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
        } else {
          setSeekTarget(null);
          setScrubFrac(null);
        }
      })
      .runOnJS(true);
    // setState fns + shared values are stable — intentionally omitted.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [barWidth, duration, seek]);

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
  // While a preview is showing (finger down OR committed seek still
  // landing), the fill follows it — never the stale live value.
  const fillStyle = useAnimatedStyle(
    () => {
      const frac = scrubFrac !== null ? scrubSV.value : progressSV.value;
      return { width: `${frac * 100}%` };
    },
    [scrubFrac],
  );

  const bars = useMemo(() => (trackId ? seededBars(trackId) : []), [trackId]);
  const elapsed = scrubFrac !== null ? scrubFrac * duration : currentTime;
  const showSpinner = phase === 'loading' || (buffering && !playing);

  if (!track) {
    return (
      <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
        <LinearGradient colors={DEFAULT_GRADIENT} style={StyleSheet.absoluteFill} />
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
              tintColor={colors.text}
            />
          </PressableScale>
          <View style={styles.headerCenter} pointerEvents="box-none">
            <Text style={styles.headerLabel}>NOW PLAYING</Text>
          </View>
          <View style={styles.headerButton} />
        </View>
        <View style={styles.emptyWrap}>
          <View style={styles.emptyIconPill}>
            <SymbolView
              name={{ ios: 'music.note', android: 'music_note', web: 'music_note' }}
              size={36}
              tintColor={colors.accent}
            />
          </View>
          <Text style={styles.emptyText}>Nothing is playing right now.</Text>
          <Text style={styles.emptySubText}>Pick a track from Home or Charts to start listening.</Text>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <ArtworkVisibilityProvider>
      <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
        {/* Full-bleed artwork, blurred and overscaled past the blur's soft
            edges, then washed with brand-only scrims. The image renders at a
            third of screen size (expo-image decodes at view size) and the
            transform scales it back up — ~9× less bitmap to decode, blur and
            keep in memory on every track change. */}
        {track.artwork ? (
          <View style={styles.bgArtHost} pointerEvents="none">
            <VisibleArtworkImage
              uri={track.artwork}
              style={[styles.bgArt, { width: width / 3, height: height / 3 }]}
              contentFit="cover"
              blurRadius={10}
              cachePolicy="disk"
            />
          </View>
        ) : null}
      <LinearGradient colors={DEFAULT_GRADIENT} style={StyleSheet.absoluteFill} />
      <LinearGradient colors={BOTTOM_SCRIM} style={StyleSheet.absoluteFill} />

      <GestureDetector gesture={pageGesture}>
        <Animated.View style={[styles.flex, pageStyle]}>
          {/* Top Dismiss Grab Handle */}
          <View style={styles.dragHandleZone} accessibilityLabel="Drag down to close player">
            <View style={styles.dragHandle} />
          </View>

          {/* Glass Header */}
          <View style={styles.header}>
            <PressableScale
              onPress={closePlayer}
              hitSlop={10}
              style={styles.headerButton}
              accessibilityRole="button"
              accessibilityLabel="Close player">
              <SymbolView
                name={{ ios: 'chevron.down', android: 'keyboard_arrow_down', web: 'expand_more' }}
                size={22}
                tintColor={colors.text}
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
                    tintColor={colors.accent}
                  />
                  <Text style={styles.sleepChipText}>
                    {sleepEndOfTrack
                      ? 'SLEEP · TRACK END'
                      : `SLEEP ${formatTime(Math.ceil(sleepRemainingMs / 1000))}`}
                  </Text>
                </PressableScale>
              ) : (
                <View style={styles.headerBadge}>
                  <Text style={styles.headerLabel}>NOW PLAYING</Text>
                </View>
              )}
            </View>

            <View style={styles.headerRight}>
              <PressableScale
                onPress={sleepActive ? clearSleepTimer : () => setSleepSheetVisible(true)}
                hitSlop={10}
                style={[styles.headerButton, sleepActive && styles.headerButtonActive]}
                accessibilityRole="button"
                accessibilityLabel={sleepActive ? 'Cancel sleep timer' : 'Set sleep timer'}>
                <SymbolView
                  name={
                    sleepActive
                      ? { ios: 'moon.fill', android: 'dark_mode', web: 'dark_mode' }
                      : { ios: 'moon', android: 'dark_mode', web: 'dark_mode' }
                  }
                  size={18}
                  tintColor={sleepActive ? colors.accent : colors.textSecondary}
                />
              </PressableScale>
            </View>
          </View>

          {/* Crisp artwork card + metadata */}
          <View style={styles.content}>
            <GestureDetector gesture={artPanGesture}>
              <Animated.View entering={ZoomIn.springify().damping(16).mass(0.7)}>
                <Animated.View
                  style={[styles.artWrap, { width: artworkSize, height: artworkSize }, artStyle]}>
                  <Animated.View style={styles.artFill}>
                    {track.artwork ? (
                      <VisibleArtworkImage
                        uri={track.artwork}
                        style={styles.art}
                        contentFit="cover"
                        transition={200}
                        cachePolicy="disk"
                      />
                    ) : (
                      <View style={[styles.art, styles.artFallback]}>
                        <SymbolView
                          name={{ ios: 'music.note', android: 'music_note', web: 'music_note' }}
                          size={56}
                          tintColor={colors.textSecondary}
                        />
                      </View>
                    )}
                  </Animated.View>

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
                        tintColor={favorited ? colors.accent : colors.text}
                      />
                    </Animated.View>
                  </PressableScale>
                </Animated.View>
              </Animated.View>
            </GestureDetector>

            {/* Track Metadata & YouTube Stats Chip */}
            <Animated.View
              key={track.id}
              entering={FadeInDown.delay(80).duration(motion.entrance)}
              style={styles.meta}>
              <Text numberOfLines={2} style={styles.title}>
                {track.title}
              </Text>
              <Text numberOfLines={1} style={[styles.artist, error && styles.errorText]}>
                {phase === 'loading' ? 'Loading…' : error ?? track.artist}
              </Text>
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
                    tintColor={colors.accent}
                  />
                  <Text numberOfLines={1} style={styles.statsText}>
                    {ytStats.likeCount > 0 ? `${formatCount(ytStats.likeCount)} likes` : ''}
                    {ytStats.likeCount > 0 && ytStats.viewCount > 0 ? '  ·  ' : ''}
                    {ytStats.viewCount > 0 ? `${formatCount(ytStats.viewCount)} views` : ''}
                  </Text>
                </View>
              )}
            </Animated.View>
          </View>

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
                }}>
                <WaveBars bars={bars} />
                <Animated.View style={[styles.waveFillLayer, fillStyle]} pointerEvents="none">
                  <WaveBars bars={bars} fill width={barWidth} />
                </Animated.View>
              </View>
            </GestureDetector>
            <View style={styles.timeRow}>
              <Text style={styles.time}>{formatTime(Math.max(elapsed, 0))}</Text>
              <Text style={styles.time}>{formatTime(duration)}</Text>
            </View>
          </View>

          {/* Primary Transport Controls */}
          <Animated.View
            entering={FadeInDown.delay(140).duration(motion.entrance)}
            style={styles.controls}>
            {/* Shuffle Toggle */}
            <PressableScale
              onPress={() => {
                haptics.select();
                toggleShuffle();
              }}
              haptic={false}
              hitSlop={12}
              style={[styles.controlButton, shuffle && styles.controlButtonActive]}
              accessibilityRole="button"
              accessibilityLabel={shuffle ? 'Shuffle on' : 'Shuffle off'}
              accessibilityHint="Double tap to toggle shuffle">
              <Animated.View style={shufflePopStyle}>
                <SymbolView
                  name={{ ios: 'shuffle', android: 'shuffle', web: 'shuffle' }}
                  size={20}
                  tintColor={shuffle ? colors.accent : colors.textSecondary}
                />
              </Animated.View>
            </PressableScale>

            {/* Previous */}
            <PressableScale
              onPress={() => {
                haptics.light();
                previous();
              }}
              haptic={false}
              hitSlop={10}
              style={styles.controlButton}
              accessibilityRole="button"
              accessibilityLabel="Previous song">
              <SymbolView
                name={{ ios: 'backward.fill', android: 'skip_previous', web: 'skip_previous' }}
                size={24}
                tintColor={colors.text}
              />
            </PressableScale>

            {/* Central Play/Pause Button */}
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
                <ActivityIndicator size="large" color={colors.accentInk} />
              ) : (
                <Animated.View
                  key={error ? 'retry' : playing ? 'pause' : 'play'}
                  entering={ZoomIn.springify().damping(14).mass(0.6)}>
                  <SymbolView
                    name={
                      error
                        ? { ios: 'arrow.clockwise', android: 'replay', web: 'replay' }
                        : playing
                          ? { ios: 'pause.fill', android: 'pause', web: 'pause' }
                          : { ios: 'play.fill', android: 'play_arrow', web: 'play_arrow' }
                    }
                    size={30}
                    tintColor={colors.accentInk}
                  />
                </Animated.View>
              )}
            </PressableScale>

            {/* Skip Next */}
            <PressableScale
              onPress={() => {
                haptics.light();
                next();
              }}
              haptic={false}
              hitSlop={10}
              style={styles.controlButton}
              accessibilityRole="button"
              accessibilityLabel="Next song">
              <SymbolView
                name={{ ios: 'forward.fill', android: 'skip_next', web: 'skip_next' }}
                size={24}
                tintColor={colors.text}
              />
            </PressableScale>

            {/* Cycle Repeat */}
            <PressableScale
              onPress={() => {
                haptics.select();
                cycleRepeat();
              }}
              haptic={false}
              hitSlop={12}
              style={[styles.controlButton, repeat !== 'off' && styles.controlButtonActive]}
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
                  size={20}
                  tintColor={repeat === 'off' ? colors.textSecondary : colors.accent}
                />
              </Animated.View>
            </PressableScale>
          </Animated.View>

          {/* ±10s ghost pills */}
          <Animated.View
            entering={FadeInDown.delay(180).duration(motion.entrance)}
            style={styles.skipRow}>
            <PressableScale
              onPress={() => skipBy(-10)}
              haptic={false}
              hitSlop={8}
              style={styles.skipButton}
              accessibilityRole="button"
              accessibilityLabel="Back 10 seconds"
              accessibilityHint="Double tap to skip back 10 seconds">
              <SymbolView
                name={{ ios: 'gobackward.10', android: 'replay_10', web: 'replay_10' }}
                size={17}
                tintColor={colors.textSecondary}
              />
            </PressableScale>

            <PressableScale
              onPress={() => skipBy(10)}
              haptic={false}
              hitSlop={8}
              style={styles.skipButton}
              accessibilityRole="button"
              accessibilityLabel="Forward 10 seconds"
              accessibilityHint="Double tap to skip forward 10 seconds">
              <SymbolView
                name={{ ios: 'goforward.10', android: 'forward_10', web: 'forward_10' }}
                size={17}
                tintColor={colors.textSecondary}
              />
            </PressableScale>
          </Animated.View>

          {/* Glass Secondary Action Pill */}
          <Animated.View
            entering={FadeInDown.delay(40).duration(motion.entrance)}
            style={styles.actionsBar}>
            <View style={styles.actionPillItem}>
              <DownloadButton track={track} size={36} />
              <Text style={styles.actionPillText}>Save</Text>
            </View>

            <View style={styles.actionPillDivider} />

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
                size={20}
                tintColor={colors.textSecondary}
              />
              <Text style={styles.actionPillText}>Playlist</Text>
            </PressableScale>

            <View style={styles.actionPillDivider} />

            <PressableScale
              onPress={() => {
                haptics.medium();
                router.push('/lyrics');
              }}
              hitSlop={8}
              style={styles.actionPillItem}
              accessibilityRole="button"
              accessibilityLabel={`Lyrics for ${track.title}`}>
              <SymbolView
                name={{ ios: 'text.quote', android: 'lyrics', web: 'lyrics' }}
                size={20}
                tintColor={colors.textSecondary}
              />
              <Text style={styles.actionPillText}>Lyrics</Text>
            </PressableScale>
          </Animated.View>

          {/* Slim queue doorway — the existing queue page, untouched. Tap the bar,
              or swipe up anywhere else on the page; the page gesture owns
              upward travel and still dismisses on the way down. */}
          <PressableScale
            onPress={openQueuePage}
            haptic={false}
            hitSlop={8}
            style={styles.queueBar}
            accessibilityRole="button"
            accessibilityLabel={
              upcomingCount > 0
                ? `Open queue, ${upcomingCount} ${upcomingCount === 1 ? 'track' : 'tracks'} coming up`
                : 'Open queue'
            }>
            <View style={styles.queueHead}>
              <Text style={styles.queueTitle}>QUEUE</Text>
              {upcomingCount > 0 && (
                <View style={styles.queueCountBadge}>
                  <Text style={styles.queueCount}>{upcomingCount}</Text>
                </View>
              )}
            </View>
            <SymbolView
              name={{ ios: 'chevron.up', android: 'keyboard_arrow_up', web: 'expand_less' }}
              size={14}
              tintColor={colors.textSecondary}
            />
          </PressableScale>
        </Animated.View>
      </GestureDetector>

      <SleepTimerSheet visible={sleepSheetVisible} onClose={() => setSleepSheetVisible(false)} />
      <PlaylistPickerSheet
        track={track}
        visible={pickerVisible}
        onClose={() => setPickerVisible(false)}
      />
      </SafeAreaView>
    </ArtworkVisibilityProvider>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  flex: {
    flex: 1,
  },
  // Center host for the low-res backdrop.
  bgArtHost: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // Sized inline at a third of the screen, then scaled 3× — with the extra
  // 1.2 overscale past the blur's soft edges so no sharp rim ever shows.
  bgArt: {
    transform: [{ scale: 3.6 }],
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
    backgroundColor: colors.surfaceRaised,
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
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.pill,
    backgroundColor: colors.glass,
    borderWidth: 1,
    borderColor: colors.hairlineSoft,
  },
  headerButtonActive: {
    backgroundColor: colors.accentSoft,
    borderColor: colors.accent,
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
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  headerBadge: {
    paddingHorizontal: spacing.md,
    paddingVertical: 5,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(255, 255, 255, 0.04)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.06)',
  },
  headerLabel: {
    ...type.label,
    color: colors.text,
    letterSpacing: 1.6,
  },
  sleepChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    height: 28,
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    backgroundColor: colors.accentSoft,
    borderWidth: 1,
    borderColor: colors.accent,
  },
  sleepChipText: {
    ...type.micro,
    color: colors.accent,
    letterSpacing: 1,
    fontVariant: ['tabular-nums'],
  },
  content: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
    gap: spacing.md,
    minHeight: 0,
  },
  artWrap: {
    borderRadius: radius.lg,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.15)',
  },
  artFill: {
    width: '100%',
    height: '100%',
  },
  art: {
    width: '100%',
    height: '100%',
    backgroundColor: colors.surface,
  },
  artFallback: {
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.hairline,
  },
  likeButton: {
    position: 'absolute',
    right: spacing.md,
    bottom: spacing.md,
    width: 42,
    height: 42,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(12, 14, 28, 0.72)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.18)',
  },
  likeButtonFavorited: {
    borderColor: colors.accent,
    backgroundColor: 'rgba(6, 39, 46, 0.85)',
  },
  meta: {
    alignItems: 'center',
    alignSelf: 'center',
    gap: spacing.xs,
    maxWidth: '100%',
    paddingHorizontal: spacing.md,
  },
  title: {
    ...type.display,
    color: colors.text,
    textAlign: 'center',
  },
  artist: {
    ...type.body,
    color: colors.textSecondary,
    textAlign: 'center',
  },
  album: {
    ...type.bodySm,
    // Dimmed via opacity rather than a new palette role: hairline (#312E81)
    // on bg (#0F0F23) is only ~2.3:1, too low to read as text.
    color: colors.textSecondary,
    opacity: 0.7,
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
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.08)',
  },
  statsText: {
    ...type.micro,
    color: colors.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  errorText: {
    color: colors.danger,
  },
  waveArea: {
    width: '100%',
    paddingHorizontal: spacing.lg,
    // Lifts the waveform (and its time labels) well clear of the transport
    // row, which itself keeps its 8px top margin.
    marginBottom: spacing.xxl,
  },
  waveHit: {
    height: 40,
    justifyContent: 'center',
  },
  waveRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    height: '100%',
  },
  waveBar: {
    flex: 1,
    borderRadius: 2,
    backgroundColor: colors.hairlineSoft,
  },
  waveBarFill: {
    backgroundColor: colors.accent,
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
  timeRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 2,
    paddingHorizontal: spacing.lg,
  },
  time: {
    ...type.micro,
    color: colors.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  controls: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    width: '100%',
    paddingHorizontal: spacing.lg,
    marginTop: spacing.sm,
    // Kept tight: the ±10s pill row below now sits close under the
    // transport (total gap 12 + 4 = 16px).
    marginBottom: spacing.md,
  },
  controlButton: {
    width: 46,
    height: 52,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.pill,
  },
  controlButtonActive: {
    backgroundColor: colors.accentSoft,
  },
  skipRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xl,
    marginTop: spacing.xs,
  },
  skipButton: {
    minWidth: 72,
    height: 38,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'transparent',
    borderWidth: 1,
    borderColor: colors.hairlineSoft,
  },
  playButton: {
    width: 68,
    height: 68,
    borderRadius: 34,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionsBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    // No width here: with marginHorizontal set, width 100% overflowed the
    // screen and clipped the bar's right edge. Stretch fills between margins.
    // Gap above the ±10s pills — this joint had no margin and the two bars touched.
    marginTop: spacing.sm,
    marginHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    borderRadius: radius.lg,
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.08)',
  },
  actionPillItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
  },
  actionPillDivider: {
    width: 1,
    height: 18,
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
  },
  actionPillText: {
    ...type.label,
    color: colors.textSecondary,
  },
  queueBar: {
    width: '100%',
    minHeight: 68,
    // Floor of the stack: lifts the section above (waveform, transport,
    // ±10s pills, action pill) a small step off the queue band, which
    // itself stays pinned to the bottom edge.
    marginTop: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.hairlineSoft,
    backgroundColor: 'rgba(5, 8, 18, 0.35)',
  },
  queueHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  queueTitle: {
    ...type.micro,
    fontFamily: fonts.bodyBold,
    color: colors.textSecondary,
    letterSpacing: 1.4,
  },
  queueCountBadge: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: radius.pill,
    backgroundColor: colors.accentSoft,
    borderWidth: 1,
    borderColor: colors.accentBorder,
  },
  queueCount: {
    ...type.micro,
    color: colors.accent,
    fontVariant: ['tabular-nums'],
  },
  emptyWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.xl,
  },
  emptyIconPill: {
    width: 72,
    height: 72,
    borderRadius: 36,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.accentSoft,
    borderWidth: 1,
    borderColor: colors.accentBorder,
    marginBottom: spacing.sm,
  },
  emptyText: {
    ...type.display,
    color: colors.text,
    textAlign: 'center',
  },
  emptySubText: {
    ...type.body,
    color: colors.textSecondary,
    textAlign: 'center',
  },
});
