import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
  type DimensionValue,
} from 'react-native';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import Animated, {
  Easing,
  Extrapolation,
  interpolate,
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { motion, radius, spacing, springs } from '@/constants/tokens';
import { type ThemeColors, useThemedStyles } from '@/theme';

type AnimatedSheetProps = {
  visible: boolean;
  onClose: () => void;
  children: ReactNode;
  /** Cap for tall content; the sheet still hugs shorter content. */
  maxHeight?: DimensionValue;
  /** Disable backdrop and drag dismissal while a request is in flight. */
  dismissible?: boolean;
};

const CLOSE_DISTANCE = 110;
const CLOSE_VELOCITY = 900;

/**
 * Shared bottom sheet: Reanimated slide-in, drag-handle dismissal and a fading
 * backdrop. Replaces the old `Modal animationType="fade"` wrappers.
 *
 * The extra `GestureHandlerRootView` inside the modal is deliberate — on
 * Android the native modal window is outside the app root, so gestures inside
 * it need their own handler root.
 */
export function AnimatedSheet({
  visible,
  onClose,
  children,
  maxHeight,
  dismissible = true,
}: AnimatedSheetProps) {
  const styles = useThemedStyles(stylesFactory);
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const reduceMotion = useReducedMotion();
  const [mounted, setMounted] = useState(visible);
  const translateY = useSharedValue(windowHeight);

  // Edge-to-edge Android never resizes the window for the keyboard, so
  // KeyboardAvoidingView (which has no behaviour there) stays a no-op and the
  // sheet ends up underneath the keys. Track the keyboard directly and lift
  // the sheet above it by the reported height.
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const show = Keyboard.addListener('keyboardDidShow', (event) =>
      setKeyboardHeight(event.endCoordinates.height),
    );
    const hide = Keyboard.addListener('keyboardDidHide', () => setKeyboardHeight(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  useEffect(() => {
    if (visible) {
      if (!mounted) {
        translateY.value = windowHeight;
        // Deferred to avoid a synchronous setState inside the effect.
        const timer = setTimeout(() => setMounted(true), 0);
        return () => clearTimeout(timer);
      }
      translateY.value = reduceMotion ? 0 : withSpring(0, springs.gentle);
      return;
    }

    if (!mounted) return;
    translateY.value = withTiming(
      windowHeight,
      {
        // A reduced-motion user gets the same state change without the slide.
        duration: reduceMotion ? 0 : motion.standard,
        easing: Easing.in(Easing.cubic),
      },
      (finished) => {
        if (finished) runOnJS(setMounted)(false);
      },
    );
    // translateY is a stable shared value — intentionally not a dependency.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, mounted, windowHeight, reduceMotion]);

  const backdropStyle = useAnimatedStyle(() => ({
    opacity: interpolate(
      translateY.value,
      [0, Math.max(windowHeight, 1)],
      [1, 0],
      Extrapolation.CLAMP,
    ),
  }));

  const sheetStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: translateY.value }],
  }));

  const dragGesture = useMemo(
    () =>
      Gesture.Pan()
        .enabled(dismissible)
        .activeOffsetY(8)
        .failOffsetX([-24, 24])
        .onUpdate((event) => {
          // eslint-disable-next-line react-hooks/immutability
          translateY.value = Math.max(0, event.translationY);
        })
        .onEnd((event) => {
          const shouldClose =
            event.translationY > CLOSE_DISTANCE || event.velocityY > CLOSE_VELOCITY;
          if (shouldClose) {
            runOnJS(onClose)();
          } else {
            // eslint-disable-next-line react-hooks/immutability
            translateY.value = withSpring(0, springs.gentle);
          }
        })
        // Cancelled gestures never reach onEnd. Without this the sheet could
        // stay parked halfway up the screen until the next open/close.
        .onFinalize(() => {
          if (translateY.value > 0) {
            // eslint-disable-next-line react-hooks/immutability
            translateY.value = withSpring(0, springs.gentle);
          }
        }),
    // Shared value is a stable ref; the gesture only needs to rebuild when
    // dismissal is disabled or the close callback changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [dismissible, onClose],
  );

  return (
    <Modal
      visible={mounted}
      transparent
      animationType="none"
      statusBarTranslucent
      // Android's back button. Must respect `dismissible`, otherwise a sheet
      // that intentionally blocks closing during a request (add-playlist)
      // still disappears when the user presses back.
      onRequestClose={() => {
        if (dismissible) onClose();
      }}>
      <GestureHandlerRootView style={styles.root}>
        <Animated.View style={[styles.backdrop, backdropStyle]}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={dismissible ? onClose : undefined}
            accessibilityRole={dismissible ? 'button' : undefined}
            accessibilityLabel={dismissible ? 'Dismiss' : undefined}
            // When the sheet cannot be dismissed the backdrop is inert — it
            // must also disappear from the accessibility tree, or VoiceOver
            // lands on a "Dismiss" button that does nothing.
            accessibilityElementsHidden={!dismissible}
            importantForAccessibility={dismissible ? 'auto' : 'no-hide-descendants'}
          />
        </Animated.View>

        <KeyboardAvoidingView
          style={styles.keyboard}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          pointerEvents="box-none">
          <Animated.View
            style={[
              styles.sheet,
              {
                maxHeight,
                marginBottom:
                  keyboardHeight > 0 ? keyboardHeight : Math.max(insets.bottom, spacing.lg),
              },
              sheetStyle,
            ]}
            // Traps VoiceOver focus inside the sheet. The role is deliberately
            // absent: these sheets contain forms and pickers, so "menu" was
            // both wrong and misleading to screen readers.
            accessibilityViewIsModal
            importantForAccessibility="yes">
            <GestureDetector gesture={dragGesture}>
              <View
                style={styles.handleArea}
                accessible={dismissible}
                accessibilityRole={dismissible ? 'button' : undefined}
                accessibilityLabel={dismissible ? 'Dismiss sheet' : undefined}
                accessibilityHint={
                  dismissible ? 'Drag down, or double tap to close' : undefined
                }
                onAccessibilityTap={dismissible ? onClose : undefined}>
                <View style={styles.handle} />
              </View>
            </GestureDetector>
            {children}
          </Animated.View>
        </KeyboardAvoidingView>
      </GestureHandlerRootView>
    </Modal>
  );
}

const stylesFactory = (c: ThemeColors) => StyleSheet.create({
  root: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  backdrop: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: c.scrim,
  },
  keyboard: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  sheet: {
    marginHorizontal: spacing.lg,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.lg,
    gap: spacing.md,
    borderRadius: radius.md,
    backgroundColor: c.glassStrong,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
  },
  handleArea: {
    paddingTop: spacing.sm,
    paddingBottom: spacing.xs,
    alignItems: 'center',
  },
  handle: {
    width: 42,
    height: 4,
    borderRadius: radius.pill,
    backgroundColor: c.hairlineSoft,
  },
});
