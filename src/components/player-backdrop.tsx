import { LinearGradient } from 'expo-linear-gradient';
import { memo } from 'react';
import { StyleSheet, View, useWindowDimensions } from 'react-native';

import { CoverWash } from '@/components/backdrops/cover-wash';
import { SoftGlow } from '@/components/backdrops/soft-glow';
import { usePalette, withAlpha } from '@/theme';

type PlayerBackdropProps = {
  /** Current track artwork. The wash uses its 150px rendition, never the hero. */
  artwork?: string;
  /** Auto is on: paint the cover itself. Manual paints the palette light only. */
  cover: boolean;
  /** Motion grant: playing, on screen, and the app foregrounded. */
  active: boolean;
};

/**
 * The player's atmosphere: a full-page wash of the current cover.
 *
 * The cover layer is shared with the tab shell (`CoverWash`); the player adds
 * an accent bloom where the artwork floats and a wider ambient bloom under the
 * console, then grades the whole page so the header, title and transport keep
 * their contrast. With Auto off there is no cover layer; the same blooms and
 * drift run on the selected theme instead.
 */
export const PlayerBackdrop = memo(function PlayerBackdrop({
  artwork,
  cover,
  active,
}: PlayerBackdropProps) {
  const { colors, gradients } = usePalette();
  const { width, height } = useWindowDimensions();
  // `gradients.aurora` starts on the palette's ambient hue; `colors.ambientViolet`
  // is the same tone pre-alpha'd, so it cannot be fed back through `withAlpha`.
  const ambient = gradients.aurora[0];

  const haloSize = Math.min(width * 1.45, height * 0.7);
  const bloomSize = width * 1.7;

  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.root, { backgroundColor: colors.bg }]}>
      <CoverWash artwork={artwork} cover={cover} active={active}>
        {/* Light spilling from behind the artwork. The hero floats on this. */}
        <SoftGlow
          active={active}
          color={colors.accent}
          duration={11_000}
          intensity={0.34}
          style={{
            width: haloSize,
            height: haloSize,
            left: (width - haloSize) / 2,
            top: height * 0.37 - haloSize / 2,
          }}
        />
        {/* A wider, slower bloom under the console so the glass has depth. */}
        <SoftGlow
          active={active}
          color={ambient}
          duration={32_000}
          intensity={0.3}
          style={{
            width: bloomSize,
            height: bloomSize,
            left: (width - bloomSize) / 2,
            top: height * 0.84 - bloomSize / 2,
          }}
        />
      </CoverWash>

      {/* Palette grade: saturates the top, then sinks toward the page colour
          so the title and the console always sit on deep ground. */}
      <LinearGradient
        colors={[
          withAlpha(ambient, 0.34),
          withAlpha(colors.bg, 0.2),
          withAlpha(colors.bg, 0.62),
          withAlpha(colors.bg, 0.9),
        ]}
        locations={[0, 0.34, 0.68, 1]}
        style={StyleSheet.absoluteFill}
      />
      {/* Status bar / header scrim - tinted with the page colour, never grey. */}
      <LinearGradient
        colors={[withAlpha(colors.bg, 0.85), withAlpha(colors.bg, 0)]}
        style={styles.topScrim}
      />
      {/* Keeps the transport readable without flattening the wash behind it. */}
      <LinearGradient
        colors={[withAlpha(colors.bg, 0), withAlpha(colors.bg, 0.5)]}
        style={styles.bottomScrim}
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
    height: '28%',
  },
  bottomScrim: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: '32%',
  },
});
