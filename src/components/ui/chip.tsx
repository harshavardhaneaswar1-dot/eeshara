import { StyleSheet, View } from 'react-native';

import { PressableScale } from '@/components/pressable-scale';
import { AppText } from '@/components/ui/text';
import { colors, radius, spacing } from '@/constants/tokens';

type ChipProps = {
  label: string;
  selected?: boolean;
  onPress?: () => void;
  /** Trailing slot, e.g. a count or dismiss glyph. */
  trailing?: React.ReactNode;
};

const HEIGHT = 32;
/** (44 - 32) / 2 — keeps the visual chip compact while the target stays 44pt. */
const TOUCH_INSET = 6;

/** Filter chip. Selected state is carried by fill, not by colour alone. */
export function Chip({ label, selected = false, onPress, trailing }: ChipProps) {
  return (
    <PressableScale
      onPress={onPress}
      hitSlop={TOUCH_INSET}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected }}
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

const styles = StyleSheet.create({
  base: {
    height: HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    backgroundColor: colors.glass,
    borderWidth: 1,
    borderColor: colors.hairlineSoft,
  },
  selected: {
    backgroundColor: colors.accentSoft,
    borderColor: colors.accentBorder,
  },
  trailing: {
    marginLeft: spacing.sm,
  },
});
