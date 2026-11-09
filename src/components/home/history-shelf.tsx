import { Image } from 'expo-image';
import { SymbolView } from 'expo-symbols';
import { StyleSheet, Text, View } from 'react-native';

import type { Track } from '@/api/types';
import { useVisibleArtwork } from '@/components/artwork-visibility';
import { ShelfList } from '@/components/home/shelf';
import { PressableScale } from '@/components/pressable-scale';
import { fonts, radius, spacing, type } from '@/constants/tokens';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';
import { rowArtwork } from '@/utils/thumb-artwork';

/** Compact "recently played" row — roughly two cards per screen. */
export const RECENT_CARD_WIDTH = 236;

type HistoryShelfProps = {
  tracks: Track[];
  /** Index within `tracks`, so the caller can queue the whole section. */
  onPlayIndex: (index: number) => void;
};

function RecentCard({ track, onPress }: { track: Track; onPress: () => void }) {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const artwork = useVisibleArtwork(track.artwork ? rowArtwork(track.artwork) : undefined);
  return (
    <PressableScale
      onPress={onPress}
      style={styles.card}
      accessibilityRole="button"
      accessibilityLabel={`${track.title} by ${track.artist}`}>
      {artwork ? (
        <Image
          source={{ uri: artwork }}
          style={styles.art}
          contentFit="cover"
          transition={150}
          cachePolicy="disk"
          recyclingKey={track.id}
        />
      ) : (
        <View style={[styles.art, styles.artFallback]}>
          <SymbolView
            name={{ ios: 'music.note', android: 'music_note', web: 'music_note' }}
            size={18}
            tintColor={tc.textSecondary}
          />
        </View>
      )}
      <View style={styles.meta}>
        <Text numberOfLines={1} style={styles.title}>
          {track.title}
        </Text>
        <Text numberOfLines={1} style={styles.artist}>
          {track.artist}
        </Text>
      </View>
    </PressableScale>
  );
}

/**
 * Home's recently-played shelf. A horizontal strip of compact row cards keeps
 * the fold for the hero and the shelves below it; per-track actions (queue,
 * favourite, share) live on the full History screen instead of adding a kebab
 * to every card here.
 */
export function HistoryShelf({ tracks, onPlayIndex }: HistoryShelfProps) {
  return (
    <ShelfList
      data={tracks}
      keyExtractor={(track, index) => `${track.id}-${index}`}
      artworkOf={(track) => track.artwork}
      itemSize={RECENT_CARD_WIDTH}
      renderItem={({ item, index }) => (
        <RecentCard track={item} onPress={() => onPlayIndex(index)} />
      )}
    />
  );
}

const stylesFactory = (c: ThemeColors) => StyleSheet.create({
  card: {
    width: RECENT_CARD_WIDTH,
    height: 64,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.md,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
  },
  art: {
    width: 48,
    height: 48,
    borderRadius: radius.sm,
    backgroundColor: c.surfaceRaised,
  },
  artFallback: {
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: c.hairline,
  },
  meta: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  title: {
    ...type.body,
    fontFamily: fonts.bodySemiBold,
    color: c.text,
  },
  artist: {
    ...type.bodySm,
    color: c.textSecondary,
  },
});
