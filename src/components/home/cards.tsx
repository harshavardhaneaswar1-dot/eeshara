import { Image } from 'expo-image';
import { SymbolView } from 'expo-symbols';
import { memo } from 'react';
import { StyleSheet, Text, View, type ImageStyle, type StyleProp, type ViewStyle } from 'react-native';

import type { MediaCard } from '@/api/jiosaavn';
import type { Track } from '@/api/types';
import { useVisibleArtwork } from '@/components/artwork-visibility';
import { PressableScale } from '@/components/pressable-scale';
import { colors, fonts, radius, shadow, spacing, type } from '@/constants/tokens';
import { rowArtwork, thumbArtwork } from '@/utils/thumb-artwork';

export const SQUARE_CARD_WIDTH = 132;
export const BANNER_HEIGHT = 168;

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
  artSize = 'thumb',
}: { item: MediaCard; width?: number; artSize?: 'thumb' | 'row' } & CardProps) {
  return (
    <PressableScale
      onPress={onPress}
      style={[styles.square, { width }]}
      accessibilityRole="button"
      accessibilityLabel={`${item.title}, ${item.subtitle}`}>
      <Art
        uri={item.artwork}
        style={[styles.squareArt, { width, height: width }]}
        size={artSize}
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

export function MediaBannerCard({
  item,
  width,
  onPress,
}: { item: MediaCard; width: number } & CardProps) {
  const artwork = useVisibleArtwork(item.artwork);
  return (
    <PressableScale
      onPress={onPress}
      style={[styles.banner, { width }]}
      accessibilityRole="button"
      accessibilityLabel={`${item.title}, ${item.subtitle}`}>
      {artwork ? (
        <Image
          source={{ uri: artwork }}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          transition={200}
          cachePolicy="disk"
          recyclingKey={item.id}
        />
      ) : null}
      <View style={styles.bannerScrim} />
      <View style={styles.bannerBody}>
        <View style={styles.bannerBadge}>
          <SymbolView
            name={{ ios: 'music.note.list', android: 'queue_music', web: 'queue_music' }}
            size={12}
            tintColor={colors.accent}
          />
          <Text style={styles.bannerBadgeText}>
            {item.kind === 'song' ? 'Single' : item.kind === 'album' ? 'Album' : 'Chart'}
          </Text>
        </View>
        <View>
          <Text numberOfLines={2} style={styles.bannerTitle}>
            {item.title}
          </Text>
          <Text numberOfLines={1} style={styles.bannerSubtitle}>
            {item.subtitle}
          </Text>
        </View>
      </View>
    </PressableScale>
  );
}

function Art({
  uri,
  style,
  size = 'thumb',
}: {
  uri?: string;
  style: StyleProp<ViewStyle>;
  /** 'thumb' = card-size (150/100), 'row' = 50px. See thumb-artwork.ts. */
  size?: 'thumb' | 'row';
}) {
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
      source={{ uri: size === 'row' ? rowArtwork(visibleUri) : thumbArtwork(visibleUri) }}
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
  banner: {
    height: BANNER_HEIGHT,
    borderRadius: radius.md,
    overflow: 'hidden',
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.hairlineSoft,
    justifyContent: 'flex-end',
  },
  bannerScrim: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: colors.scrimFaint,
  },
  bannerBody: {
    gap: spacing.sm,
    padding: spacing.lg,
  },
  bannerBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    alignSelf: 'flex-start',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.pill,
    backgroundColor: colors.glassStrong,
    borderWidth: 1,
    borderColor: colors.hairlineSoft,
  },
  bannerBadgeText: {
    ...type.label,
    color: colors.accent,
  },
  bannerTitle: {
    ...type.display,
    color: colors.text,
    textShadowColor: colors.scrim,
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 6,
  },
  bannerSubtitle: {
    ...type.bodySm,
    color: colors.textSecondary,
    marginTop: 2,
    textShadowColor: colors.scrim,
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 4,
  },
});
