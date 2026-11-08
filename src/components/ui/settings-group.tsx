import { SymbolView, type AndroidSymbol, type SFSymbol } from 'expo-symbols';
import type { ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { PressableScale } from '@/components/pressable-scale';
import { colors, control, icon as iconSize, radius, spacing, type } from '@/constants/tokens';

/**
 * One settings section. Owns the card chrome so screens only describe content;
 * a second "settings card" style is how hubs drift apart.
 */
export function SettingsGroup({ title, children }: { title: string; children: ReactNode }) {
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
  return (
    <PressableScale
      onPress={onPress}
      style={[styles.row, tone === 'danger' && styles.rowDanger]}
      accessibilityRole={role}
      accessibilityLabel={label}
      accessibilityState={role === 'switch' ? { checked } : undefined}>
      <SymbolView
        name={icon}
        size={iconSize.sm}
        tintColor={tone === 'danger' ? colors.danger : colors.accent}
      />
      <Text style={[styles.rowLabel, tone === 'danger' && styles.rowLabelDanger]}>{label}</Text>
      {trailing ?? (
        <SymbolView
          name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }}
          size={iconSize.sm}
          tintColor={colors.textSecondary}
        />
      )}
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  group: {
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.hairlineSoft,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  groupTitle: {
    ...type.title,
    color: colors.text,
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
    backgroundColor: colors.glass,
    borderWidth: 1,
    borderColor: colors.hairlineSoft,
  },
  rowDanger: {
    backgroundColor: colors.dangerSoft,
    borderColor: colors.dangerBorder,
  },
  rowLabel: {
    ...type.bodyMedium,
    color: colors.text,
    flex: 1,
  },
  rowLabelDanger: {
    color: colors.danger,
  },
});
