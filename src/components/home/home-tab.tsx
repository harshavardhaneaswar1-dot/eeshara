import { router } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { memo, useCallback, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  FlatList,
  RefreshControl,
  StyleSheet,
  Text,
  View,
  type ListRenderItemInfo,
} from 'react-native';
import Animated, { FadeInDown, useReducedMotion } from 'react-native-reanimated';

import { TrackCard, SQUARE_CARD_WIDTH } from '@/components/home/cards';
import { ArtistsShelf } from '@/components/home/artists-shelf';
import { HeroCard } from '@/components/home/hero-card';
import { EmptyBlock } from '@/components/home/empty-block';
import { HistoryShelf } from '@/components/home/history-shelf';
import { MoodPlaylists } from '@/components/home/mood-playlists';
import { SavedPlaylistsShelf } from '@/components/home/saved-playlists-shelf';
import { SectionHeader } from '@/components/home/section-header';
import { ShelfList } from '@/components/home/shelf';
import { SkeletonShelf } from '@/components/home/skeleton-shelf';
import { control, layout, motion, radius, spacing, type } from '@/constants/tokens';
import { getPlaylistTracks } from '@/api/jiosaavn';
import { getYouTubePlaylist } from '@/api/youtube';
import type { Track } from '@/api/types';
import { PressableScale } from '@/components/pressable-scale';
import { useToast } from '@/components/toast';
import { BackToTopButton, useBackToTop } from '@/components/ui';
import { useAllTrendingSongs } from '@/hooks/use-all-trending';
import { useLanguageTrendingSongs } from '@/hooks/use-language-trending';
import type { MoodCard } from '@/hooks/use-mood-playlists';
import { useMoodPlaylists } from '@/hooks/use-mood-playlists';
import { usePicks } from '@/hooks/use-picks';
import { LANGUAGES, type LanguageCode } from '@/state/preferences';
import { useDownloadsShelf } from '@/state/downloads';
import { useFavorites } from '@/state/favorites';
import { MIN_TRACKS_FOR_TOP, usePlayStats } from '@/state/play-stats';
import { usePlayerActions, usePlayerQueue } from '@/state/player';
import { useSavedPlaylists, type SavedPlaylist } from '@/state/playlists';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';
import { haptics } from '@/utils/haptics';
import { openSavedPlaylist } from '@/utils/open-saved-playlist';
import { dedupeTracks } from '@/utils/track-text';

/** Sections ease in with a short stagger, once per mount; motion-off skips it. */
function sectionEntrance(index: number, reduceMotion: boolean) {
  if (reduceMotion) return undefined;
  return FadeInDown.duration(motion.base).delay(Math.min(index, 4) * (motion.stagger / 2));
}

const WIFI_ICON = {
  ios: 'wifi.exclamationmark',
  android: 'signal_wifi_statusbar_connected_no_internet_4',
  web: 'cloud_off',
} as const;

const DOWNLOADS_ICON = {
  ios: 'arrow.down.circle.fill',
  android: 'download_for_offline',
  web: 'download_for_offline',
} as const;

/** "3 songs · 1 downloading" — same wording as the Library Downloads row. */
function downloadsCaption(done: number, active: number): string {
  if (active > 0) {
    return done > 0
      ? `${done} ${done === 1 ? 'song' : 'songs'} · ${active} downloading`
      : `${active} downloading`;
  }
  return `${done} ${done === 1 ? 'song' : 'songs'} available offline`;
}

/** The one "connection failed" block every home feed section shares. */
function ConnectionError({
  title = "Couldn't load trending songs",
  error,
  onRetry,
}: {
  title?: string;
  error: string | null;
  onRetry: () => void;
}) {
  return (
    <View>
      <EmptyBlock
        tone="danger"
        icon={WIFI_ICON}
        title={title}
        body={error ?? 'Check your connection and try again.'}
        actionLabel="Try again"
        onAction={onRetry}
      />
    </View>
  );
}

type HomeSection = {
  key: string;
  /** Stagger slot: keeps the original section order even when one is hidden. */
  index: number;
  content: ReactNode;
};

function SectionSeparator() {
  const styles = useThemedStyles(stylesFactory);
  return <View style={styles.separator} />;
}

type HomeTabProps = {
  language: string;
};

