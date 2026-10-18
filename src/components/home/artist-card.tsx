import { Image } from 'expo-image';
import { memo } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { PressableScale } from '@/components/pressable-scale';
import { colors, spacing, type } from '@/constants/tokens';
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
  return (
    <PressableScale
      onPress={onPress}
      style={styles.card}
      accessibilityRole="button"
      accessibilityLabel={name}>
      {image ? (
        <Image
          source={{ uri: thumbArtwork(image) }}
          style={styles.photo}
          contentFit="cover"
          transition={200}
          cachePolicy="disk"
        />
      ) : (
        <View style={[styles.photo, styles.photoFallback]}>
          <Text style={styles.initial}>{name.charAt(0).toUpperCase()}</Text>
        </View>
      )}
      <Text numberOfLines={2} style={styles.name}>
        {name}
      </Text>
    </PressableScale>
  );
}

export const ArtistCard = memo(ArtistCardImpl);

const styles = StyleSheet.create({
  card: {
    width: ARTIST_CARD_WIDTH,
    alignItems: 'center',
    gap: spacing.sm,
  },
  photo: {
    width: ARTIST_PHOTO_SIZE,
    height: ARTIST_PHOTO_SIZE,
    borderRadius: ARTIST_PHOTO_SIZE / 2,
    backgroundColor: colors.surfaceRaised,
  },
  photoFallback: {
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.hairline,
  },
  initial: {
    ...type.display,
    color: colors.textSecondary,
  },
  name: {
    ...type.bodySm,
    color: colors.text,
    textAlign: 'center',
  },
});
