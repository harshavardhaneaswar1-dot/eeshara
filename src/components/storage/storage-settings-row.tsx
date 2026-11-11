import { SymbolView } from 'expo-symbols';
import { StyleSheet, Text, View } from 'react-native';

import { PressableScale } from '@/components/pressable-scale';
import { control, radius, spacing, type } from '@/constants/tokens';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';

type StorageSettingsRowProps = {
  onPress: () => void;
};

/**
 * Settings entry for the Storage screen. The shared SettingsRow intentionally
 * has no subtitle, but storage needs one line of consumer explanation so the
 * row does not read like another developer cache list.
 */
export function StorageSettingsRow({ onPress }: StorageSettingsRowProps) {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);

  return (
    <PressableScale
      onPress={onPress}
      style={styles.row}
      accessibilityRole="button"
      accessibilityLabel="Storage"
      accessibilityHint="See how much space downloads, artwork and temporary files use">
      <SymbolView
        name={{ ios: 'archivebox.fill', android: 'storage', web: 'storage' }}
        size={16}
        tintColor={tc.accent}
      />
      <View style={styles.text}>
        <Text style={styles.label}>Storage</Text>
        <Text style={styles.subtitle}>Downloads, artwork and temporary files</Text>
      </View>
      <SymbolView
        name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }}
        size={16}
        tintColor={tc.textSecondary}
      />
    </PressableScale>
  );
}

const stylesFactory = (c: ThemeColors) =>
  StyleSheet.create({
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
    text: {
      flex: 1,
      gap: 1,
      minWidth: 0,
    },
    label: {
      ...type.bodyMedium,
      color: c.text,
    },
    subtitle: {
      ...type.bodySm,
      color: c.textSecondary,
    },
  });
