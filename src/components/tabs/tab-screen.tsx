import { LinearGradient } from 'expo-linear-gradient';
import type { ReactNode } from 'react';
import { Platform, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import { ArtworkVisibilityProvider } from '@/components/artwork-visibility';
import { NowPlayingBubble } from '@/components/now-playing-bubble';
import { layout, spacing } from '@/constants/tokens';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';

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
 */
export function TabScreen({
  children,
  header,
  compactHeader = false,
  showMiniPlayer = true,
  contentStyle,
}: TabScreenProps) {
  const styles = useThemedStyles(stylesFactory);
  const tc = useThemedColors();
  // Home's ambient light, layered behind every tab: a violet wash that fades
  // into the flat background by mid-screen, plus a faint glow behind the
  // greeting. Re-derived from the palette on every theme switch.
  const ambientTop: [string, string] = [tc.ambientVioletSoft, tc.fade.violet];
  const ambientGlow: [string, string] = [tc.accentFaint, tc.fade.accent];
  const insets = useSafeAreaInsets();
  const bubbleBottom = Platform.OS === 'ios' ? layout.tabBar + insets.bottom : 0;

  return (
    <ArtworkVisibilityProvider>
      <SafeAreaView style={styles.safeArea} edges={['top']}>
        <LinearGradient
          pointerEvents="none"
          colors={ambientTop}
          start={{ x: 0.5, y: 0 }}
          end={{ x: 0.5, y: 1 }}
          style={styles.ambientTop}
        />
        <LinearGradient
          pointerEvents="none"
          colors={ambientGlow}
          start={{ x: 0.5, y: 0 }}
          end={{ x: 0.5, y: 1 }}
          style={styles.ambientGlow}
        />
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
  ambientTop: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    height: 420,
  },
  ambientGlow: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    height: 220,
  },
  header: {
    minHeight: 76,
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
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
