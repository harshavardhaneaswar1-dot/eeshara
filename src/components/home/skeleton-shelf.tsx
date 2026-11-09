import { useEffect } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';

import { radius, spacing } from '@/constants/tokens';
import { type ThemeColors, useThemedStyles } from '@/theme';

import { SQUARE_CARD_WIDTH } from './cards';

const SWEEP_WIDTH = 90;

/** Shared shimmer engine for all skeleton variants: pulse + sweeping band. */
function useSkeletonAnim() {
  const reduceMotion = useReducedMotion();
  const { width: screenWidth } = useWindowDimensions();
  const pulse = useSharedValue(0.45);
  const sweep = useSharedValue(0);

  useEffect(() => {
    if (reduceMotion) {
      pulse.value = withTiming(0.6, { duration: 0 });
      sweep.value = withTiming(0, { duration: 0 });
      return;
    }
    pulse.value = withRepeat(
      withSequence(
        withTiming(0.85, { duration: 720, easing: Easing.inOut(Easing.quad) }),
        withTiming(0.45, { duration: 720, easing: Easing.inOut(Easing.quad) }),
      ),
      -1,
      true,
    );
    sweep.value = withRepeat(
      withTiming(1, { duration: 1100, easing: Easing.inOut(Easing.quad) }),
      -1,
      false,
    );
    return () => {
      pulse.value = withTiming(0.45, { duration: 0 });
      sweep.value = withTiming(0, { duration: 0 });
    };
  }, [pulse, reduceMotion, sweep]);

  const pulseStyle = useAnimatedStyle(() => ({ opacity: pulse.value }));
  const sweepStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: -SWEEP_WIDTH + sweep.value * (screenWidth + SWEEP_WIDTH) }],
  }));

  return { pulseStyle, sweepStyle, reduceMotion };
}

/**
 * Shimmering placeholder shelf shown while the home feed is first loading:
 * a soft light band sweeps left-to-right across the cards, looping until
 * content arrives. Static (no loops) under reduce-motion.
 */
export function SkeletonShelf({ count = 4 }: { count?: number }) {
  const styles = useThemedStyles(stylesFactory);
  const { pulseStyle, sweepStyle, reduceMotion } = useSkeletonAnim();

  return (
    <View style={styles.host}>
      <Animated.View style={[styles.row, pulseStyle]}>
        {Array.from({ length: count }).map((_, index) => (
          <View key={index} style={styles.card}>
            <View style={styles.art} />
            <View style={styles.line} />
            <View style={[styles.line, styles.lineShort]} />
          </View>
        ))}
      </Animated.View>
      {!reduceMotion && (
        <Animated.View pointerEvents="none" style={[styles.sweepBand, sweepStyle]} />
      )}
    </View>
  );
}

const stylesFactory = (c: ThemeColors) => StyleSheet.create({
  host: {
    overflow: 'hidden',
  },
  row: {
    flexDirection: 'row',
    gap: spacing.md,
  },
  card: {
    width: SQUARE_CARD_WIDTH,
    gap: spacing.sm,
  },
  art: {
    width: SQUARE_CARD_WIDTH,
    height: SQUARE_CARD_WIDTH,
    borderRadius: radius.md,
    backgroundColor: c.surfaceRaised,
    marginBottom: spacing.sm,
  },
  line: {
    height: 10,
    borderRadius: 5,
    backgroundColor: c.surfaceRaised,
  },
  lineShort: {
    width: '60%',
  },
  skeletonRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.sm,
  },
  skeletonArt: {
    width: 48,
    height: 48,
    borderRadius: radius.sm,
    backgroundColor: c.surfaceRaised,
  },
  skeletonMeta: {
    flex: 1,
    gap: spacing.sm,
  },
  skeletonLineWide: {
    width: '70%',
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.md,
  },
  gridCard: {
    flexGrow: 1,
    flexBasis: '46%',
    gap: spacing.sm,
  },
  gridArt: {
    aspectRatio: 1,
    borderRadius: radius.md,
    backgroundColor: c.surfaceRaised,
    marginBottom: spacing.sm,
  },
  sweepBand: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: SWEEP_WIDTH,
    backgroundColor: c.shimmer,
  },
});

/**
 * Vertical skeleton list (track rows) shown while a list loads — the same
 * shimmer language as SkeletonShelf, rotated 90°. Used by search results,
 * charts and playlists.
 */
export function SkeletonRows({ count = 6 }: { count?: number }) {
  const styles = useThemedStyles(stylesFactory);
  const { pulseStyle, sweepStyle, reduceMotion } = useSkeletonAnim();

  return (
    <View style={styles.host} accessibilityLabel="Loading">
      <Animated.View style={pulseStyle}>
        {Array.from({ length: count }).map((_, index) => (
          <View key={index} style={styles.skeletonRow}>
            <View style={styles.skeletonArt} />
            <View style={styles.skeletonMeta}>
              <View style={[styles.line, styles.skeletonLineWide]} />
              <View style={[styles.line, styles.lineShort]} />
            </View>
          </View>
        ))}
      </Animated.View>
      {!reduceMotion && (
        <Animated.View pointerEvents="none" style={[styles.sweepBand, sweepStyle]} />
      )}
    </View>
  );
}

/**
 * Two-column skeleton grid matching the charts screen layout — cards size
 * themselves with flex so no measuring pass is needed.
 */
export function SkeletonGrid({ count = 6 }: { count?: number }) {
  const styles = useThemedStyles(stylesFactory);
  const { pulseStyle, sweepStyle, reduceMotion } = useSkeletonAnim();

  return (
    <View style={styles.host} accessibilityLabel="Loading">
      <Animated.View style={[styles.grid, pulseStyle]}>
        {Array.from({ length: count }).map((_, index) => (
          <View key={index} style={styles.gridCard}>
            <View style={styles.gridArt} />
            <View style={styles.line} />
            <View style={[styles.line, styles.lineShort]} />
          </View>
        ))}
      </Animated.View>
      {!reduceMotion && (
        <Animated.View pointerEvents="none" style={[styles.sweepBand, sweepStyle]} />
      )}
    </View>
  );
}
