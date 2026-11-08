import { Image } from 'expo-image';
import { router } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useEffect, useMemo } from 'react';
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
import { colors, layers, motion, opacity, radius, spacing, type } from '@/constants/tokens';
import { usePlayerActions, usePlayerPlayback, usePlayerTransport } from '@/state/player';
import { haptics } from '@/utils/haptics';
import { rowArtwork } from '@/utils/thumb-artwork';

/**
 * Mini player:
 *
 *   ▬▬▬▬▬▬▬▢▢▢▢▢▢▢▢              ← 2 px progress strip
 *   [art] Song Title — Artist  ▶
 *
 * - Progress: the same 1 Hz native tick as the full player drives a shared
 *   value, so the strip glides on the UI thread between ticks.
 * - Gestures: drag up opens the full player, drag down stops playback, swipe
 *   left/right changes song. The full transport (prev/next, seek, queue)
 *   lives on the player itself, which is what keeps this strip slim.
 */

type NowPlayingBubbleProps = {
  style?: object;
  /**
   * Render as a normal in-flow card instead of a floating dock. The Assistant
   * tab places the mini-player directly above its composer.
   */
  inline?: boolean;
};

/** Upward travel (px) on the bubble that commits to the full player. */
const EXPAND_COMMIT_DISTANCE = 70;

/** Upward flick speed (px/s — negative is up) that commits on its own. */
const EXPAND_FLICK_VELOCITY = -900;

/** Travel past this point follows at 25% — a rubber band, never a fling. */
const EXPAND_RESIST_DISTANCE = 160;

const EXPAND_SPRING = { damping: 26, stiffness: 300, mass: 0.7 } as const;

/**
 * The 2 px playback strip.
 *
 * Isolated on purpose: this is the only part of the mini-player that needs the
 * 1 Hz transport tick. Keeping the subscription in this leaf means the
 * artwork, titles and gesture tree above it stay untouched while audio plays —
 * the card only re-renders when playback actually changes state.
 */
function ProgressTrack({ playing }: { playing: boolean }) {
  const { currentTime, duration } = usePlayerTransport();
  const progress = useSharedValue(0);
  const percent = duration > 0 ? Math.min(Math.round((currentTime / duration) * 100), 100) : 0;

  useEffect(() => {
    const frac = duration > 0 ? Math.min(currentTime / duration, 1) : 0;
    // Shared values are mutable by design.
    progress.value = withTiming(frac, { duration: motion.progress, easing: Easing.linear });
    // progress is a stable shared value — intentionally not a dependency.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentTime, duration]);

  const fillStyle = useAnimatedStyle(() => ({
    width: `${progress.value * 100}%`,
  }));

  return (
    <View
      style={styles.progressTrack}
      pointerEvents="none"
      accessibilityRole="progressbar"
      accessibilityLabel="Playback progress"
      accessibilityValue={{ min: 0, max: 100, now: percent }}>
      <Animated.View
        style={[styles.progressFill, fillStyle, !playing && styles.progressPaused]}
      />
    </View>
  );
}

export function NowPlayingBubble({ style, inline = false }: NowPlayingBubbleProps) {
  // Narrow slices on purpose: the transport ticks at 1 Hz, so only the
  // ProgressDriver below subscribes to it. The card itself must not.
  const { track, phase, error, playing, buffering } = usePlayerPlayback();
  const { togglePlay, next, previous, stop } = usePlayerActions();
  // Expand drag: 0 at rest, negative while the bubble is pulled toward the
  // full player.
  const dragY = useSharedValue(0);

  const expandStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: dragY.value }],
  }));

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

  if (!track) return null;

  const showSpinner = phase === 'loading' || (buffering && !playing);
  const openPlayer = () => router.push('/player');

  // entering/exiting animates transform on this node, so the drag offset
  // (also a transform) rides the card — two nodes, no overwrite warning.
  return (
    <Animated.View
      entering={ZoomIn.springify().damping(14).mass(0.6)}
      exiting={ZoomOut.duration(150)}
      style={[styles.bubble, inline && styles.inline, style]}>
      <Animated.View style={[styles.card, expandStyle]}>
        <ProgressTrack playing={playing} />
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
                    size={18}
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
            <PressableScale
              onPress={() => {
                haptics.medium();
                togglePlay();
              }}
              haptic={false}
              hitSlop={8}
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
                  size={17}
                  tintColor={colors.accentInk}
                />
              )}
            </PressableScale>
          </View>
        </GestureDetector>
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  bubble: {
    position: 'absolute',
    left: spacing.md,
    right: spacing.md,
    bottom: '100%',
    marginBottom: spacing.sm,
    zIndex: layers.dock,
  },
  inline: {
    position: 'relative',
    left: 0,
    right: 0,
    bottom: 0,
    marginBottom: spacing.sm,
  },
  card: {
    borderRadius: radius.md,
    backgroundColor: colors.glassStrong,
    borderWidth: 1,
    borderColor: colors.hairlineSoft,
    overflow: 'hidden',
  },
  progressTrack: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    height: 2,
    backgroundColor: colors.glass,
  },
  progressFill: {
    height: '100%',
    backgroundColor: colors.accent,
  },
  progressPaused: {
    opacity: opacity.muted,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.sm,
  },
  artPress: {
    borderRadius: radius.sm,
  },
  art: {
    width: 40,
    height: 40,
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
    ...type.bodySemiBold,
    color: colors.text,
  },
  artist: {
    ...type.bodySm,
    color: colors.textSecondary,
  },
  errorText: {
    color: colors.danger,
  },
  playButton: {
    width: 34,
    height: 34,
    borderRadius: radius.pill,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
