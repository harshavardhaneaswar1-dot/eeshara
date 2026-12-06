import { StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { EmptyBlock } from '@/components/home/empty-block';
import { ScreenHeader } from '@/components/screen-header';
import { useMiniPlayerInset } from '@/hooks/use-mini-player-inset';
import { spacing } from '@/constants/tokens';
import { type ThemeColors, useThemedStyles } from '@/theme';

const CONNECTIONS_ICON = { ios: 'person.2', android: 'group', web: 'group' } as const;

/**
 * Group listening isn't wired up yet. This is an honest holding screen rather
 * than a blank page — the rest of the library stays usable in the meantime.
 */
export default function ConnectionsScreen() {
  const styles = useThemedStyles(stylesFactory);
  const bottomInset = useMiniPlayerInset();

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
      <ScreenHeader title="Connections" backLabel="Back to home" />
      <View style={[styles.body, { paddingBottom: bottomInset }]}>
        <EmptyBlock
          icon={CONNECTIONS_ICON}
          title="No connections yet"
          body="Group listening isn't available in this build. Your library, playlists and player keep working as usual."
        />
      </View>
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
      justifyContent: 'center',
      paddingHorizontal: spacing.lg,
    },
  });
