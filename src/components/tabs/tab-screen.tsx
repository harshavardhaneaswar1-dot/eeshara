import type { ReactNode } from 'react';
import { Platform, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import { ArtworkVisibilityProvider } from '@/components/artwork-visibility';
import { TabBackdrop } from '@/components/backdrops/tab-backdrop';
import { NowPlayingBubble } from '@/components/now-playing-bubble';
import { layout, spacing } from '@/constants/tokens';
import { type ThemeColors, useThemedStyles } from '@/theme';

type TabScreenProps = {
  children: ReactNode;
  /** Sticky tab header (title, actions, or the search field). */
  header?: ReactNode;
  /** Search's header is shorter than a title row. */
  compactHeader?: boolean;
  /** Assistant hosts the mini-player inline above its composer. */
  showMiniPlayer?: boolean;
  contentStyle?: StyleProp<ViewStyle>;
};

/**
 * Shared shell for the five tab routes.
 *
 * Native tabs own the bottom system inset and tab bar, so this shell only
 * claims the top safe area. The floating mini-player is anchored just above
 * the native tab bar: Android's native-tabs host already insets the screen
 * above it, while on iOS the screen extends behind the bar and needs the
 * measured bar height.
 *
 * The cover wash from the player carries across every tab, so the shell and
 * the player share one atmosphere instead of a flat page colour.
 */
export function TabScreen({
  children,
  header,
  compactHeader = false,
  showMiniPlayer = true,
  contentStyle,
}: TabScreenProps) {
  const styles = useThemedStyles(stylesFactory);
  const insets = useSafeAreaInsets();
  const bubbleBottom = Platform.OS === 'ios' ? layout.tabBar + insets.bottom : 0;

  return (
    <ArtworkVisibilityProvider>
      <SafeAreaView style={styles.safeArea} edges={['top']}>
        <TabBackdrop />
        {header ? (
          <View style={[styles.header, compactHeader && styles.headerCompact]}>{header}</View>
        ) : null}
        <View style={[styles.body, contentStyle]}>{children}</View>
        {showMiniPlayer && (
          <View
            pointerEvents="box-none"
            style={[styles.bubbleDock, { bottom: bubbleBottom }]}>
            <NowPlayingBubble />
          </View>
        )}
      </SafeAreaView>
    </ArtworkVisibilityProvider>
  );
}

const stylesFactory = (c: ThemeColors) => StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: c.bg,
  },
  header: {
    minHeight: 80,
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.sm,
  },
  headerCompact: {
    minHeight: 0,
    paddingVertical: 6,
  },
  body: {
    flex: 1,
    paddingHorizontal: spacing.lg,
    overflow: 'hidden',
  },
  bubbleDock: {
    position: 'absolute',
    left: 0,
    right: 0,
  },
});
