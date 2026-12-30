import type { DocumentPickerAsset } from 'expo-document-picker';
import { File } from 'expo-file-system';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { SymbolView, type AndroidSymbol, type SFSymbol } from 'expo-symbols';
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import {
  FlatList,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type ListRenderItemInfo,
} from 'react-native';

import type { Track } from '@/api/types';
import { EmptyBlock } from '@/components/home/empty-block';
import { AddPlaylistSheet } from '@/components/library/add-playlist-sheet';
import { FilePickSheet } from '@/components/files/file-pick-sheet';
import { DownloadRow } from '@/components/library/download-row';
import {
  LibraryPlaylistRow,
  LibraryQuickActions,
  type LibraryPlaylistRowData,
  type LibraryQuickAction,
} from '@/components/library/library-blocks';
import { PlaylistPickerSheet } from '@/components/playlist-picker-sheet';
import { PressableScale } from '@/components/pressable-scale';
import { TrackRow } from '@/components/track-row';
import { Button } from '@/components/ui';
import { useToast } from '@/components/toast';
import { control, layout, radius, spacing, type } from '@/constants/tokens';
import { useDownloads, useDownloadsShelf } from '@/state/downloads';
import { useFavorites } from '@/state/favorites';
import { MIN_TRACKS_FOR_TOP, usePlayStats } from '@/state/play-stats';
import { usePlayerActions, usePlayerQueue } from '@/state/player';
import { useSavedPlaylists, type SavedPlaylist } from '@/state/playlists';
import { type ThemeAccess, type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';
import { confirm } from '@/utils/confirm';
import { openSavedPlaylist } from '@/utils/open-saved-playlist';
import { csvPlaylistName, parsePlaylistCsv, resolveCsvRows } from '@/utils/playlist-csv';
import {
  formatListeningTime,
  listeningSeconds as totalListeningSeconds,
  rankTopArtists,
} from '@/utils/stats-summary';

type Segment = 'playlists' | 'downloads' | 'favorites' | 'history' | 'stats';

type SegmentIcon = { ios: SFSymbol; android: AndroidSymbol; web: AndroidSymbol };

const SEGMENTS: { key: Segment; label: string; icon: SegmentIcon }[] = [
  {
    key: 'playlists',
    label: 'Playlists',
    icon: { ios: 'music.note.list', android: 'library_music', web: 'library_music' },
  },
  {
    key: 'downloads',
    label: 'Downloads',
    icon: { ios: 'arrow.down.circle', android: 'download', web: 'download' },
  },
  {
    key: 'favorites',
    label: 'Favourites',
    icon: { ios: 'heart.fill', android: 'favorite', web: 'favorite' },
  },
  {
    key: 'history',
    label: 'History',
    icon: { ios: 'clock.arrow.circlepath', android: 'history', web: 'history' },
  },
  {
    key: 'stats',
    label: 'Stats',
    icon: { ios: 'chart.bar.fill', android: 'bar_chart', web: 'bar_chart' },
  },
];

/** Bottom clearance for the floating mini-player inside a tab screen. */
const BOTTOM_INSET = layout.miniPlayer + spacing.xxl;

function formatCount(count: number): string {
  return count > 99 ? '99+' : String(count);
}

/**
 * Deterministic cover tint for a saved playlist.
 *
 * Playlists without artwork all fell back to the same aurora gradient, so a
 * library of ten mixes looked like ten copies of one row. The id hash picks a
 * stable gradient, and adding or removing rows never reshuffles the others.
 */
function playlistTint(id: string, tc: ThemeAccess): readonly [string, string] {
  let hash = 0;
  for (let i = 0; i < id.length; i += 1) {
    hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  }
  const tints: readonly (readonly [string, string])[] = [
    tc.gradients.aurora,
    tc.gradients.violet,
    tc.gradients.midnight,
    [tc.accent, tc.ambientViolet] as const,
    [tc.ambientViolet, tc.accent] as const,
  ];
  return tints[hash % tints.length];
}

export function LibraryTab() {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const [segment, setSegment] = useState<Segment>('playlists');
  const segmentScrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const segmentOffsets = useRef<Partial<Record<Segment, number>>>({});
  const { playlists } = useSavedPlaylists();
  const { favorites } = useFavorites();
  const { downloadedTracks, activeTracks } = useDownloadsShelf();
  const { history } = usePlayerQueue();

  const counts: Record<Segment, number | null> = {
    playlists: playlists.length,
    downloads: downloadedTracks.length + activeTracks.length,
    favorites: favorites.length,
    history: history.length,
    stats: null,
  };

  useEffect(() => {
    const offset = segmentOffsets.current[segment];
    if (offset !== undefined) {
      segmentScrollRef.current?.scrollTo({
        x: Math.max(0, offset - spacing.md),
        animated: true,
      });
    }
  }, [segment]);

  return (
    <View style={styles.wrap}>
      <ScrollView
        ref={segmentScrollRef}
        horizontal
        style={styles.segmentScroll}
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.segmentGrid}
        accessibilityRole="tablist">
        {SEGMENTS.map((item) => {
          const active = item.key === segment;
          const count = counts[item.key];
          return (
            <PressableScale
              key={item.key}
              onLayout={(event) => {
                segmentOffsets.current[item.key] = event.nativeEvent.layout.x;
              }}
              onPress={() => setSegment(item.key)}
              style={[styles.segment, active && styles.segmentActive]}
              accessibilityRole="tab"
              accessibilityLabel={
                count !== null && count > 0 ? `${item.label}, ${count}` : item.label
              }
              accessibilityState={{ selected: active }}>
              <SymbolView
                name={item.icon}
                size={16}
                tintColor={active ? tc.accent : tc.textSecondary}
              />
              <Text
                numberOfLines={1}
                style={[styles.segmentLabel, active && styles.segmentLabelActive]}>
                {item.label}
              </Text>
              {count !== null && count > 0 ? (
                <Text style={[styles.segmentCount, active && styles.segmentCountActive]}>
                  {formatCount(count)}
                </Text>
              ) : null}
            </PressableScale>
          );
        })}
      </ScrollView>

      <View style={styles.pane}>
        {/* Panes stay mounted so switching tabs keeps each list's scroll
            position; only the inactive ones are hidden. */}
        <View style={[styles.paneSlot, segment !== 'playlists' && styles.paneHidden]} accessibilityElementsHidden={segment !== 'playlists'} importantForAccessibility={segment !== 'playlists' ? 'no-hide-descendants' : 'auto'}>
          <PlaylistsPane />
        </View>
        <View style={[styles.paneSlot, segment !== 'downloads' && styles.paneHidden]} accessibilityElementsHidden={segment !== 'downloads'} importantForAccessibility={segment !== 'downloads' ? 'no-hide-descendants' : 'auto'}>
          <DownloadsPane />
        </View>
        <View style={[styles.paneSlot, segment !== 'favorites' && styles.paneHidden]} accessibilityElementsHidden={segment !== 'favorites'} importantForAccessibility={segment !== 'favorites' ? 'no-hide-descendants' : 'auto'}>
          <FavoritesPane />
        </View>
        <View style={[styles.paneSlot, segment !== 'history' && styles.paneHidden]} accessibilityElementsHidden={segment !== 'history'} importantForAccessibility={segment !== 'history' ? 'no-hide-descendants' : 'auto'}>
          <HistoryPane />
        </View>
        <View style={[styles.paneSlot, segment !== 'stats' && styles.paneHidden]} accessibilityElementsHidden={segment !== 'stats'} importantForAccessibility={segment !== 'stats' ? 'no-hide-descendants' : 'auto'}>
          <StatsPane />
        </View>
      </View>
    </View>
  );
}

