import { SymbolView } from 'expo-symbols';
import { useCallback, useRef, useState } from 'react';
import {
  StyleSheet,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';

import { PressableScale } from '@/components/pressable-scale';
import { control, motion, radius, spacing, shadow } from '@/constants/tokens';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';

/**
 * Distance a list must be scrolled before the shortcut appears. Long enough
 * that short screens never show it, short enough that the first shelf of a
 * deep Home feed does not hide it for half the scroll.
 */
const DEFAULT_THRESHOLD = 720;

/**
 * Tracks whether a list has scrolled past `threshold`.
 *
 * Reads the offset straight from the scroll event so no per-frame state is
 * committed: `visible` only flips when the threshold is actually crossed.
 * Attach `onScroll` to the list and `scrollEventThrottle={16}` beside it.
 */
export function useBackToTop(threshold = DEFAULT_THRESHOLD) {
  const [visible, setVisible] = useState(false);
  const shown = useRef(false);

  const onScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const next = event.nativeEvent.contentOffset.y > threshold;
      if (next === shown.current) return;
      shown.current = next;
      setVisible(next);
    },
    [threshold],
  );

  return { visible, onScroll };
}

type BackToTopButtonProps = {
  visible: boolean;
  onPress: () => void;
  /** Distance from the screen bottom — clears the mini-player / dock. */
  bottom: number;
};

/** Floating 48dp shortcut back to the top of a long list. */
export function BackToTopButton({ visible, onPress, bottom }: BackToTopButtonProps) {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);

  if (!visible) return null;

  return (
    <Animated.View
      entering={FadeIn.duration(motion.fast)}
      exiting={FadeOut.duration(motion.fast)}
      style={[styles.dock, { bottom }]}
      pointerEvents="box-none">
      <PressableScale
        onPress={onPress}
        style={styles.button}
        accessibilityRole="button"
        accessibilityLabel="Back to top"
        accessibilityHint="Scrolls this list back to the beginning">
        <SymbolView
          name={{ ios: 'arrow.up', android: 'arrow_upward', web: 'arrow_upward' }}
          size={20}
          tintColor={tc.text}
        />
      </PressableScale>
    </Animated.View>
  );
}

const stylesFactory = (c: ThemeColors) =>
  StyleSheet.create({
    dock: {
      position: 'absolute',
      right: spacing.lg,
      alignItems: 'flex-end',
    },
    button: {
      width: control.touch,
      height: control.touch,
      borderRadius: radius.pill,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.surface3,
      borderWidth: 1,
      borderColor: c.hairline,
      ...shadow.floating,
    },
  });
