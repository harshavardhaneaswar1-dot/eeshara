import { router } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button } from '@/components/ui';
import { RouteErrorFallback } from '@/components/route-error-fallback';
import { radius, spacing, type } from '@/constants/tokens';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';

/**
 * Catch-all for unknown or stale deep links. Without this, Expo Router falls
 * through to its own unstyled screen and the user has no route back.
 *
 * Styled with the same icon-disc + title + action pattern as `EmptyBlock`, so
 * a dead link still looks like Eeshara rather than a browser error page.
 */
export default function NotFoundScreen() {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  return (
    <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
      <View style={styles.content}>
        <View style={styles.disc}>
          <SymbolView
            name={{ ios: 'questionmark', android: 'question_mark', web: 'question_mark' }}
            size={36}
            tintColor={tc.accent}
          />
        </View>
        <Text style={styles.code} accessibilityElementsHidden importantForAccessibility="no">
          404
        </Text>
        <Text style={styles.title} accessibilityRole="header">
          This page doesn&apos;t exist
        </Text>
        <Text style={styles.body}>
          The link may be old, or the song or playlist behind it is gone.
        </Text>
        <Button
          label="Go to home"
          onPress={() => router.replace('/home')}
          style={styles.button}
        />
      </View>
    </SafeAreaView>
  );
}

const stylesFactory = (c: ThemeColors) => StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: c.bg,
  },
  content: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.xl,
    gap: spacing.sm,
  },
  disc: {
    width: 88,
    height: 88,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.accentFaint,
    borderWidth: 1,
    borderColor: c.accentLine,
    marginBottom: spacing.sm,
  },
  code: {
    ...type.overline,
    color: c.accent,
    letterSpacing: 2,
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
    maxWidth: 300,
  },
  button: {
    marginTop: spacing.lg,
  },
});


export function ErrorBoundary({ error, retry }: { error: Error; retry: () => void }) {
  return <RouteErrorFallback error={error} retry={retry} screen="not-found" />;
}