/**
 * Playlist rows and favourites/history all expose the same queue verbs. The
 * picker lives with the hook so every pane gets "Add to playlist" without
 * repeating the sheet wiring.
 */
function useTrackActions() {
  const player = usePlayerActions();
  const toast = useToast();
  const [pickerTrack, setPickerTrack] = useState<Track | null>(null);

  const handlePlayNext = useCallback(
    (target: Track) => {
      toast(player.playNext(target) ? 'Playing next' : 'Already in queue');
    },
    [player, toast],
  );
  const handleAddToQueue = useCallback(
    (target: Track) => {
      toast(player.addToQueue(target) ? 'Added to queue' : 'Already in queue');
    },
    [player, toast],
  );

  return {
    player,
    pickerTrack,
    setPickerTrack,
    handlePlayNext,
    handleAddToQueue,
  };
}

function PickerSheet({
  track,
  onClose,
}: {
  track: Track | null;
  onClose: () => void;
}) {
  return <PlaylistPickerSheet track={track} visible={track !== null} onClose={onClose} />;
}

function SectionHead({
  title,
  count,
  action,
}: {
  title: string;
  count?: number;
  action?: ReactNode;
}) {
  const styles = useThemedStyles(stylesFactory);
  return (
    <View style={styles.sectionHead}>
      <View style={styles.sectionTitleRow}>
        <Text style={styles.sectionTitle} accessibilityRole="header">
          {title}
        </Text>
        {count !== undefined && count > 0 ? (
          <Text style={styles.sectionCount}>{count}</Text>
        ) : null}
      </View>
      {action}
    </View>
  );
}

