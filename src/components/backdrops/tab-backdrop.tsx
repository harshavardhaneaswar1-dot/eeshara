import { useIsFocused } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import { memo } from 'react';
import { StyleSheet, View, useWindowDimensions } from 'react-native';

import { CoverWash } from '@/components/backdrops/cover-wash';
import { SoftGlow } from '@/components/backdrops/soft-glow';
import { useAppActive } from '@/hooks/use-app-active';
import { usePlayerPlayback, usePlayerTrack } from '@/state/player';
import { usePalette, useThemeMode, withAlpha } from '@/theme';

/**
 * The tab shell's atmosphere: the same cover wash the player uses, tuned for
 * content-heavy screens.
 *
 * The cover is strongest behind the header and the first shelf, then grades
 * into a deep tinted ground so section titles, search results and assistant
 * messages stay readable over it. It reads the current song itself, so a
 * track change crossfades the background without re-rendering the tab body;
 * Auto off keeps the same blooms and drift on the selected theme's colours.
 */
export const TabBackdrop = memo(function TabBackdrop() {
  const { colors, gradients } = usePalette();
  const themeMode = useThemeMode();
  const track = usePlayerTrack();
  const { playing } = usePlayerPlayback();
  const focused = useIsFocused();
  const appActive = useAppActive();
  const { width, height } = useWindowDimensions();

  const active = playing && focused && appActive;
  // `gradients.aurora` starts on the palette's ambient hue; `colors.ambientViolet`
  // is the same tone pre-alpha'd, so it cannot be fed back through `withAlpha`.
  const ambient = gradients.aurora[0];

  const glowSize = width * 1.6;
  const bloomSize = width * 1.9;

  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.root, { backgroundColor: colors.bg }]}>
      <CoverWash artwork={track?.artwork} cover={themeMode === 'auto'} active={active}>
        {/* Light behind the greeting and the first shelf. */}
        <SoftGlow
          active={active}
          color={colors.accent}
          duration={15_000}
          intensity={0.24}
          style={{
            width: glowSize,
            height: glowSize,
            left: (width - glowSize) / 2,
            top: height * 0.14 - glowSize / 2,
          }}
        />
        {/* A wide, slow bloom so the middle of long lists never goes flat. */}
        <SoftGlow
          active={active}
          color={ambient}
          duration={28_000}
          intensity={0.17}
          style={{
            width: bloomSize,
            height: bloomSize,
            left: (width - bloomSize) / 2,
            top: height * 0.64 - bloomSize / 2,
          }}
        />
      </CoverWash>

      {/* Grade: the cover is brightest behind the header, then sinks into the
          page colour before the reading zone starts. */}
      <LinearGradient
        colors={[
          withAlpha(ambient, 0.4),
          withAlpha(colors.bg, 0.3),
          withAlpha(colors.bg, 0.72),
          withAlpha(colors.bg, 0.92),
        ]}
        locations={[0, 0.3, 0.62, 1]}
        style={StyleSheet.absoluteFill}
      />
      {/* Status bar / tab header scrim - tinted with the page colour. */}
      <LinearGradient
        colors={[withAlpha(colors.bg, 0.8), withAlpha(colors.bg, 0)]}
        style={styles.topScrim}
      />
    </View>
  );
});

const styles = StyleSheet.create({
  root: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    overflow: 'hidden',
  },
  topScrim: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: '24%',
  },
});