function HomeTabImpl({ language }: HomeTabProps) {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const reduceMotion = useReducedMotion();
  const listRef = useRef<FlatList<HomeSection>>(null);
  const backToTop = useBackToTop();
  // Home's busiest screen: it renders up to ten shelves. Reading only the action
  // and queue slices keeps the 1 Hz transport tick from re-rendering every card.
  const player = usePlayerActions();
  const toast = useToast();
  const { history } = usePlayerQueue();
  const { topTracks, distinctTracks, counts } = usePlayStats();
  const { favorites } = useFavorites();
  const { downloadedTracks, activeTracks } = useDownloadsShelf();
  const { playlists: savedPlaylists } = useSavedPlaylists();
  // Personal discovery shelf: the artist the user keeps returning to, pulled
  // as a fresh top-20. Same generator the hidden `/playlist?kind=picks` route
  // uses, so Home is a preview and "See all" opens the full list.
  const picks = usePicks(history, favorites);
  const seedPlays = useMemo(() => {
    if (!picks.seed) return 0;
    const name = picks.seed.toLowerCase();
    let plays = 0;
    for (const track of topTracks) {
      const bySeed = track.artist
        .split(',')
        .some((part) => part.trim().toLowerCase() === name);
      if (bySeed) plays += counts[track.id] ?? 0;
    }
    return plays;
  }, [picks.seed, topTracks, counts]);

  const languageCode = (
    LANGUAGES.some((item) => item.code === language) ? language : 'en'
  ) as LanguageCode;
  const languageLabel = LANGUAGES.find((item) => item.code === language)?.label ?? 'English';
  const languageNative = LANGUAGES.find((item) => item.code === language)?.native ?? 'English';
  const trendingTitle = `Trending Songs "${languageNative}"`;
  const trending = useLanguageTrendingSongs(languageLabel);
  const allTrending = useAllTrendingSongs();
  const moods = useMoodPlaylists(languageCode);

  // The hero deck spans both feeds so a slow language shelf still gets a full
  // set of picks, and so the same song never appears twice in the rotation.
  const heroTracks = useMemo(
    () => dedupeTracks([...trending.songs, ...allTrending.songs]).slice(0, 5),
    [trending.songs, allTrending.songs],
  );

  // On-screen only: no eager prefetch. Each ShelfList mounts its visible
  // window and expo-image loads from disk/network on demand.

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

  const playSavedPlaylist = useCallback(async (playlist: SavedPlaylist, track: Track) => {
    try {
      const full =
        playlist.source === 'youtube'
          ? (await getYouTubePlaylist(playlist.refId, 1000)).tracks
          : (await getPlaylistTracks(playlist.refId)).tracks;
      if (full.length === 0) {
        haptics.light();
        toast('No songs to play.');
        return;
      }
      const index = full.findIndex((t) => t.id === track.id);
      player.playFromList(full, index >= 0 ? index : 0);
    } catch (error) {
      haptics.light();
      toast(error instanceof Error ? error.message : 'Could not load the playlist.');
    }
  }, [player, toast]);

  // Sections are FlatList items, not ScrollView children: shelves outside the
  // window now unmount instead of every card on Home staying decoded for the
  // whole session. The hero stays in the header (it is always the top item).
  const sections = useMemo(() => {\n  const sections: HomeSection[] = [
    {
      key: 'history',
      index: 1,
      content: (
        <>
          <SectionHeader
            title="History"
            caption="Pick up where you left off"
            icon={{ ios: 'clock.arrow.circlepath', android: 'history', web: 'history' }}
            onSeeAll={() =>
              router.push({ pathname: '/playlist', params: { kind: 'history', title: 'History' } })
            }
          />
          {history.length > 0 ? (
            <HistoryShelf
              tracks={history.slice(0, 12)}
              onPlayIndex={(index) => player.playFromList(history, index)}
            />
          ) : (
            <EmptyBlock
              icon={{ ios: 'clock.arrow.circlepath', android: 'history', web: 'history' }}
              title="No history yet"
              body="Songs you play will show up here."
            />
          )}
        </>
      ),
    },
  ];

  // Sits directly below History and stays hidden until the first download, so
  // a fresh install never gets another hollow shelf.
  if (downloadedTracks.length > 0 || activeTracks.length > 0) {
    const downloadQueue = [...activeTracks, ...downloadedTracks];
    sections.push({
      key: 'downloads',
      index: 2,
      content: (
        <>
          <SectionHeader
            title="Downloads"
            caption={downloadsCaption(downloadedTracks.length, activeTracks.length)}
            icon={DOWNLOADS_ICON}
            onSeeAll={() =>
              router.push({ pathname: '/playlist', params: { kind: 'downloads', title: 'Downloads' } })
            }
          />
          <ShelfList
            data={downloadQueue.slice(0, 12)}
            keyExtractor={(track) => track.id}
            artworkOf={(track) => track.artwork}
            renderItem={({ item, index }) => (
              <TrackCard track={item} onPress={() => player.playFromList(downloadQueue, index)} />
            )}
            itemSize={SQUARE_CARD_WIDTH}
          />
        </>
      ),
    });
  }

  sections.push({
    key: 'top50',
    index: 3,
    content: (
      <>
        <SectionHeader
          title="Your Top 50"
          caption="Your all-time rotation"
          icon={{ ios: 'trophy.fill', android: 'emoji_events', web: 'emoji_events' }}
        />
        {distinctTracks >= MIN_TRACKS_FOR_TOP && topTracks.length > 0 ? (
          <ShelfList
            data={topTracks}
            keyExtractor={(track) => track.id}
            artworkOf={(track) => track.artwork}
            renderItem={({ item, index }) => (
              <TrackCard track={item} onPress={() => player.playFromList(topTracks, index)} />
            )}
            itemSize={SQUARE_CARD_WIDTH}
          />
        ) : (
          <EmptyBlock
            icon={{ ios: 'trophy.fill', android: 'emoji_events', web: 'emoji_events' }}
            title="Your Top 50 is warming up"
            body="Keep listening — your most-played songs will collect here."
          />
        )}
      </>
    ),
  });

  // Personal picks sit between the user's all-time rotation (Top 50) and the
  // algorithmic/trending shelves: familiarity first, then discovery. Hidden
  // entirely until the user has enough plays to seed an artist — a fresh
  // install never sees a hollow shelf. When the seed artist has real plays in
  // the stats window, the caption says how many; otherwise it falls back to
  // counting the songs by that artist in history + favourites.
  const showPicks =
    picks.status === 'loading' ||
    picks.status === 'error' ||
    (picks.status === 'ready' && picks.tracks.length > 0);
  if (showPicks) {
    const picksCaption = picks.seed
      ? seedPlays > 0
        ? `Because you play ${picks.seed} · ${seedPlays} ${seedPlays === 1 ? 'play' : 'plays'}`
        : `Because you keep playing ${picks.seed} · ${picks.seedCount} ${picks.seedCount === 1 ? 'song' : 'songs'}`
      : undefined;
    sections.push({
      key: 'picks',
      index: 4,
      content: (
        <>
          <SectionHeader
            title="Made for You"
            caption={picksCaption}
            icon={{ ios: 'wand.and.stars', android: 'auto_fix_high', web: 'auto_fix_high' }}
            onSeeAll={() =>
              router.push({
                pathname: '/playlist',
                params: { kind: 'picks', title: 'Made for You' },
              })
            }
          />
          {picks.status === 'loading' && <SkeletonShelf />}
          {picks.status === 'error' && (
            <ConnectionError
              title="Couldn't build your picks"
              error={picks.error}
              onRetry={picks.retry}
            />
          )}
          {picks.status === 'ready' && picks.tracks.length > 0 && (
            <ShelfList
              data={picks.tracks}
              keyExtractor={(track) => track.id}
              artworkOf={(track) => track.artwork}
              renderItem={({ item, index }) => (
                <TrackCard track={item} onPress={() => player.playFromList(picks.tracks, index)} />
              )}
              itemSize={SQUARE_CARD_WIDTH}
            />
          )}
        </>
      ),
    });
  }

  if (trending.status !== 'ready' || trending.songs.length > 0) {
    sections.push({
      key: 'trending',
      index: 5,
      content: (
        <>
          {trending.status !== 'error' && (
            <SectionHeader
              title={trendingTitle}
              icon={{ ios: 'flame.fill', android: 'local_fire_department', web: 'local_fire_department' }}
            />
          )}
          {trending.status === 'loading' && <SkeletonShelf />}
          {trending.status === 'error' && (
            <ConnectionError error={trending.error} onRetry={trending.retry} />
          )}
          {trending.status === 'ready' && trending.songs.length > 0 && (
            <ShelfList
              data={trending.songs}
              keyExtractor={(track) => track.id}
              artworkOf={(track) => track.artwork}
              renderItem={({ item, index }) => (
                <TrackCard track={item} onPress={() => player.playFromList(trending.songs, index)} />
              )}
              itemSize={SQUARE_CARD_WIDTH}
            />
          )}
        </>
      ),
    });
  }

  sections.push({
    key: 'artists',
    index: 6,
    content: (
      <>
        <SectionHeader
          title="Artists"
          caption="Voices you keep coming back to"
          icon={{ ios: 'music.mic', android: 'mic', web: 'mic' }}
        />
        <ArtistsShelf
          language={languageCode}
          onPressArtist={(name) => router.push({ pathname: '/artist', params: { name } })}
        />
      </>
    ),
  });

  sections.push({
    key: 'favorites',
    index: 7,
    content: (
      <>
        <SectionHeader
          title="Your Favourites"
          caption="Songs you loved"
          icon={{ ios: 'heart.fill', android: 'favorite', web: 'favorite' }}
        />
        {favorites.length > 0 ? (
          <ShelfList
            data={favorites}
            keyExtractor={(track) => track.id}
            artworkOf={(track) => track.artwork}
            renderItem={({ item, index }) => (
              <TrackCard track={item} onPress={() => player.playFromList(favorites, index)} />
            )}
            itemSize={SQUARE_CARD_WIDTH}
          />
        ) : (
          <EmptyBlock
            icon={{ ios: 'heart.fill', android: 'favorite', web: 'favorite' }}
            title="No favourites yet"
            body="Tap the heart on any song and it will show up here."
          />
        )}
      </>
    ),
  });

  // Curated per-language playlists. Hidden entirely when the active language
  // has none, so a non-Telugu profile never sees a hollow shelf.
  if (moods.hasMoods) {
    sections.push({
      key: 'moods',
      index: 8,
      content: (
        <>
          <SectionHeader
            title="Mood-Based Playlists"
            caption="Curated playlists for your vibe"
            icon={{ ios: 'sparkles', android: 'auto_awesome', web: 'auto_awesome' }}
          />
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
        </>
      ),
    });
  }

  // Deliberately mixed-language — no filtering, so a regional hit from any
  // chart can surface here regardless of the chosen base language.
  sections.push({
    key: 'allTrending',
    index: 9,
    content: (
      <>
        <SectionHeader
          title="Trending Songs — All Languages"
          icon={{ ios: 'globe', android: 'public', web: 'public' }}
        />
        {allTrending.status === 'loading' && <SkeletonShelf />}

        {allTrending.status === 'error' && (
          <ConnectionError error={allTrending.error} onRetry={allTrending.retry} />
        )}

        {allTrending.status === 'ready' && allTrending.songs.length > 0 && (
          <ShelfList
            data={allTrending.songs}
            keyExtractor={(track) => track.id}
            artworkOf={(track) => track.artwork}
            renderItem={({ item, index }) => (
              <TrackCard track={item} onPress={() => player.playFromList(allTrending.songs, index)} />
            )}
            itemSize={SQUARE_CARD_WIDTH}
          />
        )}
      </>
    ),
  });

  // Bottom-most section per the layout spec — hidden entirely until the user
  // has saved something, so a fresh install shows no hollow row.
  if (savedPlaylists.length > 0) {
    sections.push({
      key: 'saved',
      index: 10,
      content: (
        <>
          <SectionHeader
            title="All Saved Playlists"
            icon={{ ios: 'bookmark.fill', android: 'bookmark', web: 'bookmark' }}
          />
          <SavedPlaylistsShelf
            playlists={savedPlaylists}
            onPressPlaylist={openSavedPlaylist}
            onPlayTrack={playSavedPlaylist}
          />
        </>
      ),
    });
  }
  return sections;
}, [
  history,
  player.playFromList,
  downloadedTracks,
  activeTracks,
  topTracks,
  distinctTracks,
  picks,
  seedPlays,
  trending,
  trendingTitle,
  languageCode,
  favorites,
  moods,
  allTrending,
  savedPlaylists,
  openMood,
  openSavedPlaylist,
  playSavedPlaylist,
]);

  const offline =
    trending.status === 'error' &&
    allTrending.status === 'error' &&
    moods.status === 'error';

  const [refreshingHome, setRefreshingHome] = useState(false);

  const refreshHome = () => {
    haptics.light();
    setRefreshingHome(true);
    picks.refresh();
    moods.refresh();
    // Local shelves (history, favourites, downloads, saved playlists) come
    // straight from state providers and update on their own; network shelves
    // are reloaded here together under one spinner.
    void Promise.allSettled([trending.refresh(), allTrending.refresh()]).finally(() => {
      setRefreshingHome(false);
    });
  };

  const renderSection = useCallback(({ item }: ListRenderItemInfo<HomeSection>) => (
    <Animated.View style={styles.block} entering={sectionEntrance(item.index, reduceMotion)}>
      {item.content}
    </Animated.View>
  ), [reduceMotion, styles.block]);

  return (
    <View style={styles.root}>
      <FlatList
        ref={listRef}
        data={sections}
        onScroll={backToTop.onScroll}
        scrollEventThrottle={16}
        keyExtractor={(item) => item.key}
      renderItem={renderSection}
      style={styles.scroll}
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      initialNumToRender={3}
      maxToRenderPerBatch={3}
      windowSize={3}
      removeClippedSubviews
      ItemSeparatorComponent={SectionSeparator}
      ListHeaderComponent={
        <View style={styles.header}>
          {offline && (
            <Animated.View
              style={styles.offline}
              entering={sectionEntrance(0, reduceMotion)}
              accessibilityRole="alert">
              <SymbolView name={WIFI_ICON} size={20} tintColor={tc.danger} />
              <View style={styles.offlineCopy}>
                <Text style={styles.offlineTitle}>You&apos;re offline</Text>
                <Text style={styles.offlineText}>
                  Showing your saved library. Try again once you&apos;re back online.
                </Text>
              </View>
              <PressableScale
                onPress={refreshHome}
                haptic={false}
                hitSlop={8}
                style={styles.offlineRetry}
                accessibilityRole="button"
                accessibilityLabel="Retry loading songs">
                <Text style={styles.offlineRetryLabel}>Retry</Text>
              </PressableScale>
            </Animated.View>
          )}
          <Animated.View entering={sectionEntrance(0, reduceMotion)}>
            <HeroCard fallbackTracks={heroTracks} />
          </Animated.View>
        </View>
      }
      refreshControl={
        <RefreshControl
          refreshing={refreshingHome}
          onRefresh={refreshHome}
          tintColor={tc.accent}
          colors={[tc.accent]}
        />
      }
      />
      <BackToTopButton
        visible={backToTop.visible}
        onPress={() => listRef.current?.scrollToOffset({ offset: 0, animated: true })}
        bottom={layout.miniPlayer + spacing.md}
      />
    </View>
  );
}