function PlaylistsPane() {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const { playlists, createPlaylist, removePlaylist } = useSavedPlaylists();
  const { topTracks, distinctTracks } = usePlayStats();
  const toast = useToast();
  const [sheetVisible, setSheetVisible] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importSheetVisible, setImportSheetVisible] = useState(false);

  const confirmRemove = useCallback(
    async (playlist: SavedPlaylist) => {
      const ok = await confirm({
        title: 'Remove playlist?',
        message: `“${playlist.title}” will be removed from your library.`,
        confirmLabel: 'Remove',
        destructive: true,
      });
      if (!ok) return;
      removePlaylist(playlist.id);
      toast('Playlist removed');
    },
    [removePlaylist, toast],
  );

  // Import rebuilds a playlist from a shared CSV (title, artist, album, id).
  // Only the id column is needed — each id resolves back to a playable track
  // on its source, and rows that don't resolve are skipped, not fatal.
  // The file comes from the in-app pick sheet, whose scan reaches the folders
  // MIUI's system-picker "Recent" view hides.
  const importFromAsset = useCallback(
    async (asset: DocumentPickerAsset) => {
      if (importing) return;
      setImporting(true);
      try {
        const text = await new File(asset.uri).text();
        const { rows } = parsePlaylistCsv(text);
        if (rows.length === 0) {
          throw new Error('No songs found. Expected columns: title, artist, album, id.');
        }
        const { tracks, failed } = await resolveCsvRows(rows);
        if (tracks.length === 0) {
          throw new Error('None of the song ids could be resolved.');
        }
        const playlist = createPlaylist(csvPlaylistName(asset.name), tracks);
        toast(
          failed > 0
            ? `Imported ${tracks.length} of ${rows.length} songs (${failed} skipped)`
            : `Imported ${tracks.length} ${tracks.length === 1 ? 'song' : 'songs'}`,
        );
        openSavedPlaylist(playlist);
      } catch (error) {
        toast(error instanceof Error ? error.message : 'Could not import that file.', 'error');
      } finally {
        setImporting(false);
      }
    },
    [createPlaylist, importing, toast],
  );

  const confirmImportFiles = useCallback(
    (picked: DocumentPickerAsset[]) => {
      if (picked.length === 0) return;
      void importFromAsset(picked[0]);
    },
    [importFromAsset],
  );

  const actions: LibraryQuickAction[] = [
    {
      key: 'add',
      label: 'Add playlist',
      hint: 'Paste a link',
      icon: { ios: 'plus.circle.fill', android: 'add_circle', web: 'add_circle' },
      tint: tc.gradients.aurora,
      onPress: () => setSheetVisible(true),
    },
    {
      key: 'new',
      label: 'New playlist',
      hint: 'Start empty',
      icon: { ios: 'square.and.pencil', android: 'playlist_add', web: 'playlist_add' },
      tint: tc.gradients.violet,
      onPress: () => {
        const customCount = playlists.filter((item) => item.kind === 'custom').length;
        const playlist = createPlaylist(`My Playlist ${customCount + 1}`);
        toast(`Created ${playlist.title}`);
        openSavedPlaylist(playlist);
      },
    },
    {
      key: 'import',
      label: 'Import CSV',
      hint: importing ? 'Importing…' : 'From a shared file',
      icon: { ios: 'tray.and.arrow.down', android: 'upload_file', web: 'upload_file' },
      tint: tc.gradients.midnight,
      onPress: () => setImportSheetVisible(true),
    },
  ];

  const top50: LibraryPlaylistRowData = {
    id: 'top50',
    title: 'Your Top 50',
    subtitle:
      distinctTracks >= MIN_TRACKS_FOR_TOP
        ? `${topTracks.length} most-played songs`
        : 'Play songs to build this',
    icon: { ios: 'flame.fill', android: 'local_fire_department', web: 'local_fire_department' },
    tint: tc.gradients.violet,
    onPress: () =>
      router.push({ pathname: '/playlist', params: { kind: 'top50', title: 'Your Top 50' } }),
  };

  const rows: LibraryPlaylistRowData[] = playlists.map((playlist) => ({
    id: playlist.id,
    title: playlist.title,
    subtitle: playlist.count > 0 ? `${playlist.count} songs` : 'Empty playlist',
    artwork: playlist.artwork || undefined,
    icon: { ios: 'music.note.list', android: 'library_music', web: 'library_music' },
    tint: playlistTint(playlist.id, tc),
    onPress: () => openSavedPlaylist(playlist),
    menu: [
      {
        key: 'open',
        label: 'Open playlist',
        icon: { ios: 'play.fill', android: 'play_arrow', web: 'play_arrow' },
        onSelect: () => openSavedPlaylist(playlist),
      },
      {
        key: 'remove',
        label: 'Remove from library',
        icon: { ios: 'trash', android: 'delete', web: 'delete' },
        tone: 'danger',
        onSelect: () => {
          void confirmRemove(playlist);
        },
      },
    ],
  }));

  return (
    <View style={styles.paneFill}>
      {/* FlatList, not a mapped ScrollView: saved playlists can grow without
          mounting a row per playlist up front. The Top 50 entry stays in the
          header so it is always first and never re-created by the virtualizer. */}
      <FlatList
        data={rows}
        keyExtractor={(row) => row.id}
        renderItem={({ item }) => (
          <View style={styles.listRow}>
            <LibraryPlaylistRow item={item} />
          </View>
        )}
        ListHeaderComponent={
          <View style={styles.listHeader}>
            <LibraryQuickActions actions={actions} />
            <View style={styles.block}>
              <SectionHead title="Your playlists" count={playlists.length} />
              <LibraryPlaylistRow item={top50} />
            </View>
          </View>
        }
        ListFooterComponent={
          playlists.length === 0 ? (
            <View style={styles.listFooter}>
              <EmptyBlock
                icon={{ ios: 'music.note.list', android: 'library_music', web: 'library_music' }}
                title="Build your first playlist"
                body="Paste a JioSaavn or YouTube link, or start an empty playlist and add songs from anywhere in the app."
                actionLabel="Add playlist"
                onAction={() => setSheetVisible(true)}
              />
            </View>
          ) : (
            <Text style={[styles.hint, styles.listFooter]}>
              Use the menu on a playlist to open it or remove it from your library.
            </Text>
          )
        }
        contentContainerStyle={styles.listContent}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      />

      <AddPlaylistSheet visible={sheetVisible} onClose={() => setSheetVisible(false)} />
      <FilePickSheet
        visible={importSheetVisible}
        onClose={() => setImportSheetVisible(false)}
        confirmLabel="Import"
        onConfirm={confirmImportFiles}
      />
    </View>
  );
}

