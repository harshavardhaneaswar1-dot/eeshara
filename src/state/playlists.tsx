import AsyncStorage from '@react-native-async-storage/async-storage';
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';

import { resolvePlaylistLink, type PlaylistSource } from '@/api/playlist-link';
import type { Track } from '@/api/types';
import { clearPlaylistPreviewCache } from '@/hooks/use-playlist-tracks';
import { registerReset } from '@/state/reset';

const KEY = '@music/playlists';
const MAX_PLAYLISTS = 60;
const MAX_CUSTOM_TRACKS = 500;

export type SavedPlaylist = {
  id: string;
  /** Link playlists resolve remotely; custom ones store their own tracks. */
  kind: 'link' | 'custom';
  source: PlaylistSource;
  url: string;
  /** JioSaavn listid, YouTube playlist id, or the custom playlist id. */
  refId: string;
  title: string;
  artwork: string;
  count: number;
  addedAt: number;
  tracks?: Track[];
};

type AddResult = { ok: true; playlist: SavedPlaylist } | { ok: false; error: string };

type SavedPlaylistsContextValue = {
  playlists: SavedPlaylist[];
  addPlaylist: (link: string) => Promise<AddResult>;
  removePlaylist: (id: string) => void;
  isSaved: (id: string) => boolean;
  createPlaylist: (title: string) => SavedPlaylist;
  renamePlaylist: (id: string, title: string) => void;
  addTrackToPlaylist: (id: string, track: Track) => boolean;
  removeTrackFromPlaylist: (id: string, trackId: string) => void;
  isTrackInPlaylist: (id: string, trackId: string) => boolean;
  /** Refresh a link playlist's song count after the remote list changed. */
  updatePlaylistCount: (id: string, count: number) => void;
};

const SavedPlaylistsContext = createContext<SavedPlaylistsContextValue | null>(null);

