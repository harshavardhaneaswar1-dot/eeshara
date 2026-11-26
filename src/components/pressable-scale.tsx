import { useState, type ReactNode } from 'react';
import { Animated, Pressable, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';

import { springs } from '@/constants/tokens';
import { haptics } from '@/utils/haptics';

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

type PressableScaleProps = Omit<PressableProps, 'style'> & {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  /** Pressed scale target. 1 disables the zoom. */
  scaleTo?: number;
  /** Fire a selection tick on press-in. Default false — only primary actions should tick. */
  haptic?: boolean;
  /** Add pressed opacity feedback (for transparent parents). Default true. */
  pressedOpacity?: boolean;
};

/**
 * THE press feel for the whole app: a springy snap to 0.96 with a light
 * tick — replaces the six different opacity recipes screens used to hand-roll.
 * Honors reduce-motion (tap still fires, no zoom).
 *
 * Layout note: the styled Pressable IS the single layout node, so `flex` /
 * sizing behave exactly like a plain Pressable.
 *
 * Engine note: this deliberately uses React Native's own Animated (native
 * driver) instead of Reanimated here. In dev, Fabric deep-freezes mounted
 * host props, and Reanimated's animated-Pressable path writes back into its
 * style object every frame — that write throws on the frozen object
 * ("attempted to set the key `current` … frozen"). RN's native driver never
 * touches drawn props, so it is immune.
 */
export function PressableScale({
  children,
  style,
  scaleTo = 0.96,
  haptic = false,
  pressedOpacity = true,
  onPressIn,
  onPressOut,
  disabled,
  accessibilityState,
  ...rest
}: PressableScaleProps) {
  const reduceMotion = useReducedMotion();
  // Created once via lazy state — stable across renders, no ref reads.
  const [scale] = useState(() => new Animated.Value(1));
  const [pressed, setPressed] = useState(false);

  const springTo = (toValue: number) => {
    Animated.spring(scale, {
      toValue,
      stiffness: springs.press.stiffness,
      damping: springs.press.damping,
      mass: springs.press.mass,
      useNativeDriver: true,
    }).start();
  };

  const styleWithFeedback = [
    style,
    { transform: [{ scale }] },
    pressed && pressedOpacity && { opacity: 0.8 },
  ];

  return (
    <AnimatedPressable
      {...rest}
      disabled={disabled}
      accessibilityState={
        disabled ? { ...accessibilityState, disabled: true } : accessibilityState
      }
      style={styleWithFeedback}
      onPressIn={(event) => {
        if (pressedOpacity) setPressed(true);
        if (!reduceMotion && scaleTo !== 1) springTo(scaleTo);
        if (haptic) haptics.select();
        onPressIn?.(event);
      }}
      onPressOut={(event) => {
        if (pressedOpacity) setPressed(false);
        if (!reduceMotion && scaleTo !== 1) springTo(1);
        onPressOut?.(event);
      }}>
      {children}
    </AnimatedPressable>
  );
}
