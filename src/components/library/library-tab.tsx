import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SymbolView } from 'expo-symbols';

import { AddPlaylistSheet } from '@/components/library/add-playlist-sheet';
import { LibraryGrid, type LibraryBlockData } from '@/components/library/library-blocks';
import { PressableScale } from '@/components/pressable-scale';
import { useToast } from '@/components/toast';
import { colors, fonts, gradients, radius, spacing, type } from '@/constants/tokens';
import { useFavorites } from '@/state/favorites';
import { useDownloads } from '@/state/downloads';
import { useSavedPlaylists, type SavedPlaylist } from '@/state/playlists';
import { MIN_TRACKS_FOR_TOP, usePlayStats } from '@/state/play-stats';

type Props = {
  onReset: () => void;
};

function openSaved(playlist: SavedPlaylist) {
  if (playlist.kind === 'custom') {
    router.push({
      pathname: '/playlist',
      params: { kind: 'custom', id: playlist.id, title: playlist.title },
    });
    return;
  }
  const shared = {
    title: playlist.title,
    subtitle: `${playlist.count} songs`,
    artwork: playlist.artwork,
  };
  router.push({
    pathname: '/playlist',
    params:
      playlist.source === 'youtube'
        ? { ...shared, yt: playlist.refId }
        : { ...shared, id: playlist.refId },
  });
}

export function LibraryTab({ onReset }: Props) {
  const { playlists, removePlaylist, createPlaylist } = useSavedPlaylists();
  const { favorites } = useFavorites();
  const { downloadedTracks } = useDownloads();
  const { topTracks, distinctTracks } = usePlayStats();
  const [sheetVisible, setSheetVisible] = useState(false);
  const toast = useToast();

  const confirmRemove = (playlist: SavedPlaylist) => {
    Alert.alert('Remove playlist?', `“${playlist.title}” will be removed from your library.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: () => removePlaylist(playlist.id) },
    ]);
  };

  const openCustom = (playlist: SavedPlaylist) => {
    router.push({
      pathname: '/playlist',
      params: { kind: 'custom', id: playlist.id, title: playlist.title },
    });
  };

  // Fixed blocks stay pinned first; the user's own playlists follow.
  const blocks: LibraryBlockData[] = [
    {
      key: 'add',
      label: 'Add playlist',
      subtitle: 'Paste a link',
      icon: { ios: 'plus.circle.fill', android: 'add_circle', web: 'add_circle' },
      tint: gradients.aurora,
      onPress: () => setSheetVisible(true),
    },
    {
      key: 'new',
      label: 'New playlist',
      subtitle: 'Start empty',
      icon: { ios: 'square.and.pencil', android: 'playlist_add', web: 'playlist_add' },
      tint: gradients.teal,
      onPress: () => {
        const count = playlists.filter((p) => p.kind === 'custom').length;
        const playlist = createPlaylist(`My Playlist ${count + 1}`);
        toast(`Created ${playlist.title}`);
        openCustom(playlist);
      },
    },
    {
      key: 'stats',
      label: 'Listening stats',
      subtitle: 'Plays & top artists',
      icon: { ios: 'chart.bar.fill', android: 'insert_chart', web: 'insert_chart' },
      tint: gradients.midnight,
      onPress: () => router.push('/stats'),
    },
    {
      key: 'favorites',
      label: 'Favourites',
      subtitle: favorites.length > 0 ? `${favorites.length} songs` : 'Nothing here yet',
      icon: { ios: 'heart.fill', android: 'favorite', web: 'favorite' },
      tint: gradients.violet,
      onPress: () =>
        router.push({ pathname: '/playlist', params: { kind: 'favorites', title: 'Favourites' } }),
    },
    {
      key: 'downloads',
      label: 'Downloads',
      subtitle: downloadedTracks.length > 0 ? `${downloadedTracks.length} songs` : 'Nothing here yet',
      icon: { ios: 'arrow.down.circle.fill', android: 'download_for_offline', web: 'download_for_offline' },
      tint: gradients.midnight,
      onPress: () =>
        router.push({ pathname: '/playlist', params: { kind: 'downloads', title: 'Downloads' } }),
    },
    {
      key: 'top50',
      label: 'Your Top 50',
      // Below the threshold this is more noise than signal, so the block
      // explains itself instead of claiming a song count.
      subtitle:
        distinctTracks >= MIN_TRACKS_FOR_TOP
          ? `${topTracks.length} most-played`
          : 'Play songs to build this',
      icon: { ios: 'flame.fill', android: 'local_fire_department', web: 'local_fire_department' },
      tint: gradients.ember,
      onPress: () =>
        router.push({ pathname: '/playlist', params: { kind: 'top50', title: 'Your Top 50' } }),
    },
    ...playlists.map((playlist) => ({
      key: playlist.id,
      label: playlist.title,
      subtitle: playlist.count > 0 ? `${playlist.count} songs` : 'Open playlist',
      artwork: playlist.artwork || undefined,
      onPress: () => openSaved(playlist),
      onLongPress: () => confirmRemove(playlist),
    })),
  ];

  return (
    <View style={styles.wrap}>
      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled">
        <LibraryGrid blocks={blocks} />

        <Text style={styles.hint}>
          {playlists.length > 0
            ? 'Long-press a playlist to remove it. Pull down on a remote playlist or your picks to refresh.'
            : 'Tap Add playlist and paste a JioSaavn or YouTube link to get started.'}
        </Text>

        <PressableScale
          onPress={onReset}
          style={styles.resetButton}
          accessibilityRole="button"
          accessibilityLabel="Reset app and clear all data">
          <SymbolView
            name={{ ios: 'trash', android: 'delete', web: 'delete' }}
            size={16}
            tintColor={colors.danger}
          />
          <Text style={styles.resetLabel}>Reset app</Text>
        </PressableScale>
      </ScrollView>

      <AddPlaylistSheet visible={sheetVisible} onClose={() => setSheetVisible(false)} />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    flex: 1,
  },
  content: {
    paddingTop: spacing.xs,
    paddingBottom: spacing.xxl,
    gap: spacing.lg,
  },
  hint: {
    ...type.bodySm,
    color: colors.textSecondary,
    textAlign: 'center',
    opacity: 0.8,
  },
  resetButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    height: 44,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.dangerBorder,
    backgroundColor: colors.dangerSoft,
  },
  resetLabel: {
    ...type.body,
    fontFamily: fonts.bodyMedium,
    color: colors.danger,
  },
});
