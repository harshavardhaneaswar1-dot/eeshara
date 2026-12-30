import { Image } from 'expo-image';
import { router } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useCallback, useEffect, useMemo } from 'react';
import {
  ActivityIndicator,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type AccessibilityActionEvent,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  Easing,
  Extrapolation,
  FadeOutDown,
  interpolate,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

import { isLocalTrack } from '@/api/types';
import { PressableScale } from '@/components/pressable-scale';
import { control, easings, layers, motion, opacity, radius, spacing, type } from '@/constants/tokens';
import { usePlayerActions, usePlayerPlayback, usePlayerTransport } from '@/state/player';
import { playerReturnIsFresh } from '@/state/player-return';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';
import { confirm } from '@/utils/confirm';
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
 * - Gestures: tap opens the full player with the standard native slide; drag
 *   up hands the card to itself at the take-over mark (15% of screen), where
 *   the push commits and the card rides its whole journey, dissolving over
 *   the last 30%; drag down stops playback; swipe left → next, right → previous.
 * - Arrival: the card rises out of the dock while fading up. A return from
 *   the full player runs nothing — the card is simply in its dock.
 */

/**
 * The launch-pad ride — the second entry into the full player. Dragging up
 * does not push directly: the card follows the finger to a take-over mark
 * (15% of screen height), and the moment it crosses it the card is handed to
 * itself — a tween carries it a journey of the FULL screen height while the
 * push makes the real player rise from the bottom. The ride is paced with
 * the page's own arrival (motion.wow), and the card stays opaque through
 * 70% and slowly dissolves across the last 30%.
 */
/** The automated ride covers the full app window height. */
const RIDE_FRACTION = 1;
/** The finger phase ends — and the push commits — at this mark. */
const TAKEOVER_FRACTION = 0.15;
/** The card stays fully opaque until this point of the automated journey. */
const FADE_START_FRACTION = 0.7;
/** Downward travel that still counts as stop & dismiss. */
const STOP_Y = 48;
/** Spring the card settles home on when a drag is released short of the mark. */
const DRAG_RETURN_SPRING = { damping: 26, stiffness: 320, mass: 0.7 } as const;
/**
 * How long after a player close the bubble may still read the return stamp —
 * the route pop's commit-to-bubble-mount gap sits well inside it. A return
 * runs NO arrival: the card is simply in its dock.
 */
const RETURN_WINDOW_MS = 1500;

type NowPlayingBubbleProps = {
  style?: object;
  /**
   * Render as a normal in-flow card instead of a floating dock. The Assistant
   * tab places the mini-player directly above its composer.
   */
  inline?: boolean;
};

/**
 * The 2 px playback strip.
 *
 * Isolated on purpose: this is the only part of the mini-player that needs the
 * 1 Hz transport tick. Keeping the subscription in this leaf means the
 * artwork, titles and gesture tree above it stay untouched while audio plays —
 * the card only re-renders when playback actually changes state.
 */
function ProgressTrack({ playing }: { playing: boolean }) {
  const styles = useThemedStyles(stylesFactory);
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
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  // Narrow slices on purpose: the transport ticks at 1 Hz, so only the
  // ProgressDriver below subscribes to it. The card itself must not.
  const { track, phase, error, playing, buffering } = usePlayerPlayback();
  const { togglePlay, next, previous, stop } = usePlayerActions();

  // The ride is measured against the app window's real height — a journey of
  // 100% of the screen by definition, and a take-over mark at 20% of it.
  const { height: screenHeight } = useWindowDimensions();
  const rideRange = screenHeight * RIDE_FRACTION;
  const takeoverMark = screenHeight * TAKEOVER_FRACTION;

  // Arrival: the card rises out of the dock while fading up behind the motion.
  // 24px reads as "lifted from the tab bar" without behaving like a sheet; the
  // inline copy above the Assistant composer only needs 8px because it sits in
  // normal flow. Reduce motion keeps the fade and drops the travel.
  const reduceMotion = useReducedMotion();
  const lift = reduceMotion ? 0 : inline ? 8 : 24;
  const enter = useSharedValue(0);
  // The dock in `_layout` mounts this component even with nothing playing, so
  // a mount-only effect would run the arrival while the card is invisible and
  // the first track would pop in at full opacity. Key on the presence of a
  // track instead: park at 0 while idle, lift when the first song arrives.
  // Song-to-song changes keep this true and deliberately do not replay it.
  const hasTrack = track !== null;

  const liftStyle = useAnimatedStyle(() => ({
    opacity: enter.value,
    transform: [{ translateY: (1 - enter.value) * lift }],
  }));

  // The launch-pad ride. One value runs the whole story: the finger drives it
  // up to the take-over mark, then a tween owns it and carries the card the
  // rest of the way. The dissolve is interpolated across the journey's last
  // 30%, so the card is fading high on the long ride while the real player
  // rises underneath it.
  const rideY = useSharedValue(0);
  // Whether the hand-off already happened for the CURRENT gesture — queried
  // only inside gesture callbacks, which is exactly what shared values are
  // for.
  const rideActive = useSharedValue(false);
  const rideStyle = useAnimatedStyle(
    () => ({
      transform: [{ translateY: -rideY.value }],
      opacity: interpolate(
        rideY.value,
        [FADE_START_FRACTION * rideRange, rideRange],
        [1, 0],
        Extrapolation.CLAMP,
      ),
    }),
    [rideRange],
  );

  // The arrival: a fresh track lifts the card out of the dock with the small
  // rise; a return from the full player runs NO arrival at all — the card is
  // simply in its dock while the page retreats, exactly how it was before the
  // player took it. The dock in `_layout` mounts this component even with
  // nothing playing, so a mount-only effect would run while the card is
  // invisible; key on the presence of a track instead. Song-to-song changes
  // keep `hasTrack` true and deliberately do not replay anything.
  useEffect(() => {
    if (!hasTrack) {
      // Shared values are mutable by design.
      // eslint-disable-next-line react-hooks/immutability
      enter.value = 0;
      return;
    }
    if (playerReturnIsFresh(RETURN_WINDOW_MS)) {
      // Back from the player: plain rest state, both values already home in
      // every live scenario — the writes also cover a fresh dock-mount that
      // starts at zero. Nothing here animates.
      enter.value = 1;
      // eslint-disable-next-line react-hooks/immutability
      rideY.value = 0;
      return;
    }
    // Shared values are mutable by design.
    enter.value = 0;
    enter.value = withTiming(1, {
      duration: reduceMotion ? motion.fast : motion.move,
      easing: Easing.bezier(...easings.standard),
    });
    // enter/rideY are stable shared values — intentionally not dependencies.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasTrack, reduceMotion]);

  // Open the full player the standard way: a push of the `/player` modal and
  // the navigator performs the presentation — the mini player stays mounted
  // underneath the whole time, exactly how every player app does it. Both
  // entries — tap and the launch-pad take-over — land here.
  const lastOpenAt = useSharedValue(0);
  const openPlayer = useCallback(() => {
    // Re-entry latch: a re-grab during the in-flight transition can re-cross
    // the take-over mark, and the tap path is double-pressable just the same
    // — a second push would stack a duplicate player onto history.
    const now = Date.now();
    if (now - lastOpenAt.value < 800) return;
    // Shared values are mutable by design.
    lastOpenAt.value = now;
    haptics.medium();
    router.push('/player');
    // lastOpenAt is a stable shared value — intentionally not a dependency.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Stopping clears the current song and the saved queue, so a downward swipe
  // asks first instead of silently discarding the session.
  const requestStop = useCallback(() => {
    void confirm({
      title: 'Stop playback?',
      message: 'This clears the current song and queue until you play something else.',
      confirmLabel: 'Stop',
      cancelLabel: 'Keep playing',
      destructive: true,
    }).then((ok) => {
      if (ok) {
        haptics.medium();
        stop();
      }
    });
  }, [stop]);

  const handleAccessibilityAction = useCallback(
    (event: AccessibilityActionEvent) => {
      const action = event.nativeEvent.actionName;
      if (action === 'next') {
        haptics.light();
        next();
      } else if (action === 'previous') {
        haptics.light();
        previous();
      } else if (action === 'stop') {
        requestStop();
      }
    },
    [next, previous, requestStop],
  );

  // Swipe left → next song, right → previous; drag down → stop & dismiss.
  // Two axis-locked pans raced so a drag commits to the axis it crossed
  // first — a diagonal flick can only fire one action.
  const swipeHorizontal = useMemo(
    () =>
      Gesture.Pan()
        .activeOffsetX([-20, 20])
        .failOffsetY([-20, 20])
        .onEnd((e) => {
          if (e.translationX > 50) {
            haptics.light();
            previous();
          } else if (e.translationX < -50) {
            haptics.light();
            next();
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
        .onBegin(() => {
          // Shared values are mutable by design.
          rideActive.value = false;
        })
        .onUpdate((e) => {
          if (rideActive.value) return; // the tween owns the ride from here
          const raw = Math.max(0, -e.translationY);
          // Shared values are mutable by design.
          // eslint-disable-next-line react-hooks/immutability
          rideY.value = Math.min(raw, takeoverMark);
          if (raw >= takeoverMark) {
            rideActive.value = true;
            // The launch pad lets go: a tween carries the card the whole way
            // up while the push starts the real player rising from the
            // bottom. The tween's own completion puts the card back home —
            // by then it is long out of sight beneath the arrived page.
            // Shared values are mutable by design.
            rideY.value = withTiming(
              rideRange,
              { duration: motion.wow, easing: Easing.bezier(...easings.standard) },
              (finished) => {
                'worklet';
                if (finished) rideY.value = 0;
              },
            );
            openPlayer();
          }
        })
        .onFinalize((e, success) => {
          if (rideActive.value) return; // the ride and the push are running
          if (!success) {
            // A horizontal pan won the race — put the card back (a shared
            // value is mutable by design).
            // eslint-disable-next-line react-hooks/immutability
            rideY.value = withSpring(0, DRAG_RETURN_SPRING);
            return;
          }
          if (e.translationY > STOP_Y) {
            // Shared values are mutable by design.
            rideY.value = 0;
            requestStop();
            return;
          }
          // A drag that never reached the mark just puts the card back down.
          // Shared values are mutable by design.
          rideY.value = withSpring(0, DRAG_RETURN_SPRING);
        })
        .runOnJS(true),
    // rideY/rideActive are stable shared values - the gesture never needs
    // rebuilding for them; requestStop/openPlayer are stable callbacks.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [openPlayer, requestStop],
  );

  const swipeGesture = useMemo(
    () => Gesture.Race(swipeVertical, swipeHorizontal),
    [swipeHorizontal, swipeVertical],
  );

  if (!track) return null;

  const showSpinner = phase === 'loading' || (buffering && !playing);

  // Three nodes, one animation each: the outer node owns position and the
  // exit fade, the lift wrapper owns the arrival (fade + rise), and the card
  // owns the launch-pad ride. Reanimated fights itself when a layout
  // animation and an animated style write the same property on the same node.
  return (
    <Animated.View
      exiting={reduceMotion ? undefined : FadeOutDown.duration(motion.fast)}
      style={[styles.bubble, inline && styles.inline, style]}>
      <Animated.View style={liftStyle}>
        <Animated.View style={[styles.card, rideStyle]}>
          <ProgressTrack playing={playing} />
          <GestureDetector gesture={swipeGesture}>
            <View
              style={styles.row}
              accessibilityActions={[
                { name: 'previous', label: 'Previous song' },
                { name: 'next', label: 'Next song' },
                { name: 'stop', label: 'Stop playback' },
              ]}
              onAccessibilityAction={handleAccessibilityAction}
              accessibilityHint="Tap the cover to open the full player. Swipe left or right to change song, drag down to stop.">
              <PressableScale
                onPress={openPlayer}
                hitSlop={10}
                style={styles.artPress}
                accessibilityRole="button"
                accessibilityLabel="Open full-screen player">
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
                      tintColor={tc.textSecondary}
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
                <View style={styles.sourceRow}>
                  <View style={styles.sourceDot} />
                  <Text style={styles.sourceLabel}>
                    {isLocalTrack(track)
                      ? 'SAVED FILE'
                      : track.source === 'youtube'
                        ? 'YOUTUBE'
                        : 'JIOSAAVN'}
                  </Text>
                </View>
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
                  <ActivityIndicator size="small" color={tc.onAccent} />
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
                    tintColor={tc.onAccent}
                  />
                )}
              </PressableScale>
            </View>
          </GestureDetector>
        </Animated.View>
      </Animated.View>
    </Animated.View>
  );
}

const stylesFactory = (c: ThemeColors) => StyleSheet.create({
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
    borderRadius: radius.lg,
    backgroundColor: c.surface3,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
    overflow: 'hidden',
  },
  progressTrack: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    height: 2,
    backgroundColor: c.glass,
  },
  progressFill: {
    height: '100%',
    backgroundColor: c.accent,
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
    width: 44,
    height: 44,
    borderRadius: radius.md,
    backgroundColor: c.surface1,
  },
  artFallback: {
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: c.hairline,
  },
  meta: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  title: {
    ...type.bodySemiBold,
    color: c.text,
  },
  artist: {
    ...type.bodySm,
    color: c.textSecondary,
  },
  errorText: {
    color: c.danger,
  },
  sourceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    marginTop: 1,
  },
  sourceDot: {
    width: 5,
    height: 5,
    borderRadius: radius.pill,
    backgroundColor: c.accent,
  },
  sourceLabel: {
    ...type.label,
    color: c.textSecondary,
    fontSize: 9,
    letterSpacing: 0.8,
  },
  playButton: {
    width: control.touch,
    height: control.touch,
    borderRadius: radius.pill,
    backgroundColor: c.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
