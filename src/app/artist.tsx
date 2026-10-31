import { useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  StyleSheet,
  Text,
  View,
  type ListRenderItemInfo,
} from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';

import { searchTracksPage } from '@/api/jiosaavn';
import type { Track } from '@/api/types';
import { ArtworkVisibilityProvider } from '@/components/artwork-visibility';
import { EmptyBlock } from '@/components/home/empty-block';
import { PlaylistPickerSheet } from '@/components/playlist-picker-sheet';
import { PressableScale } from '@/components/pressable-scale';
import { ScreenHeader } from '@/components/screen-header';
import { TrackRow } from '@/components/track-row';
import { useToast } from '@/components/toast';
import { colors, fonts, motion, spacing, type } from '@/constants/tokens';
import { useClearImagesOnBlur } from '@/hooks/use-clear-images-on-blur';
import { usePlayerActions } from '@/state/player';
import { dedupeTracks } from '@/utils/track-text';
import { useArtworkReporter } from '@/utils/visible-artwork';

function str(value: string | string[] | undefined): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

type CatalogState = {
  /** Artist name this page set belongs to — guards against stale updates. */
  key: string;
  tracks: Track[];
  /** Next search page pair to request (`searchTracksPage` is 1-based). */
  nextPage: number;
  /** True while the catalog reports rows past this page pair. */
  hasMore: boolean;
};

/**
 * Artist detail: the artist's JioSaavn catalog, playable as one list. Authored
 * like the search screen — page pairs stream in on scroll, so the cap is the
 * catalog itself, not a fixed slice; a committed page only advances after a
 * successful fetch, and a failed one retries at the same position.
 */
