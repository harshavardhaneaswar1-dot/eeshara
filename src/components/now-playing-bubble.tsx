import { Image } from 'expo-image';
import { router } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  Easing,
  ZoomIn,
  ZoomOut,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

import { PressableScale } from '@/components/pressable-scale';
import { colors, fonts, radius, spacing, type } from '@/constants/tokens';
import { usePlayer } from '@/state/player';
import { haptics } from '@/utils/haptics';
import { rowArtwork } from '@/utils/thumb-artwork';

/**
 * Mini player:
 *
 *   ▂▃▅▂▄▅▃▂▄▅▂▃▅▄▂▃▅▂▄▃▅▂▃▅▄▂▃▅     ← waveform scrubber
 *   [art] Song Title — Artist   ⏮ ▶ ⏭
 *
 * - Waveform: run-length bars (seeded per track id, so a song always draws
 *   the same shape), filled cyan with playback. Two stacked layers — a dim
 *   base and a bright copy clipped to an animated width — keeps the fill on
 *   the UI thread; the fill layer's inner row is pinned to the measured
 *   width so its flex bars line up 1:1 with the base row after clipping.
 * - Gestures: drag waveform = seek · swipe ←/→ = prev/next · drag ↑ = the
 *   bubble follows the finger and release hands off to the full player's own
 *   bottom slide · swipe ↓ = stop & dismiss (the old ✕'s job, no button).
 */

type NowPlayingBubbleProps = {
  style?: object;
};

const WAVE_BARS = 40;

/** Upward travel (px) on the bubble that commits to the full player. */
const EXPAND_COMMIT_DISTANCE = 70;

/** Upward flick speed (px/s — negative is up) that commits on its own. */
const EXPAND_FLICK_VELOCITY = -900;

/** Travel past this point follows at 25% — a rubber band, never a fling. */
const EXPAND_RESIST_DISTANCE = 160;

const EXPAND_SPRING = { damping: 26, stiffness: 300, mass: 0.7 } as const;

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
    bars.push(Math.round(5 + rand() * 16 * envelope));
  }
  return bars;
}

