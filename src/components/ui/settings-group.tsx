import { SymbolView, type AndroidSymbol, type SFSymbol } from 'expo-symbols';
import type { ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { PressableScale } from '@/components/pressable-scale';
import { control, icon as iconSize, radius, spacing, type } from '@/constants/tokens';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';

/**
 * One settings section. Owns the card chrome so screens only describe content;
 * a second "settings card" style is how hubs drift apart.
 */
export function SettingsGroup({ title, children }: { title: string; children: ReactNode }) {
  const styles = useThemedStyles(stylesFactory);
  return (
    <View style={styles.group}>
      <Text style={styles.groupTitle} accessibilityRole="header">
        {title}
      </Text>
      {children}
    </View>
  );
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
        selected: role !== 'switch' ? checked : undefined,
        disabled,
      }}
      haptic={false}
      pressedOpacity={true}>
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
  group: {
    borderRadius: radius.md,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  groupTitle: {
    ...type.title,
    color: c.text,
    marginBottom: spacing.xs,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: control.md,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    borderRadius: radius.sm,
    backgroundColor: c.glass,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
  },
  rowDanger: {
    backgroundColor: c.dangerSoft,
    borderColor: c.dangerBorder,
  },
  rowDisabled: {
    opacity: 0.5,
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
