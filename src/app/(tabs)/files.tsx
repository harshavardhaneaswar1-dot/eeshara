import { FilesTab } from '@/components/files/files-tab';
import { TabScreen } from '@/components/tabs/tab-screen';
import { StyleSheet, Text, View } from 'react-native';

import { colors, spacing, type } from '@/constants/tokens';

export default function FilesRoute() {
  return (
    <TabScreen
      header={
        <View style={styles.headerRow}>
          <Text style={styles.title} accessibilityRole="header">
            Files
          </Text>
        </View>
      }>
      <FilesTab />
    </TabScreen>
  );
}

const styles = StyleSheet.create({
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  title: {
    ...type.display,
    color: colors.text,
  },
});
