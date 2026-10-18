import AsyncStorage from '@react-native-async-storage/async-storage';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import type { Track } from '@/api/types';
import { registerReset } from '@/state/reset';

const KEY = '@music/playStats';
/**
 * Each entry keeps a full Track snapshot so the Top 50 can render offline and
 * without a lookup pass. 300 entries is roughly 100-150 KB, which AsyncStorage
 * handles comfortably, and it is far more than the 50 the ranking needs.
 */
const MAX_ENTRIES = 300;
const MAX_TOP = 50;
/** Below this many distinct plays the Top 50 is more noise than signal. */
export const MIN_TRACKS_FOR_TOP = 5;

export type PlayStat = {
  count: number;
  lastPlayedAt: number;
  track: Track;
};

type PlayStatsMap = Record<string, PlayStat>;

type PlayStatsContextValue = {
  /** Most-played first (count desc, then most recent), capped at 50. */
  topTracks: Track[];
  /** Play count per track id — for per-row captions. */
  counts: Record<string, number>;
  distinctTracks: number;
  totalPlays: number;
  recordPlay: (track: Track) => void;
  clearStats: () => void;
};

const PlayStatsContext = createContext<PlayStatsContextValue | null>(null);

export function PlayStatsProvider({ children }: { children: ReactNode }) {
  const [stats, setStats] = useState<PlayStatsMap>({});
  const [loaded, setLoaded] = useState(false);
  // Plays recorded before hydration finishes: the load below would clobber
  // them, so they are buffered here and merged into the loaded map on arrival.
  const pendingRef = useRef<Track[]>([]);
  const loadedRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    loadPlayStats().then((items) => {
      if (cancelled) return;
      const pending = pendingRef.current;
      pendingRef.current = [];
      setStats(pending.length > 0 ? mergePending(items, pending) : items);
      loadedRef.current = true;
      setLoaded(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Persist only after hydration so the first paint never clobbers storage.
  useEffect(() => {
    if (!loaded) return;
    AsyncStorage.setItem(KEY, JSON.stringify(stats)).catch(() => {
      // play-stat persistence is best-effort
    });
  }, [stats, loaded]);

  // "Reset app" wipes `@music/playStats`; without clearing memory the Top 50
  // keeps rendering the old ranking, and the next `recordPlay` would
  // re-persist the pre-reset counts over the wipe.
  useEffect(
    () =>
      registerReset(() => {
        // Drop plays buffered before hydration too, or the pending merge would
        // fold them into the freshly-wiped map.
        pendingRef.current = [];
        setStats({});
      }),
    [],
  );

  const recordPlay = useCallback((track: Track) => {
    // Buffer pre-hydration plays so the load above can merge them instead of
    // wiping them; the state update below keeps the UI responsive meanwhile.
    if (!loadedRef.current) pendingRef.current.push(track);
    setStats((prev) => {
      const existing = prev[track.id];
      const next: PlayStatsMap = {
        ...prev,
        [track.id]: {
          count: (existing?.count ?? 0) + 1,
          lastPlayedAt: Date.now(),
          track,
        },
      };
      return Object.keys(next).length > MAX_ENTRIES ? prune(next) : next;
    });
  }, []);

  const clearStats = useCallback(() => {
    setStats({});
  }, []);

  const { topTracks, counts, totalPlays } = useMemo(() => {
    const entries = Object.entries(stats);
    const sorted = entries.sort((a, b) => {
      if (b[1].count !== a[1].count) return b[1].count - a[1].count;
      return b[1].lastPlayedAt - a[1].lastPlayedAt;
    });
    const top = sorted.slice(0, MAX_TOP);
    const nextCounts: Record<string, number> = {};
    let plays = 0;
    for (const [id, stat] of entries) {
      nextCounts[id] = stat.count;
      plays += stat.count;
    }
    return {
      topTracks: top.map(([, stat]) => stat.track),
      counts: nextCounts,
      totalPlays: plays,
    };
  }, [stats]);

  const value: PlayStatsContextValue = {
    topTracks,
    counts,
    distinctTracks: Object.keys(stats).length,
    totalPlays,
    recordPlay,
    clearStats,
  };
  return <PlayStatsContext.Provider value={value}>{children}</PlayStatsContext.Provider>;
}

export function usePlayStats(): PlayStatsContextValue {
  const context = useContext(PlayStatsContext);
  if (!context) {
    throw new Error('usePlayStats must be used within PlayStatsProvider');
  }
  return context;
}

/** Folds pre-hydration plays into the loaded map, newest last. */
function mergePending(base: PlayStatsMap, pending: Track[]): PlayStatsMap {
  const next: PlayStatsMap = { ...base };
  for (const track of pending) {
    const existing = next[track.id];
    next[track.id] = {
      count: (existing?.count ?? 0) + 1,
      lastPlayedAt: Date.now(),
      track,
    };
  }
  return Object.keys(next).length > MAX_ENTRIES ? prune(next) : next;
}

/** Drops the least-played entries (oldest first on ties) once over the cap. */
function prune(stats: PlayStatsMap): PlayStatsMap {
  const sorted = Object.entries(stats).sort((a, b) => {
    if (b[1].count !== a[1].count) return b[1].count - a[1].count;
    return b[1].lastPlayedAt - a[1].lastPlayedAt;
  });
  const kept = sorted.slice(0, MAX_ENTRIES);
  return Object.fromEntries(kept.map(([id, stat]) => [id, stat]));
}

async function loadPlayStats(): Promise<PlayStatsMap> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const entries = Object.entries(parsed as Record<string, unknown>);
    const next: PlayStatsMap = {};
    for (const [id, value] of entries) {
      if (isPlayStat(value)) next[id] = value;
    }
    return prune(next);
  } catch {
    return {};
  }
}

function isPlayStat(value: unknown): value is PlayStat {
  if (!value || typeof value !== 'object') return false;
  const stat = value as Record<string, unknown>;
  return (
    typeof stat.count === 'number' &&
    stat.count > 0 &&
    typeof stat.lastPlayedAt === 'number' &&
    isTrack(stat.track)
  );
}

function isTrack(value: unknown): value is Track {
  if (!value || typeof value !== 'object') return false;
  const t = value as Record<string, unknown>;
  return (
    typeof t.id === 'string' &&
    typeof t.title === 'string' &&
    typeof t.artist === 'string' &&
    (t.source === 'jiosaavn' || t.source === 'youtube')
  );
}
