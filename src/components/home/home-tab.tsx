import { router } from 'expo-router';
import { useEffect } from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text } from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';

import { TrackCard, SQUARE_CARD_WIDTH } from '@/components/home/cards';
import { ArtistsShelf } from '@/components/home/artists-shelf';
import { EmptyBlock } from '@/components/home/empty-block';
import { HistoryShelf } from '@/components/home/history-shelf';
import { MoodPlaylists } from '@/components/home/mood-playlists';
import { SavedPlaylistsShelf } from '@/components/home/saved-playlists-shelf';
import { SectionHeader } from '@/components/home/section-header';
import { ShelfList } from '@/components/home/shelf';
import { SkeletonShelf } from '@/components/home/skeleton-shelf';
import { colors, motion, spacing, type } from '@/constants/tokens';
import { useAllTrendingSongs } from '@/hooks/use-all-trending';
import { useLanguageTrendingSongs } from '@/hooks/use-language-trending';
import type { MoodCard } from '@/hooks/use-mood-playlists';
import { useMoodPlaylists } from '@/hooks/use-mood-playlists';
import { LANGUAGES, type LanguageCode } from '@/state/preferences';
import { useFavorites } from '@/state/favorites';
import { MIN_TRACKS_FOR_TOP, usePlayStats } from '@/state/play-stats';
import { usePlayer } from '@/state/player';
import { useSavedPlaylists, type SavedPlaylist } from '@/state/playlists';
import { haptics } from '@/utils/haptics';
import { prefetchArtwork } from '@/utils/visible-artwork';
import { rowArtwork, thumbArtwork } from '@/utils/thumb-artwork';

/** Sections fade up one after another, 60 ms apart — runs once per mount. */
function sectionEntrance(index: number) {
  return FadeInDown.duration(motion.entrance).delay(index * motion.stagger);
}

const WIFI_ICON = {
  ios: 'wifi.exclamationmark',
  android: 'signal_wifi_statusbar_connected_no_internet_4',
  web: 'cloud_off',
} as const;

/** The one "connection failed" block every home feed section shares. */
function ConnectionError({
  title = "Couldn't load trending songs",
  error,
  onRetry,
  entering,
}: {
  title?: string;
  error: string | null;
  onRetry: () => void;
  entering?: ReturnType<typeof sectionEntrance>;
}) {
  return (
    <Animated.View entering={entering}>
      <EmptyBlock
        tone="danger"
        icon={WIFI_ICON}
        title={title}
        body={error ?? 'Check your connection and try again.'}
        actionLabel="Try again"
        onAction={onRetry}
      />
    </Animated.View>
  );
}

/** Opens a saved playlist on the shared playlist screen — JioSaavn and
 *  YouTube links take different params, exactly as the Library tab does. */
function openSavedPlaylist(playlist: SavedPlaylist) {
  if (playlist.kind === 'custom') {
    router.push({
      pathname: '/playlist',
      params: { kind: 'custom', id: playlist.id, title: playlist.title },
    });
    return;
  }
  const shared = {
    title: playlist.title,
    subtitle: playlist.count > 0 ? `${playlist.count} songs` : undefined,
    artwork: playlist.artwork || undefined,
  };
  router.push({
    pathname: '/playlist',
    params:
      playlist.source === 'youtube'
        ? { ...shared, yt: playlist.refId }
        : { ...shared, id: playlist.refId },
  });
}

type HomeTabProps = {
  language: string;
};

