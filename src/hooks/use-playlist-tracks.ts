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

type PlaylistPreview = {
  tracks: Track[];
  /** Full playlist length — not capped by PREVIEW_LIMIT. */
  total: number;
};

/** Shared across rows so re-renders and duplicate entries never refetch. */
const requestCache = new Map<string, Promise<PlaylistPreview>>();
/** Serialized size of each resolved preview — a real byte count for the inspector. */
const requestBytes = new Map<string, number>();

/**
 * Ceiling on resident playlists. The map has no TTL (a preview stays valid for
 * the session), so without a cap every playlist opened in a long listening run
 * holds 30 track objects for as long as the app lives. Insertion order is
 * preserved, so dropping the front evicts the least recently *inserted* entry.
 */
const MAX_CACHE_ENTRIES = 30;

function cacheKey(
  playlist: Pick<SavedPlaylist, 'source' | 'refId'>,
): string {
  return `${playlist.source}:${playlist.refId}`;
}

/** Drops the oldest insertions until the cache is back inside its bound. */
function pruneCache(keep: string): void {
  for (const oldest of requestCache.keys()) {
    if (requestCache.size <= MAX_CACHE_ENTRIES) break;
    if (oldest === keep) continue;
    requestCache.delete(oldest);
    requestBytes.delete(oldest);
  }
}

/** Full remote track list of a link playlist — uncapped, for playback. */
function fetchRemotePlaylistTracks(
  playlist: Pick<SavedPlaylist, 'source' | 'refId'>,
): Promise<{ tracks: Track[]; total: number }> {
  return playlist.source === 'youtube'
    ? getYouTubePlaylist(playlist.refId).then((list) => ({
        tracks: list.tracks,
        // YouTube reports the full count in the header even when only a
        // preview page was downloaded — the card's count stays live.
        total: list.total,
      }))
    : // JioSaavn hands back the whole playlist.
      getPlaylistTracks(playlist.refId).then((list) => ({
        tracks: list.tracks,
        total: list.tracks.length,
      }));
}

/**
 * Every playable track of a saved playlist, for loading the whole queue.
 * Custom lists resolve from their stored tracks; link playlists fetch fresh —
 * playback must not reuse the Home preview's capped cache.
 */
export async function fetchPlaylistTracks(
  playlist: Pick<SavedPlaylist, 'source' | 'refId' | 'kind' | 'tracks'>,
): Promise<Track[]> {
  if (playlist.kind === 'custom') return playlist.tracks ?? [];
  const list = await fetchRemotePlaylistTracks(playlist);
  return list.tracks;
}

function loadTracks(
  playlist: Pick<SavedPlaylist, 'source' | 'refId' | 'kind' | 'tracks'>,
): Promise<PlaylistPreview> {
  // Custom playlists carry their own tracks — resolve locally, no network.
  // Their ids are not JioSaavn listids, so routing a custom playlist through
  // the remote fetch fails with "Only numbers are allowed" and the Home card
  // shows "Couldn't load songs" for every user-created list.
  if (playlist.kind === 'custom') {
    const tracks = playlist.tracks ?? [];
    return Promise.resolve({
      tracks: tracks.slice(0, PREVIEW_LIMIT),
      total: tracks.length,
    });
  }
  const key = cacheKey(playlist);
  let request = requestCache.get(key);
  if (!request) {
    request = fetchRemotePlaylistTracks(playlist).then((list) => ({
      tracks: list.tracks.slice(0, PREVIEW_LIMIT),
      total: list.total,
    }));
    requestCache.set(key, request);
    request.then(
      (preview) => requestBytes.set(key, JSON.stringify(preview.tracks).length),
      // Failures aren't worth caching — a retry should hit the network again.
      () => {
        requestCache.delete(key);
        requestBytes.delete(key);
      },
    );
    pruneCache(key);
  }
  return request;
}

/** JS-cache inventory for the cache inspector screen. */
export function playlistPreviewCacheStats(): { entries: number; bytes: number } {
  let bytes = 0;
  for (const size of requestBytes.values()) bytes += size;
  return { entries: requestCache.size, bytes };
}

export function clearPlaylistPreviewCache(): void {
  requestCache.clear();
  requestBytes.clear();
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
    total: number;
    error: string | null;
  }>({ key: '', tracks: [], total: 0, error: null });
  const seqRef = useRef(0);

  const { source: playlistSource, refId: playlistRefId } = playlist;
  const playlistKey = cacheKey({ source: playlistSource, refId: playlistRefId });
  const key = useMemo(() => `${playlistKey}|${retryToken}`, [playlistKey, retryToken]);

  // What loadTracks actually needs. `tracks` joins the deps so editing a
  // custom playlist refreshes its Home preview without a cache flush.
  const spec = useMemo(
    () => ({
      source: playlistSource,
      refId: playlistRefId,
      kind: playlist.kind,
      tracks: playlist.tracks,
    }),
    [playlistSource, playlistRefId, playlist.kind, playlist.tracks],
  );

  const load = useCallback(
    async (loadKey: string) => {
      const seq = ++seqRef.current;
      const result = await loadTracks(spec).then(
        (preview) => ({ tracks: preview.tracks, total: preview.total, error: null as string | null }),
        (error: unknown) => ({
          tracks: [] as Track[],
          total: 0,
          error: error instanceof Error ? error.message : 'Could not load songs.',
        }),
      );
      if (seq !== seqRef.current) return;
      setState({ key: loadKey, tracks: result.tracks, total: result.total, error: result.error });
    },
    [spec],
  );

  useEffect(() => {
    load(key);
  }, [key, load]);

  const retry = useCallback(() => setRetryToken((token) => token + 1), []);

  const resolved = state.key === key;
  const status: PlaylistTracksStatus = resolved ? (state.error ? 'error' : 'ready') : 'loading';

  return { tracks: state.tracks, total: state.total, status, error: state.error, retry };
}