type DownloadItem = { kind: 'active' | 'done'; track: Track };

function DownloadsPane() {
  const styles = useThemedStyles(stylesFactory);
  const { downloadedTracks, activeTracks, progress, toggleDownload } = useDownloads();
  const { player, pickerTrack, setPickerTrack, handlePlayNext, handleAddToQueue } =
    useTrackActions();
  const toast = useToast();

  const items = useMemo<DownloadItem[]>(
    () => [
      ...activeTracks.map((track) => ({ kind: 'active' as const, track })),
      ...downloadedTracks.map((track) => ({ kind: 'done' as const, track })),
    ],
    [activeTracks, downloadedTracks],
  );

  const removeDownload = useCallback(
    (track: Track) => {
      toggleDownload(track);
      toast('Download removed');
    },
    [toggleDownload, toast],
  );

  const playDownloaded = useCallback(
    (track: Track) => {
      const index = downloadedTracks.findIndex((item) => item.id === track.id);
      player.playFromList(downloadedTracks, index >= 0 ? index : 0);
    },
    [downloadedTracks, player],
  );

  const renderItem = ({ item }: ListRenderItemInfo<DownloadItem>) =>
    item.kind === 'active' ? (
      <View style={styles.downloadRow}>
        <DownloadRow
          track={item.track}
          progress={progress(item.track.id)}
          onCancel={() => toggleDownload(item.track)}
        />
      </View>
    ) : (
      <TrackRow
        track={item.track}
        onPress={() => playDownloaded(item.track)}
        onPlayNext={handlePlayNext}
        onAddToQueue={handleAddToQueue}
        onAddToPlaylist={setPickerTrack}
        onRemoveDownload={removeDownload}
      />
    );

  return (
    <>
      <FlatList
        data={items}
        keyExtractor={(item) => `${item.kind}:${item.track.id}`}
        renderItem={renderItem}
        contentContainerStyle={[
          styles.listContent,
          items.length === 0 && styles.emptyListContent,
        ]}
        showsVerticalScrollIndicator={false}
        removeClippedSubviews
        ListHeaderComponent={
          items.length > 0 ? (
            <SectionHead
              title="Available offline"
              count={downloadedTracks.length}
              action={
                activeTracks.length > 0 ? (
                  <Text style={styles.sectionNote}>
                    {activeTracks.length} downloading
                  </Text>
                ) : null
              }
            />
          ) : undefined
        }
        ListEmptyComponent={
          <View style={styles.emptyWrap}>
            <EmptyBlock
              icon={{ ios: 'arrow.down.circle', android: 'download_for_offline', web: 'download_for_offline' }}
              title="No downloads yet"
              body="Tap the download button on any song to keep it on this device and play it without a connection."
              actionLabel="Find music"
              onAction={() => router.push('/search')}
            />
          </View>
        }
      />
      <PickerSheet track={pickerTrack} onClose={() => setPickerTrack(null)} />
    </>
  );
}

