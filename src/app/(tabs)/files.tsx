import { SymbolView } from 'expo-symbols';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { AnimatedSheet } from '@/components/animated-sheet';
import { FilesTab } from '@/components/files/files-tab';
import { PressableScale } from '@/components/pressable-scale';
import { TabScreen } from '@/components/tabs/tab-screen';
import { colors, radius, spacing, type } from '@/constants/tokens';

export default function FilesRoute() {
  const [menuVisible, setMenuVisible] = useState(false);

  return (
    <>
      <TabScreen
        header={
          <View style={styles.headerRow}>
            <View style={styles.headerLeft}>
              <PressableScale
                onPress={() => setMenuVisible(true)}
                hitSlop={10}
                style={styles.menuButton}
                accessibilityRole="button"
                accessibilityLabel="Open files menu">
                <SymbolView
                  name={{ ios: 'line.3.horizontal', android: 'menu', web: 'menu' }}
                  size={22}
                  tintColor={colors.text}
                />
              </PressableScale>
              <Text style={styles.title} accessibilityRole="header">
                Files
              </Text>
            </View>
          </View>
        }>
        <FilesTab />
      </TabScreen>

      {/* Placeholder panel: the menu surface is ready, the actions land next. */}
      <AnimatedSheet
        visible={menuVisible}
        onClose={() => setMenuVisible(false)}
        maxHeight="60%">
        <View style={styles.sheetSpace} />
      </AnimatedSheet>
    </>
  );
}

const styles = StyleSheet.create({
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  headerLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  menuButton: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.pill,
  },
  title: {
    ...type.display,
    color: colors.text,
  },
  sheetSpace: {
    minHeight: 260,
  },
});
