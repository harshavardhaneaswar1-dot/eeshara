import { useEffect, useId } from 'react';
import { StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Circle, Defs, RadialGradient, Stop } from 'react-native-svg';

import { usePalette } from '@/theme';

type SoftGlowProps = {
  style?: StyleProp<ViewStyle>;
  /** Full breathing cycle in milliseconds. */
  duration?: number;
  /** Peak opacity at the centre of the bloom. */
  intensity?: number;
  /**
   * Motion grant. The bloom freezes at a still frame when false, so a paused
   * page can keep its light without paying for an animation nobody sees.
   */
  active?: boolean;
  /** Ring colour; defaults to the active palette accent. */
  color?: string;
};

/**
 * A code-drawn accent bloom that breathes behind a screen.
 *
 * Shared by the welcome and setup screens so both use the same light instead
 * of separate backdrops. Colour comes from the active palette; reduced-motion
 * users get the still bloom, and `active={false}` settles it without unmounting.
 */
export function SoftGlow({
  style,
  duration = 15_000,
  intensity = 0.26,
  active = true,
  color,
}: SoftGlowProps) {
  const { colors } = usePalette();
  const reduceMotion = useReducedMotion();
  const breathe = useSharedValue(0);
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const glow = color ?? colors.accent;

  useEffect(() => {
    if (reduceMotion || !active) {
      cancelAnimation(breathe);
      breathe.value = withTiming(0, {
        duration: reduceMotion ? 0 : 600,
        easing: Easing.out(Easing.quad),
      });
      return () => {
        cancelAnimation(breathe);
      };
    }
    breathe.value = withRepeat(
      withTiming(1, { duration, easing: Easing.inOut(Easing.sin) }),
      -1,
      true,
    );
    return () => {
      cancelAnimation(breathe);
    };
  }, [active, breathe, duration, reduceMotion]);

  const breathStyle = useAnimatedStyle(() => ({
    transform: [{ scale: 1 + breathe.value * 0.08 }],
  }));

  return (
    <Animated.View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.root, style, breathStyle]}>
      <Svg width="100%" height="100%" viewBox="0 0 100 100">
        <Defs>
          <RadialGradient id={`${uid}-glow`} cx="50%" cy="50%" r="50%">
            <Stop offset="0" stopColor={glow} stopOpacity={intensity} />
            <Stop offset="0.5" stopColor={glow} stopOpacity={intensity * 0.35} />
            <Stop offset="1" stopColor={glow} stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Circle cx={50} cy={50} r={50} fill={`url(#${uid}-glow)`} />
      </Svg>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  root: {
    position: 'absolute',
  },
});
