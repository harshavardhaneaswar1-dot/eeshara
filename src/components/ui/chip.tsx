import { StyleSheet, View } from 'react-native';

import { PressableScale } from '@/components/pressable-scale';
import { AppText } from '@/components/ui/text';
import { control, radius, spacing } from '@/constants/tokens';
import { type ThemeColors, useThemedStyles } from '@/theme';

type ChipProps = {
  label: string;
  selected?: boolean;
  onPress?: () => void;
  /** Overrides the visible label for screen readers when it needs context. */
  accessibilityLabel?: string;
  accessibilityHint?: string;
  /** Trailing slot, e.g. a count or dismiss glyph. */
  trailing?: React.ReactNode;
};

const HEIGHT = control.sm;
/** (48 - 32) / 2 — keeps the visual chip compact while the target stays 48dp. */
const TOUCH_INSET = Math.max(0, (control.touch - HEIGHT) / 2);

/** Filter chip. Selected state is carried by fill, not by colour alone. */
export function Chip({
  label,
  selected = false,
  onPress,
  accessibilityLabel,
  accessibilityHint,
  trailing,
}: ChipProps) {
  const styles = useThemedStyles(stylesFactory);
  return (
    <PressableScale
      onPress={onPress}
      hitSlop={TOUCH_INSET}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ selected, disabled: !onPress }}
      haptic={false}
      style={[styles.base, selected && styles.selected]}>
      <AppText
        variant="caption"
        tone={selected ? 'primary' : 'secondary'}
        numberOfLines={1}>
        {label}
      </AppText>
      {trailing ? <View style={styles.trailing}>{trailing}</View> : null}
    </PressableScale>
  );
}

const stylesFactory = (c: ThemeColors) => StyleSheet.create({
  base: {
    height: HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    backgroundColor: c.glass,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
  },
  selected: {
    backgroundColor: c.accentSoft,
    borderColor: c.accentBorder,
  },
  trailing: {
    marginLeft: spacing.sm,
  },
});
