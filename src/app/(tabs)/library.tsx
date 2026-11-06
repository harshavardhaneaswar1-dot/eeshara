import { StyleSheet, Text, View } from 'react-native';

import { LibraryTab } from '@/components/library/library-tab';
import { TabScreen } from '@/components/tabs/tab-screen';
import { colors, type } from '@/constants/tokens';

export default function LibraryRoute() {
  return (
    <TabScreen
      header={
        <View style={styles.headerWrap}>
          <Text style={styles.title} accessibilityRole="header">
            Library
          </Text>
          <Text style={styles.subtitle}>Playlists, downloads and listening stats</Text>
        </View>
      }>
      <LibraryTab />
    </TabScreen>
  );
}

const styles = StyleSheet.create({
  headerWrap: {
    gap: 2,
  },
  title: {
    ...type.display,
    color: colors.text,
  },
  subtitle: {
    ...type.bodySm,
    color: colors.textSecondary,
  },
});
