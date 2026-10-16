import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { getPlaylistTracks } from '@/api/jiosaavn';
import type { Track } from '@/api/types';
import { getYouTubePlaylist } from '@/api/youtube';
import type { SavedPlaylist } from '@/state/playlists';

export type PlaylistTracksStatus = 'loading' | 'ready' | 'error';

/**
 * Songs pulled in per saved playlist for the Home rows — enough for a
 * horizontal preview (30), not the full list: opening the row's "See all"
 * loads the complete playlist on the playlist screen anyway.
 */
const PREVIEW_LIMIT = 30;

/** Shared across rows so re-renders and duplicate entries never refetch. */
const requestCache = new Map<string, Promise<Track[]>>();

function cacheKey(playlist: SavedPlaylist): string {
  return `${playlist.source}:${playlist.refId}`;
}

function loadTracks(playlist: SavedPlaylist): Promise<Track[]> {
  const key = cacheKey(playlist);
  let request = requestCache.get(key);
  if (!request) {
    request =
      playlist.source === 'youtube'
        ? getYouTubePlaylist(playlist.refId, PREVIEW_LIMIT).then((list) => list.tracks)
        : getPlaylistTracks(playlist.refId).then((list) => list.tracks);
    requestCache.set(key, request);
    // Failures aren't worth caching — a retry should hit the network again.
    request.catch(() => requestCache.delete(key));
  }
  return request;
}

/** JS-cache inventory for the cache inspector screen. */
export function playlistPreviewCacheStats(): { entries: number; bytes: number } {
  return { entries: requestCache.size, bytes: requestCache.size * 30 * 500 };
}

export function clearPlaylistPreviewCache(): void {
  requestCache.clear();
}

/**
 * Loads the preview tracks for one saved playlist. Status is derived from
 * whether the resolved state matches the current key, so effects only ever
 * set state from async callbacks (the pattern the other Home hooks use).
 */
export function usePlaylistTracks(playlist: SavedPlaylist) {
  const [retryToken, setRetryToken] = useState(0);
  const [state, setState] = useState<{
    key: string;
    tracks: Track[];
    error: string | null;
  }>({ key: '', tracks: [], error: null });
  const seqRef = useRef(0);

  const { source: playlistSource, refId: playlistRefId } = playlist;
  const playlistKey = cacheKey({ source: playlistSource, refId: playlistRefId } as SavedPlaylist);
  const key = useMemo(() => `${playlistKey}|${retryToken}`, [playlistKey, retryToken]);

  const load = useCallback(
    async (loadKey: string) => {
      const seq = ++seqRef.current;
      const result = await loadTracks({ source: playlistSource, refId: playlistRefId } as SavedPlaylist).then(
        (tracks) => ({ tracks, error: null as string | null }),
        (error: unknown) => ({
          tracks: [] as Track[],
          error: error instanceof Error ? error.message : 'Could not load songs.',
        }),
      );
      if (seq !== seqRef.current) return;
      setState({ key: loadKey, tracks: result.tracks, error: result.error });
    },
    [playlistSource, playlistRefId],
  );

  useEffect(() => {
    load(key);
  }, [key, load]);

  const retry = useCallback(() => setRetryToken((token) => token + 1), []);

  const resolved = state.key === key;
  const status: PlaylistTracksStatus = resolved ? (state.error ? 'error' : 'ready') : 'loading';

  return { tracks: state.tracks, status, error: state.error, retry };
}