export function SavedPlaylistsProvider({ children }: { children: ReactNode }) {
  const [playlists, setPlaylists] = useState<SavedPlaylist[]>([]);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    loadPlaylists().then((items) => {
      if (cancelled) return;
      setPlaylists(items);
      setLoaded(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Persist only after hydration so the first paint never clobbers storage.
  useEffect(() => {
    if (!loaded) return;
    AsyncStorage.setItem(KEY, JSON.stringify(playlists)).catch(() => {
      // playlist persistence is best-effort
    });
  }, [playlists, loaded]);

  // Without this the saved playlists survive a reset in memory and the next
  // add/rename re-persists them over the wiped storage. The preview cache goes
  // too, so a re-added playlist cannot render a stale pre-reset track list.
  useEffect(
    () =>
      registerReset(() => {
        setPlaylists([]);
        clearPlaylistPreviewCache();
      }),
    [],
  );

  const isSaved = useCallback(
    (id: string) => playlists.some((item) => item.id === id),
    [playlists],
  );

  const addPlaylist = useCallback(async (link: string): Promise<AddResult> => {
    try {
      const resolved = await resolvePlaylistLink(link);
      const playlist: SavedPlaylist = {
        id: `${resolved.source}:${resolved.refId}`,
        kind: 'link',
        source: resolved.source,
        url: resolved.url,
        refId: resolved.refId,
        title: resolved.title,
        artwork: resolved.artwork,
        count: resolved.count,
        addedAt: Date.now(),
      };
      setPlaylists((prev) =>
        prev.some((item) => item.id === playlist.id)
          ? [playlist, ...prev.filter((item) => item.id !== playlist.id)]
          : [playlist, ...prev].slice(0, MAX_PLAYLISTS),
      );
      return { ok: true, playlist };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : 'Could not add that playlist.',
      };
    }
  }, []);

  const removePlaylist = useCallback((id: string) => {
    setPlaylists((prev) => prev.filter((item) => item.id !== id));
  }, []);

  /**
   * Keeps a link playlist's count honest after it was saved — a YouTube
   * playlist can gain songs later and the stored count would otherwise stay
   * at the size it had on the day it was added. No-op when it already matches.
   */
  const updatePlaylistCount = useCallback((id: string, count: number) => {
    if (!Number.isFinite(count) || count < 0) return;
    setPlaylists((prev) => {
      const target = prev.find((item) => item.id === id);
      if (!target || target.count === count) return prev;
      return prev.map((item) => (item.id === id ? { ...item, count } : item));
    });
  }, []);

  const createPlaylist = useCallback((title: string): SavedPlaylist => {
    const name = title.trim() || 'My Playlist';
    const id = `custom:${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const playlist: SavedPlaylist = {
      id,
      kind: 'custom',
      source: 'jiosaavn',
      url: '',
      refId: id,
      title: name.slice(0, 60),
      artwork: '',
      count: 0,
      addedAt: Date.now(),
      tracks: [],
    };
    setPlaylists((prev) => [playlist, ...prev].slice(0, MAX_PLAYLISTS));
    return playlist;
  }, []);

  const renamePlaylist = useCallback((id: string, title: string) => {
    const name = title.trim();
    if (!name) return;
    setPlaylists((prev) =>
      prev.map((item) => (item.id === id ? { ...item, title: name.slice(0, 60) } : item)),
    );
  }, []);

  const addTrackToPlaylist = useCallback(
    (id: string, track: Track): boolean => {
      const target = playlists.find((item) => item.id === id);
      if (!target || target.kind !== 'custom') return false;
      const tracks = target.tracks ?? [];
      if (tracks.some((t) => t.id === track.id)) return false;
      setPlaylists((prev) =>
        prev.map((item) => {
          if (item.id !== id || item.kind !== 'custom') return item;
          const current = item.tracks ?? [];
          if (current.some((t) => t.id === track.id)) return item;
          const next = [track, ...current].slice(0, MAX_CUSTOM_TRACKS);
          return {
            ...item,
            tracks: next,
            count: next.length,
            artwork: item.artwork || track.artwork || '',
          };
        }),
      );
      return true;
    },
    [playlists],
  );

  const removeTrackFromPlaylist = useCallback((id: string, trackId: string) => {
    setPlaylists((prev) =>
      prev.map((item) => {
        if (item.id !== id || item.kind !== 'custom') return item;
        const next = (item.tracks ?? []).filter((t) => t.id !== trackId);
        return { ...item, tracks: next, count: next.length };
      }),
    );
  }, []);

  const isTrackInPlaylist = useCallback(
    (id: string, trackId: string) =>
      playlists.some(
        (item) => item.id === id && (item.tracks ?? []).some((t) => t.id === trackId),
      ),
    [playlists],
  );

  const value: SavedPlaylistsContextValue = {
    playlists,
    addPlaylist,
    removePlaylist,
    isSaved,
    createPlaylist,
    renamePlaylist,
    addTrackToPlaylist,
    removeTrackFromPlaylist,
    isTrackInPlaylist,
    updatePlaylistCount,
  };
  return <SavedPlaylistsContext.Provider value={value}>{children}</SavedPlaylistsContext.Provider>;
}

export function useSavedPlaylists(): SavedPlaylistsContextValue {
  const context = useContext(SavedPlaylistsContext);
  if (!context) {
    throw new Error('useSavedPlaylists must be used within SavedPlaylistsProvider');
  }
  return context;
}

async function loadPlaylists(): Promise<SavedPlaylist[]> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is SavedPlaylist => isSavedPlaylist(item)).slice(0, MAX_PLAYLISTS);
  } catch {
    return [];
  }
}

function isSavedPlaylist(value: unknown): value is SavedPlaylist {
  if (!value || typeof value !== 'object') return false;
  const p = value as Record<string, unknown>;
  if (p.kind !== 'custom' && p.kind !== 'link') return false;
  return (
    typeof p.id === 'string' &&
    typeof p.refId === 'string' &&
    typeof p.title === 'string' &&
    (p.source === 'jiosaavn' || p.source === 'youtube')
  );
}
