import { File, Paths } from 'expo-file-system';
import { router, useLocalSearchParams } from 'expo-router';
import * as Sharing from 'expo-sharing';
import { SymbolView } from 'expo-symbols';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FlatList,
  RefreshControl,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
  type ListRenderItemInfo,
} from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';

import { getAlbumTracks, getFeaturedPlaylists, getLanguagePlaylists, getPlaylistTracks, getTrending, type MediaCard } from '@/api/jiosaavn';
import type { Track } from '@/api/types';
import { getYouTubePlaylist } from '@/api/youtube';
import { ArtworkVisibilityProvider, VisibleArtworkImage } from '@/components/artwork-visibility';
import { MediaSquareCard } from '@/components/home/cards';
import { EmptyBlock } from '@/components/home/empty-block';
import { SkeletonGrid, SkeletonRows } from '@/components/home/skeleton-shelf';
import { DownloadRow } from '@/components/library/download-row';
import { PlaylistPickerSheet } from '@/components/playlist-picker-sheet';
import { PressableScale } from '@/components/pressable-scale';
import { ScreenHeader } from '@/components/screen-header';
import { useToast } from '@/components/toast';
import { TrackRow } from '@/components/track-row';
import { motion, radius, spacing, type } from '@/constants/tokens';
import { useClearImagesOnBlur } from '@/hooks/use-clear-images-on-blur';
import { useMiniPlayerInset } from '@/hooks/use-mini-player-inset';
import { usePicks } from '@/hooks/use-picks';
import { useDownloads } from '@/state/downloads';
import { useFavorites } from '@/state/favorites';
import { usePlayStats } from '@/state/play-stats';
import { usePlayerActions, usePlayerQueue } from '@/state/player';
import { useSavedPlaylists } from '@/state/playlists';
import { languageLabel, loadPreferences } from '@/state/preferences';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';
import { confirm } from '@/utils/confirm';
import { haptics } from '@/utils/haptics';
import { buildPlaylistCsv, csvFileName } from '@/utils/playlist-csv';
import { rowArtwork } from '@/utils/thumb-artwork';
import { useArtworkReporter } from '@/utils/visible-artwork';

type CardKind = 'language' | 'trending' | 'featured';
type TrackKind = 'history' | 'favorites' | 'picks' | 'top50' | 'custom' | 'downloads';
type Status = 'loading' | 'ready' | 'error';

/**
 * Ceiling on songs pulled from a YouTube playlist.
 *
 * JioSaavn and albums return every track, so only YouTube ever truncated —
 * it was capped at 300 and now isn't for any real playlist. The bound still
 * exists because each continuation page is a network round-trip and an
 * unbounded walk would eventually hit YouTube's rate limits.
 */
const YT_PLAYLIST_TRACK_LIMIT = 2000;

type Params = {
  id?: string;
  albumId?: string;
  yt?: string;
  kind?: string;
  title?: string;
  subtitle?: string;
  artwork?: string;
};

function str(value: string | string[] | undefined): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function shuffle<T>(items: T[]): T[] {
  const next = [...items];
  for (let i = next.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [next[i], next[j]] = [next[j], next[i]];
  }
  return next;
}

/** "3 songs · 1 downloading" — shared by the hero and header. */
function downloadSummary(done: number, active: number): string {
  const parts: string[] = [];
  if (done > 0 || active === 0) parts.push(`${done} ${done === 1 ? 'song' : 'songs'}`);
  if (active > 0) parts.push(`${active} downloading`);
  return parts.join(' · ');
}

export default function PlaylistScreen() {
  const params = useLocalSearchParams<Params>();
  const id = str(params.id);
  const albumId = str(params.albumId);
  const yt = str(params.yt);
  const kind = str(params.kind);
  const paramTitle = str(params.title);
  const paramSubtitle = str(params.subtitle);
  const paramArtwork = str(params.artwork);

  const isCardList = kind === 'language' || kind === 'trending' || kind === 'featured';

  if (isCardList) {
    return <CardListScreen kind={kind as CardKind} title={paramTitle ?? 'Playlists'} />;
  }
  return (
    <TrackListScreen
      id={id}
      albumId={albumId}
      yt={yt}
      trackKind={kind as TrackKind | undefined}
      paramTitle={paramTitle}
      paramSubtitle={paramSubtitle}
      paramArtwork={paramArtwork}
    />
  );
}

