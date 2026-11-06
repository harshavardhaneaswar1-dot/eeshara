import { router } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { StyleSheet, Text, View } from 'react-native';

import { PressableScale } from '@/components/pressable-scale';
import { colors, radius, spacing, type } from '@/constants/tokens';

type ScreenHeaderProps = {
  title: string;
  subtitle?: string;
  backLabel?: string;
  onBack?: () => void;
  right?: React.ReactNode;
};

function defaultBack() {
  if (router.canGoBack()) router.back();
  else router.replace('/home');
}

/** Single header pattern for all pushed screens: back + title/subtitle + optional actions. */
export function ScreenHeader({ title, subtitle, backLabel = 'Back', onBack, right }: ScreenHeaderProps) {
  return (
    <View style={styles.header}>
      <PressableScale
        onPress={onBack ?? defaultBack}
        hitSlop={10}
        style={styles.headerButton}
        accessibilityRole="button"
        accessibilityLabel={backLabel}>
        <SymbolView
          name={{ ios: 'chevron.left', android: 'arrow_back', web: 'arrow_back' }}
          size={24}
          tintColor={colors.text}
        />
      </PressableScale>
      <View style={styles.headerText}>
        <Text numberOfLines={1} style={styles.headerTitle} accessibilityRole="header">
          {title}
        </Text>
        {subtitle ? (
          <Text numberOfLines={1} style={styles.headerSubtitle}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {right ? <View style={styles.headerRight}>{right}</View> : <View style={styles.headerSpacer} />}
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    minHeight: 56,
  },
  headerButton: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.lg,
  },
  headerRight: {
    minWidth: 44,
    height: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: spacing.xs,
  },
  headerText: {
    flex: 1,
    alignItems: 'center',
  },
  headerTitle: {
    ...type.heading,
    color: colors.text,
    textAlign: 'center',
  },
  headerSubtitle: {
    ...type.bodySm,
    color: colors.textSecondary,
    marginTop: 1,
    textAlign: 'center',
  },
  headerSpacer: {
    width: 44,
  },
});
