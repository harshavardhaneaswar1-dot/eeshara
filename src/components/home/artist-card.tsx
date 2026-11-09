import { LinearGradient } from 'expo-linear-gradient';
import { Image } from 'expo-image';
import { memo } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { PressableScale } from '@/components/pressable-scale';
import { useVisibleArtwork } from '@/components/artwork-visibility';
import { radius, spacing, type } from '@/constants/tokens';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';
import { thumbArtwork } from '@/utils/thumb-artwork';

export const ARTIST_CARD_WIDTH = 112;
const ARTIST_PHOTO_SIZE = 108;

type ArtistCardProps = {
  name: string;
  image?: string;
  onPress: () => void;
};

/** Circular artist photo (initial-letter circle until it loads) with name. */
function ArtistCardImpl({ name, image, onPress }: ArtistCardProps) {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const artwork = useVisibleArtwork(image ? thumbArtwork(image) : undefined);
  return (
    <PressableScale
      onPress={onPress}
      style={styles.card}
      accessibilityRole="button"
      accessibilityLabel={name}>
      <LinearGradient
        colors={tc.gradients.aurora}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={styles.ring}>
        {artwork ? (
          <Image
            source={{ uri: artwork }}
            style={styles.photo}
            contentFit="cover"
            transition={200}
            cachePolicy="disk"
            recyclingKey={name}
          />
        ) : (
          <View style={[styles.photo, styles.photoFallback]}>
            <Text style={styles.initial}>{name.charAt(0).toUpperCase()}</Text>
          </View>
        )}
      </LinearGradient>
      <Text numberOfLines={2} style={styles.name}>
        {name}
      </Text>
    </PressableScale>
  );
}

export const ArtistCard = memo(ArtistCardImpl);

const stylesFactory = (c: ThemeColors) => StyleSheet.create({
  card: {
    width: ARTIST_CARD_WIDTH,
    alignItems: 'center',
    gap: spacing.sm,
  },
  ring: {
    padding: 2,
    borderRadius: radius.pill,
  },
  photo: {
    width: ARTIST_PHOTO_SIZE,
    height: ARTIST_PHOTO_SIZE,
    borderRadius: ARTIST_PHOTO_SIZE / 2,
    backgroundColor: c.surfaceRaised,
  },
  photoFallback: {
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: c.hairline,
  },
  initial: {
    ...type.display,
    color: c.textSecondary,
  },
  name: {
    ...type.bodySm,
    color: c.text,
    textAlign: 'center',
  },
});
