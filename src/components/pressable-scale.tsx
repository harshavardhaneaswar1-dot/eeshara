import { useState, type ReactNode } from 'react';
import { Animated, Pressable, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';

import { opacity, springs } from '@/constants/tokens';
import { useThemedColors } from '@/theme';
import { haptics } from '@/utils/haptics';

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

export type PressableFeedback = 'highlight' | 'zoom' | 'none';

type PressableScaleProps = Omit<PressableProps, 'style'> & {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  /** Zoom target, only used by `feedback="zoom"`. 1 disables the zoom. */
  scaleTo?: number;
  /** Fire a selection tick on press-in. Default false — only primary actions should tick. */
  haptic?: boolean;
  /** Legacy opt-out of the pressed dim. Default true. */
  pressedOpacity?: boolean;
  /**
   * Press feedback. `highlight` (the default) dims in place; `zoom` scales for
   * hero CTAs only; `none` leaves the control visually untouched.
   */
  feedback?: PressableFeedback;
};

/**
 * THE press feel for the whole app. The default is a native-feeling highlight:
 * the control dims to `opacity.pressed` while held, without changing size.
 * Scaling is opt-in (`feedback="zoom"`) for hero CTAs.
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
  feedback,
  scaleTo,
  haptic = false,
  pressedOpacity = true,
  onPressIn,
  onPressOut,
  onFocus,
  onBlur,
  disabled,
  accessibilityState,
  ...rest
}: PressableScaleProps) {
  const reduceMotion = useReducedMotion();
  const tc = useThemedColors();
  // A lone `scaleTo` keeps the old zoom behaviour; an explicit feedback wins.
  const mode = feedback ?? (scaleTo !== undefined ? 'zoom' : 'highlight');
  const useZoom = mode === 'zoom' && !reduceMotion && !disabled;
  const useHighlight = mode !== 'none' && pressedOpacity !== false && !disabled;
  // Created once via lazy state — stable across renders, no ref reads.
  const [scale] = useState(() => new Animated.Value(1));
  const [pressed, setPressed] = useState(false);
  // Web/desktop keyboard focus. Native touch has no equivalent state, so this
  // stays false there and the outline never appears.
  const [focused, setFocused] = useState(false);
  // A control disabled mid-press renders as idle without an effect reset.
  const activePressed = pressed && !disabled;
  const showFocusRing = focused && !disabled;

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
    useHighlight && activePressed && { opacity: opacity.pressed },
    useZoom && { transform: [{ scale }] },
    // A soft accent outline instead of a browser default. Outline does not
    // take layout space, so focused controls never nudge their neighbours.
    showFocusRing && {
      outlineColor: tc.focusRing,
      outlineOffset: 2,
      outlineStyle: 'solid' as const,
      outlineWidth: 2,
    },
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
        if (!disabled) {
          if (useHighlight) setPressed(true);
          if (useZoom && scaleTo !== 1) springTo(scaleTo ?? 0.96);
          if (haptic) haptics.select();
        }
        onPressIn?.(event);
      }}
      onPressOut={(event) => {
        setPressed(false);
        if (useZoom) springTo(1);
        onPressOut?.(event);
      }}
      onFocus={(event) => {
        setFocused(true);
        onFocus?.(event);
      }}
      onBlur={(event) => {
        setFocused(false);
        onBlur?.(event);
      }}>
      {children}
    </AnimatedPressable>
  );
}
