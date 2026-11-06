import { router } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { PressableScale } from '@/components/pressable-scale';
import { colors, control, radius, spacing, type } from '@/constants/tokens';

/**
 * Catch-all for unknown or stale deep links. Without this, Expo Router falls
 * through to its own unstyled screen and the user has no route back.
 */
export default function NotFoundScreen() {
  return (
    <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
      <View style={styles.content}>
        <Text style={styles.code} accessibilityElementsHidden importantForAccessibility="no">
          404
        </Text>
        <Text style={styles.title} accessibilityRole="header">
          This page doesn&apos;t exist
        </Text>
        <Text style={styles.body}>
          The link may be old, or the song or playlist behind it is gone.
        </Text>
        <PressableScale
          onPress={() => router.replace('/home')}
          style={styles.button}
          accessibilityRole="button"
          accessibilityLabel="Go to home">
          <Text style={styles.buttonText}>Go to home</Text>
        </PressableScale>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  content: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.xl,
    gap: spacing.md,
  },
  code: {
    ...type.hero,
    color: colors.accentFaint,
  },
  title: {
    ...type.title,
    color: colors.text,
    textAlign: 'center',
  },
  body: {
    ...type.body,
    color: colors.textSecondary,
    textAlign: 'center',
    maxWidth: 300,
  },
  button: {
    minHeight: control.md,
    justifyContent: 'center',
    marginTop: spacing.lg,
    paddingHorizontal: spacing.xl,
    borderRadius: radius.pill,
    backgroundColor: colors.accent,
  },
  buttonText: {
    ...type.button,
    color: colors.onAccent,
  },
});
