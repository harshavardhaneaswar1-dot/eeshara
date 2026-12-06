import { ActivityIndicator, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import type { ReactNode } from 'react';

import { PressableScale } from '@/components/pressable-scale';
import { AppText } from '@/components/ui/text';
import { control, icon as iconSize, opacity, radius, spacing } from '@/constants/tokens';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'md' | 'lg';

type ButtonProps = {
  label: string;
  onPress?: () => void;
  variant?: ButtonVariant;
  size?: ButtonSize;
  disabled?: boolean;
  loading?: boolean;
  /** Explicit selection only — the primary variant is never "selected" by default. */
  selected?: boolean;
  /** Optional leading glyph — pass a rendered SymbolView. */
  icon?: ReactNode;
  fullWidth?: boolean;
  style?: StyleProp<ViewStyle>;
  accessibilityHint?: string;
};

const HEIGHT: Record<ButtonSize, number> = {
  md: control.touch,
  lg: control.lg,
};

/**
 * The single primary action primitive.
 *
 * Replaces accent pills that were 40, 44, 46 and 56pt on different screens.
 * Every size meets the 48dp Android touch target.
 */
export function Button({
  label,
  onPress,
  variant = 'primary',
  size = 'md',
  disabled = false,
  loading = false,
  selected,
  icon,
  fullWidth = false,
  style,
  accessibilityHint,
}: ButtonProps) {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const inactive = disabled || loading;

  // Reads the palette at render: the accent pill, the glass outline and the
  // danger wash are the three brand roles of the button.
  const container =
    variant === 'primary'
      ? { backgroundColor: tc.accent }
      : variant === 'danger'
        ? { backgroundColor: tc.dangerSoft }
        : variant === 'secondary'
          ? { backgroundColor: tc.glass, borderWidth: 1, borderColor: tc.hairlineSoft }
          : undefined;

  return (
    <PressableScale
      onPress={inactive ? undefined : onPress}
      disabled={inactive}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{
        disabled: inactive,
        busy: loading,
        ...(selected !== undefined ? { selected } : {}),
      }}
      haptic={variant === 'primary' || variant === 'danger'}
      style={[
        styles.base,
        { minHeight: HEIGHT[size] },
        container,
        fullWidth && styles.fullWidth,
        inactive && styles.inactive,
        style,
      ]}>
      <View style={styles.content}>
        {loading ? (
          <ActivityIndicator
            size="small"
            color={variant === 'primary' ? tc.onAccent : tc.text}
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

const stylesFactory = (c: ThemeColors) => StyleSheet.create({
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

/** Icon size that pairs with a `md` button. */
export const BUTTON_ICON_SIZE = iconSize.md;
