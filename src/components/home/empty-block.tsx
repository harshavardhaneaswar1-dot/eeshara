import { SymbolView, type AndroidSymbol, type SFSymbol } from 'expo-symbols';
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { Button } from '@/components/ui';
import { radius, spacing, type } from '@/constants/tokens';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';

type BlockIcon = { ios: SFSymbol; android: AndroidSymbol; web: AndroidSymbol };

type EmptyBlockProps = {
  icon: BlockIcon;
  title: string;
  body: string;
  actionLabel?: string;
  onAction?: () => void;
  tone?: 'neutral' | 'danger';
  style?: StyleProp<ViewStyle>;
};

/**
 * The one empty/error panel: a tinted icon disc, a short title, one sentence
 * of guidance, and an optional real button. Used by Search, Library, and the
 * queue, so an empty screen always looks like the same product.
 */
export function EmptyBlock({ icon, title, body, actionLabel, onAction, tone, style }: EmptyBlockProps) {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const danger = tone === 'danger';
  return (
    <View style={[styles.wrap, danger && styles.wrapDanger, style]}>
      <View style={[styles.icon, danger && styles.iconDanger]}>
        <SymbolView
          name={icon}
          size={28}
          tintColor={danger ? tc.danger : tc.accent}
        />
      </View>
      <Text style={styles.title} accessibilityRole="header">
        {title}
      </Text>
      <Text style={styles.body}>{body}</Text>
      {actionLabel && onAction ? (
        <Button
          label={actionLabel}
          onPress={onAction}
          variant={danger ? 'danger' : 'primary'}
          style={styles.action}
        />
      ) : null}
    </View>
  );
}

const stylesFactory = (c: ThemeColors) => StyleSheet.create({
  wrap: {
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.xl,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.lg,
    backgroundColor: c.surface1,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
  },
  wrapDanger: {
    borderColor: c.dangerBorder,
    backgroundColor: c.dangerSoft,
  },
  icon: {
    width: 64,
    height: 64,
    borderRadius: radius.pill,
    backgroundColor: c.accentFaint,
    borderWidth: 1,
    borderColor: c.accentLine,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.xs,
  },
  iconDanger: {
    backgroundColor: c.dangerSoft,
    borderColor: c.dangerBorder,
  },
  title: {
    ...type.title,
    color: c.text,
    textAlign: 'center',
  },
  body: {
    ...type.body,
    color: c.textSecondary,
    textAlign: 'center',
    maxWidth: 320,
  },
  action: {
    marginTop: spacing.sm,
  },
});
