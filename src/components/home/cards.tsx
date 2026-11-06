import { Image } from 'expo-image';
import { SymbolView } from 'expo-symbols';
import { memo } from 'react';
import { StyleSheet, Text, View, type ImageStyle, type StyleProp, type ViewStyle } from 'react-native';

import type { MediaCard } from '@/api/jiosaavn';
import type { Track } from '@/api/types';
import { useVisibleArtwork } from '@/components/artwork-visibility';
import { PressableScale } from '@/components/pressable-scale';
import { colors, fonts, radius, shadow, spacing, type } from '@/constants/tokens';
import { thumbArtwork } from '@/utils/thumb-artwork';

export const SQUARE_CARD_WIDTH = 132;

type CardProps = {
  onPress: () => void;
};

function TrackCardImpl({ track, onPress }: { track: Track } & CardProps) {
  return (
    <View style={styles.square}>
      <PressableScale
        onPress={onPress}
        style={styles.press}
        accessibilityRole="button"
        accessibilityLabel={`${track.title} by ${track.artist}`}>
        <Art uri={track.artwork} style={styles.squareArt} />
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

// Memoized so a parent re-render (tab switch, feed refresh) doesn't reconcile
// every mounted card across all nine Home shelves.
export const TrackCard = memo(TrackCardImpl);

export function MediaSquareCard({
  item,
  onPress,
  width = SQUARE_CARD_WIDTH,
}: { item: MediaCard; width?: number } & CardProps) {
  return (
    <PressableScale
      onPress={onPress}
      style={[styles.square, { width }]}
      accessibilityRole="button"
      accessibilityLabel={`${item.title}, ${item.subtitle}`}>
      <Art
        uri={item.artwork}
        style={[styles.squareArt, { width, height: width }]}
      />
      <Text numberOfLines={2} style={styles.title}>
        {item.title}
      </Text>
      <Text numberOfLines={1} style={styles.subtitle}>
        {item.subtitle}
      </Text>
    </PressableScale>
  );
}

function Art({ uri, style }: { uri?: string; style: StyleProp<ViewStyle> }) {
  const visibleUri = useVisibleArtwork(uri);
  if (!visibleUri) {
    return (
      <View style={[style, styles.artFallback]}>
        <SymbolView
          name={{ ios: 'music.note', android: 'music_note', web: 'music_note' }}
          size={24}
          tintColor={colors.textSecondary}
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

const styles = StyleSheet.create({
  square: {
    width: SQUARE_CARD_WIDTH,
    gap: 2,
  },
  press: {
    width: SQUARE_CARD_WIDTH,
    gap: 2,
  },
  squareArt: {
    width: SQUARE_CARD_WIDTH,
    height: SQUARE_CARD_WIDTH,
    borderRadius: radius.lg,
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.hairlineSoft,
    marginBottom: spacing.sm,
    ...shadow.bubble,
  },
  artFallback: {
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.hairline,
  },
  title: {
    ...type.body,
    fontFamily: fonts.bodyMedium,
    color: colors.text,
  },
  subtitle: {
    ...type.bodySm,
    color: colors.textSecondary,
  },
});