export function HomeTab({ language }: HomeTabProps) {
  const player = usePlayer();
  const { topTracks, distinctTracks } = usePlayStats();
  const { favorites } = useFavorites();
  const { playlists: savedPlaylists } = useSavedPlaylists();

  const languageCode = (
    LANGUAGES.some((item) => item.code === language) ? language : 'en'
  ) as LanguageCode;
  const languageLabel = LANGUAGES.find((item) => item.code === language)?.label ?? 'English';
  const languageNative = LANGUAGES.find((item) => item.code === language)?.native ?? 'English';
  const trendingTitle = `Trending Songs "${languageNative}"`;
  const trending = useLanguageTrendingSongs(languageLabel);
  const allTrending = useAllTrendingSongs();
  const moods = useMoodPlaylists(languageCode);

  // Load-once: prefetch the first window of home artwork a single time per
  // URL. Everything after browses from the disk cache; closing the app wipes it.
  useEffect(() => {
    prefetchArtwork([
      ...player.history.slice(0, 4).map((track) => rowArtwork(track.artwork)),
      ...topTracks.slice(0, 6).map((track) => thumbArtwork(track.artwork)),
      ...trending.songs.slice(0, 6).map((track) => thumbArtwork(track.artwork)),
      ...favorites.slice(0, 4).map((track) => thumbArtwork(track.artwork)),
      ...allTrending.songs.slice(0, 4).map((track) => thumbArtwork(track.artwork)),
    ]);
    // Feeds resolve at different times; re-running only prefetches new URLs.
  }, [player.history, topTracks, trending.songs, favorites, allTrending.songs]);

  // Mood cards are hand-picked YouTube playlists; tapping one opens the
  // existing playlist screen, which already knows how to load a `yt` list.
  // Link-less placeholder cards do nothing — their link hasn't arrived yet.
  const openMood = (card: MoodCard) => {
    if (!card.youtubeId) {
      haptics.light();
      return;
    }
    router.push({
      pathname: '/playlist',
      params: {
        yt: card.youtubeId,
        title: card.title,
        subtitle: card.label,
        artwork: card.artwork,
      },
    });
  };

  return (
    <ScrollView
      style={styles.scroll}
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      refreshControl={
        <RefreshControl
          refreshing={trending.refreshing || allTrending.refreshing || moods.status === 'loading'}
          onRefresh={() => {
            haptics.light();
            trending.refresh();
            allTrending.refresh();
            moods.refresh();
          }}
          tintColor={colors.accent}
          colors={[colors.accent]}
        />
      }>
      {trending.status === 'error' &&
        allTrending.status === 'error' &&
        moods.status === 'error' && (
          <Animated.View style={styles.offline} entering={sectionEntrance(0)}>
            <Text style={styles.offlineText}>
              You appear to be offline — showing your saved library below.
            </Text>
          </Animated.View>
        )}
      <Animated.View style={styles.block} entering={sectionEntrance(0)}>
        <SectionHeader title="History" />
        {player.history.length > 0 ? (
          <HistoryShelf
            tracks={player.history}
            onPlay={(track) => player.playTrack(track, { seedYouTube: true })}
          />
        ) : (
          <Text style={styles.emptyText}>Songs you play will show up here.</Text>
        )}
      </Animated.View>

      <Animated.View style={styles.block} entering={sectionEntrance(1)}>
        <SectionHeader title="Your Top 50" />
        {distinctTracks >= MIN_TRACKS_FOR_TOP && topTracks.length > 0 ? (
          <ShelfList
            data={topTracks}
            keyExtractor={(track) => track.id}
            artworkOf={(track) => track.artwork}
            renderItem={({ item }) => (
              <TrackCard track={item} onPress={() => player.playTrack(item, { seedYouTube: true })} />
            )}
            itemSize={SQUARE_CARD_WIDTH}
          />
        ) : (
          <Text style={styles.emptyText}>Play songs to build this.</Text>
        )}
      </Animated.View>

      {trending.status === 'loading' && (
        <Animated.View style={styles.block} entering={sectionEntrance(2)}>
          <SectionHeader title={trendingTitle} />
          <SkeletonShelf />
        </Animated.View>
      )}

      {trending.status === 'error' && (
        <ConnectionError
          entering={sectionEntrance(2)}
          error={trending.error}
          onRetry={trending.retry}
        />
      )}

      {trending.status === 'ready' && trending.songs.length > 0 && (
        <Animated.View style={styles.block} entering={sectionEntrance(3)}>
          <SectionHeader title={trendingTitle} />
          <ShelfList
            data={trending.songs}
            keyExtractor={(track) => track.id}
            artworkOf={(track) => track.artwork}
            renderItem={({ item }) => (
              <TrackCard track={item} onPress={() => player.playTrack(item, { seedYouTube: true })} />
            )}
            itemSize={SQUARE_CARD_WIDTH}
          />
        </Animated.View>
      )}

      <Animated.View style={styles.block} entering={sectionEntrance(4)}>
        <SectionHeader title="Artists" />
        <ArtistsShelf
          language={languageCode}
          onPressArtist={(name) => router.push({ pathname: '/artist', params: { name } })}
        />
      </Animated.View>

      <Animated.View style={styles.block} entering={sectionEntrance(5)}>
        <SectionHeader title="Your Favourites" />
        {favorites.length > 0 ? (
          <ShelfList
            data={favorites}
            keyExtractor={(track) => track.id}
            artworkOf={(track) => track.artwork}
            renderItem={({ item }) => (
              <TrackCard track={item} onPress={() => player.playTrack(item, { seedYouTube: true })} />
            )}
            itemSize={SQUARE_CARD_WIDTH}
          />
        ) : (
          <Text style={styles.emptyText}>Songs you like will show up here.</Text>
        )}
      </Animated.View>

      {/* Curated per-language playlists. Hidden entirely when the active
          language has none, so a non-Telugu profile never sees a hollow shelf. */}
      {moods.hasMoods && (
        <Animated.View style={styles.block} entering={sectionEntrance(6)}>
          <SectionHeader title="Mood-Based Playlists" />
          {moods.status === 'loading' && <SkeletonShelf />}

          {moods.status === 'error' && (
            <ConnectionError
              title="Couldn't load mood playlists"
              error={moods.error}
              onRetry={moods.retry}
            />
          )}

          {moods.status === 'ready' && (
            <MoodPlaylists cards={moods.cards} onPressMood={openMood} />
          )}
        </Animated.View>
      )}

      {/* Deliberately mixed-language — no filtering, so a regional hit from
          any chart can surface here regardless of the chosen base language. */}
      <Animated.View style={styles.block} entering={sectionEntrance(7)}>
        <SectionHeader title="Trending Songs — All Languages" />
        {allTrending.status === 'loading' && <SkeletonShelf />}

        {allTrending.status === 'error' && (
          <ConnectionError error={allTrending.error} onRetry={allTrending.retry} />
        )}

        {allTrending.status === 'ready' && allTrending.songs.length > 0 && (
          <ShelfList
            data={allTrending.songs}
            keyExtractor={(track) => track.id}
            artworkOf={(track) => track.artwork}
            renderItem={({ item }) => (
              <TrackCard track={item} onPress={() => player.playTrack(item, { seedYouTube: true })} />
            )}
            itemSize={SQUARE_CARD_WIDTH}
          />
        )}
      </Animated.View>

      {/* Bottom-most section per the layout spec — hidden entirely until the
          user has saved something, so a fresh install shows no hollow row. */}
      {savedPlaylists.length > 0 && (
        <Animated.View style={styles.block} entering={sectionEntrance(8)}>
          <SectionHeader title="All Saved Playlists" />
          <SavedPlaylistsShelf
            playlists={savedPlaylists}
            onPressPlaylist={openSavedPlaylist}
            onPlayTrack={(track) => player.playTrack(track, { seedYouTube: true })}
          />
        </Animated.View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: {
    flex: 1,
  },
  content: {
    paddingTop: spacing.xs,
    paddingBottom: spacing.xxl,
    gap: spacing.xl,
  },
  block: {
    gap: 0,
  },
  offline: {
    borderRadius: 12,
    backgroundColor: colors.dangerSoft,
    borderWidth: 1,
    borderColor: colors.dangerBorder,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  offlineText: {
    ...type.bodySm,
    color: colors.danger,
    textAlign: 'center',
  },
  emptyText: {
    ...type.bodySm,
    color: colors.textSecondary,
    paddingHorizontal: spacing.sm,
  },
});