function FavoritesPane() {
  const styles = useThemedStyles(stylesFactory);
  const { favorites } = useFavorites();
  const { player, pickerTrack, setPickerTrack, handlePlayNext, handleAddToQueue } =
    useTrackActions();

  return (
    <>
      <FlatList
        data={favorites}
        keyExtractor={(track) => track.id}
        renderItem={({ item, index }: ListRenderItemInfo<Track>) => (
          <TrackRow
            track={item}
            onPress={() => player.playFromList(favorites, index)}
            onPlayNext={handlePlayNext}
            onAddToQueue={handleAddToQueue}
            onAddToPlaylist={setPickerTrack}
          />
        )}
        contentContainerStyle={[
          styles.listContent,
          favorites.length === 0 && styles.emptyListContent,
        ]}
        showsVerticalScrollIndicator={false}
        removeClippedSubviews
        ListHeaderComponent={
          favorites.length > 0 ? (
            <SectionHead title="Liked songs" count={favorites.length} />
          ) : undefined
        }
        ListEmptyComponent={
          <View style={styles.emptyWrap}>
            <EmptyBlock
              icon={{ ios: 'heart', android: 'favorite_border', web: 'favorite_border' }}
              title="No favourites yet"
              body="Tap the heart on any song and it will collect here."
              actionLabel="Find music"
              onAction={() => router.push('/search')}
            />
          </View>
        }
      />
      <PickerSheet track={pickerTrack} onClose={() => setPickerTrack(null)} />
    </>
  );
}