type CardListState = {
  key: string;
  cards: MediaCard[];
  error: string | null;
};

type RemoteState = {
  key: string;
  tracks: Track[] | null;
  meta: { title?: string; artist?: string; artwork?: string };
  error: string | null;
};

function CardListScreen({ kind, title }: { kind: CardKind; title: string }) {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const player = usePlayerActions();
  useClearImagesOnBlur();
  const bottomInset = useMiniPlayerInset();
  const cardArt = useArtworkReporter<MediaCard>((item) => item.artwork);
  const [state, setState] = useState<CardListState>({ key: '', cards: [], error: null });
  const [cardWidth, setCardWidth] = useState(0);
  const [retryToken, setRetryToken] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const key = `${kind}|${retryToken}`;
  const seqRef = useRef(0);

  // Reused by the initial load and by pull-to-refresh. Both write against the
  // same `key`, so a refresh updates the mounted grid in place rather than
  // remounting the skeleton — which is what lets the native spinner show.
  const runFetch = useCallback(
    (force: boolean) => {
      const seq = ++seqRef.current;
      const load = async (): Promise<MediaCard[]> => {
        if (kind === 'trending') return getTrending(force);
        if (kind === 'featured') return getFeaturedPlaylists(force);
        const prefs = await loadPreferences();
        return getLanguagePlaylists(languageLabel(prefs?.language ?? 'en'), force);
      };
      return load()
        .then((items) => {
          if (seq === seqRef.current) setState({ key, cards: items, error: null });
        })
        .catch((err: unknown) => {
          if (seq === seqRef.current) {
            setState({
              key,
              cards: [],
              error: err instanceof Error ? err.message : 'Could not load this list.',
            });
          }
        });
    },
    [key, kind],
  );

  useEffect(() => {
    void runFetch(retryToken > 0);
  }, [runFetch, retryToken]);

  const refresh = useCallback(() => {
    haptics.light();
    setRefreshing(true);
    void runFetch(true).finally(() => setRefreshing(false));
  }, [runFetch]);

  const resolved = state.key === key;
  const status: Status = resolved ? (state.error ? 'error' : 'ready') : 'loading';
  const cards = resolved && !state.error ? state.cards : [];
  const error = state.error;

  const openCard = useCallback(
    (item: MediaCard) => {
      if (item.kind === 'song' && item.track) {
        player.playTrack(item.track);
        return;
      }
      router.push({
        pathname: '/playlist',
        params: {
          ...(item.kind === 'album' ? { albumId: item.id } : { id: item.id }),
          title: item.title,
          subtitle: item.subtitle,
          artwork: item.artwork,
        },
      });
    },
    [player],
  );

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
      <ScreenHeader
        title={title}
        subtitle={
          status === 'ready'
            ? `${cards.length} ${cards.length === 1 ? 'playlist' : 'playlists'}`
            : undefined
        }
      />

      {status === 'loading' && (
        <Animated.View
          key="loading"
          style={styles.body}
          entering={FadeIn.duration(motion.standard)}>
          <View style={styles.gridContent}>
            <SkeletonGrid count={6} />
          </View>
        </Animated.View>
      )}

      {status === 'error' && (
        <Animated.View
          key="error"
          style={styles.body}
          entering={FadeIn.duration(motion.standard)}>
          <View style={styles.centered}>
            <EmptyBlock
              tone="danger"
              icon={{ ios: 'exclamationmark.triangle', android: 'error_outline', web: 'error_outline' }}
              title="Couldn't load this list"
              body={error ?? 'Something went wrong.'}
              actionLabel="Try again"
              onAction={() => setRetryToken((token) => token + 1)}
            />
          </View>
        </Animated.View>
      )}

      {status === 'ready' && (
        <Animated.View
          key="ready"
          style={styles.body}
          entering={FadeIn.duration(motion.standard)}>
          <FlatList
            data={cards}
            keyExtractor={(item) => `${item.kind}-${item.id}`}
            numColumns={2}
            columnWrapperStyle={styles.column}
            contentContainerStyle={[styles.gridContent, { paddingBottom: spacing.xxl + bottomInset }]}
            showsVerticalScrollIndicator={false}
            removeClippedSubviews
            viewabilityConfig={cardArt.viewabilityConfig}
            onViewableItemsChanged={cardArt.onViewableItemsChanged}
            refreshControl={
              <RefreshControl
                refreshing={refreshing}
                onRefresh={refresh}
                tintColor={tc.accent}
                colors={[tc.accent]}
              />
            }
            renderItem={({ item }: ListRenderItemInfo<MediaCard>) => (
              <MediaSquareCard
                item={item}
                width={cardWidth || undefined}
                onPress={() => openCard(item)}
              />
            )}
            onLayout={(event) => {
              // onLayout measures the list's own frame; the grid is inset by
              // gridContent's horizontal padding, and MediaSquareCard takes an
              // explicit width instead of flexing — so both paddings come off
              // before halving for two columns.
              const width = event.nativeEvent.layout.width - spacing.lg * 2 - spacing.md;
              const next = Math.max(Math.floor(width / 2), 140);
              if (Math.abs(next - cardWidth) > 1) setCardWidth(next);
            }}
            ListEmptyComponent={
              <EmptyBlock
                icon={{ ios: 'music.note.list', android: 'queue_music', web: 'queue_music' }}
                title="Nothing here yet"
                body="This shelf came back empty. Try refreshing."
                actionLabel="Try again"
                onAction={() => setRetryToken((token) => token + 1)}
              />
            }
          />
        </Animated.View>
      )}
    </SafeAreaView>
  );
}

