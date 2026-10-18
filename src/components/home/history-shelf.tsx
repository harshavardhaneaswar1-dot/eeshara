import { Image } from 'expo-image';
import { router } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useMemo, useRef, useState } from 'react';
import {
  FlatList,
  Share,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';

import type { Track } from '@/api/types';
import { PressableScale } from '@/components/pressable-scale';
import { TrackMenuButton } from '@/components/track-menu-button';
import { colors, fonts, radius, spacing, type } from '@/constants/tokens';
import { useFavorites } from '@/state/favorites';
import { usePlayerActions } from '@/state/player';
import { haptics } from '@/utils/haptics';
import { rowArtwork } from '@/utils/thumb-artwork';

const PAGE_SIZE = 3;

type HistoryShelfProps = {
  tracks: Track[];
  onPlay: (track: Track) => void;
  onSeeAll?: () => void;
};

function chunkTracks(items: Track[]): Track[][] {
  const pages: Track[][] = [];
  for (let index = 0; index < items.length; index += PAGE_SIZE) {
    pages.push(items.slice(index, index + PAGE_SIZE));
  }
  return pages;
}

export function HistoryShelf({ tracks, onPlay, onSeeAll }: HistoryShelfProps) {
  const [pageWidth, setPageWidth] = useState(0);
  const { isFavorite, toggleFavorite } = useFavorites();
  // Only `addToQueue` — subscribing to the transport slice here would re-render
  // this whole shelf once per second for no reason.
  const { addToQueue } = usePlayerActions();
  const firedRef = useRef(false);

  // Chunking in the render body produced a new array every time, which changed
  // FlatList's `data` identity and re-rendered every mounted page.
  const pages = useMemo(() => chunkTracks(tracks), [tracks]);

  const onLayout = (event: LayoutChangeEvent) => {
    const width = Math.round(event.nativeEvent.layout.width);
    if (width > 0 && width !== pageWidth) {
      setPageWidth(width);
    }
  };

  // 5th swipe past 3+3+3+3 opens history directly — no extra button page.
  const onScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (!onSeeAll || pageWidth <= 0) return;
    const offsetX = event.nativeEvent.contentOffset.x;
    const maxOffset = (pages.length - 1) * pageWidth;
    if (offsetX > maxOffset + 60) {
      if (!firedRef.current) {
        firedRef.current = true;
        onSeeAll();
      }
    } else if (offsetX < maxOffset + 20) {
      firedRef.current = false;
    }
  };

  return (
    <View onLayout={onLayout}>
      {pageWidth > 0 && (
        <FlatList
          data={pages}
          keyExtractor={(_, index) => String(index)}
          horizontal
          pagingEnabled
          showsHorizontalScrollIndicator={false}
          decelerationRate="fast"
          removeClippedSubviews
          initialNumToRender={1}
          maxToRenderPerBatch={1}
          windowSize={3}
          getItemLayout={(_, index) => ({ length: pageWidth, offset: pageWidth * index, index })}
          scrollEventThrottle={16}
          onScroll={onScroll}
          renderItem={({ item: group, index: pageIndex }) => (
            <View style={[styles.page, { width: pageWidth }]}>
              {group.map((track, rowIndex) => {
                const flatIndex = pageIndex * PAGE_SIZE + rowIndex;
                return (
                  <View
                    key={`${track.id}-${flatIndex}`}
                    style={styles.rowWrap}>
                    <PressableScale
                      onPress={() => onPlay(track)}
                      style={styles.row}
                      accessibilityRole="button"
                      accessibilityLabel={`${track.title} by ${track.artist}`}>
                      {track.artwork ? (
                        <Image
                          source={{ uri: rowArtwork(track.artwork) }}
                          style={styles.art}
                          contentFit="cover"
                          transition={150}
                          cachePolicy="disk"
                        />
                      ) : (
                        <View style={[styles.art, styles.artFallback]}>
                          <SymbolView
                            name={{ ios: 'music.note', android: 'music_note', web: 'music_note' }}
                            size={20}
                            tintColor={colors.textSecondary}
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
                    <TrackMenuButton
                      accessibilityLabel={`More options for ${track.title}`}
                      options={[
                        {
                          key: 'queue',
                          label: 'Add to queue',
                          icon: { ios: 'text.append', android: 'queue_music', web: 'queue_music' },
                          onSelect: () => {
                            haptics.medium();
                            addToQueue(track);
                          },
                        },
                        {
                          key: 'favorite',
                          label: isFavorite(track.id) ? 'Remove favorite' : 'Add favorite',
                          icon: { ios: 'heart', android: 'favorite', web: 'favorite' },
                          onSelect: () => {
                            haptics.medium();
                            toggleFavorite(track);
                          },
                        },
                        {
                          key: 'share',
                          label: 'Share',
                          icon: { ios: 'square.and.arrow.up', android: 'share', web: 'share' },
                          onSelect: () => {
                            const link =
                              track.source === 'youtube' && track.videoId
                                ? `https://www.youtube.com/watch?v=${track.videoId}`
                                : track.permaUrl;
                            const message = link
                              ? `${track.title} — ${track.artist}\n${link}`
                              : `${track.title} — ${track.artist}`;
                            Share.share({ message }).catch(() => {});
                          },
                        },
                        {
                          key: 'artist',
                          label: 'View artist',
                          icon: { ios: 'person.fill', android: 'person', web: 'person' },
                          onSelect: () =>
                            router.push({ pathname: '/artist', params: { name: track.artist } }),
                        },
                      ]}
                    />
                  </View>
                );
              })}
            </View>
          )}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  page: {
    gap: spacing.xs,
  },
  rowWrap: {
    height: 64,
    flexDirection: 'row',
    alignItems: 'center',
  },
  row: {
    flex: 1,
    height: 64,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.sm,
  },
  art: {
    width: 48,
    height: 48,
    borderRadius: radius.sm,
    backgroundColor: colors.surfaceRaised,
  },
  artFallback: {
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.hairline,
  },
  meta: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  title: {
    ...type.body,
    fontFamily: fonts.bodySemiBold,
    color: colors.text,
  },
  artist: {
    ...type.bodySm,
    color: colors.textSecondary,
  },
});
