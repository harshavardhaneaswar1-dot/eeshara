import { router, useFocusEffect } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { HomeTab } from '@/components/home/home-tab';
import { TabScreen } from '@/components/tabs/tab-screen';
import { IconButton } from '@/components/ui';
import { radius, spacing, type } from '@/constants/tokens';
import { useNow } from '@/hooks/use-now';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';
import {
  languageLabel,
  loadPreferences,
  onLanguageChange,
  type Preferences,
} from '@/state/preferences';

/**
 * Greeting derived from a clock value rather than `Date.now()` read inline:
 * with `reactCompiler` on, an impure call during render can be frozen for the
 * screen's lifetime, leaving a greeting that never follows the hour.
 */
function timeGreeting(now: number): string {
  const hour = new Date(now).getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

export default function HomeRoute() {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const [prefs, setPrefs] = useState<Preferences | null>(null);
  const clock = useNow(60_000);

  const refreshPrefs = useCallback(() => {
    let cancelled = false;
    loadPreferences().then((value) => {
      if (!cancelled) setPrefs(value);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Settings is a *pushed* screen, so Home stays mounted behind it — a
  // load-once effect would keep the old language/name after an edit.
  useFocusEffect(refreshPrefs);
  useEffect(() => onLanguageChange(refreshPrefs), [refreshPrefs]);

  return (
    <TabScreen
      header={
        <View style={styles.row}>
          <View style={styles.greetingWrap}>
            <Text style={styles.greeting} accessibilityRole="header">
              {timeGreeting(clock)}
              {prefs?.name ? `, ${prefs.name}` : ''}
            </Text>
            <Text style={styles.tagline}>
              {prefs ? `${languageLabel(prefs.language)} · ` : ''}Your songs. Your vibe.
            </Text>
          </View>
          <View style={styles.actions}>
            <IconButton
              label="Search"
              onPress={() => router.push('/search')}
              style={styles.iconButton}>
              <SymbolView
                name={{ ios: 'magnifyingglass', android: 'search', web: 'search' }}
                size={20}
                tintColor={tc.text}
              />
            </IconButton>
            <IconButton
              label="Jam"
              onPress={() => router.push('/jam')}
              style={styles.iconButton}>
              <SymbolView
                name={{ ios: 'person.2.wave.2', android: 'groups', web: 'groups' }}
                size={20}
                tintColor={tc.text}
              />
            </IconButton>
            <IconButton
              label="Settings"
              onPress={() => router.push('/settings')}
              style={styles.iconButton}>
              <SymbolView
                name={{ ios: 'gearshape.fill', android: 'settings', web: 'settings' }}
                size={20}
                tintColor={tc.text}
              />
            </IconButton>
          </View>
        </View>
      }>
      <HomeTab language={prefs?.language ?? 'en'} />
    </TabScreen>
  );
}

const stylesFactory = (c: ThemeColors) => StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  greetingWrap: {
    flex: 1,
    minWidth: 0,
  },
  greeting: {
    ...type.displayLg,
    color: c.text,
  },
  tagline: {
    ...type.bodySm,
    color: c.textSecondary,
    marginTop: 2,
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  iconButton: {
    backgroundColor: c.surface1,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
    borderRadius: radius.pill,
  },
});