function HistoryPane() {
  const styles = useThemedStyles(stylesFactory);
  const { history } = usePlayerQueue();
  const { clearHistory } = usePlayerActions();
  const { player, pickerTrack, setPickerTrack, handlePlayNext, handleAddToQueue } =
    useTrackActions();
  const toast = useToast();

  const clear = useCallback(async () => {
    const ok = await confirm({
      title: 'Clear history?',
      message: 'This removes every song from your recently played list. Downloads and playlists stay.',
      confirmLabel: 'Clear',
      destructive: true,
    });
    if (!ok) return;
    clearHistory();
    toast('History cleared');
  }, [clearHistory, toast]);

  return (
    <>
      <FlatList
        data={history}
        keyExtractor={(track) => track.id}
        renderItem={({ item, index }: ListRenderItemInfo<Track>) => (
          <TrackRow
            track={item}
            onPress={() => player.playFromList(history, index)}
            onPlayNext={handlePlayNext}
            onAddToQueue={handleAddToQueue}
            onAddToPlaylist={setPickerTrack}
          />
        )}
        contentContainerStyle={[
          styles.listContent,
          history.length === 0 && styles.emptyListContent,
        ]}
        showsVerticalScrollIndicator={false}
        removeClippedSubviews
        ListHeaderComponent={
          history.length > 0 ? (
            <SectionHead
              title="Recently played"
              count={history.length}
              action={
                <PressableScale
                  onPress={() => {
                    void clear();
                  }}
                  hitSlop={10}
                  accessibilityRole="button"
                  accessibilityLabel="Clear listening history">
                  <Text style={styles.clearLabel}>Clear</Text>
                </PressableScale>
              }
            />
          ) : undefined
        }
        ListEmptyComponent={
          <View style={styles.emptyWrap}>
            <EmptyBlock
              icon={{ ios: 'clock.arrow.circlepath', android: 'history', web: 'history' }}
              title="Nothing played yet"
              body="Songs you play will appear here so you can jump back in."
              actionLabel="Find music"
              onAction={() => router.push('/search')}
            />
          </View>
        }
      />
      <PickerSheet track={pickerTrack} onClose={() => setPickerTrack(null)} />
    </>
  );
}

