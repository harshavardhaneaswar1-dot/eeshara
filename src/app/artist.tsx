import { RouteErrorFallback } from '@/components/route-error-fallback';
import { LinearGradient } from 'expo-linear-gradient';
import { useLocalSearchParams } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  StyleSheet,
  Text,
  View,
  type ListRenderItemInfo,
} from 'react-native';
import Animated, { FadeIn, useReducedMotion } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';

import { searchTracksPage } from '@/api/jiosaavn';
import type { Track } from '@/api/types';
import { ArtworkVisibilityProvider, VisibleArtworkImage } from '@/components/artwork-visibility';
import { EmptyBlock } from '@/components/home/empty-block';
import { SkeletonRows } from '@/components/home/skeleton-shelf';
import { PlaylistPickerSheet } from '@/components/playlist-picker-sheet';
import { PressableScale } from '@/components/pressable-scale';
import { ScreenHeader } from '@/components/screen-header';
import { TrackRow } from '@/components/track-row';
import { useToast } from '@/components/toast';
import { Button } from '@/components/ui';
import { motion, radius, spacing, type } from '@/constants/tokens';
import { useClearImagesOnBlur } from '@/hooks/use-clear-images-on-blur';
import { useMiniPlayerInset } from '@/hooks/use-mini-player-inset';
import { usePlayerActions } from '@/state/player';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';
import { haptics } from '@/utils/haptics';
import { formatListeningTime } from '@/utils/stats-summary';
import { rowArtwork } from '@/utils/thumb-artwork';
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
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const reduceMotion = useReducedMotion();
  const enter = reduceMotion ? undefined : FadeIn.duration(motion.standard);
  const params = useLocalSearchParams<{ name?: string }>();
  const name = str(params.name) ?? 'Unknown artist';
  useClearImagesOnBlur();
  const trackArt = useArtworkReporter<Track>((item) => item.artwork);
  const toast = useToast();
  // Stable identities so TrackRow's menu memo survives — one arrow identity
  // per handler, rebuilt only when the action itself changes.
  const { addToQueue, playNext, playFromList } = usePlayerActions();
  const bottomInset = useMiniPlayerInset();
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
  const [retryToken, setRetryToken] = useState(0);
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
  }, [name, retryToken]);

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

  const retryInitialLoad = () => {
    setCatalog(null);
    setError(null);
    setMoreError(null);
    setRetryToken((token) => token + 1);
  };

  const playAt = (list: Track[], index: number) => {
    if (list.length === 0) return;
    playFromList(list, index);
  };

  // Artwork is the artist's best available proxy: the first catalog cover.
  const heroArt = rowArtwork(catalog?.tracks.find((item) => item.artwork)?.artwork);
  const heroRuntime = useMemo(
    () =>
      formatListeningTime(
        (catalog?.tracks ?? []).reduce((total, track) => total + (track.duration || 0), 0),
      ),
    [catalog],
  );
  const shufflePlay = () => {
    if (!catalog || catalog.tracks.length === 0) return;
    const list = [...catalog.tracks];
    for (let i = list.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [list[i], list[j]] = [list[j], list[i]];
    }
    haptics.medium();
    playAt(list, 0);
  };
  const initials =
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((word) => word[0])
      .join('')
      .toUpperCase() || '?';

  const listHeader =
    catalog === null ? undefined : (
      <View style={styles.heroWrap}>
        <View style={styles.hero}>
          <LinearGradient
            colors={[tc.ambientVioletSoft, tc.fade.violet]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={StyleSheet.absoluteFill}
          />
          <View style={styles.heroTop}>
            <View style={styles.avatarRing}>
              {heroArt ? (
                <VisibleArtworkImage
                  uri={heroArt}
                  style={styles.avatar}
                  contentFit="cover"
                  cachePolicy="disk"
                  transition={160}
                />
              ) : (
                <View style={[styles.avatar, styles.avatarFallback]}>
                  <Text style={styles.avatarText}>{initials}</Text>
                </View>
              )}
            </View>
            <View style={styles.heroText}>
              <Text style={styles.heroOverline}>ARTIST</Text>
              <Text numberOfLines={2} style={styles.heroName}>
                {name}
              </Text>
              <Text style={styles.heroMeta}>
                {catalog.tracks.length}
                {catalog.hasMore ? '+' : ''} {catalog.tracks.length === 1 ? 'song' : 'songs'}
                {heroRuntime !== '0 min' ? ` · ${heroRuntime}` : ''} · JioSaavn
              </Text>
            </View>
          </View>

          <View style={styles.heroActions}>
            <Button
              label="Play all"
              style={styles.heroPrimary}
              icon={
                <SymbolView
                  name={{ ios: 'play.fill', android: 'play_arrow', web: 'play_arrow' }}
                  size={16}
                  tintColor={tc.onAccent}
                />
              }
              disabled={catalog.tracks.length === 0}
              onPress={() => playAt(catalog.tracks, 0)}
            />
            <Button
              label="Shuffle"
              variant="secondary"
              icon={
                <SymbolView
                  name={{ ios: 'shuffle', android: 'shuffle', web: 'shuffle' }}
                  size={16}
                  tintColor={tc.text}
                />
              }
              disabled={catalog.tracks.length < 2}
              onPress={shufflePlay}
              accessibilityHint="Starts this artist's songs in a random order"
            />
          </View>
        </View>

        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle} accessibilityRole="header">
            Songs
          </Text>
          <Text style={styles.sectionCount}>
            {catalog.tracks.length}
            {catalog.hasMore ? '+' : ''}
          </Text>
        </View>
      </View>
    );

  const footer = (() => {
    if (busy && catalog !== null) {
      return (
        <View style={styles.moreFooter}>
          <ActivityIndicator size="small" color={tc.accent} />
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
    return undefined;
  })();

  return (
    <ArtworkVisibilityProvider>
      <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
        <ScreenHeader title="Artist" backLabel="Back" />
      {catalog === null ? (
        <Animated.View key="loading" style={styles.fill} entering={enter}>
          <View style={styles.loadingContent}>
            <View style={styles.heroSkeleton}>
              <View style={styles.heroSkeletonAvatar} />
              <View style={styles.heroSkeletonMeta}>
                <View style={styles.heroSkeletonLineWide} />
                <View style={styles.heroSkeletonLineShort} />
              </View>
            </View>
            <SkeletonRows count={8} />
          </View>
        </Animated.View>
      ) : error ? (
        <Animated.View key="error" style={styles.fill} entering={enter}>
          <View style={styles.centered}>
            <EmptyBlock
              tone="danger"
              icon={{ ios: 'exclamationmark.triangle', android: 'error_outline', web: 'error_outline' }}
              title="Couldn't load artist"
              body={error}
              actionLabel="Try again"
              onAction={retryInitialLoad}
            />
          </View>
        </Animated.View>
      ) : (
        <Animated.View key="ready" style={styles.fill} entering={enter}>
          <FlatList
            data={catalog.tracks}
            keyExtractor={(item) => item.id}
            renderItem={({ item, index }: ListRenderItemInfo<Track>) => (
              <TrackRow
                track={item}
                onPress={() => playAt(catalog.tracks, index)}
                onPlayNext={handlePlayNext}
                onAddToQueue={handleAddToQueue}
                onAddToPlaylist={setPickerTrack}
              />
            )}
            contentContainerStyle={[
              styles.listContent,
              { paddingBottom: spacing.xxl + bottomInset },
            ]}
            showsVerticalScrollIndicator={false}
            initialNumToRender={12}
            windowSize={5}
            removeClippedSubviews
            viewabilityConfig={trackArt.viewabilityConfig}
            onViewableItemsChanged={trackArt.onViewableItemsChanged}
            onEndReached={loadMore}
            onEndReachedThreshold={0.4}
            ListHeaderComponent={listHeader}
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

const stylesFactory = (c: ThemeColors) => StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: c.bg,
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
  loadingContent: {
    flex: 1,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    gap: spacing.lg,
  },
  heroSkeleton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.xl,
    borderRadius: radius.xl,
    backgroundColor: c.surface1,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
  },
  heroSkeletonAvatar: {
    width: 84,
    height: 84,
    borderRadius: radius.pill,
    backgroundColor: c.surface2,
  },
  heroSkeletonMeta: {
    flex: 1,
    gap: spacing.sm,
  },
  heroSkeletonLineWide: {
    width: '70%',
    height: 18,
    borderRadius: radius.xs,
    backgroundColor: c.surface2,
  },
  heroSkeletonLineShort: {
    width: '45%',
    height: 10,
    borderRadius: radius.xs,
    backgroundColor: c.surface2,
  },
  listContent: {
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.xxl,
  },
  heroWrap: {
    gap: spacing.lg,
    paddingBottom: spacing.md,
  },
  hero: {
    gap: spacing.lg,
    padding: spacing.lg,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: c.accentBorder,
    overflow: 'hidden',
  },
  heroTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  avatarRing: {
    padding: 3,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: c.accentBorder,
    backgroundColor: c.accentFaint,
  },
  avatar: {
    width: 76,
    height: 76,
    borderRadius: radius.pill,
    backgroundColor: c.surface2,
  },
  avatarFallback: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: {
    ...type.display,
    color: c.accent,
  },
  heroText: {
    flex: 1,
    minWidth: 0,
  },
  heroOverline: {
    ...type.overline,
    color: c.accent,
    letterSpacing: 1.6,
  },
  heroName: {
    ...type.displayLg,
    color: c.text,
    marginTop: 2,
  },
  heroMeta: {
    ...type.caption,
    color: c.textSecondary,
    marginTop: 2,
  },
  heroActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  heroPrimary: {
    flex: 1,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
  },
  sectionTitle: {
    ...type.heading,
    color: c.text,
  },
  sectionCount: {
    ...type.caption,
    color: c.textSecondary,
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
    color: c.textSecondary,
    textAlign: 'center',
  },
  moreFooterAction: {
    ...type.bodySemiBold,
    color: c.accent,
  },
});


export function ErrorBoundary({ error, retry }: { error: Error; retry: () => void }) {
  return <RouteErrorFallback error={error} retry={retry} screen="artist" />;
}
