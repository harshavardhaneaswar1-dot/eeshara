import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Modal,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
  type DimensionValue,
} from 'react-native';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import { useKeyboardHandler } from 'react-native-keyboard-controller';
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

import { control, motion, radius, spacing, springs } from '@/constants/tokens';
import { type ThemeColors, useThemedStyles } from '@/theme';

type AnimatedSheetProps = {
  visible: boolean;
  onClose: () => void;
  children: ReactNode;
  /** Cap for tall content; the sheet still hugs shorter content. */
  maxHeight?: DimensionValue;
  /** Disable backdrop and drag dismissal while a request is in flight. */
  dismissible?: boolean;
  /** Slide up from the bottom (default) or in from the left as a full-height drawer. */
  side?: 'bottom' | 'left';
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
  side = 'bottom',
}: AnimatedSheetProps) {
  const styles = useThemedStyles(stylesFactory);
  const insets = useSafeAreaInsets();
  const { height: windowHeight, width: windowWidth } = useWindowDimensions();
  const isLeft = side === 'left';
  const hiddenOffset = isLeft ? windowWidth : windowHeight;
  const reduceMotion = useReducedMotion();
  const [mounted, setMounted] = useState(visible);
  const translateY = useSharedValue(hiddenOffset);
  /** Positive, frame-synced IME height. Never added to the safe-area inset. */
  const imeHeight = useSharedValue(0);
  /** True from the moment a dismissal is requested until it settles. */
  const closingRef = useRef(false);

  // KeyboardProvider feeds frame-synced move events on both platforms. One
  // positive height drives the sheet's margin, so Android never gets both a
  // resized window and a manual lift.
  useKeyboardHandler(
    {
      onStart: (event) => {
        'worklet';
        imeHeight.value = Math.max(0, event.height);
      },
      onMove: (event) => {
        'worklet';
        imeHeight.value = Math.max(0, event.height);
      },
      onInteractive: (event) => {
        'worklet';
        imeHeight.value = Math.max(0, event.height);
      },
      onEnd: (event) => {
        'worklet';
        imeHeight.value = Math.max(0, event.height);
      },
    },
    [imeHeight],
  );

  const keyboardStyle = useAnimatedStyle(() => ({
    // Either the IME or the system inset, never their sum.
    marginBottom:
      imeHeight.value > 0
        ? imeHeight.value + spacing.sm
        : Math.max(insets.bottom, spacing.lg),
  }));

  // The drag's onEnd commits the close; its following onFinalize must not
  // spring the sheet back over that committed exit. Reading the ref on JS
  // keeps the flag out of the worklet boundary.
  const requestClose = useCallback(() => {
    if (!dismissible || closingRef.current) return;
    closingRef.current = true;
    onClose();
  }, [dismissible, onClose]);

  const settleAfterDrag = useCallback(() => {
    if (!closingRef.current && translateY.value > 0) {
      // eslint-disable-next-line react-hooks/immutability
      translateY.value = withSpring(0, springs.gentle);
    }
  }, [translateY]);

  useEffect(() => {
    closingRef.current = !visible;
    if (visible) {
      if (!mounted) {
        // eslint-disable-next-line react-hooks/immutability
        translateY.value = hiddenOffset;
        // Deferred to avoid a synchronous setState inside the effect.
        const timer = setTimeout(() => setMounted(true), 0);
        return () => clearTimeout(timer);
      }
      translateY.value = reduceMotion ? 0 : withSpring(0, springs.gentle);
      return;
    }

    if (!mounted) return;
    translateY.value = withTiming(
      hiddenOffset,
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
  }, [visible, mounted, hiddenOffset, reduceMotion]);

  const backdropStyle = useAnimatedStyle(() => ({
    opacity: interpolate(
      translateY.value,
      [0, Math.max(hiddenOffset, 1)],
      [1, 0],
      Extrapolation.CLAMP,
    ),
  }));

  const sheetStyle = useAnimatedStyle(() => ({
    transform: [isLeft ? { translateX: translateY.value } : { translateY: translateY.value }],
  }));

  const dragGesture = useMemo(
    () =>
      Gesture.Pan()
        .enabled(dismissible)
        .activeOffsetY(isLeft ? [-10000, 10000] : 8)
        .activeOffsetX(isLeft ? -8 : [-10000, 10000])
        .failOffsetX(isLeft ? [-10000, 10000] : [-24, 24])
        .failOffsetY(isLeft ? [-24, 24] : [-10000, 10000])
        .onUpdate((event) => {
          // eslint-disable-next-line react-hooks/immutability
          translateY.value = isLeft
            ? Math.min(0, event.translationX)
            : Math.max(0, event.translationY);
        })
        // The close callback deliberately reads a ref to avoid crossing the UI
        // thread boundary; this gesture is created with that JS callback.
        // eslint-disable-next-line react-hooks/refs
        .onEnd((event) => {
          const shouldClose = isLeft
            ? event.translationX < -CLOSE_DISTANCE || event.velocityX < -CLOSE_VELOCITY
            : event.translationY > CLOSE_DISTANCE || event.velocityY > CLOSE_VELOCITY;
          if (shouldClose) {
            runOnJS(requestClose)();
          } else {
            // eslint-disable-next-line react-hooks/immutability
            translateY.value = withSpring(0, springs.gentle);
          }
        })
        // Cancelled gestures never reach onEnd. Without this the sheet could
        // stay parked halfway up the screen until the next open/close.
        // eslint-disable-next-line react-hooks/refs
        .onFinalize(() => {
          runOnJS(settleAfterDrag)();
        }),
    // Shared value is a stable ref; the gesture only needs to rebuild when
    // dismissal is disabled or the close callback changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [dismissible, requestClose, settleAfterDrag],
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
      onRequestClose={requestClose}>
      <GestureHandlerRootView style={[styles.root, isLeft && styles.rootLeft]}>
        <Animated.View style={[styles.backdrop, backdropStyle]}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={dismissible ? requestClose : undefined}
            accessibilityRole={dismissible ? 'button' : undefined}
            accessibilityLabel={dismissible ? 'Dismiss' : undefined}
            // When the sheet cannot be dismissed the backdrop is inert — it
            // must also disappear from the accessibility tree, or VoiceOver
            // lands on a "Dismiss" button that does nothing.
            accessibilityElementsHidden={!dismissible}
            importantForAccessibility={dismissible ? 'auto' : 'no-hide-descendants'}
          />
        </Animated.View>

        <View style={[styles.keyboard, isLeft && styles.keyboardLeft]} pointerEvents="box-none">
          <Animated.View
            style={[
              styles.sheet,
              isLeft ? styles.sheetLeft : { maxHeight },
              !isLeft && keyboardStyle,
              isLeft && { paddingTop: Math.max(insets.top, spacing.lg) },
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
                onAccessibilityTap={dismissible ? requestClose : undefined}>
                <View style={styles.handle} />
              </View>
            </GestureDetector>
            {children}
          </Animated.View>
        </View>
      </GestureHandlerRootView>
    </Modal>
  );
}

const stylesFactory = (c: ThemeColors) => StyleSheet.create({
  root: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  rootLeft: { justifyContent: 'flex-start' },
  keyboardLeft: {
    justifyContent: 'flex-start',
    alignItems: 'stretch',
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
    backgroundColor: c.surface3,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
  },
  sheetLeft: {
    width: '86%',
    maxWidth: 380,
    height: '100%',
    marginHorizontal: 0,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.lg,
    gap: spacing.md,
    borderTopRightRadius: radius.lg,
    borderBottomRightRadius: radius.lg,
    backgroundColor: c.surface3,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
  },
  handleArea: {
    height: control.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  handle: {
    width: 42,
    height: 4,
    borderRadius: radius.pill,
    backgroundColor: c.hairlineSoft,
  },
});
