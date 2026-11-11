import { SymbolView, type AndroidSymbol, type SFSymbol } from 'expo-symbols';
import { StyleSheet, Text, View } from 'react-native';

import { Button, Surface } from '@/components/ui';
import { radius, spacing, type } from '@/constants/tokens';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';

type StorageCategoryProps = {
  icon: { ios: SFSymbol; android: AndroidSymbol; web: AndroidSymbol };
  title: string;
  detail: string;
  /** The measured size, or an honest "Size unavailable". */
  value: string;
  /** The item count / state under the size. */
  meta: string;
  actionLabel: string;
  onAction: () => void;
  actionDisabled?: boolean;
  actionLoading?: boolean;
  variant?: 'secondary' | 'danger';
  /** Shown under the header when a read or delete was only partly successful. */
  note?: string | null;
};

/**
 * One reclaimable storage category: what it is, how much it takes, and one
 * clear action. The value stays visible while the action runs so the measured
 * size can update in place instead of the row being replaced by a spinner.
 */
export function StorageCategory({
  icon,
  title,
  detail,
  value,
  meta,
  actionLabel,
  onAction,
  actionDisabled = false,
  actionLoading = false,
  variant = 'secondary',
  note,
}: StorageCategoryProps) {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);

  return (
    <Surface style={styles.card}>
      <View style={styles.header}>
        <View style={styles.iconWrap}>
          <SymbolView name={icon} size={16} tintColor={tc.accent} />
        </View>
        <View style={styles.text}>
          <Text style={styles.title}>{title}</Text>
          <Text style={styles.detail}>{detail}</Text>
        </View>
        <View style={styles.figure}>
          <Text style={styles.value} numberOfLines={1} adjustsFontSizeToFit>
            {value}
          </Text>
          <Text style={styles.meta} numberOfLines={2}>
            {meta}
          </Text>
        </View>
      </View>

      {note ? (
        <Text style={styles.note} accessibilityLiveRegion="polite">
          {note}
        </Text>
      ) : null}

      <View style={styles.actions}>
        <Button
          label={actionLabel}
          variant={variant}
          onPress={onAction}
          disabled={actionDisabled}
          loading={actionLoading}
        />
      </View>
    </Surface>
  );
}

const stylesFactory = (c: ThemeColors) =>
  StyleSheet.create({
    card: {
      gap: spacing.md,
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.md,
    },
    iconWrap: {
      width: 36,
      height: 36,
      borderRadius: radius.pill,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.accentSoft,
      borderWidth: 1,
      borderColor: c.accentBorder,
    },
    text: {
      flex: 1,
      gap: 2,
      minWidth: 0,
    },
    title: {
      ...type.bodySemiBold,
      color: c.text,
    },
    detail: {
      ...type.bodySm,
      color: c.textSecondary,
    },
    figure: {
      maxWidth: '38%',
      alignItems: 'flex-end',
      gap: 1,
    },
    value: {
      ...type.heading,
      color: c.text,
      fontVariant: ['tabular-nums'],
      textAlign: 'right',
    },
    meta: {
      ...type.bodySm,
      color: c.textSecondary,
      textAlign: 'right',
    },
    note: {
      ...type.bodySm,
      color: c.warning,
    },
    actions: {
      flexDirection: 'row',
      justifyContent: 'flex-end',
    },
  });
