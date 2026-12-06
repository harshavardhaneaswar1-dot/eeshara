import { router } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { StyleSheet, Text, View } from 'react-native';

import { PressableScale } from '@/components/pressable-scale';
import { control, radius, spacing, type } from '@/constants/tokens';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';

export type ScreenHeaderVariant = 'root' | 'page' | 'sheet';

type ScreenHeaderProps = {
  title: string;
  subtitle?: string;
  backLabel?: string;
  onBack?: () => void;
  right?: React.ReactNode;
  /** `page` keeps the back button; `root`/`sheet` drop it. Title scale is shared. */
  variant?: ScreenHeaderVariant;
};

function defaultBack() {
  if (router.canGoBack()) router.back();
  else router.replace('/home');
}

/** Single header pattern for all pushed screens: back + title/subtitle + optional actions. */
export function ScreenHeader({
  title,
  subtitle,
  backLabel = 'Back',
  onBack,
  right,
  variant = 'page',
}: ScreenHeaderProps) {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const isRoot = variant === 'root';
  const showBack = variant === 'page';
  return (
    <View style={[styles.header, isRoot && styles.root, variant === 'sheet' && styles.sheet]}>
      {showBack ? (
        <PressableScale
          onPress={onBack ?? defaultBack}
          style={styles.headerButton}
          accessibilityRole="button"
          accessibilityLabel={backLabel}>
          <SymbolView
            name={{ ios: 'chevron.left', android: 'arrow_back', web: 'arrow_back' }}
            size={24}
            tintColor={tc.text}
          />
        </PressableScale>
      ) : variant === 'sheet' ? (
        <View style={styles.headerSpacer} />
      ) : null}
      <View style={[styles.headerText, isRoot && styles.headerTextRoot]}>
        <Text
          numberOfLines={1}
          style={[styles.headerTitle, isRoot && styles.headerTitleRoot]}
          accessibilityRole="header">
          {title}
        </Text>
        {subtitle ? (
          <Text
            numberOfLines={1}
            style={[styles.headerSubtitle, isRoot && styles.headerSubtitleRoot]}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {right ? (
        <View style={styles.headerRight}>{right}</View>
      ) : isRoot ? null : (
        <View style={styles.headerSpacer} />
      )}
    </View>
  );
}

const stylesFactory = (c: ThemeColors) => StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    minHeight: control.touch + spacing.sm,
  },
  root: {
    paddingHorizontal: spacing.gutter,
  },
  sheet: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: c.hairline,
  },
  headerButton: {
    width: control.touch,
    height: control.touch,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.lg,
  },
  headerRight: {
    minWidth: control.touch,
    height: control.touch,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: spacing.xs,
  },
  headerText: {
    flex: 1,
    alignItems: 'center',
  },
  headerTextRoot: {
    alignItems: 'flex-start',
  },
  headerTitle: {
    ...type.screenTitle,
    color: c.text,
    textAlign: 'center',
  },
  headerTitleRoot: {
    textAlign: 'left',
  },
  headerSubtitle: {
    ...type.metadata,
    color: c.textSecondary,
    marginTop: spacing.xxs,
    textAlign: 'center',
  },
  headerSubtitleRoot: {
    textAlign: 'left',
  },
  headerSpacer: {
    width: control.touch,
  },
});