export default function ArtistScreen() {
  const params = useLocalSearchParams<{ name?: string }>();
  const name = str(params.name) ?? 'Unknown artist';
  useClearImagesOnBlur();
  const trackArt = useArtworkReporter<Track>((item) => item.artwork);
  const toast = useToast();
  // Stable identities so TrackRow's menu memo survives — one arrow identity
  // per handler, rebuilt only when the action itself changes.
  const { addToQueue, playNext, playFromList } = usePlayerActions();
  const handlePlayNext = useCallback(
    (target: Track) => {
      toast(playNext(target) ? 'Playing next' : 'Already in queue');
    },
    [playNext, toast],
  );
  const handleAddToQueue = useCallback(
    (target: Track) => {
      toast(addToQueue(target) ? 'Added to queue' : 'Already in queue');
    },
    [addToQueue, toast],
  );

  const [catalog, setCatalog] = useState<CatalogState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [moreError, setMoreError] = useState<string | null>(null);
  const [pickerTrack, setPickerTrack] = useState<Track | null>(null);

  // Artist switch resets the screen during render (React's adjust-state-during-
  // render pattern) — resetting inside the fetch effect would be the cascading-
  // render the linter forbids.
  const [prevName, setPrevName] = useState(name);
  if (prevName !== name) {
    setPrevName(name);
    setCatalog(null);
    setError(null);
    setMoreError(null);
  }

  // First set: one page pair, the same size every "load more" delivers — so
  // the screen settles at a length, then grows.
  useEffect(() => {
    let cancelled = false;
    searchTracksPage(name, 1)
      .then((batch) => {
        if (cancelled) return;
        setError(null);
        setCatalog({
          key: name,
          tracks: batch.tracks,
          nextPage: 2,
          hasMore: batch.hasMore && batch.tracks.length > 0,
        });
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setCatalog({ key: name, tracks: [], nextPage: 1, hasMore: false });
        setError(err instanceof Error ? err.message : 'Could not load this artist.');
      });
    return () => {
      cancelled = true;
    };
  }, [name]);

  const loadMore = useCallback(() => {
    if (!catalog || catalog.key !== name || busy || !catalog.hasMore || error) return;
    const page = catalog.nextPage;
    setBusy(true);
    setMoreError(null);
    searchTracksPage(name, page)
      .then((batch) => {
        setCatalog((previous) => {
          if (!previous || previous.key !== name) return previous;
          return {
            key: previous.key,
            tracks: dedupeTracks([...previous.tracks, ...batch.tracks]),
            nextPage: page + 1,
            hasMore: batch.hasMore && batch.tracks.length > 0,
          };
        });
      })
      .catch((err: unknown) => {
        // Committed pattern stays put — a retry re-requests the same pair.
        setMoreError(
          err instanceof Error ? err.message : 'Could not load more songs. Tap to retry.',
        );
      })
      .finally(() => {
        setBusy(false);
      });
  }, [busy, catalog, error, name]);

  const playAt = (list: Track[], index: number) => {
    if (list.length === 0) return;
    playFromList(list, index);
  };

  const footer = (() => {
    if (busy && catalog !== null) {
      return (
        <View style={styles.moreFooter}>
          <ActivityIndicator size="small" color={colors.accent} />
        </View>
      );
    }
    if (moreError) {
      return (
        <PressableScale
          onPress={loadMore}
          style={styles.moreFooterPressable}
          accessibilityRole="button"
          accessibilityLabel="Retry loading more songs">
          <Text style={styles.moreFooterText} numberOfLines={2}>
            {moreError}
          </Text>
          <Text style={styles.moreFooterAction}>Tap to retry</Text>
        </PressableScale>
      );
    }
    return null;
  })();

  return (
    <ArtworkVisibilityProvider>
      <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
        <ScreenHeader title={name} subtitle="Artist" />
      {catalog === null ? (
        <Animated.View key="loading" style={styles.fill} entering={FadeIn.duration(motion.standard)}>
          <View style={styles.centered}>
            <ActivityIndicator size="small" color={colors.accent} />
            <Text style={styles.centeredText}>Loading tracks…</Text>
          </View>
        </Animated.View>
      ) : error ? (
        <Animated.View key="error" style={styles.fill} entering={FadeIn.duration(motion.standard)}>
          <View style={styles.centered}>
            <EmptyBlock
              tone="danger"
              icon={{ ios: 'exclamationmark.triangle', android: 'error_outline', web: 'error_outline' }}
              title="Couldn't load artist"
              body={error}
            />
          </View>
        </Animated.View>
      ) : (
        <Animated.View key="ready" style={styles.fill} entering={FadeIn.duration(motion.standard)}>
          <FlatList
            data={catalog.tracks}
            keyExtractor={(item, index) => `${item.id}-${index}`}
            renderItem={({ item, index }: ListRenderItemInfo<Track>) => (
              <TrackRow
                track={item}
                onPress={() => playAt(catalog.tracks, index)}
                onPlayNext={handlePlayNext}
                onAddToQueue={handleAddToQueue}
                onAddToPlaylist={setPickerTrack}
              />
            )}
            contentContainerStyle={styles.listContent}
            showsVerticalScrollIndicator={false}
            initialNumToRender={12}
            windowSize={5}
            viewabilityConfig={trackArt.viewabilityConfig}
            onViewableItemsChanged={trackArt.onViewableItemsChanged}
            onEndReached={loadMore}
            onEndReachedThreshold={0.4}
            ListEmptyComponent={
              <EmptyBlock
                icon={{ ios: 'person.fill', android: 'person', web: 'person' }}
                title="No tracks found"
                body={`Nothing found for “${name}”.`}
              />
            }
            ListFooterComponent={footer}
          />
        </Animated.View>
      )}
      <PlaylistPickerSheet
        track={pickerTrack}
        visible={pickerTrack !== null}
        onClose={() => setPickerTrack(null)}
      />
    </SafeAreaView>
    </ArtworkVisibilityProvider>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  fill: {
    flex: 1,
  },
  centered: {
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
    gap: spacing.md,
  },
  centeredText: {
    ...type.bodySm,
    color: colors.textSecondary,
    textAlign: 'center',
  },
  listContent: {
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.xxl,
  },
  moreFooter: {
    paddingVertical: spacing.lg,
    paddingHorizontal: spacing.lg,
    alignItems: 'center',
  },
  moreFooterPressable: {
    paddingVertical: spacing.lg,
    paddingHorizontal: spacing.lg,
    alignItems: 'center',
    gap: 4,
  },
  moreFooterText: {
    ...type.bodySm,
    color: colors.textSecondary,
    textAlign: 'center',
  },
  moreFooterAction: {
    ...type.bodySm,
    color: colors.accent,
    fontFamily: fonts.bodySemiBold,
  },
});
