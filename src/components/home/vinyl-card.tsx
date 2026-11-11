/**
 * VinylTrackCard — redesign experiment for the Home shelf card.
 *
 * Translated from the "Great UI Vinyl Album Card" (21st.dev, demo #23320):
 * a vinyl disc hides behind the square sleeve and slides out with spring
 * physics while the card is pressed.
 *
 * Translation map (web → native):
 *   hover                → press (onPressIn / onPressOut)
 *   framer-motion spring → Reanimated withSpring
 *   Tailwind rings       → stacked bordered Views
 *   CSS gradients        → expo-linear-gradient sheen
 *   fixed 500px canvas   → the 132px shelf card grid
 *
 * Revert = swap the one usage in `home-tab.tsx` back to `TrackCard`.
 */

import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { SymbolView } from 'expo-symbols';
import { memo } from 'react';
import { StyleSheet, Text, View, type ImageStyle, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withSpring } from 'react-native-reanimated';

import type { Track } from '@/api/types';
import { useVisibleArtwork } from '@/components/artwork-visibility';
import { PressableScale } from '@/components/pressable-scale';
import { SQUARE_CARD_WIDTH } from '@/components/home/cards';
import { fonts, radius, shadow, spacing, type } from '@/constants/tokens';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';
import { thumbArtwork } from '@/utils/thumb-artwork';

const CARD = SQUARE_CARD_WIDTH;
const DISC_SPRING = { stiffness: 90, damping: 15, mass: 1 };
const PEEK = 26;
const SPIN_DEG = 200;
const LABEL = 46;

type CardProps = {
  onPress: () => void;
};

function VinylTrackCardImpl({ track, onPress }: { track: Track } & CardProps) {
  const styles = useThemedStyles(vinylStylesFactory);
  const tc = useThemedColors();
  const reduceMotion = useReducedMotion();
  const press = useSharedValue(0);

  const showDisc = () => {
    if (!reduceMotion) press.value = withSpring(1, DISC_SPRING);
  };
  const hideDisc = () => {
    if (!reduceMotion) press.value = withSpring(0, DISC_SPRING);
  };

  const discStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: press.value * PEEK },
      { rotate: `${press.value * SPIN_DEG}deg` },
    ],
  }));

  const sleeveStyle = useAnimatedStyle(() => ({
    transform: [
      { rotate: `${press.value * -3}deg` },
      { translateX: press.value * -4 },
      { scale: 1 - press.value * 0.015 },
    ],
  }));

  return (
    <View style={styles.square}>
      <PressableScale
        onPress={onPress}
        onPressIn={showDisc}
        onPressOut={hideDisc}
        style={styles.press}
        accessibilityRole="button"
        accessibilityLabel={`${track.title} by ${track.artist}`}>
        <View style={styles.stage}>
          <Animated.View style={[styles.disc, discStyle]}>
            <View style={[styles.ring, styles.ring1]} />
            <View style={[styles.ring, styles.ring2]} />
            <View style={[styles.ring, styles.ring3]} />
            <View style={[styles.ring, styles.ring4]} />
            <VinylLabel uri={track.artwork} />
            <LinearGradient
              colors={['transparent', tc.accent, 'transparent']}
              style={styles.sheenA}
            />
            <LinearGradient
              colors={['transparent', tc.accent, 'transparent']}
              style={styles.sheenB}
            />
          </Animated.View>
          <Animated.View style={[styles.sleeve, sleeveStyle]}>
            <Art uri={track.artwork} style={styles.sleeveArt} />
          </Animated.View>
        </View>
        <Text numberOfLines={2} style={styles.title}>
          {track.title}
        </Text>
        <Text numberOfLines={1} style={styles.subtitle}>
          {track.artist}
        </Text>
      </PressableScale>
    </View>
  );
}

export const VinylTrackCard = memo(VinylTrackCardImpl);