export function NowPlayingBubble({ style }: NowPlayingBubbleProps) {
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
    stop,
  } = usePlayer();
  const [waveWidth, setWaveWidth] = useState(0);
  // Optimistic seek hold (same problem as the full player): the native tick
  // is up to 1s stale, so keep showing the seek target until the position
  // converges instead of snapping back to the old time and sliding forward.
  const [seekTarget, setSeekTarget] = useState<number | null>(null);
  const [scrubFrac, setScrubFrac] = useState<number | null>(null);
  // Same split as the full player: the clock effect drives `progressSV`,
  // the finger drives `scrubSV` — the fill animates on the UI thread.
  const progressSV = useSharedValue(0);
  const scrubSV = useSharedValue(0);
  // Expand drag: 0 at rest, negative while the bubble is pulled toward the
  // full player.
  const dragY = useSharedValue(0);

  const SEEK_LANDED_TOLERANCE = 1.5;
  useEffect(() => {
    if (scrubFrac === null) {
      const frac = duration > 0 ? Math.min(currentTime / duration, 1) : 0;
      progressSV.value = withTiming(frac, { duration: 320, easing: Easing.linear });
      return;
    }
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

  const trackId = track?.id;
  useEffect(() => {
    const timer = setTimeout(() => {
      setSeekTarget(null);
      setScrubFrac(null);
    }, 0);
    return () => clearTimeout(timer);
  }, [trackId]);

  const fillStyle = useAnimatedStyle(() => {
    const frac = scrubFrac !== null ? scrubSV.value : progressSV.value;
    return { width: `${frac * 100}%` };
  }, [scrubFrac]);

  const expandStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: dragY.value }],
  }));

  const bars = useMemo(() => (trackId ? seededBars(trackId) : []), [trackId]);

  // Swipe right → next song, left → previous; drag up → the bubble follows
  // the finger toward the full player; down → stop & dismiss. Two axis-locked
  // pans raced so a drag commits to the axis it crossed first — a diagonal
  // flick can only fire one action.
  const swipeHorizontal = useMemo(
    () =>
      Gesture.Pan()
        .activeOffsetX([-20, 20])
        .failOffsetY([-20, 20])
        .onEnd((e) => {
          if (e.translationX > 50) {
            haptics.light();
            next();
          } else if (e.translationX < -50) {
            haptics.light();
            previous();
          }
        })
        .runOnJS(true),
    [next, previous],
  );

  const swipeVertical = useMemo(
    () =>
      Gesture.Pan()
        .activeOffsetY([-20, 20])
        .failOffsetX([-20, 20])
        .onUpdate((e) => {
          const y = e.translationY;
          if (y >= 0) {
            // Downward travel never moves the bubble — down is an instant
            // stop & dismiss, not a drag.
            // eslint-disable-next-line react-hooks/immutability
            dragY.value = 0;
          } else if (y > -EXPAND_RESIST_DISTANCE) {
            dragY.value = y;
          } else {
            dragY.value = -EXPAND_RESIST_DISTANCE + (y + EXPAND_RESIST_DISTANCE) * 0.25;
          }
        })
        .onEnd((e) => {
          if (e.translationY < -EXPAND_COMMIT_DISTANCE || e.velocityY < EXPAND_FLICK_VELOCITY) {
            haptics.medium();
            // eslint-disable-next-line react-hooks/immutability
            dragY.value = 0;
            router.push('/player');
          } else if (e.translationY > 48) {
            haptics.medium();
            dragY.value = 0;
            stop();
          }
        })
        // Anything that released short of a commit — including cancelled
        // gestures, where onEnd never fires — springs the bubble home from
        // wherever the finger left it.
        .onFinalize(() => {
          if (dragY.value !== 0) {
            // eslint-disable-next-line react-hooks/immutability
            dragY.value = withSpring(0, EXPAND_SPRING);
          }
        })
        .runOnJS(true),
    // dragY is a stable shared value — intentionally not a dependency.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [stop],
  );

  const swipeGesture = useMemo(
    () => Gesture.Race(swipeVertical, swipeHorizontal),
    [swipeHorizontal, swipeVertical],
  );

  // Tap or drag the waveform to skip to any point in the song.
  const scrubGesture = useMemo(() => {
    const fracFromX = (x: number) => (waveWidth > 0 ? Math.min(Math.max(x / waveWidth, 0), 1) : 0);
    return Gesture.Pan()
      .onBegin((e) => {
        if (duration <= 0) return;
        const frac = fracFromX(e.x);
        scrubSV.value = frac;
        setSeekTarget(null);
        setScrubFrac(frac);
      })
      .onUpdate((e) => {
        if (duration <= 0) return;
        const frac = fracFromX(e.x);
        scrubSV.value = frac;
        setScrubFrac(frac);
      })
      .onEnd((e) => {
        if (duration <= 0) return;
        const frac = fracFromX(e.x);
        haptics.select();
        seek(frac * duration);
        // Land the UI now; hold until the native tick converges.
        scrubSV.value = frac;
        // eslint-disable-next-line react-hooks/immutability
        progressSV.value = frac;
        setScrubFrac(frac);
        setSeekTarget(frac * duration);
      })
      .runOnJS(true);
    // scrubSV and the setState fns are stable — intentionally omitted. The
    // scrub fraction and seek target are written on every touch frame, so
    // listing them rebuilt this gesture mid-drag and swapped the native
    // handler out from under the finger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waveWidth, duration, seek]);

  if (!track) return null;

  const showSpinner = phase === 'loading' || (buffering && !playing);
  const openPlayer = () => router.push('/player');

  // entering/exiting animates transform on this node, so the drag offset
  // (also a transform) rides the card — two nodes, no overwrite warning.
  return (
    <Animated.View
      entering={ZoomIn.springify().damping(14).mass(0.6)}
      exiting={ZoomOut.duration(150)}
      style={[styles.bubble, style]}>
      <Animated.View style={[styles.card, expandStyle]}>
        <View style={styles.waveArea}>
          <GestureDetector gesture={scrubGesture}>
            <View
              style={styles.waveHit}
              onLayout={(e) => setWaveWidth(e.nativeEvent.layout.width)}
              accessibilityRole="adjustable"
              accessibilityLabel="Playback position"
              accessibilityHint="Tap or drag to skip to a point in the song"
              accessibilityValue={{
                min: 0,
                max: Math.round(duration),
                now: Math.round(currentTime),
              }}>
              <View style={styles.waveRow}>
                {bars.map((height, index) => (
                  <View key={index} style={[styles.waveBar, { height }]} />
                ))}
              </View>
              <Animated.View
                style={[styles.waveFillLayer, fillStyle, !playing && styles.waveFillPaused]}
                pointerEvents="none">
                <View style={[styles.waveRow, { width: waveWidth }]}>
                  {bars.map((height, index) => (
                    <View key={index} style={[styles.waveBar, styles.waveBarFill, { height }]} />
                  ))}
                </View>
              </Animated.View>
            </View>
          </GestureDetector>
        </View>
        <GestureDetector gesture={swipeGesture}>
          <View
            style={styles.row}
            accessibilityHint="Swipe up for the full player, down to dismiss, left or right to change song">
            <PressableScale
              onPress={() => {
                haptics.medium();
                togglePlay();
              }}
              haptic={false}
              hitSlop={10}
              style={styles.artPress}
              accessibilityRole="button"
              accessibilityLabel={playing ? 'Pause' : 'Play'}>
              {track.artwork ? (
                <Image
                  source={{ uri: rowArtwork(track.artwork) }}
                  style={styles.art}
                  contentFit="cover"
                  transition={150}
                  cachePolicy="disk"
                />
              ) : (
                <View style={[styles.art, styles.artFallback]}>
                  <SymbolView
                    name={{ ios: 'music.note', android: 'music_note', web: 'music_note' }}
                    size={16}
                    tintColor={colors.textSecondary}
                  />
                </View>
              )}
            </PressableScale>
            <PressableScale
              onPress={openPlayer}
              style={styles.meta}
              accessibilityRole="button"
              accessibilityLabel="Open full-screen player">
              <Text numberOfLines={1} style={styles.title}>
                {track.title}
              </Text>
              <Text numberOfLines={1} style={[styles.artist, error && styles.errorText]}>
                {phase === 'loading' ? 'Loading…' : error ?? track.artist}
              </Text>
            </PressableScale>
            <View style={styles.transport}>
              <PressableScale
                onPress={() => {
                  haptics.light();
                  previous();
                }}
                haptic={false}
                hitSlop={8}
                style={styles.transportButton}
                accessibilityRole="button"
                accessibilityLabel="Previous song">
                <SymbolView
                  name={{ ios: 'backward.fill', android: 'skip_previous', web: 'skip_previous' }}
                  size={16}
                  tintColor={colors.text}
                />
              </PressableScale>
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
                  <ActivityIndicator size="small" color={colors.accentInk} />
                ) : (
                  <SymbolView
                    name={
                      error
                        ? { ios: 'arrow.clockwise', android: 'replay', web: 'replay' }
                        : playing
                          ? { ios: 'pause.fill', android: 'pause', web: 'pause' }
                          : { ios: 'play.fill', android: 'play_arrow', web: 'play_arrow' }
                    }
                    size={16}
                    tintColor={colors.accentInk}
                  />
                )}
              </PressableScale>
              <PressableScale
                onPress={() => {
                  haptics.light();
                  next();
                }}
                haptic={false}
                hitSlop={8}
                style={styles.transportButton}
                accessibilityRole="button"
                accessibilityLabel="Next song">
                <SymbolView
                  name={{ ios: 'forward.fill', android: 'skip_next', web: 'skip_next' }}
                  size={16}
                  tintColor={colors.text}
                />
              </PressableScale>
            </View>
          </View>
        </GestureDetector>
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  bubble: {
    position: 'absolute',
    left: 12,
    right: 12,
    bottom: '100%',
    marginBottom: 8,
    zIndex: 20,
  },
  card: {
    borderRadius: radius.md,
    backgroundColor: colors.glassStrong,
    borderWidth: 1,
    borderColor: colors.hairlineSoft,
    overflow: 'hidden',
  },
  waveArea: {
    paddingHorizontal: spacing.md,
    paddingTop: 6,
    paddingBottom: 2,
  },
  waveHit: {
    height: 26,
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
  waveFillPaused: {
    opacity: 0.55,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.md,
    paddingTop: 4,
    paddingBottom: 8,
  },
  artPress: {
    borderRadius: radius.sm,
  },
  art: {
    width: 36,
    height: 36,
    borderRadius: radius.sm,
    backgroundColor: colors.surface,
  },
  artFallback: {
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.hairline,
  },
  meta: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  title: {
    ...type.body,
    fontFamily: fonts.bodySemiBold,
    color: colors.text,
  },
  artist: {
    ...type.bodySm,
    fontFamily: fonts.body,
    color: colors.textSecondary,
  },
  errorText: {
    color: colors.danger,
  },
  transport: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  transportButton: {
    width: 30,
    height: 30,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  playButton: {
    width: 36,
    height: 36,
    borderRadius: radius.pill,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
