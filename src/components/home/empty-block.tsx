import { SymbolView, type AndroidSymbol, type SFSymbol } from 'expo-symbols';
import { StyleSheet, Text, View } from 'react-native';

import { PressableScale } from '@/components/pressable-scale';
import { control, radius, spacing, type } from '@/constants/tokens';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';

type BlockIcon = { ios: SFSymbol; android: AndroidSymbol; web: AndroidSymbol };

type EmptyBlockProps = {
  icon: BlockIcon;
  title: string;
  body: string;
  actionLabel?: string;
  onAction?: () => void;
  tone?: 'neutral' | 'danger';
};

export function EmptyBlock({ icon, title, body, actionLabel, onAction, tone }: EmptyBlockProps) {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  return (
    <View style={[styles.wrap, tone === 'danger' && styles.wrapDanger]}>
      <View style={styles.icon}>
        <SymbolView name={icon} size={26} tintColor={tone === 'danger' ? tc.danger : tc.textSecondary} />
      </View>
      <Text style={styles.title} accessibilityRole="header">
        {title}
      </Text>
      <Text style={styles.body}>{body}</Text>
      {actionLabel && onAction && (
        <PressableScale
          onPress={onAction}
          style={styles.action}
          accessibilityRole="button"
          accessibilityLabel={actionLabel}>
          <Text style={styles.actionLabel}>{actionLabel}</Text>
        </PressableScale>
      )}
    </View>
  );
}

const stylesFactory = (c: ThemeColors) => StyleSheet.create({
  wrap: {
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.xl,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.md,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
  },
  wrapDanger: {
    borderColor: c.dangerBorder,
    backgroundColor: c.dangerSoft,
  },
  icon: {
    width: 56,
    height: 56,
    borderRadius: radius.pill,
    backgroundColor: c.glass,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    ...type.heading,
    color: c.text,
    textAlign: 'center',
  },
  body: {
    ...type.bodySm,
    color: c.textSecondary,
    textAlign: 'center',
    maxWidth: 300,
  },
  action: {
    marginTop: spacing.sm,
    height: control.md,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.pill,
    backgroundColor: c.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionLabel: {
    ...type.button,
    color: c.accentInk,
  },
});
