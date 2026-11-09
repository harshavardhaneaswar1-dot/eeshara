import { LinearGradient } from 'expo-linear-gradient';
import { SymbolView } from 'expo-symbols';
import { StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { control, radius, spacing, type } from '@/constants/tokens';
import type { ThemeColors } from '@/theme';
import { useThemedColors, useThemedStyles } from '@/theme';

/**
 * The player's standing chrome — the underlay behind `/player`'s content.
 *
 * Only what has a position the page cannot get wrong: the palette-driven
 * ambient gradients (theme-following background), the grab handle, and the
 * header row. These are laid out top-down before the content column, exactly
 * where the real page lays them out, so the shell and the real chrome can
 * never drift apart.
 *
 * There is deliberately NO estimated geometry — no artwork frame, meta pills
 * or deck silhouettes. The page centre-centres that content in a ScrollView
 * (`flexGrow` + `justifyContent: 'center'`), so its position is computed at
 * layout time and a pre-painted guess could only ever ghost misaligned.
 * Those pieces arrive with the real content instead, at real positions.
 *
 * Purely presentational — `pointerEvents: 'none'` from end to end. The real
 * page's interactive tree lives above it.
 */
export function PlayerShell() {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const insets = useSafeAreaInsets();

  // Palette-driven gradients — the ambient glow behind the artwork and the
  // bottom scrim, derived identically to the real page.
  const pageGradient: [string, string, string] = [tc.ambientViolet, tc.ambientFade, tc.bg];
  const bottomScrim: [string, string] = [tc.fade.scrim, tc.scrim];

  return (
    <View
      pointerEvents="none"
      style={[styles.host, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
      <LinearGradient colors={pageGradient} style={StyleSheet.absoluteFill} />
      <LinearGradient colors={bottomScrim} style={StyleSheet.absoluteFill} />

      {/* The only page-gesture surface, exactly where the real handle sits. */}
      <View style={styles.dragHandleZone}>
        <View style={styles.dragHandle} />
      </View>

      {/* Header chrome — these are instant in the real page too, so the
          shell draws them for real rather than as ghosts. */}
      <View style={styles.header}>
        <View style={styles.headerButton}>
          <SymbolView
            name={{ ios: 'chevron.down', android: 'keyboard_arrow_down', web: 'expand_more' }}
            size={26}
            tintColor={tc.text}
          />
        </View>
        <View style={styles.headerCenter} pointerEvents="none">
          <View style={styles.nowPlaying}>
            <View style={styles.liveDot} />
            <Text style={styles.headerLabel}>NOW PLAYING</Text>
          </View>
        </View>
        <View style={styles.headerActions}>
          <View style={styles.headerButton}>
            <SymbolView
              name={{ ios: 'ellipsis', android: 'more_horiz', web: 'more_horiz' }}
              size={22}
              tintColor={tc.textSecondary}
            />
          </View>
          <View style={styles.headerButton}>
            <SymbolView
              name={{ ios: 'moon', android: 'dark_mode', web: 'dark_mode' }}
              size={20}
              tintColor={tc.textSecondary}
            />
          </View>
        </View>
      </View>
    </View>
  );
}

const stylesFactory = (c: ThemeColors) =>
  StyleSheet.create({
    host: {
      position: 'absolute',
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      backgroundColor: c.bg,
    },
    dragHandleZone: {
      alignItems: 'center',
      paddingTop: spacing.sm,
      paddingBottom: spacing.xs,
    },
    dragHandle: {
      width: 36,
      height: 5,
      borderRadius: 2.5,
      backgroundColor: c.surfaceRaised,
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: spacing.lg,
      minHeight: 46,
      position: 'relative',
    },
    headerButton: {
      width: control.md,
      height: control.md,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: radius.pill,
    },
    headerActions: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.xs,
    },
    headerCenter: {
      position: 'absolute',
      left: 0,
      right: 0,
      top: 0,
      bottom: 0,
      alignItems: 'center',
      justifyContent: 'center',
    },
    nowPlaying: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
    },
    liveDot: {
      width: 5,
      height: 5,
      borderRadius: radius.dot,
      backgroundColor: c.accent,
    },
    headerLabel: {
      ...type.overline,
      color: c.textSecondary,
      letterSpacing: 1.8,
    },
  });
