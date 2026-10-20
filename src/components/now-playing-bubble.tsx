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
import { colors, fonts, radius, spacing, type } from '@/constants/tokens';
import { usePlayer } from '@/state/player';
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
};

/** Upward travel (px) on the bubble that commits to the full player. */
const EXPAND_COMMIT_DISTANCE = 70;

/** Upward flick speed (px/s — negative is up) that commits on its own. */
const EXPAND_FLICK_VELOCITY = -900;

/** Travel past this point follows at 25% — a rubber band, never a fling. */
const EXPAND_RESIST_DISTANCE = 160;

const EXPAND_SPRING = { damping: 26, stiffness: 300, mass: 0.7 } as const;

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
    stop,
  } = usePlayer();
  // Expand drag: 0 at rest, negative while the bubble is pulled toward the
  // full player.
  const dragY = useSharedValue(0);
  // Playback fill, animated on the UI thread between the 1 Hz native ticks.
  const progressSV = useSharedValue(0);

  useEffect(() => {
    const frac = duration > 0 ? Math.min(currentTime / duration, 1) : 0;
    progressSV.value = withTiming(frac, { duration: 320, easing: Easing.linear });
    // progressSV is a stable shared value — intentionally not a dependency.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentTime, duration]);

  const fillStyle = useAnimatedStyle(() => ({
    width: `${progressSV.value * 100}%`,
  }));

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
      style={[styles.bubble, style]}>
      <Animated.View style={[styles.card, expandStyle]}>
        <View style={styles.progressTrack} pointerEvents="none">
          <Animated.View
            style={[styles.progressFill, fillStyle, !playing && styles.progressPaused]}
          />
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
    opacity: 0.55,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: 10,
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
  playButton: {
    width: 34,
    height: 34,
    borderRadius: radius.pill,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
