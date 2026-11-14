import { StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ScreenHeader } from '@/components/screen-header';
import { useMiniPlayerInset } from '@/hooks/use-mini-player-inset';
import { type ThemeColors, useThemedStyles } from '@/theme';

/**
 * Placeholder page for the group-session feature: starting or joining a
 * session will grow inside here. Deliberately empty for now.
 */
export default function ConnectionsScreen() {
  const styles = useThemedStyles(stylesFactory);
  const bottomInset = useMiniPlayerInset();

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
      <ScreenHeader title="Connections" backLabel="Back to home" />
      <View style={[styles.body, { paddingBottom: bottomInset }]} />
    </SafeAreaView>
  );
}

const stylesFactory = (c: ThemeColors) =>
  StyleSheet.create({
    safeArea: {
      backgroundColor: c.bg,
      flex: 1,
    },
    body: {
      flex: 1,
    },
  });
