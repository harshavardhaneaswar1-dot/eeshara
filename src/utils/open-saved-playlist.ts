import { router } from 'expo-router';

import type { SavedPlaylist } from '@/state/playlists';

/**
 * Opens a saved playlist on the shared playlist screen.
 *
 * Link playlists need their remote id, while custom playlists store their own
 * tracks under a local id — the two param shapes are different. Home and
 * Library both offer this jump, so the mapping lives here instead of drifting
 * apart in two components.
 */
export function openSavedPlaylist(playlist: SavedPlaylist) {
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
