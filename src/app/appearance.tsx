import { RouteErrorFallback } from '@/components/route-error-fallback';
import { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ScreenHeader } from '@/components/screen-header';
import { AutoThemeCard, ThemePreviewCard } from '@/components/theme-preview';
import { useToast } from '@/components/toast';
import { Button, SearchField } from '@/components/ui';
import { radius, spacing, type } from '@/constants/tokens';
import { setTheme, setThemeMode } from '@/state/theme';
import {
  type ThemeColors,
  usePalette,
  useThemeMode,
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
 * Six looks stay featured on the Settings card itself; this page opens on the
 * same curated set, with the rest of the collection behind a local toggle.
 * Applying a theme is instant (tap → recolour, no save step). Selection state
 * follows the live palette, so choosing a theme re-checks the card in place.
 */
export default function AppearanceScreen() {
  const styles = useThemedStyles(stylesFactory);
  const toast = useToast();
  const { id: themeId } = usePalette();
  const autoTheme = useThemeMode();
  const [showAll, setShowAll] = useState(false);
  const [query, setQuery] = useState('');

  const featured = FEATURED_THEME_IDS.map((id) => THEMES[id]);
  const rest = THEME_LIST.filter((item) => !FEATURED_THEME_IDS.includes(item.id));
  const needle = query.trim().toLowerCase();
  const filteredRest = needle
    ? rest.filter(
        (item) =>
          item.label.toLowerCase().includes(needle) || item.id.toLowerCase().includes(needle),
      )
    : rest;

  const changeTheme = (item: Palette) => {
    if (themeId === item.id) return;
    const previous = themeId;
    // Auto stays on: choosing a colour while it runs just changes the fallback.
    const fallbackOnly = autoTheme === 'auto';
    void setTheme(item.id).then(() =>
      toast({
        message: fallbackOnly
          ? `${item.label} saved as auto fallback`
          : `${item.label} theme on`,
        actionLabel: 'Undo',
        onAction: () => {
          void setTheme(previous).then(() =>
            toast(
              fallbackOnly
                ? `${THEMES[previous].label} fallback restored`
                : `${THEMES[previous].label} theme restored`,
            ),
          );
        },
      }),
    );
  };

  const toggleAutoTheme = () => {
    const next = autoTheme === 'auto' ? 'manual' : 'auto';
    void setThemeMode(next).then(() =>
      toast(
        next === 'auto'
          ? 'Auto theme on - follows each song'
          : 'Auto theme off - selected colour restored',
      ),
    );
  };

  const renderCard = (item: Palette) => (
    <ThemePreviewCard
      key={item.id}
      palette={item}
      active={themeId === item.id}
      note={autoTheme === 'auto' && themeId === item.id ? 'Fallback' : undefined}
      onPress={() => changeTheme(item)}
    />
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
          Theme
        </Text>
        <AutoThemeCard
          active={autoTheme === 'auto'}
          fallback={THEMES[themeId]}
          onPress={toggleAutoTheme}
        />

        <Text style={styles.sectionLabel} accessibilityRole="header">
          Featured
        </Text>
        <View style={styles.grid} accessibilityRole="radiogroup" accessibilityLabel="Featured themes">
          {featured.map(renderCard)}
        </View>

        <Button
          label={showAll ? 'Show fewer colours' : `Show all colours (${rest.length})`}
          variant="secondary"
          fullWidth
          onPress={() => setShowAll((value) => !value)}
          accessibilityHint={
            showAll ? 'Hides the extra palettes' : 'Reveals every available palette'
          }
          style={styles.toggle}
        />

        {showAll ? (
          <>
            <Text style={styles.sectionLabel} accessibilityRole="header">
              More colours
            </Text>
            <SearchField
              value={query}
              onChangeText={setQuery}
              placeholder="Find a colour"
              accessibilityLabel="Search all themes"
              style={styles.search}
            />
            {filteredRest.length > 0 ? (
              <View style={styles.grid} accessibilityRole="radiogroup" accessibilityLabel="More themes">
                {filteredRest.map(renderCard)}
              </View>
            ) : (
              <View style={styles.empty}>
                <Text style={styles.emptyText}>
                  No colour matches “{query.trim()}”. Try another name.
                </Text>
              </View>
            )}
          </>
        ) : null}

        <Text style={styles.hint}>
          Auto follows each song&apos;s artwork across the whole app. The selected colour is the
          fallback whenever a cover has no readable colour.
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
    paddingTop: spacing.lg,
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
    gap: spacing.md,
  },
  search: {
    marginBottom: spacing.sm,
  },
  empty: {
    paddingVertical: spacing.lg,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md2,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
    backgroundColor: c.surface1,
  },
  emptyText: {
    ...type.bodySm,
    color: c.textSecondary,
    textAlign: 'center',
  },
  toggle: {
    marginTop: spacing.sm,
  },
  hint: {
    ...type.bodySm,
    color: c.textSecondary,
    marginTop: spacing.xl,
  },
});


export function ErrorBoundary({ error, retry }: { error: Error; retry: () => void }) {
  return <RouteErrorFallback error={error} retry={retry} screen="appearance" />;
}
