import type { DocumentPickerAsset } from 'expo-document-picker';
import { File } from 'expo-file-system';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useCallback, useMemo, useState, type ReactNode } from 'react';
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
import { fonts, layout, radius, spacing, type } from '@/constants/tokens';
import { useDownloads, useDownloadsShelf } from '@/state/downloads';
import { useFavorites } from '@/state/favorites';
import { MIN_TRACKS_FOR_TOP, usePlayStats } from '@/state/play-stats';
import { usePlayerActions, usePlayerQueue } from '@/state/player';
import { useSavedPlaylists, type SavedPlaylist } from '@/state/playlists';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';
import { confirm } from '@/utils/confirm';
import { openSavedPlaylist } from '@/utils/open-saved-playlist';
import { csvPlaylistName, parsePlaylistCsv, resolveCsvRows } from '@/utils/playlist-csv';
import {
  distinctArtistCount,
  formatListeningTime,
  listeningSeconds as totalListeningSeconds,
  rankTopArtists,
} from '@/utils/stats-summary';

type Segment = 'playlists' | 'downloads' | 'favorites' | 'history' | 'stats';

const SEGMENTS: { key: Segment; label: string }[] = [
  { key: 'playlists', label: 'Playlists' },
  { key: 'downloads', label: 'Downloads' },
  { key: 'favorites', label: 'Favourites' },
  { key: 'history', label: 'History' },
  { key: 'stats', label: 'Stats' },
];

/** Bottom clearance for the floating mini-player inside a tab screen. */
const BOTTOM_INSET = layout.miniPlayer + spacing.xxl;

function formatCount(count: number): string {
  return count > 99 ? '99+' : String(count);
}