// Memoized: Home renders nine shelves, so an unmemoized HomeTab re-reconciles
// every mounted card on each parent render.
export const HomeTab = memo(HomeTabImpl);

const stylesFactory = (c: ThemeColors) => StyleSheet.create({
  root: {
    flex: 1,
  },
  scroll: {
    flex: 1,
  },
  content: {
    paddingTop: spacing.xs,
    // Clears the floating mini-player (64 px) plus one gutter of air, so the
    // last shelf never ends underneath the dock.
    paddingBottom: layout.miniPlayer + spacing.xxl,
  },
  header: {
    gap: spacing.xl,
    marginBottom: spacing.xl,
  },
  separator: {
    height: spacing.xl,
  },
  block: {
    gap: 0,
  },
  offline: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    borderRadius: radius.md,
    backgroundColor: c.dangerSoft,
    borderWidth: 1,
    borderColor: c.dangerBorder,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  offlineCopy: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  offlineTitle: {
    ...type.bodySemiBold,
    color: c.text,
  },
  offlineText: {
    ...type.bodySm,
    color: c.textSecondary,
  },
  offlineRetry: {
    minHeight: control.sm,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.pill,
    backgroundColor: c.surface1,
    borderWidth: 1,
    borderColor: c.dangerBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  offlineRetryLabel: {
    ...type.label,
    color: c.danger,
  },
});
