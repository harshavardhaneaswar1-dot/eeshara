import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';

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
  /** Ref-backed current list, for tool turns that create then edit. */
  getPlaylists: () => SavedPlaylist[];
  addPlaylist: (link: string) => Promise<AddResult>;
  removePlaylist: (id: string) => void;
  isSaved: (id: string) => boolean;
  createPlaylist: (title: string, tracks?: Track[]) => SavedPlaylist;
  renamePlaylist: (id: string, title: string) => void;
  addTrackToPlaylist: (id: string, track: Track) => boolean;
  /** Add several tracks in order, skipping duplicates. Returns the count added. */
  addTracksToPlaylist: (id: string, tracks: Track[]) => number;
  removeTrackFromPlaylist: (id: string, trackId: string) => void;
  isTrackInPlaylist: (id: string, trackId: string) => boolean;
  /** Refresh a link playlist's song count after the remote list changed. */
  updatePlaylistCount: (id: string, count: number) => void;
};

const SavedPlaylistsContext = createContext<SavedPlaylistsContextValue | null>(null);

export function SavedPlaylistsProvider({ children }: { children: ReactNode }) {
  const [playlists, setPlaylists] = useState<SavedPlaylist[]>([]);
  const [loaded, setLoaded] = useState(false);
  // Mutators read and write this ref so same-turn create → add (chat tools)
  // never sees the previous render's list.
  const playlistsRef = useRef<SavedPlaylist[]>([]);

  useEffect(() => {
    let cancelled = false;
    loadPlaylists().then((items) => {
      if (cancelled) return;
      playlistsRef.current = items;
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
        playlistsRef.current = [];
        setPlaylists([]);
        clearPlaylistPreviewCache();
      }),
    [],
  );

  const isSaved = useCallback(
    (id: string) => playlists.some((item) => item.id === id),
    [playlists],
  );
  const getPlaylists = useCallback(() => playlistsRef.current, []);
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
      const existing = playlistsRef.current;
      const next = existing.some((item) => item.id === playlist.id)
        ? [playlist, ...existing.filter((item) => item.id !== playlist.id)]
        : [playlist, ...existing].slice(0, MAX_PLAYLISTS);
      playlistsRef.current = next;
      setPlaylists(next);
      return { ok: true, playlist };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : 'Could not add that playlist.',
      };
    }
  }, []);

  const removePlaylist = useCallback((id: string) => {
    const next = playlistsRef.current.filter((item) => item.id !== id);
    playlistsRef.current = next;
    setPlaylists(next);
  }, []);

  /**
   * Keeps a link playlist's count honest after it was saved — a YouTube
   * playlist can gain songs later and the stored count would otherwise stay
   * at the size it had on the day it was added. No-op when it already matches.
   */
  const updatePlaylistCount = useCallback((id: string, count: number) => {
    if (!Number.isFinite(count) || count < 0) return;
    const existing = playlistsRef.current;
    const target = existing.find((item) => item.id === id);
    if (!target || target.count === count) return;
    const next = existing.map((item) => (item.id === id ? { ...item, count } : item));
    playlistsRef.current = next;
    setPlaylists(next);
  }, []);

  const createPlaylist = useCallback((title: string, tracks: Track[] = []): SavedPlaylist => {
    const name = title.trim() || 'My Playlist';
    const id = `custom:${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const merged = mergeTracks([], tracks);
    const playlist: SavedPlaylist = {
      id,
      kind: 'custom',
      source: 'jiosaavn',
      url: '',
      refId: id,
      title: name.slice(0, 60),
      artwork: merged.tracks[0]?.artwork || '',
      count: merged.tracks.length,
      addedAt: Date.now(),
      tracks: merged.tracks,
    };
    const next = [playlist, ...playlistsRef.current].slice(0, MAX_PLAYLISTS);
    playlistsRef.current = next;
    setPlaylists(next);
    return playlist;
  }, []);

  const renamePlaylist = useCallback((id: string, title: string) => {
    const name = title.trim();
    if (!name) return;
    const next = playlistsRef.current.map((item) =>
      item.id === id ? { ...item, title: name.slice(0, 60) } : item,
    );
    playlistsRef.current = next;
    setPlaylists(next);
  }, []);

  /**
   * Batch add used by chat. Order is preserved and duplicates are skipped.
   * The ref is the source of truth, so create → add in the same tool turn works.
   */
  const addTracksToPlaylist = useCallback((id: string, tracks: Track[]): number => {
    const existing = playlistsRef.current;
    const target = existing.find((item) => item.id === id);
    if (!target || target.kind !== 'custom') return 0;
    const merged = mergeTracks(target.tracks ?? [], tracks);
    if (merged.added === 0) return 0;
    const next = existing.map((item) =>
      item.id === id
        ? {
            ...item,
            tracks: merged.tracks,
            count: merged.tracks.length,
            artwork: item.artwork || merged.tracks[0]?.artwork || '',
          }
        : item,
    );
    playlistsRef.current = next;
    setPlaylists(next);
    return merged.added;
  }, []);

  const addTrackToPlaylist = useCallback(
    (id: string, track: Track): boolean => addTracksToPlaylist(id, [track]) > 0,
    [addTracksToPlaylist],
  );

  const removeTrackFromPlaylist = useCallback((id: string, trackId: string) => {
    const next = playlistsRef.current.map((item) => {
      if (item.id !== id || item.kind !== 'custom') return item;
      const tracks = (item.tracks ?? []).filter((track) => track.id !== trackId);
      return { ...item, tracks, count: tracks.length };
    });
    playlistsRef.current = next;
    setPlaylists(next);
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
    getPlaylists,
    addPlaylist,
    removePlaylist,
    isSaved,
    createPlaylist,
    renamePlaylist,
    addTrackToPlaylist,
    addTracksToPlaylist,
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

/**
 * Appends unique tracks in order and enforces the custom-playlist cap.
 * Existing rows keep their position; duplicates in `incoming` are ignored.
 */
function mergeTracks(
  existing: Track[],
  incoming: Track[],
): { tracks: Track[]; added: number } {
  const tracks = [...existing];
  const seen = new Set(tracks.map((track) => track.id));
  let added = 0;
  for (const track of incoming) {
    if (seen.has(track.id)) continue;
    if (tracks.length >= MAX_CUSTOM_TRACKS) break;
    seen.add(track.id);
    tracks.push(track);
    added += 1;
  }
  return { tracks, added };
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
