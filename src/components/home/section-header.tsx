import { SymbolView, type AndroidSymbol, type SFSymbol } from 'expo-symbols';
import { StyleSheet, Text, View } from 'react-native';

import { PressableScale } from '@/components/pressable-scale';
import { control, radius, spacing, type } from '@/constants/tokens';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';

type HeaderIcon = { ios: SFSymbol; android: AndroidSymbol; web: AndroidSymbol };

type SectionHeaderProps = {
  title: string;
  caption?: string;
  /** Small flat themed chip that gives each shelf its own identity. */
  icon?: HeaderIcon;
  seeAllLabel?: string;
  onSeeAll?: () => void;
};

/**
 * Shelf heading: a small tinted icon, the title (with an optional caption),
 * and a quiet pill link on the right. The link is a real 32dp control with a
 * chevron instead of an inline text nudge.
 */
export function SectionHeader({
  title,
  caption,
  icon,
  seeAllLabel = 'See all',
  onSeeAll,
}: SectionHeaderProps) {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  return (
    <View style={styles.row}>
      {icon && (
        <View style={styles.iconChip}>
          <SymbolView name={icon} size={16} tintColor={tc.accent} />
        </View>
      )}
      <View style={styles.titleWrap}>
        <Text style={styles.title} accessibilityRole="header">
          {title}
        </Text>
        {caption ? (
          <Text numberOfLines={1} style={styles.caption}>
            {caption}
          </Text>
        ) : null}
      </View>
      {onSeeAll && (
        <PressableScale
          onPress={onSeeAll}
          hitSlop={spacing.sm}
          style={styles.link}
          accessibilityRole="button"
          accessibilityLabel={`${seeAllLabel} — ${title}`}>
          <Text style={styles.linkLabel}>{seeAllLabel}</Text>
          <SymbolView
            name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }}
            size={13}
            tintColor={tc.accent}
          />
        </PressableScale>
      )}
    </View>
  );
}

const stylesFactory = (c: ThemeColors) => StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
    marginBottom: spacing.lg,
  },
  iconChip: {
    width: 36,
    height: 36,
    borderRadius: radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.accentFaint,
    borderWidth: 1,
    borderColor: c.accentLine,
  },
  titleWrap: {
    flex: 1,
    gap: 1,
  },
  title: {
    ...type.sectionTitle,
    color: c.text,
  },
  caption: {
    ...type.bodySm,
    color: c.textSecondary,
  },
  link: {
    height: control.sm,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xxs,
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    backgroundColor: c.accentFaint,
    borderWidth: 1,
    borderColor: c.accentLine,
  },
  linkLabel: {
    ...type.caption,
    color: c.accent,
  },
});
