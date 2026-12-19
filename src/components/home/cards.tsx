import { Image } from 'expo-image';
import { SymbolView } from 'expo-symbols';
import { memo } from 'react';
import { StyleSheet, Text, View, type ImageStyle, type StyleProp, type ViewStyle } from 'react-native';

import type { MediaCard } from '@/api/jiosaavn';
import type { Track } from '@/api/types';
import { useVisibleArtwork } from '@/components/artwork-visibility';
import { PlayingIndicator } from '@/components/playing-indicator';
import { PressableScale } from '@/components/pressable-scale';
import { radius, spacing, type } from '@/constants/tokens';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';
import { thumbArtwork } from '@/utils/thumb-artwork';

export const SQUARE_CARD_WIDTH = 140;

type CardProps = {
  onPress: () => void;
};

/**
 * One shelf card for songs, albums, and playlists.
 *
 * The artwork owns the border and clipping; the caption is a tight two-line
 * block below it (title, then artist) so every shelf lines up regardless of
 * title length. The now-playing chip floats in the artwork's top-right corner.
 */
function TrackCardImpl({ track, onPress }: { track: Track } & CardProps) {
  const styles = useThemedStyles(stylesFactory);
  return (
    <PressableScale
      onPress={onPress}
      style={styles.card}
      accessibilityRole="button"
      accessibilityLabel={`${track.title} by ${track.artist}`}>
      <View style={styles.artFrame}>
        <Art uri={track.artwork} style={styles.art} />
        <View style={styles.playingBadge} pointerEvents="none">
          <PlayingIndicator trackId={track.id} size={24} />
        </View>
      </View>
      <View style={styles.textBlock}>
        <Text numberOfLines={1} style={styles.title}>
          {track.title}
        </Text>
        <Text numberOfLines={1} style={styles.subtitle}>
          {track.artist}
        </Text>
      </View>
    </PressableScale>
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
      style={[styles.card, { width }]}
      accessibilityRole="button"
      accessibilityLabel={`${item.title}, ${item.subtitle}`}>
      <View style={[styles.artFrame, { width, height: width }]}>
        <Art uri={item.artwork} style={styles.art} />
      </View>
      <View style={styles.textBlock}>
        <Text numberOfLines={1} style={styles.title}>
          {item.title}
        </Text>
        <Text numberOfLines={1} style={styles.subtitle}>
          {item.subtitle}
        </Text>
      </View>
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
          size={26}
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
  card: {
    width: SQUARE_CARD_WIDTH,
    gap: spacing.md,
  },
  artFrame: {
    width: '100%',
    aspectRatio: 1,
    borderRadius: radius.lg,
    overflow: 'hidden',
    backgroundColor: c.surface2,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
  },
  art: {
    width: '100%',
    height: '100%',
  },
  playingBadge: {
    position: 'absolute',
    top: spacing.xs2,
    right: spacing.xs2,
  },
  artFallback: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  textBlock: {
    gap: 1,
  },
  title: {
    ...type.bodyMedium,
    color: c.text,
  },
  subtitle: {
    ...type.bodySm,
    color: c.textSecondary,
  },
});
