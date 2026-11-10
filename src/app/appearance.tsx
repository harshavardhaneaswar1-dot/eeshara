import { LinearGradient } from 'expo-linear-gradient';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { PressableScale } from '@/components/pressable-scale';
import { ScreenHeader } from '@/components/screen-header';
import { useToast } from '@/components/toast';
import { control, radius, spacing, type } from '@/constants/tokens';
import { setTheme } from '@/state/theme';
import {
  type ThemeColors,
  usePalette,
  useThemedStyles,
} from '@/theme';
import {
  FEATURED_THEME_IDS,
  THEMES,
  THEME_LIST,
  type Palette,
} from '@/theme/palettes';

/**
 * Full palette picker behind Settings → Appearance → "More themes".
 *
 * Six looks stay featured on the Settings card itself; this page lists every
 * theme — the featured six first, then the rest of the collection — with the
 * same instant-apply behaviour as the Settings picker (tap → recolour, no
 * save step). Selection state follows the live palette, so choosing a theme
 * here re-checks the card in place.
 */
export default function AppearanceScreen() {
  const styles = useThemedStyles(stylesFactory);
  const toast = useToast();
  const { id: themeId } = usePalette();

  const featured = FEATURED_THEME_IDS.map((id) => THEMES[id]);
  const rest = THEME_LIST.filter((item) => !FEATURED_THEME_IDS.includes(item.id));

  const changeTheme = (item: Palette) => {
    if (themeId === item.id) return;
    void setTheme(item.id).then(() => toast(`${item.label} theme on`));
  };

  const renderCard = (item: Palette) => (
    <PressableScale
      key={item.id}
      onPress={() => changeTheme(item)}
      style={[styles.card, themeId === item.id && styles.cardActive]}
      accessibilityRole="radio"
      accessibilityState={{ checked: themeId === item.id }}
      accessibilityLabel={`${item.label} theme`}>
      <LinearGradient
        colors={item.swatch}
        start={{ x: 0, y: 0.5 }}
        end={{ x: 1, y: 0.5 }}
        style={styles.swatch}
      />
      <Text style={styles.cardLabel}>{item.label}</Text>
    </PressableScale>
  );

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
      <ScreenHeader
        title="Appearance"
        subtitle={`${THEME_LIST.length} colours · applies instantly`}
        backLabel="Back"
      />
      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}>
        <Text style={styles.sectionLabel} accessibilityRole="header">
          Featured
        </Text>
        <View style={styles.grid} accessibilityRole="radiogroup" accessibilityLabel="Featured themes">
          {featured.map(renderCard)}
        </View>

        <Text style={styles.sectionLabel} accessibilityRole="header">
          All colours
        </Text>
        <View style={styles.grid} accessibilityRole="radiogroup" accessibilityLabel="All themes">
          {rest.map(renderCard)}
        </View>

        <Text style={styles.hint}>
          Recolours buttons, the player glow and the tab tint. Dark surfaces stay dark.
        </Text>
      </ScrollView>
    </SafeAreaView>
  );
}

const stylesFactory = (c: ThemeColors) => StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: c.bg,
  },
  content: {
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.md,
    paddingBottom: spacing.xxl,
  },
  sectionLabel: {
    ...type.caption,
    color: c.textSecondary,
    marginTop: spacing.lg,
    marginBottom: spacing.sm,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  card: {
    flexGrow: 1,
    minWidth: '46%',
    minHeight: control.md,
    justifyContent: 'center',
    borderRadius: radius.sm,
    backgroundColor: c.glass,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
  },
  cardActive: {
    borderColor: c.accent,
    backgroundColor: c.accentSoft,
  },
  swatch: {
    height: 22,
    borderRadius: radius.xs,
    marginBottom: spacing.sm,
    alignSelf: 'stretch',
  },
  cardLabel: {
    ...type.bodySemiBold,
    color: c.text,
  },
  hint: {
    ...type.bodySm,
    color: c.textSecondary,
    marginTop: spacing.xl,
  },
});
