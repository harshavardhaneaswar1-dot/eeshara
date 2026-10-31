import { useEffect, type ReactNode } from 'react';
import { View } from 'react-native';
import Animated, {
  Easing,
  interpolate,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withTiming,
} from 'react-native-reanimated';

import { motion } from '@/constants/tokens';

type ProviderCardProps = {
  /** Position in the list; drives the cascade delay. */
  index: number;
  /** Width of one full-screen snap page. */
  pageWidth: number;
  /** Fixed card width, centered inside the page. */
  width: number;
  children: ReactNode;
};

/** Delay between cards in the entrance cascade. */
const STAGGER_MS = 90;

/**
 * Wraps one provider card in a staggered entrance and centers it on a
 * full-width snap page. The cards slide up and fade in one after another;
 * reduced-motion users see them at rest.
 */
export function ProviderCard({ index, pageWidth, width, children }: ProviderCardProps) {
  const reduceMotion = useReducedMotion();
  const progress = useSharedValue(reduceMotion ? 1 : 0);

  useEffect(() => {
    if (reduceMotion) {
      progress.value = 1;
      return;
    }
    progress.value = withDelay(
      index * STAGGER_MS,
      withTiming(1, { duration: motion.entrance, easing: Easing.out(Easing.cubic) }),
    );
  }, [index, progress, reduceMotion]);

  const style = useAnimatedStyle(() => ({
    opacity: progress.value,
    transform: [
      { translateY: interpolate(progress.value, [0, 1], [28, 0]) },
      { scale: interpolate(progress.value, [0, 1], [0.985, 1]) },
    ],
  }));

  return (
    <View style={{ width: pageWidth, alignItems: 'center' }}>
      <Animated.View style={[style, { width }]}>{children}</Animated.View>
    </View>
  );
}