function StatsPane() {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const player = usePlayerActions();
  const { topTracks, counts, distinctTracks, totalPlays } = usePlayStats();
  const listenedSeconds = useMemo(
    () => totalListeningSeconds(topTracks, counts),
    [counts, topTracks],
  );
  const topArtist = useMemo(
    () => rankTopArtists(topTracks, counts, 1)[0],
    [counts, topTracks],
  );
  const topTrack = topTracks[0];
  const topTrackPlays = topTrack ? counts[topTrack.id] ?? 0 : 0;

  // A snapshot, not a second stats screen: total time plus the two things you
  // actually want at a glance, then one clear door to the full breakdown.
  return (
    <ScrollView
      contentContainerStyle={styles.scrollContent}
      showsVerticalScrollIndicator={false}>
      <View style={styles.statsHero}>
        <LinearGradient
          colors={[tc.ambientViolet, tc.fade.violet]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={StyleSheet.absoluteFill}
        />
        <View style={styles.statsSeam} />
        <Text style={styles.statsOverline}>LISTENING SNAPSHOT</Text>
        <Text style={styles.statsTotal}>{formatListeningTime(listenedSeconds)}</Text>
        <Text style={styles.statsHint}>
          All time · {totalPlays} {totalPlays === 1 ? 'play' : 'plays'} · {distinctTracks}{' '}
          {distinctTracks === 1 ? 'song' : 'songs'}
        </Text>
      </View>

      <SectionHead title="Highlights" />

      {topArtist && topTrack ? (
        <View style={styles.highlightList}>
          <PressableScale
            onPress={() =>
              router.push({ pathname: '/artist', params: { name: topArtist.artist } })
            }
            style={styles.highlightCard}
            accessibilityRole="button"
            accessibilityLabel={`Top artist ${topArtist.artist}, ${topArtist.plays} plays. Open artist.`}>
            <View style={styles.highlightIcon}>
              <SymbolView
                name={{ ios: 'person.fill', android: 'person', web: 'person' }}
                size={20}
                tintColor={tc.accent}
              />
            </View>
            <View style={styles.highlightText}>
              <Text style={styles.highlightEyebrow}>TOP ARTIST</Text>
              <Text numberOfLines={1} style={styles.highlightTitle}>
                {topArtist.artist}
              </Text>
              <Text style={styles.highlightSub}>
                {topArtist.plays} {topArtist.plays === 1 ? 'play' : 'plays'} ·{' '}
                {topArtist.tracks} {topArtist.tracks === 1 ? 'track' : 'tracks'}
              </Text>
            </View>
            <SymbolView
              name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }}
              size={16}
              tintColor={tc.textSecondary}
            />
          </PressableScale>

          <PressableScale
            onPress={() => player.playTrack(topTrack)}
            style={styles.highlightCard}
            accessibilityRole="button"
            accessibilityLabel={`Most played track: ${topTrack.title} by ${topTrack.artist}, ${topTrackPlays} plays. Play track.`}>
            <View style={styles.highlightIcon}>
              <SymbolView
                name={{ ios: 'play.fill', android: 'play_arrow', web: 'play_arrow' }}
                size={20}
                tintColor={tc.accent}
              />
            </View>
            <View style={styles.highlightText}>
              <Text style={styles.highlightEyebrow}>MOST PLAYED</Text>
              <Text numberOfLines={1} style={styles.highlightTitle}>
                {topTrack.title}
              </Text>
              <Text numberOfLines={1} style={styles.highlightSub}>
                {topTrack.artist} · {topTrackPlays}{' '}
                {topTrackPlays === 1 ? 'play' : 'plays'}
              </Text>
            </View>
            <SymbolView
              name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }}
              size={16}
              tintColor={tc.textSecondary}
            />
          </PressableScale>
        </View>
      ) : (
        <EmptyBlock
          icon={{ ios: 'chart.bar', android: 'insert_chart', web: 'insert_chart' }}
          title="Stats are warming up"
          body="Play a few songs and your top artist and most played track will appear here."
        />
      )}

      <Button
        label="Open full stats"
        size="lg"
        onPress={() => router.push('/stats')}
        style={styles.statsCta}
      />
    </ScrollView>
  );
}