/** The record's paper label: the same artwork, cropped circular. */
function VinylLabel({ uri }: { uri?: string }) {
  const styles = useThemedStyles(vinylStylesFactory);
  const visibleUri = useVisibleArtwork(uri);
  return (
    <View style={styles.label}>
      {visibleUri ? (
        <Image
          source={{ uri: thumbArtwork(visibleUri) }}
          style={styles.labelArt}
          contentFit="cover"
          cachePolicy="disk"
          recyclingKey={visibleUri}
        />
      ) : null}
      <View style={styles.hole} />
    </View>
  );
}

function Art({ uri, style }: { uri?: string; style: StyleProp<ViewStyle> }) {
  const tc = useThemedColors();
  const styles = useThemedStyles(vinylStylesFactory);
  const visibleUri = useVisibleArtwork(uri);
  if (!visibleUri) {
    return (
      <View style={[style, styles.artFallback]}>
        <SymbolView
          name={{ ios: 'music.note', android: 'music_note', web: 'music_note' }}
          size={24}
          tintColor={tc.textSecondary}
        />
      </View>
    );
  }
  return (
    <Image
      source={{ uri: thumbArtwork(visibleUri) }}
      style={style as StyleProp<ImageStyle>}
      contentFit="cover"
      transition={150}
      cachePolicy="disk"
      recyclingKey={visibleUri}
    />
  );
}

const vinylStylesFactory = (c: ThemeColors) => StyleSheet.create({
  square: {
    width: CARD,
    gap: 2,
  },
  press: {
    width: CARD,
    gap: 2,
  },
  stage: {
    width: CARD,
    height: CARD,
    marginBottom: spacing.sm,
  },
  /* ---- the vinyl ---- */
  disc: {
    ...StyleSheet.absoluteFill,
    borderRadius: CARD / 2,
    backgroundColor: 'rgba(8, 10, 18, 0.94)',
    borderWidth: 1,
    borderColor: c.hairlineSoft,
    overflow: 'hidden',
    ...shadow.bubble,
  },
  ring: {
    position: 'absolute',
    borderRadius: CARD / 2,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.07)',
  },
  ring1: { inset: 10 },
  ring2: { inset: 20, borderColor: 'rgba(255, 255, 255, 0.10)' },
  ring3: { inset: 30 },
  ring4: { inset: 40, borderColor: 'rgba(255, 255, 255, 0.12)' },
  label: {
    position: 'absolute',
    width: LABEL,
    height: LABEL,
    left: (CARD - LABEL) / 2,
    top: (CARD - LABEL) / 2,
    borderRadius: LABEL / 2,
    overflow: 'hidden',
    backgroundColor: c.surfaceRaised,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
  },
  labelArt: {
    ...StyleSheet.absoluteFill,
    width: LABEL,
    height: LABEL,
  },
  hole: {
    position: 'absolute',
    width: 7,
    height: 7,
    left: (LABEL - 7) / 2,
    top: (LABEL - 7) / 2,
    borderRadius: 3.5,
    backgroundColor: c.glassStrong,
    borderWidth: 1,
    borderColor: c.hairline,
  },
  sheenA: {
    ...StyleSheet.absoluteFill,
    opacity: 0.16,
    transform: [{ rotate: '45deg' }],
  },
  sheenB: {
    ...StyleSheet.absoluteFill,
    opacity: 0.10,
    transform: [{ rotate: '-45deg' }],
  },
  /* ---- the sleeve ---- */
  sleeve: {
    width: CARD,
    height: CARD,
    borderRadius: radius.lg,
    overflow: 'hidden',
    backgroundColor: c.surfaceRaised,
    ...shadow.bubble,
  },
  sleeveArt: {
    width: CARD,
    height: CARD,
  },
  artFallback: {
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: c.hairline,
  },
  title: {
    ...type.body,
    fontFamily: fonts.bodyMedium,
    color: c.text,
  },
  subtitle: {
    ...type.bodySm,
    color: c.textSecondary,
  },
});
