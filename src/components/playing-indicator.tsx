import { StyleSheet, View } from 'react-native';
import Animated, { cubicBezier, useReducedMotion } from 'react-native-reanimated';

import { usePlayerPlayback } from '@/state/player';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';

/**
 * Three-bar "now playing" chip, laid over artwork so a list answers "is this
 * the song playing right now?" at a glance.
 *
 * Always mounted (callers position an absolute host): the component renders
 * nothing unless its track is the current one, so a list can drop it on every
 * row without conditionals at the screen level.
 *
 * Motion is a Reanimated CSS animation — three keyframe loops on the UI
 * thread, paused (not remounted) when playback pauses or reduced motion is on.
 * Nothing here re-renders per frame: `animationPlayState` flips with the
 * playback flag only.
 */

/** Strong ease-out — the UI curve from the motion system, not ease-in-out. */
const BAR_TIMING = cubicBezier(0.23, 1, 0.32, 1);

/**
 * Staggered pattern: the middle bar leads, outer bars trail — reads as sound
 * rather than three metronomes. Values are the keyframe's low point and the
 * loop length, both tuned so the chip never looks busy at 2–3 cm wide.
 */
const BAR_PATTERNS = [
  { delay: 140, from: 0.32, duration: 780 },
  { delay: 0, from: 0.55, duration: 920 },
  { delay: 240, from: 0.24, duration: 700 },
] as const;

type PlayingIndicatorProps = {
  trackId: string;
  /** Chip diameter in points. Bars scale with it. */
  size?: number;
};

export function PlayingIndicator({ trackId, size = 20 }: PlayingIndicatorProps) {
  const { track, playing } = usePlayerPlayback();
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const reduceMotion = useReducedMotion();

  if (track?.id !== trackId) return null;

  return (
    <View
      style={[styles.chip, { width: size, height: size, borderRadius: size / 2 }]}
      accessible
      accessibilityRole="image"
      accessibilityLabel={playing ? 'Now playing' : 'Current song, paused'}>
      {BAR_PATTERNS.map((bar, index) => (
        <Animated.View
          key={index}
          style={[
            styles.bar,
            {
              height: size * BAR_HEIGHT_RATIO,
              backgroundColor: tc.accent,
              // Grow from the baseline, not the middle — an equalizer rises.
              transformOrigin: '50% 100%',
              animationName: {
                from: { transform: [{ scaleY: bar.from }] },
                to: { transform: [{ scaleY: 1 }] },
              },
              animationDuration: bar.duration,
              animationDelay: bar.delay,
              animationIterationCount: 'infinite',
              animationDirection: 'alternate',
              animationTimingFunction: BAR_TIMING,
              // Paused freezes mid-bar: a static equalizer still reads as
              // "current", while no frames are spent.
              animationPlayState: playing && !reduceMotion ? 'running' : 'paused',
            },
          ]}
        />
      ))}
    </View>
  );
}

const BAR_HEIGHT_RATIO = 0.5;

const stylesFactory = (c: ThemeColors) => StyleSheet.create({
  chip: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'center',
    gap: 2,
    paddingBottom: 5,
    // Solid surface instead of a translucent wash: the chip sits on artwork,
    // where a glass fill can disappear against bright or busy covers.
    backgroundColor: c.surface3,
    borderWidth: 1,
    borderColor: c.accentBorder,
  },
  bar: {
    width: 2.5,
    borderRadius: 2,
  },
});
