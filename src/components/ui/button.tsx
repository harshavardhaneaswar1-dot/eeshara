import { ActivityIndicator, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import type { ReactNode } from 'react';

import { PressableScale } from '@/components/pressable-scale';
import { AppText } from '@/components/ui/text';
import {
  colors,
  control,
  icon as iconSize,
  opacity,
  radius,
  spacing,
} from '@/constants/tokens';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'md' | 'lg';

type ButtonProps = {
  label: string;
  onPress?: () => void;
  variant?: ButtonVariant;
  size?: ButtonSize;
  disabled?: boolean;
  loading?: boolean;
  /** Optional leading glyph — pass a rendered SymbolView. */
  icon?: ReactNode;
  fullWidth?: boolean;
  style?: StyleProp<ViewStyle>;
  accessibilityHint?: string;
};

const HEIGHT: Record<ButtonSize, number> = {
  md: control.md,
  lg: control.lg,
};

/**
 * The single primary action primitive.
 *
 * Replaces accent pills that were 40, 44, 46 and 56pt on different screens.
 * Every size meets the 44pt minimum touch target.
 */
export function Button({
  label,
  onPress,
  variant = 'primary',
  size = 'md',
  disabled = false,
  loading = false,
  icon,
  fullWidth = false,
  style,
  accessibilityHint,
}: ButtonProps) {
  const inactive = disabled || loading;

  return (
    <PressableScale
      onPress={inactive ? undefined : onPress}
      disabled={inactive}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: inactive, busy: loading }}
      style={[
        styles.base,
        { height: HEIGHT[size] },
        variantStyles[variant].container,
        fullWidth && styles.fullWidth,
        inactive && styles.inactive,
        style,
      ]}>
      <View style={styles.content}>
        {loading ? (
          <ActivityIndicator
            size="small"
            color={variant === 'primary' ? colors.onAccent : colors.text}
          />
        ) : (
          icon
        )}
        <AppText
          variant="button"
          tone={
            variant === 'primary' ? 'onAccent' : variant === 'danger' ? 'danger' : 'primary'
          }
          numberOfLines={1}
          style={icon || loading ? styles.labelWithIcon : undefined}>
          {label}
        </AppText>
      </View>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  base: {
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
    borderRadius: radius.pill,
  },
  content: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
  },
  fullWidth: {
    alignSelf: 'stretch',
  },
  inactive: {
    opacity: opacity.disabled,
  },
  labelWithIcon: {
    // keeps the label optically centred next to the glyph
    marginRight: spacing.xs,
  },
});

const variantStyles = {
  primary: StyleSheet.create({
    container: { backgroundColor: colors.accent },
  }),
  secondary: StyleSheet.create({
    container: {
      backgroundColor: colors.glass,
      borderWidth: 1,
      borderColor: colors.hairlineSoft,
    },
  }),
  ghost: StyleSheet.create({
    container: { backgroundColor: 'transparent' },
  }),
  danger: StyleSheet.create({
    container: { backgroundColor: colors.dangerSoft },
  }),
} as const;

/** Icon size that pairs with a `md` button. */
export const BUTTON_ICON_SIZE = iconSize.md;
