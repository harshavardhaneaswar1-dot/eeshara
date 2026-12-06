import { SymbolView, type AndroidSymbol, type SFSymbol } from 'expo-symbols';
import type { ReactNode } from 'react';
import { StyleSheet, Text } from 'react-native';

import { PressableScale } from '@/components/pressable-scale';
import { ListGroup } from '@/components/ui/surface';
import { control, icon as iconSize, opacity, spacing, type } from '@/constants/tokens';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';

/**
 * One settings section. Owns the flat group chrome so screens only describe
 * content; stacking outlined cards is how hubs drift apart.
 */
export function SettingsGroup({ title, children }: { title: string; children: ReactNode }) {
  return <ListGroup title={title}>{children}</ListGroup>;
}

export type SettingsRowProps = {
  label: string;
  icon: { ios: SFSymbol; android: AndroidSymbol; web: AndroidSymbol };
  tone?: 'neutral' | 'danger';
  onPress: () => void;
  /** `switch` rows announce on/off state instead of pretending to navigate. */
  role?: 'button' | 'switch' | 'link';
  checked?: boolean;
  trailing?: ReactNode;
};

/** A single tappable settings row: icon, label, optional trailing control. */
export function SettingsRow({
  label,
  icon,
  tone = 'neutral',
  onPress,
  role = 'button',
  checked,
  trailing,
}: SettingsRowProps) {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const disabled = !onPress;
  return (
    <PressableScale
      onPress={onPress}
      disabled={disabled}
      style={[styles.row, tone === 'danger' && styles.rowDanger, disabled && styles.rowDisabled]}
      accessibilityRole={role}
      accessibilityLabel={label}
      accessibilityState={{
        checked: role === 'switch' ? checked : undefined,
        disabled,
      }}
      haptic={false}>
      <SymbolView
        name={icon}
        size={iconSize.sm}
        tintColor={tone === 'danger' ? tc.danger : tc.accent}
      />
      <Text style={[styles.rowLabel, tone === 'danger' && styles.rowLabelDanger, disabled && styles.rowLabelDisabled]}>{label}</Text>
      {trailing ?? (
        <SymbolView
          name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }}
          size={iconSize.sm}
          tintColor={tc.textSecondary}
        />
      )}
    </PressableScale>
  );
}

const stylesFactory = (c: ThemeColors) => StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: control.touch,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
  },
  rowDanger: {
    backgroundColor: c.dangerSoft,
  },
  rowDisabled: {
    opacity: opacity.disabled,
  },
  rowLabel: {
    ...type.bodyMedium,
    color: c.text,
    flex: 1,
  },
  rowLabelDanger: {
    color: c.danger,
  },
  rowLabelDisabled: {
    color: c.textSecondary,
  },
});
