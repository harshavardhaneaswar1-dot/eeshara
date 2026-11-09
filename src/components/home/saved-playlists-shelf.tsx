import { useEffect } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import type { Track } from '@/api/types';
import { PressableScale } from '@/components/pressable-scale';
import { fonts, spacing, type } from '@/constants/tokens';
import { usePlaylistTracks } from '@/hooks/use-playlist-tracks';
import { useSavedPlaylists, type SavedPlaylist } from '@/state/playlists';
import { type ThemeColors, useThemedStyles } from '@/theme';

import { TrackCard, SQUARE_CARD_WIDTH } from './cards';
import { EmptyBlock } from './empty-block';
import { ShelfList } from './shelf';
import { SkeletonShelf } from './skeleton-shelf';

type SavedPlaylistsShelfProps = {
  playlists: SavedPlaylist[];
  onPressPlaylist: (playlist: SavedPlaylist) => void;
  onPlayTrack: (playlist: SavedPlaylist, track: Track) => void;
};

/**
 * One row per saved playlist: the playlist's own title as a section header,
 * with its songs scrolling horizontally underneath — the same TrackCard row
 * the Trending shelves use, so tapping a song plays it. Tracks load lazily
 * per row and cache across re-renders; a row that fails shows a retry
 * instead of taking the section down. Hidden entirely when nothing is saved.
 */
export function SavedPlaylistsShelf({
  playlists,
  onPressPlaylist,
  onPlayTrack,
}: SavedPlaylistsShelfProps) {
  const styles = useThemedStyles(stylesFactory);
  if (playlists.length === 0) return null;

  return (
    <View style={styles.list}>
      {playlists.map((playlist) => (
        <SavedPlaylistRow
          key={playlist.id}
          playlist={playlist}
          onPressPlaylist={onPressPlaylist}
          onPlayTrack={onPlayTrack}
        />
      ))}
    </View>
  );
}

function SavedPlaylistRow({
  playlist,
  onPressPlaylist,
  onPlayTrack,
}: {
  playlist: SavedPlaylist;
  onPressPlaylist: (playlist: SavedPlaylist) => void;
  onPlayTrack: (playlist: SavedPlaylist, track: Track) => void;
}) {
  const styles = useThemedStyles(stylesFactory);
  const { tracks, total, status, error, retry } = usePlaylistTracks(playlist);
  const { updatePlaylistCount } = useSavedPlaylists();

  // The remote list can grow after it was saved (YouTube playlists do). The
  // preview response carries the live total, so push it back into the store
  // and every surface — Home here, Library, the "See all" header — agrees.
  useEffect(() => {
    if (status === 'ready' && total > 0 && total !== playlist.count) {
      updatePlaylistCount(playlist.id, total);
    }
  }, [status, total, playlist.id, playlist.count, updatePlaylistCount]);

  const songCount = total > 0 ? total : playlist.count;

  return (
    <View style={styles.row}>
      {/* Lighter than SectionHeader on purpose — the section already has its
          own "All Saved Playlists" display header, so a second one here would
          read as two headings fighting each other. */}
      <View style={styles.header}>
        <View style={styles.titleWrap}>
          <Text numberOfLines={1} style={styles.title}>
            {playlist.title}
          </Text>
          {songCount > 0 && (
            <Text numberOfLines={1} style={styles.caption}>
              {songCount} {songCount === 1 ? 'song' : 'songs'}
            </Text>
          )}
        </View>
        <PressableScale
          onPress={() => onPressPlaylist(playlist)}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={`See all — ${playlist.title}`}>
          <Text style={styles.link}>See all</Text>
        </PressableScale>
      </View>

      {status === 'loading' && <SkeletonShelf />}

      {status === 'error' && (
        <EmptyBlock
          tone="danger"
          icon={{
            ios: 'wifi.exclamationmark',
            android: 'signal_wifi_statusbar_connected_no_internet_4',
            web: 'cloud_off',
          }}
          title="Couldn't load songs"
          body={error ?? 'Check your connection and try again.'}
          actionLabel="Try again"
          onAction={retry}
        />
      )}

      {status === 'ready' && tracks.length > 0 && (
        <ShelfList
          data={tracks.slice(0, 4)}
          keyExtractor={(track, index) => `${track.id}-${index}`}
          artworkOf={(track) => track.artwork}
          renderItem={({ item }) => (
            <TrackCard track={item} onPress={() => onPlayTrack(playlist, item)} />
          )}
          itemSize={SQUARE_CARD_WIDTH}
        />
      )}

      {status === 'ready' && tracks.length === 0 && (
        <EmptyBlock
          icon={{ ios: 'music.note', android: 'music_note', web: 'music_note' }}
          title="No songs here yet"
          body="This playlist came back empty."
        />
      )}
    </View>
  );
}

const stylesFactory = (c: ThemeColors) => StyleSheet.create({
  list: {
    gap: spacing.xl,
  },
  row: {
    // Paces the playlist header against its song row; rows themselves are
    // spaced by the list gap above.
    gap: 0,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    gap: spacing.md,
    marginBottom: spacing.md,
  },
  titleWrap: {
    flex: 1,
    gap: 2,
  },
  title: {
    ...type.heading,
    color: c.text,
  },
  caption: {
    ...type.bodySm,
    color: c.textSecondary,
  },
  link: {
    ...type.bodySm,
    fontFamily: fonts.bodySemiBold,
    color: c.accent,
    paddingBottom: 2,
  },
});
