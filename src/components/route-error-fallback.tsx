import { router } from 'expo-router';
import { useEffect } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { control, radius, spacing, type } from '@/constants/tokens';
import { recordError } from '@/state/diagnostics';
import { useThemedColors } from '@/theme';

export function RouteErrorFallback({
  error,
  retry,
  screen,
}: {
  error: Error;
  retry: () => void;
  screen: string;
}) {
  const colors = useThemedColors();

  useEffect(() => {
    void recordError(`${screen} render boundary`, error, 'crash', 'render');
  }, [error, screen]);

  return (
    <View style={[styles.root, { backgroundColor: colors.bg }]}>
      <View style={[styles.card, { backgroundColor: colors.surface1, borderColor: colors.hairlineSoft }]}>
        <Text style={[styles.eyebrow, { color: colors.accent }]}>SCREEN RECOVERY</Text>
        <Text style={[styles.title, { color: colors.text }]}>This screen ran into a problem.</Text>
        <Text style={[styles.body, { color: colors.textSecondary }]}>
          Your other screens are still available. Retry this page or return home.
        </Text>
        {__DEV__ ? (
          <Text selectable style={[styles.debug, { color: colors.textSecondary }]}>
            {error.message}
          </Text>
        ) : null}
        <Pressable
          onPress={retry}
          style={[styles.primary, { backgroundColor: colors.accent }]}
          accessibilityRole="button"
          accessibilityLabel={`Retry ${screen} screen`}>
          <Text style={[styles.primaryLabel, { color: colors.onAccent }]}>Try again</Text>
        </Pressable>
        <Pressable
          onPress={() => router.replace('/home')}
          style={[styles.secondary, { borderColor: colors.hairlineSoft }]}
          accessibilityRole="button"
          accessibilityLabel="Return to home">
          <Text style={[styles.secondaryLabel, { color: colors.text }]}>Return home</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.xl },
  card: {
    width: '100%',
    maxWidth: 440,
    borderWidth: 1,
    borderRadius: radius.xl,
    padding: spacing.xl,
    gap: spacing.md,
  },
  eyebrow: { ...type.label, letterSpacing: 1 },
  title: { ...type.display },
  body: { ...type.body, lineHeight: 22 },
  debug: { ...type.bodySm, lineHeight: 18 },
  primary: {
    minHeight: control.touch,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
  },
  primaryLabel: { ...type.bodyMedium },
  secondary: {
    minHeight: control.touch,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
    borderWidth: 1,
  },
  secondaryLabel: { ...type.bodyMedium },
});
