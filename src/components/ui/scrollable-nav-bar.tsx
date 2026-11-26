import type { ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { spacing, type } from '@/constants/tokens';
import { type ThemeColors, useThemedStyles } from '@/theme';

type ScrollableNavBarProps = {
  /** Title shown in the bar — the track title in the player page. */
  title: string;
  /** Height of the bar when it is collapsed/frozen. */
  headerHeight?: number;
  /** Optional trailing element (e.g. a model picker or menu button). */
  right?: ReactNode;
};

/**
 * Apple-style nav bar for music screens.
 *
 * Self-contained on purpose: `react-native-scrollable-navigation-bar` calls the
 * removed `StatusBar.setTranslucent` API at import time and crashes on this
 * RN/Expo version. This component keeps the same visual (centered title on a
 * translucent surface, hairline divider) without that dependency.
 */
export function ScrollableNavBar({ title, headerHeight = 56, right }: ScrollableNavBarProps) {
  const styles = useThemedStyles(stylesFactory);

  return (
    <View style={[styles.bar, { height: headerHeight }]}>
      <View style={styles.side} />
      <Text numberOfLines={1} style={styles.title} accessibilityRole="header">
        {title}
      </Text>
      <View style={[styles.side, styles.right]}>{right}</View>
    </View>
  );
}

const stylesFactory = (c: ThemeColors) =>
  StyleSheet.create({
    bar: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: spacing.md,
      backgroundColor: c.glassWeak,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: c.hairlineSoft,
    },
    side: {
      width: 44,
    },
    right: {
      alignItems: 'flex-end',
    },
    title: {
      ...type.label,
      flex: 1,
      textAlign: 'center',
      color: c.text,
    },
  });
