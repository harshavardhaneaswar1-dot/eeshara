import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
 * - Background is the track artwork itself, blurred hard and scaled past its
 *   edges, washed with brand-only scrims. No artwork-color extraction.
 * - Scrubber is a 56-bar waveform (seeded per track, same family as the mini
 *   player) with the same optimistic seek-hold as the mini player.
 * - The whole page slides down to dismiss; a committed flag keeps the
 *   gesture's finalize from springing back over a committed close.
 * - Bottom slim QUEUE bar is the doorway to the existing queue page.
 */

type Gradient = [string, string, string];

/** Upward travel (px) on the queue bar that opens the queue page. */
const QUEUE_OPEN_DISTANCE = 48;

const DEFAULT_GRADIENT: Gradient = [colors.ambientViolet, colors.ambientFade, colors.bg];
const BOTTOM_SCRIM: [string, string] = ['rgba(5, 8, 18, 0)', colors.scrim];
const ART_SWIPE_COMMIT = 64;
const ART_SWIPE_FOLLOW = 0.35;
const SPRING_BACK = { mass: 0.8, damping: 18, stiffness: 220 } as const;
const DISMISS_COMMIT = 80;
const WAVE_BARS = 56;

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
  // Seek committed (finger lifted after a real seek): the scrub pan's
  // onFinalize fires after onEnd too, and must not wipe the hold — only an
  // uncommitted (cancelled/failed) touch clears its preview.
  // Shared values, not refs: these flags are read inside gesture callbacks
  // created during render, where the refs lint forbids .current access.
  const dismissCommittedSV = useSharedValue(false);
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

  // Swipe up on the queue bar to open the existing queue page. The gesture is
  // JS-thread (runOnJS(true)), and onEnd fires once per release, so no
  // guard state is needed — no ref is read during render.
  const openQueuePage = useCallback(() => {
    haptics.medium();
    router.push('/queue');
  }, []);
  const queueOpenGesture = useMemo(
    () =>
      Gesture.Pan()
        .activeOffsetY([-12, 12])
        .failOffsetX([-16, 16])
        .onEnd((e) => {
          if (e.translationY < -QUEUE_OPEN_DISTANCE) openQueuePage();
        })
        .runOnJS(true),
    [openQueuePage],
  );

  const [statsById, setStatsById] = useState<Record<string, YouTubeStats>>({});
  const artX = useSharedValue(0);
  const heartScale = useSharedValue(1);
  const dismissY = useSharedValue(0);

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

  // Whole-page vertical gesture: drag down anywhere to dismiss. Upward
  // travel is ignored here (the queue bar owns swipe-up) so the two never
  // fight — the page only ever follows downward movement.
  const pageGesture = useMemo(
    () =>
      Gesture.Pan()
        .activeOffsetY([-12, 12])
        .failOffsetX([-16, 16])
        .onUpdate((e) => {
          if (dismissCommittedSV.value) return;
          dismissY.value = Math.max(0, e.translationY);
        })
        .onEnd((e) => {
          if (e.translationY > DISMISS_COMMIT) {
            dismissCommittedSV.value = true;
            dismissY.value = withSpring(height, { damping: 22, stiffness: 260 });
            haptics.light();
            closePlayer();
          } else {
            dismissY.value = withSpring(0, SPRING_BACK);
          }
        })
        .onFinalize(() => {
          // A committed dismiss is already navigating away — a stale
          // finalize must never spring the page back over it.
          if (!dismissCommittedSV.value) {
            dismissY.value = withSpring(0, SPRING_BACK);
          }
        })
        .runOnJS(true),
    // closePlayer is stable; height is the dismiss travel target.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [closePlayer, height],
  );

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

  const dismissStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: dismissY.value }],
  }));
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
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
      {/* Full-bleed artwork, blurred hard and overscaled past the blur's soft
          edges, then washed with brand-only scrims. */}
      {track.artwork ? (
        <Image
          source={{ uri: track.artwork }}
          style={styles.bgArt}
          contentFit="cover"
          blurRadius={30}
          cachePolicy="memory-disk"
        />
      ) : null}
      <LinearGradient colors={DEFAULT_GRADIENT} style={StyleSheet.absoluteFill} />
      <LinearGradient colors={BOTTOM_SCRIM} style={StyleSheet.absoluteFill} />

      <GestureDetector gesture={pageGesture}>
        <Animated.View style={[styles.flex, dismissStyle]}>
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
                      <Image
                        source={{ uri: track.artwork }}
                        style={styles.art}
                        contentFit="cover"
                        transition={200}
                        cachePolicy="memory-disk"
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

          {/* Waveform scrubber — tap or drag to seek */}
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
                <View style={styles.waveRow}>
                  {bars.map((barHeight, index) => (
                    <View key={index} style={[styles.waveBar, { height: barHeight }]} />
                  ))}
                </View>
                <Animated.View style={[styles.waveFillLayer, fillStyle]} pointerEvents="none">
                  <View style={[styles.waveRow, { width: barWidth }]}>
                    {bars.map((barHeight, index) => (
                      <View
                        key={index}
                        style={[styles.waveBar, styles.waveBarFill, { height: barHeight }]}
                      />
                    ))}
                  </View>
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

          {/* Slim queue doorway — the existing queue page, untouched. Tap the
              bar or swipe it upward; the page gesture above owns downward. */}
          <GestureDetector gesture={queueOpenGesture}>
            <PressableScale
              onPress={openQueuePage}
              haptic={false}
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
          </GestureDetector>
        </Animated.View>
      </GestureDetector>

      <SleepTimerSheet visible={sleepSheetVisible} onClose={() => setSleepSheetVisible(false)} />
      <PlaylistPickerSheet
        track={track}
        visible={pickerVisible}
        onClose={() => setPickerVisible(false)}
      />
    </SafeAreaView>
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
  // Overscaled past the blur's soft edges so no sharp rim ever shows.
  bgArt: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    transform: [{ scale: 1.2 }],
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
    width: '100%',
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
    minHeight: 52,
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
