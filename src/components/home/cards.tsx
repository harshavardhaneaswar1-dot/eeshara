import { Image } from 'expo-image';
import { SymbolView } from 'expo-symbols';
import { memo } from 'react';
import { StyleSheet, Text, View, type ImageStyle, type StyleProp, type ViewStyle } from 'react-native';

import type { MediaCard } from '@/api/jiosaavn';
import type { Track } from '@/api/types';
import { useVisibleArtwork } from '@/components/artwork-visibility';
import { PlayingIndicator } from '@/components/playing-indicator';
import { PressableScale } from '@/components/pressable-scale';
import { fonts, radius, shadow, spacing, type } from '@/constants/tokens';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';
import { thumbArtwork } from '@/utils/thumb-artwork';

export const SQUARE_CARD_WIDTH = 132;

type CardProps = {
  onPress: () => void;
};

function TrackCardImpl({ track, onPress }: { track: Track } & CardProps) {
  const styles = useThemedStyles(stylesFactory);
  return (
    <View style={styles.square}>
      <PressableScale
        onPress={onPress}
        style={styles.press}
        accessibilityRole="button"
        accessibilityLabel={`${track.title} by ${track.artist}`}>
        <View style={styles.artWrap}>
          <Art uri={track.artwork} style={styles.squareArt} />
          <View style={styles.playingBadge} pointerEvents="none">
            <PlayingIndicator trackId={track.id} size={22} />
          </View>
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

// Memoized so a parent re-render (tab switch, feed refresh) doesn't reconcile
// every mounted card across all nine Home shelves.
export const TrackCard = memo(TrackCardImpl);

export function MediaSquareCard({
  item,
  onPress,
  width = SQUARE_CARD_WIDTH,
}: { item: MediaCard; width?: number } & CardProps) {
  const styles = useThemedStyles(stylesFactory);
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
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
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

const stylesFactory = (c: ThemeColors) => StyleSheet.create({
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
    backgroundColor: c.surfaceRaised,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
    marginBottom: spacing.sm,
    ...shadow.bubble,
  },
  artWrap: {
    position: 'relative',
  },
  // Sits inside the artwork's lower-right corner: the wrapper also includes
  // the art's 8 pt bottom margin, so the offset adds that margin back.
  playingBadge: {
    position: 'absolute',
    right: 6,
    bottom: spacing.sm + 6,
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