function TrackListScreen({
  id,
  albumId,
  yt,
  trackKind,
  paramTitle,
  paramSubtitle,
  paramArtwork,
}: {
  id?: string;
  albumId?: string;
  yt?: string;
  trackKind?: TrackKind;
  paramTitle?: string;
  paramSubtitle?: string;
  paramArtwork?: string;
}) {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const player = usePlayerActions();
  const { favorites } = useFavorites();
  const { downloadedTracks, activeTracks, progress, toggleDownload, status: downloadStatus, downloadMany } =
    useDownloads();
  const { topTracks } = usePlayStats();
  useClearImagesOnBlur();
  const bottomInset = useMiniPlayerInset();
  const toast = useToast();
  const trackArt = useArtworkReporter<Track>((item) => item.artwork);
  // Stable identities so TrackRow's memo survives — an inline arrow in the
  // FlatList's renderItem would rebuild every visible row on each re-render.
  const { addToQueue: queueTrack, playNext } = player;
  const handlePlayNext = useCallback(
    (target: Track) => {
      toast(playNext(target) ? 'Playing next' : 'Already in queue');
    },
    [playNext, toast],
  );
  const handleAddToQueue = useCallback(
    (target: Track) => {
      toast(queueTrack(target) ? 'Added to queue' : 'Already in queue');
    },
    [queueTrack, toast],
  );
  const handleRemoveDownload = useCallback(
    (target: Track) => {
      toggleDownload(target);
      toast('Download removed');
    },
    [toggleDownload, toast],
  );
  const { playlists, renamePlaylist, removePlaylist, removeTrackFromPlaylist } =
    useSavedPlaylists();
  const { history } = usePlayerQueue();
  const picks = usePicks(history, favorites, trackKind === 'picks');
  const [pickerTrack, setPickerTrack] = useState<Track | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [draftName, setDraftName] = useState('');

  const isCustom = trackKind === 'custom';
  const customPlaylist = isCustom ? playlists.find((p) => p.id === id) : undefined;

  const [state, setState] = useState<RemoteState>({ key: '', tracks: null, meta: {}, error: null });
  const [retryToken, setRetryToken] = useState(0);
  const hasRemote = Boolean((id || albumId || yt) && !isCustom);
  const key = `${id ?? ''}|${albumId ?? ''}|${yt ?? ''}|${retryToken}`;
  const seqRef = useRef(0);

  useEffect(() => {
    // Custom playlists are local-only (their id is `custom:<ts>-<rand>`), so
    // there is nothing remote to fetch — hitting the API with that id would
    // burn a request per open and per pull-to-refresh for a guaranteed miss.
    if (!hasRemote) return;
    const seq = ++seqRef.current;
    let cancelled = false;

    const request = yt
      ? // Effectively unlimited: YouTube is the only source that needed a
        // truncation at all (JioSaavn's playlist.getDetails returns every
        // song). Each page is a network round-trip, so the ceiling is set
        // high enough that no real playlist reaches it rather than infinite.
        getYouTubePlaylist(yt, YT_PLAYLIST_TRACK_LIMIT).then((playlist) => ({
          id: playlist.id,
          title: playlist.title,
          artist: '',
          artwork: playlist.artwork,
          tracks: playlist.tracks,
        }))
      : id
        ? getPlaylistTracks(id, retryToken > 0)
        : getAlbumTracks(albumId!);

    request
      .then((playlist) => {
        if (cancelled || seq !== seqRef.current) return;
        setState({
          key,
          tracks: playlist.tracks,
          meta: {
            title: playlist.title,
            artist: playlist.artist,
            artwork: playlist.artwork,
          },
          error: null,
        });
      })
      .catch((err: unknown) => {
        if (cancelled || seq !== seqRef.current) return;
        setState({
          key,
          tracks: null,
          meta: {},
          error: err instanceof Error ? err.message : 'Could not load this playlist.',
        });
      });

    return () => {
      cancelled = true;
    };
  }, [id, albumId, yt, retryToken, key, hasRemote]);

  const resolved = hasRemote && state.key === key;
  const remoteOk = resolved && !state.error;
  const status: Status = !hasRemote ? 'ready' : resolved ? (state.error ? 'error' : 'ready') : 'loading';
  const remoteTracks = remoteOk ? state.tracks : null;
  const remoteMeta = remoteOk ? state.meta : {};

  const localTracks: Track[] | null = useMemo(() => {
    if (trackKind === 'history') return history;
    if (trackKind === 'favorites') return favorites;
    if (trackKind === 'downloads') return downloadedTracks;
    if (trackKind === 'top50') return topTracks;
    if (trackKind === 'picks') return picks.status === 'ready' ? picks.tracks : null;
    if (trackKind === 'custom') return customPlaylist?.tracks ?? [];
    return null;
  }, [trackKind, history, favorites, downloadedTracks, topTracks, picks.status, picks.tracks, customPlaylist?.tracks]);

  const tracks = remoteTracks ?? localTracks;
  const count = tracks?.length ?? 0;
  const activeDownloadCount = trackKind === 'downloads' ? activeTracks.length : 0;

  // Per-song remove — only custom playlists own their track list; link lists
  // would just re-fetch the song on the next refresh.
  const handleRemoveTrack = useCallback(
    (target: Track) => {
      if (!customPlaylist) return;
      removeTrackFromPlaylist(customPlaylist.id, target.id);
      toast('Removed from playlist');
    },
    [customPlaylist, removeTrackFromPlaylist, toast],
  );
  const handleQueueAll = useCallback(() => {
    const list = tracks ?? [];
    if (list.length === 0) return;
    const added = player.queueTracks(list, 'end');
    toast(
      added > 0
        ? `Added ${added} ${added === 1 ? 'song' : 'songs'} to the queue`
        : 'All songs are already in the queue',
    );
  }, [tracks, player, toast]);
  const [downloadingAll, setDownloadingAll] = useState(false);
  const handleDownloadAll = useCallback(async () => {
    const list = tracks ?? [];
    if (list.length === 0 || downloadingAll) return;
    const pending = list.filter((track) => {
      const state = downloadStatus(track.id);
      return state === 'none' || state === 'error';
    });
    if (pending.length === 0) {
      toast('Every song is already downloaded.');
      return;
    }
    setDownloadingAll(true);
    toast(`Downloading ${pending.length} ${pending.length === 1 ? 'song' : 'songs'}…`);
    try {
      const { done, failed } = await downloadMany(pending);
      if (done > 0) {
        toast(
          failed > 0
            ? `${done} ${done === 1 ? 'song' : 'songs'} downloaded · ${failed} failed`
            : `Downloaded ${done === 1 ? '1 song' : `${done} songs`}`,
        );
      } else if (failed > 0) {
        toast('Downloads failed. Check your connection and try again.', 'error');
      }
    } finally {
      setDownloadingAll(false);
    }
  }, [tracks, downloadStatus, downloadMany, downloadingAll, toast]);

  const title = paramTitle ?? customPlaylist?.title ?? remoteMeta.title ?? 'Playlist';
  const subtitle =
    paramSubtitle ??
    remoteMeta.artist ??
    (trackKind
      ? trackKind === 'downloads'
        ? downloadSummary(count, activeDownloadCount)
        : `${count} songs`
      : undefined);
  const artwork = paramArtwork ?? customPlaylist?.artwork ?? remoteMeta.artwork;

  // Share exports the playlist as a CSV file (title, artist, album, id — in
  // playlist order) so any other device can rebuild it via Library → Import
  // CSV. The id is the raw source id, which is all the importer needs.
  const sharePlaylist = async () => {
    const list = tracks ?? [];
    if (list.length === 0) {
      toast('Add songs before sharing.');
      return;
    }
    try {
      const file = new File(Paths.cache, csvFileName(title));
      file.create({ overwrite: true, intermediates: true });
      file.write(buildPlaylistCsv(list));
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(file.uri, {
          mimeType: 'text/csv',
          dialogTitle: `Share ${title}`,
          UTI: 'public.comma-separated-values-text',
        });
      } else {
        // No system share target (web) — fall back to the text share sheet.
        Share.share({ message: buildPlaylistCsv(list) }).catch(() => {
          // share sheet unavailable — nothing to do
        });
      }
    } catch {
      toast('Could not share the playlist.');
    }
  };

  const isPickLoading = trackKind === 'picks' && picks.status === 'loading';
  const isPickError = trackKind === 'picks' && picks.status === 'error';
  const isLoading = status === 'loading' || isPickLoading;
  // Only lists with something to re-fetch get a refresh control: a remote
  // playlist/album/YouTube list, or picks (which are generated locally but do
  // refetch). Favorites, downloads, top-50, history and custom playlists are
  // already in memory — a control there spins forever and does nothing.
  const canRefresh = hasRemote || trackKind === 'picks';

  const playAt = useCallback(
    (list: Track[], index: number) => {
      if (list.length === 0) return;
      player.playFromList(list, index);
    },
    [player],
  );

  const renderBody = () => {
    if (isLoading) {
      return (
        <Animated.View
          key="loading"
          style={styles.body}
          entering={FadeIn.duration(motion.standard)}>
          <View style={styles.listContent}>
            <SkeletonRows count={8} />
          </View>
        </Animated.View>
      );
    }

    if (status === 'error' || isPickError) {
      return (
        <Animated.View key="error" style={styles.body} entering={FadeIn.duration(motion.standard)}>
          <View style={styles.centered}>
            <EmptyBlock
              tone="danger"
              icon={{ ios: 'exclamationmark.triangle', android: 'error_outline', web: 'error_outline' }}
              title="Couldn't load tracks"
              body={state.error ?? picks.error ?? 'Something went wrong.'}
              actionLabel="Try again"
              onAction={() => {
                if (isPickError) picks.retry();
                else setRetryToken((token) => token + 1);
              }}
            />
          </View>
        </Animated.View>
      );
    }

    return (
      <Animated.View key="ready" style={styles.body} entering={FadeIn.duration(motion.standard)}>
        <FlatList
        data={tracks ?? []}
        keyExtractor={(item) => item.id}
        renderItem={({ item, index }: ListRenderItemInfo<Track>) => (
          <TrackRow
            track={item}
            onPress={() => playAt(tracks ?? [], index)}
            onPlayNext={handlePlayNext}
            onAddToQueue={handleAddToQueue}
            onAddToPlaylist={setPickerTrack}
            onRemoveFromPlaylist={isCustom && customPlaylist ? handleRemoveTrack : undefined}
            onRemoveDownload={trackKind === 'downloads' ? handleRemoveDownload : undefined}
          />
        )}
        contentContainerStyle={[styles.listContent, { paddingBottom: spacing.xxl + bottomInset }]}
        showsVerticalScrollIndicator={false}
        initialNumToRender={12}
        windowSize={5}
        removeClippedSubviews
        viewabilityConfig={trackArt.viewabilityConfig}
        onViewableItemsChanged={trackArt.onViewableItemsChanged}
        refreshControl={
          canRefresh ? (
            <RefreshControl
              refreshing={isLoading}
              onRefresh={() => {
                if (isPickError) picks.retry();
                else setRetryToken((t) => t + 1);
              }}
              tintColor={tc.accent}
              colors={[tc.accent]}
            />
          ) : undefined
        }
        ListHeaderComponent={
          <View style={styles.hero}>
            {artwork ? (
              <VisibleArtworkImage
                uri={rowArtwork(artwork)}
                style={styles.heroArt}
                contentFit="cover"
                transition={200}
                cachePolicy="disk"
              />
            ) : (
              <View style={[styles.heroArt, styles.heroArtFallback]}>
                <SymbolView
                  name={{ ios: 'music.note.list', android: 'queue_music', web: 'queue_music' }}
                  size={36}
                  tintColor={tc.textSecondary}
                />
              </View>
            )}
            <Text numberOfLines={2} style={styles.heroTitle}>
              {title}
            </Text>
            {subtitle ? (
              <Text numberOfLines={2} style={styles.heroSubtitle}>
                {subtitle}
              </Text>
            ) : null}
            {isCustom && customPlaylist && (
              <View style={styles.manageRow}>
                {renaming ? (
                  <>
                    <TextInput
                      value={draftName}
                      onChangeText={setDraftName}
                      placeholder="Playlist name"
                      placeholderTextColor={tc.textSecondary}
                      maxLength={60}
                      returnKeyType="done"
                      onSubmitEditing={() => {
                        renamePlaylist(customPlaylist.id, draftName);
                        setRenaming(false);
                      }}
                      style={styles.renameInput}
                      accessibilityLabel="Playlist name"
                      autoFocus
                    />
                    <PressableScale
                      onPress={() => {
                        renamePlaylist(customPlaylist.id, draftName);
                        setRenaming(false);
                      }}
                      hitSlop={10}
                      style={styles.manageButton}
                      accessibilityRole="button"
                      accessibilityLabel="Save playlist name">
                      <Text style={styles.manageLabel}>Save</Text>
                    </PressableScale>
                  </>
                ) : (
                  <>
                    <PressableScale
                      onPress={() => {
                        setDraftName(customPlaylist.title);
                        setRenaming(true);
                      }}
                      hitSlop={10}
                      style={styles.manageButton}
                      accessibilityRole="button"
                      accessibilityLabel="Rename playlist">
                      <Text style={styles.manageLabel}>Rename</Text>
                    </PressableScale>
                    <PressableScale
                      onPress={sharePlaylist}
                      hitSlop={10}
                      style={styles.manageButton}
                      accessibilityRole="button"
                      accessibilityLabel="Share playlist">
                      <Text style={styles.manageLabel}>Share</Text>
                    </PressableScale>
                    <PressableScale
                      onPress={async () => {
                        const ok = await confirm({
                          title: 'Delete playlist?',
                          message: `“${customPlaylist.title}” will be removed from your library.`,
                          confirmLabel: 'Delete',
                          destructive: true,
                        });
                        if (!ok) return;
                        removePlaylist(customPlaylist.id);
                        if (router.canGoBack()) router.back();
                        else router.replace('/home');
                      }}
                      hitSlop={10}
                      style={[styles.manageButton, styles.manageDanger]}
                      accessibilityRole="button"
                      accessibilityLabel="Delete playlist">
                      <Text style={[styles.manageLabel, styles.manageLabelDanger]}>Delete</Text>
                    </PressableScale>
                  </>
                )}
              </View>
            )}
            <View style={styles.actions}>
              <PressableScale
                onPress={() => {
                  haptics.medium();
                  playAt(tracks ?? [], 0);
                }}
                haptic={false}
                disabled={count === 0}
                style={[styles.playAll, count === 0 && styles.actionDisabled]}
                accessibilityRole="button"
                accessibilityLabel={`Play all ${title}`}>
                <SymbolView
                  name={{ ios: 'play.fill', android: 'play_arrow', web: 'play_arrow' }}
                  size={18}
                  tintColor={tc.accentInk}
                />
                <Text style={styles.playAllLabel}>Play all</Text>
              </PressableScale>
              <PressableScale
                onPress={() => {
                  if (!tracks || tracks.length === 0) return;
                  haptics.light();
                  const shuffled = shuffle(tracks);
                  player.playFromList(shuffled, 0);
                }}
                haptic={false}
                disabled={count === 0}
                style={[styles.shuffle, count === 0 && styles.actionDisabled]}
                accessibilityRole="button"
                accessibilityLabel={`Shuffle ${title}`}>
                <SymbolView
                  name={{ ios: 'shuffle', android: 'shuffle', web: 'shuffle' }}
                  size={18}
                  tintColor={tc.text}
                />
                <Text style={styles.shuffleLabel}>Shuffle</Text>
              </PressableScale>
              <PressableScale
                onPress={handleQueueAll}
                haptic={false}
                disabled={count === 0}
                style={[styles.secondaryAction, count === 0 && styles.actionDisabled]}
                accessibilityRole="button"
                accessibilityLabel={`Queue all ${title}`}>
                <SymbolView
                  name={{ ios: 'text.append', android: 'queue_music', web: 'queue_music' }}
                  size={18}
                  tintColor={tc.text}
                />
                <Text style={styles.secondaryLabel}>Queue</Text>
              </PressableScale>
              {trackKind !== 'downloads' && (
                <PressableScale
                  onPress={handleDownloadAll}
                  haptic={false}
                  disabled={count === 0 || downloadingAll}
                  style={[styles.secondaryAction, (count === 0 || downloadingAll) && styles.actionDisabled]}
                  accessibilityRole="button"
                  accessibilityLabel={`Download all ${title}`}>
                  <SymbolView
                    name={{ ios: 'arrow.down.circle', android: 'download', web: 'download' }}
                    size={18}
                    tintColor={tc.text}
                  />
                  <Text style={styles.secondaryLabel}>
                    {downloadingAll ? 'Saving…' : 'Download'}
                  </Text>
                </PressableScale>
              )}
            </View>
            {trackKind === 'downloads' && activeTracks.length > 0 && (
              <View style={styles.downloadingSection}>
                <Text style={styles.downloadingLabel}>Downloading</Text>
                {activeTracks.map((active) => (
                  <DownloadRow
                    key={`downloading-${active.id}`}
                    track={active}
                    progress={progress(active.id)}
                    onCancel={() => toggleDownload(active)}
                  />
                ))}
              </View>
            )}
          </View>
        }
        ListEmptyComponent={
          activeDownloadCount > 0 ? undefined : (
            <EmptyBlock
              icon={{ ios: 'music.note', android: 'music_note', web: 'music_note' }}
              title="No tracks here yet"
              body={
                trackKind === 'favorites'
                  ? 'Save songs from any track menu to see them here.'
                  : trackKind === 'downloads'
                    ? 'Download songs to listen offline — they will collect here.'
                    : trackKind === 'top50'
                      ? 'Play a few songs and your most-played will build up here.'
                      : trackKind === 'custom'
                        ? 'Add songs from any track menu with Add to playlist.'
                        : 'Play some music and it will show up here.'
              }
            />
          )
        }
      />
      </Animated.View>
    );
  };

  return (
    <ArtworkVisibilityProvider>
      <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
        <ScreenHeader
          title={title}
          subtitle={
            trackKind === 'downloads'
              ? count > 0 || activeDownloadCount > 0
                ? downloadSummary(count, activeDownloadCount)
                : undefined
              : count > 0
                ? `${count} songs`
                : undefined
          }
        />
        {renderBody()}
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
  body: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    minHeight: 48,
  },
  headerButton: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.lg,
  },
  headerText: {
    flex: 1,
  },
  headerTitle: {
    ...type.heading,
    color: c.text,
  },
  headerSubtitle: {
    ...type.bodySm,
    color: c.textSecondary,
    marginTop: 1,
  },
  headerSpacer: {
    width: 44,
  },
  centered: {
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
    gap: spacing.md,
  },
  centeredText: {
    ...type.bodySm,
    color: c.textSecondary,
    textAlign: 'center',
  },
  gridContent: {
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.xxl,
    gap: spacing.lg,
  },
  column: {
    gap: spacing.md,
    justifyContent: 'space-between',
  },
  listContent: {
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.xxl,
  },
  hero: {
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.lg,
  },
  heroArt: {
    width: 168,
    height: 168,
    borderRadius: radius.md,
    backgroundColor: c.surface,
  },
  heroArtFallback: {
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: c.hairline,
  },
  heroTitle: {
    ...type.display,
    color: c.text,
    textAlign: 'center',
  },
  heroSubtitle: {
    ...type.bodySm,
    color: c.textSecondary,
    textAlign: 'center',
  },
  actions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
    marginTop: spacing.sm,
  },
  downloadingSection: {
    alignSelf: 'stretch',
    gap: spacing.xs,
    marginTop: spacing.md,
    paddingTop: spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: c.hairlineSoft,
  },
  downloadingLabel: {
    ...type.label,
    color: c.textSecondary,
    letterSpacing: 0.4,
    textTransform: 'uppercase',
    paddingHorizontal: spacing.sm,
  },
  playAll: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 44,
    paddingHorizontal: 22,
    borderRadius: radius.pill,
    backgroundColor: c.accent,
  },
  playAllLabel: {
    ...type.bodySemiBold,
    color: c.accentInk,
  },
  shuffle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 44,
    paddingHorizontal: 22,
    borderRadius: radius.pill,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
  },
  shuffleLabel: {
    ...type.bodySemiBold,
    color: c.text,
  },
  // Queue / Download pills — slimmer than the primary pair so four fit a row.
  secondaryAction: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 44,
    paddingHorizontal: 14,
    borderRadius: radius.pill,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
  },
  secondaryLabel: {
    ...type.bodySemiBold,
    color: c.text,
  },
  actionDisabled: {
    opacity: 0.4,
  },
  manageRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginTop: spacing.sm,
    alignItems: 'center',
  },
  manageButton: {
    height: 36,
    paddingHorizontal: 18,
    borderRadius: radius.pill,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  manageDanger: {
    backgroundColor: c.dangerSoft,
    borderColor: c.dangerBorder,
  },
  manageLabel: {
    ...type.bodySemiBold,
    color: c.text,
  },
  manageLabelDanger: {
    color: c.danger,
  },
  renameInput: {
    flex: 1,
    height: 44,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.md,
    backgroundColor: c.glass,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
    color: c.text,
    ...type.body,
  },
});
