import { router, useFocusEffect } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { HomeTab } from '@/components/home/home-tab';
import { SleepTimerSheet } from '@/components/home/sleep-timer-sheet';
import { PressableScale } from '@/components/pressable-scale';
import { TabScreen } from '@/components/tabs/tab-screen';
import { TrackMenuButton } from '@/components/track-menu-button';
import { control, radius, spacing, type } from '@/constants/tokens';
import { useNow } from '@/hooks/use-now';
import { usePlayerPrefs } from '@/state/player';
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
  const [timerVisible, setTimerVisible] = useState(false);

  const { sleepUntil, sleepEndOfTrack } = usePlayerPrefs();
  const sleepActive = sleepUntil !== null || sleepEndOfTrack;
  const now = useNow(15_000, sleepActive);
  const clock = useNow(60_000);
  const sleepMinutes =
    sleepUntil !== null && now > 0 ? Math.ceil(Math.max(sleepUntil - now, 0) / 60000) : null;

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

  const sleepLabel = sleepActive
    ? sleepEndOfTrack
      ? 'Sleep timer active, stops at end of track'
      : sleepMinutes !== null
        ? `Sleep timer active, ${sleepMinutes} minutes left`
        : 'Sleep timer active'
    : 'Set sleep timer';

  return (
    <>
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
              <PressableScale
                onPress={() => setTimerVisible(true)}
                style={[styles.timerPill, sleepActive && styles.timerPillActive]}
                accessibilityRole="button"
                accessibilityLabel={sleepLabel}>
                <SymbolView
                  name={{ ios: 'moon.zzz.fill', android: 'bedtime', web: 'bedtime' }}
                  size={16}
                  tintColor={sleepActive ? tc.accent : tc.textSecondary}
                />
                <Text style={[styles.timerLabel, sleepActive && styles.timerLabelActive]}>
                  {sleepActive
                    ? sleepEndOfTrack
                      ? 'At track end'
                      : `${sleepMinutes ?? 0}m left`
                    : 'Timer'}
                </Text>
              </PressableScale>
              <TrackMenuButton
                accessibilityLabel="Home options"
                options={[
                  {
                    key: 'connections',
                    label: 'Connections',
                    icon: { ios: 'link', android: 'link', web: 'link' },
                    onSelect: () => router.push('/connections'),
                  },
                  {
                    key: 'settings',
                    label: 'Settings',
                    icon: { ios: 'gearshape.fill', android: 'settings', web: 'settings' },
                    onSelect: () => router.push('/settings'),
                  },
                ]}
              />
            </View>
          </View>
        }>
        <HomeTab language={prefs?.language ?? 'en'} />
      </TabScreen>
      <SleepTimerSheet visible={timerVisible} onClose={() => setTimerVisible(false)} />
    </>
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
  timerPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: control.md,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.pill,
    backgroundColor: c.surface1,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
  },
  timerPillActive: {
    backgroundColor: c.accentFaint,
    borderColor: c.accentLine,
  },
  timerLabel: {
    ...type.label,
    color: c.textSecondary,
  },
  timerLabelActive: {
    color: c.accent,
  },
});
