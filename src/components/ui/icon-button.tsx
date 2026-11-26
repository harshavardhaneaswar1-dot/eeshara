import type { ReactNode } from 'react';
import { StyleSheet, type StyleProp, type ViewStyle } from 'react-native';

import { PressableScale } from '@/components/pressable-scale';
import { control, radius } from '@/constants/tokens';
import { type ThemeColors, useThemedStyles } from '@/theme';

type IconButtonProps = {
  /** Required — icon-only controls are invisible to screen readers without it. */
  label: string;
  children: ReactNode;
  onPress?: () => void;
  /** Visual diameter. The touch target is always at least 44pt. */
  size?: number;
  active?: boolean;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  accessibilityHint?: string;
};

/**
 * Square icon control with a guaranteed 44pt hit area.
 *
 * Small visual sizes get hitSlop derived from the difference, so a 28pt glyph
 * still behaves like a 44pt target.
 */
export function IconButton({
  label,
  children,
  onPress,
  size = control.md,
  active = false,
  disabled = false,
  style,
  accessibilityHint,
}: IconButtonProps) {
  const styles = useThemedStyles(stylesFactory);
  const inset = Math.max(0, (control.md - size) / 2);

  return (
    <PressableScale
      onPress={disabled ? undefined : onPress}
      disabled={disabled}
      hitSlop={inset > 0 ? inset : undefined}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled, selected: active }}
      haptic={false}
      pressedOpacity={true}
      style={[
        styles.base,
        { width: size, height: size, borderRadius: size / 2 },
        active && styles.active,
        disabled && styles.disabled,
        style,
      ]}>
      {children}
    </PressableScale>
  );
}

const stylesFactory = (c: ThemeColors) => StyleSheet.create({
  base: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  active: {
    backgroundColor: c.accentSoft,
  },
  disabled: {
    opacity: 0.4,
  },
});

/** Convenience for the common "round glass" header button. */
export const iconButtonGlassRadius = radius.pill;
