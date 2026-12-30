import { RouteErrorFallback } from '@/components/route-error-fallback';
import { StyleSheet, Text, View } from 'react-native';

import { LibraryTab } from '@/components/library/library-tab';
import { TabScreen } from '@/components/tabs/tab-screen';
import { type } from '@/constants/tokens';
import { type ThemeColors, useThemedStyles } from '@/theme';

export default function LibraryRoute() {
  const styles = useThemedStyles(stylesFactory);
  return (
    <TabScreen
      header={
        <View style={styles.headerWrap}>
          <Text style={styles.title} accessibilityRole="header">
            Library
          </Text>
          <Text style={styles.subtitle}>Playlists, downloads, favourites, history and stats</Text>
        </View>
      }>
      <LibraryTab />
    </TabScreen>
  );
}

const stylesFactory = (c: ThemeColors) => StyleSheet.create({
  headerWrap: {
    gap: 2,
  },
  title: {
    ...type.display,
    color: c.text,
  },
  subtitle: {
    ...type.bodySm,
    color: c.textSecondary,
  },
});


export function ErrorBoundary({ error, retry }: { error: Error; retry: () => void }) {
  return <RouteErrorFallback error={error} retry={retry} screen="library" />;
}