const stylesFactory = (c: ThemeColors) => StyleSheet.create({
  wrap: {
    flex: 1,
  },
  // A horizontal ScrollView defaults to flexGrow: 1 in React Native; without
  // this it eats half the tab's height and leaves a blank band around the
  // chips, pushing the playlist pane down.
  segmentScroll: {
    flexGrow: 0,
    flexShrink: 0,
  },
  segmentGrid: {
    flexDirection: 'row',
    flexWrap: 'nowrap',
    alignItems: 'center',
    gap: spacing.sm,
    paddingBottom: spacing.xs,
  },
  segment: {
    flexGrow: 0,
    flexShrink: 0,
    minHeight: control.touch,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs2,
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    backgroundColor: c.surface1,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
  },
  segmentActive: {
    backgroundColor: c.accentSoft,
    borderColor: c.accentBorder,
  },
  segmentLabel: {
    ...type.caption,
    color: c.textSecondary,
  },
  segmentLabelActive: {
    color: c.accent,
  },
  segmentCount: {
    ...type.micro,
    color: c.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  segmentCountActive: {
    color: c.accent,
  },
  pane: {
    flex: 1,
    paddingTop: spacing.lg,
  },
  paneSlot: {
    flex: 1,
  },
  paneHidden: {
    display: 'none',
  },
  paneFill: {
    flex: 1,
  },
  scrollContent: {
    paddingBottom: BOTTOM_INSET,
    gap: spacing.xl,
  },
  listContent: {
    paddingBottom: BOTTOM_INSET,
  },
  listHeader: {
    gap: spacing.xl,
  },
  listRow: {
    marginTop: spacing.sm,
  },
  listFooter: {
    marginTop: spacing.xl,
  },
  emptyListContent: {
    flexGrow: 1,
  },
  emptyWrap: {
    flex: 1,
    justifyContent: 'center',
  },
  block: {
    gap: spacing.sm,
  },
  sectionHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
    minHeight: 32,
  },
  sectionTitleRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: spacing.sm,
    flexShrink: 1,
  },
  sectionTitle: {
    ...type.heading,
    color: c.text,
  },
  sectionCount: {
    ...type.caption,
    color: c.textSecondary,
  },
  sectionNote: {
    ...type.bodySm,
    color: c.accent,
  },
  hint: {
    ...type.bodySm,
    color: c.textSecondary,
    textAlign: 'center',
    paddingHorizontal: spacing.lg,
  },
  clearLabel: {
    ...type.bodySemiBold,
    color: c.accent,
  },
  downloadRow: {
    backgroundColor: c.surface1,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
    marginBottom: spacing.sm,
    overflow: 'hidden',
  },
  statsHero: {
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: c.accentBorder,
    padding: spacing.xl,
    overflow: 'hidden',
  },
  statsSeam: {
    position: 'absolute',
    top: 0,
    left: spacing.xl,
    right: spacing.xl,
    height: 1.5,
    borderBottomLeftRadius: radius.pill,
    borderBottomRightRadius: radius.pill,
    backgroundColor: c.accentLine,
  },
  statsOverline: {
    ...type.overline,
    color: c.accent,
    letterSpacing: 1.6,
  },
  statsTotal: {
    ...type.hero,
    color: c.text,
    marginTop: spacing.sm,
  },
  statsHint: {
    ...type.bodySm,
    color: c.textSecondary,
  },
  highlightList: {
    gap: spacing.sm,
  },
  highlightCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: 76,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md2,
    backgroundColor: c.surface1,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
  },
  highlightIcon: {
    width: 44,
    height: 44,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.accentFaint,
  },
  highlightText: {
    flex: 1,
    minWidth: 0,
    gap: 1,
  },
  highlightEyebrow: {
    ...type.overline,
    color: c.accent,
    letterSpacing: 1.1,
  },
  highlightTitle: {
    ...type.bodySemiBold,
    color: c.text,
  },
  highlightSub: {
    ...type.caption,
    color: c.textSecondary,
  },
  statsCta: {
    marginTop: spacing.xs,
  },
});
