import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { SafeAreaView, type Edge } from 'react-native-safe-area-context';

import { layout, spacing } from '@/constants/tokens';
import { type ThemeColors, useThemedStyles } from '@/theme';

type ScreenProps = {
  children: ReactNode;
  /** Sticky header rendered above the scroll area. */
  header?: ReactNode;
  scroll?: boolean;
  edges?: Edge[];
  /** Extra bottom padding. Pass `layout.miniPlayer` on routes with the dock. */
  bottomPadding?: number;
  contentContainerStyle?: StyleProp<ViewStyle>;
  style?: StyleProp<ViewStyle>;
};

/**
 * Screen shell: safe area, background, and scroll container.
 *
 * Before this existed, 16 routes repeated their own SafeAreaView plus one of
 * four different bottom paddings while a floating mini-player covered ~72pt.
 */
export function Screen({
  children,
  header,
  scroll = true,
  edges = ['top'],
  bottomPadding = spacing.xl,
  contentContainerStyle,
  style,
}: ScreenProps) {
  const styles = useThemedStyles(stylesFactory);
  const body = scroll ? (
    <ScrollView
      style={styles.flex}
      contentContainerStyle={[
        styles.content,
        { paddingBottom: bottomPadding },
        contentContainerStyle,
      ]}
      showsVerticalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag">
      {children}
    </ScrollView>
  ) : (
    <View style={[styles.flex, contentContainerStyle]}>{children}</View>
  );

  return (
    <SafeAreaView style={[styles.root, style]} edges={edges}>
      {header}
      {body}
    </SafeAreaView>
  );
}

const stylesFactory = (c: ThemeColors) => StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: c.bg,
  },
  flex: {
    flex: 1,
  },
  content: {
    paddingHorizontal: layout.screenPadding,
    paddingTop: spacing.sm,
  },
});