export function LibraryTab() {
  const styles = useThemedStyles(stylesFactory);
  const [segment, setSegment] = useState<Segment>('playlists');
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

  return (
    <View style={styles.wrap}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.segmentScroll}
        contentContainerStyle={styles.segmentRow}
        accessibilityRole="tablist">
        {SEGMENTS.map((item) => {
          const active = item.key === segment;
          const count = counts[item.key];
          return (
            <PressableScale
              key={item.key}
              onPress={() => setSegment(item.key)}
              style={[styles.segment, active && styles.segmentActive]}
              accessibilityRole="tab"
              accessibilityLabel={
                count !== null && count > 0 ? `${item.label}, ${count}` : item.label
              }
              accessibilityState={{ selected: active }}>
              <Text style={[styles.segmentLabel, active && styles.segmentLabelActive]}>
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
        {segment === 'playlists' && <PlaylistsPane />}
        {segment === 'downloads' && <DownloadsPane />}
        {segment === 'favorites' && <FavoritesPane />}
        {segment === 'history' && <HistoryPane />}
        {segment === 'stats' && <StatsPane />}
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
    tint: tc.gradients.aurora,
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
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled">
        <LibraryQuickActions actions={actions} />

        <View style={styles.block}>
          <SectionHead title="Your playlists" count={playlists.length} />
          <View style={styles.rowList}>
            <LibraryPlaylistRow item={top50} />
            {rows.map((row) => (
              <LibraryPlaylistRow key={row.id} item={row} />
            ))}
          </View>
        </View>

        {playlists.length === 0 ? (
          <EmptyBlock
            icon={{ ios: 'music.note.list', android: 'library_music', web: 'library_music' }}
            title="Build your first playlist"
            body="Paste a JioSaavn or YouTube link, or start an empty playlist and add songs from anywhere in the app."
            actionLabel="Add playlist"
            onAction={() => setSheetVisible(true)}
          />
        ) : (
          <Text style={styles.hint}>
            Use the menu on a playlist to open it or remove it from your library.
          </Text>
        )}
      </ScrollView>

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

function StatCell({ label, value }: { label: string; value: string }) {
  const styles = useThemedStyles(stylesFactory);
  return (
    <View style={styles.statCell}>
      <Text style={styles.statValue}>{value}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );
}

function StatsPane() {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const { topTracks, counts, distinctTracks, totalPlays } = usePlayStats();
  const topArtists = useMemo(() => rankTopArtists(topTracks, counts, 5), [counts, topTracks]);
  const artistCount = useMemo(() => distinctArtistCount(topTracks), [topTracks]);
  const maxPlays = topArtists[0]?.plays ?? 1;
  const listenedSeconds = useMemo(
    () => totalListeningSeconds(topTracks, counts),
    [counts, topTracks],
  );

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
        <Text style={styles.statsOverline}>TOTAL LISTENING</Text>
        <Text style={styles.statsTotal}>{formatListeningTime(listenedSeconds)}</Text>
        <Text style={styles.statsHint}>
          {totalPlays} {totalPlays === 1 ? 'play' : 'plays'} across {distinctTracks}{' '}
          {distinctTracks === 1 ? 'song' : 'songs'}
        </Text>
        <View style={styles.statRow}>
          <StatCell label="Plays" value={String(totalPlays)} />
          <View style={styles.statDivider} />
          <StatCell label="Songs" value={String(distinctTracks)} />
          <View style={styles.statDivider} />
          <StatCell label="Artists" value={String(artistCount)} />
        </View>
      </View>

      <SectionHead title="Top artists" count={topArtists.length} />

      {topArtists.length === 0 ? (
        <EmptyBlock
          icon={{ ios: 'chart.bar', android: 'insert_chart', web: 'insert_chart' }}
          title="Stats are warming up"
          body="Play a few songs and your most-listened artists will show up here."
        />
      ) : (
        <View style={styles.artistList}>
          {topArtists.map(({ artist, plays, tracks }, index) => (
            <PressableScale
              key={artist}
              onPress={() => router.push({ pathname: '/artist', params: { name: artist } })}
              style={styles.artistRow}
              accessibilityRole="button"
              accessibilityLabel={`Open ${artist}, ${plays} plays across ${tracks} tracks`}>
              <Text style={[styles.artistRank, index < 3 && styles.artistRankTop]}>
                {String(index + 1).padStart(2, '0')}
              </Text>
              <View style={styles.artistMeta}>
                <View style={styles.artistTopLine}>
                  <Text numberOfLines={1} style={styles.artistName}>
                    {artist}
                  </Text>
                  <Text style={styles.artistPlays}>{plays}</Text>
                </View>
                <Text style={styles.artistTracks}>
                  {tracks} {tracks === 1 ? 'track' : 'tracks'}
                </Text>
                <View style={styles.barTrack}>
                  <View
                    style={[
                      styles.barFill,
                      { width: `${Math.max(6, Math.round((plays / maxPlays) * 100))}%` },
                    ]}
                  />
                </View>
              </View>
              <SymbolView
                name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }}
                size={16}
                tintColor={tc.textSecondary}
              />
            </PressableScale>
          ))}
        </View>
      )}

      <View style={styles.statsActions}>
        <Button label="Open full stats" size="lg" onPress={() => router.push('/stats')} />
        {topTracks.length > 0 ? (
          <Button
            label="Open Your Top 50"
            size="lg"
            variant="secondary"
            onPress={() =>
              router.push({ pathname: '/playlist', params: { kind: 'top50', title: 'Your Top 50' } })
            }
          />
        ) : null}
      </View>
    </ScrollView>
  );
}

const stylesFactory = (c: ThemeColors) => StyleSheet.create({
  wrap: {
    flex: 1,
  },
  segmentScroll: {
    flexGrow: 0,
    marginHorizontal: -spacing.lg,
  },
  segmentRow: {
    paddingHorizontal: spacing.lg,
    gap: spacing.sm,
  },
  segment: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 44,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.pill,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
  },
  segmentActive: {
    backgroundColor: c.accentSoft,
    borderColor: c.accent,
  },
  segmentLabel: {
    ...type.bodySm,
    fontFamily: fonts.bodySemiBold,
    color: c.textSecondary,
  },
  segmentLabelActive: {
    color: c.accent,
  },
  segmentCount: {
    ...type.micro,
    color: c.textSecondary,
  },
  segmentCountActive: {
    color: c.accent,
  },
  pane: {
    flex: 1,
    paddingTop: spacing.md,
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
  rowList: {
    gap: spacing.sm,
  },
  hint: {
    ...type.bodySm,
    color: c.textSecondary,
    textAlign: 'center',
    paddingHorizontal: spacing.lg,
  },
  clearLabel: {
    ...type.bodySm,
    fontFamily: fonts.bodySemiBold,
    color: c.accent,
  },
  downloadRow: {
    backgroundColor: c.surface,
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
  statRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: spacing.xl,
  },
  statCell: {
    flex: 1,
    gap: 2,
  },
  statValue: {
    ...type.title,
    color: c.text,
  },
  statLabel: {
    ...type.label,
    color: c.textSecondary,
  },
  statDivider: {
    width: StyleSheet.hairlineWidth,
    alignSelf: 'stretch',
    backgroundColor: c.hairline,
    marginHorizontal: spacing.md,
  },
  artistList: {
    gap: spacing.xs,
  },
  artistRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: 56,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.sm,
  },
  artistRank: {
    ...type.timecode,
    fontVariant: ['tabular-nums'],
    color: c.textSecondary,
    width: 22,
  },
  artistRankTop: {
    color: c.accent,
  },
  artistMeta: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  artistTopLine: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: spacing.sm,
  },
  artistName: {
    ...type.bodyMedium,
    color: c.text,
    flex: 1,
  },
  artistPlays: {
    ...type.timecode,
    fontVariant: ['tabular-nums'],
    color: c.textSecondary,
  },
  artistTracks: {
    ...type.micro,
    color: c.textSecondary,
  },
  barTrack: {
    height: 2.5,
    marginTop: 2,
    borderRadius: radius.progress,
    backgroundColor: c.hairlineSoft,
    overflow: 'hidden',
  },
  barFill: {
    height: '100%',
    borderRadius: radius.progress,
    backgroundColor: c.accent,
  },
  statsActions: {
    gap: spacing.sm,
  },
});
