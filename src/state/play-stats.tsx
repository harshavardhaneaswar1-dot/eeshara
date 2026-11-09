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
  /** Local-day play counts, YYYY-MM-DD → plays. Kept for the weekly view. */
  days?: Record<string, number>;
};

type PlayStatsMap = Record<string, PlayStat>;

/** One day of the listening window, oldest first. */
export type PlayDay = { date: string; plays: number };

/** Rolling listening window used by chat stats. */
export type PlayWindow = {
  total: number;
  days: PlayDay[];
  top: { track: Track; count: number }[];
};

type PlayStatsContextValue = {
  /** Most-played first (count desc, then most recent), capped at 50. */
  topTracks: Track[];
  /** Most recently played first, capped at 30 — the library tool's history. */
  recentTracks: Track[];
  /** Play count per track id — for per-row captions. */
  counts: Record<string, number>;
  distinctTracks: number;
  totalPlays: number;
  recordPlay: (track: Track) => void;
  clearStats: () => void;
  /** Plays recorded at or after `since`, with one row per local day. */
  playsSince: (since: number) => PlayWindow;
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
          days: bumpDays(existing?.days),
        },
      };
      return Object.keys(next).length > MAX_ENTRIES ? prune(next) : next;
    });
  }, []);

  const clearStats = useCallback(() => {
    setStats({});
  }, []);

  const { topTracks, recentTracks, counts, totalPlays } = useMemo(() => {
    const entries = Object.entries(stats);
    const sorted = entries.sort((a, b) => {
      if (b[1].count !== a[1].count) return b[1].count - a[1].count;
      return b[1].lastPlayedAt - a[1].lastPlayedAt;
    });
    const top = sorted.slice(0, MAX_TOP);
    const recent = [...entries]
      .sort((a, b) => b[1].lastPlayedAt - a[1].lastPlayedAt)
      .slice(0, 30)
      .map(([, stat]) => stat.track);
    const nextCounts: Record<string, number> = {};
    let plays = 0;
    for (const [id, stat] of entries) {
      nextCounts[id] = stat.count;
      plays += stat.count;
    }
    return {
      topTracks: top.map(([, stat]) => stat.track),
      recentTracks: recent,
      counts: nextCounts,
      totalPlays: plays,
    };
  }, [stats]);

  const playsSince = useCallback(
    (since: number): PlayWindow => {
      const start = new Date(since);
      start.setHours(0, 0, 0, 0);
      const startKey = dayKey(start);
      const perDay = new Map<string, number>();
      const perTrack = new Map<string, number>();

      for (const stat of Object.values(stats)) {
        for (const [date, plays] of Object.entries(stat.days ?? {})) {
          if (date < startKey || plays <= 0) continue;
          perDay.set(date, (perDay.get(date) ?? 0) + plays);
          perTrack.set(stat.track.id, (perTrack.get(stat.track.id) ?? 0) + plays);
        }
      }

      const days: PlayDay[] = [];
      const cursor = new Date(start);
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      while (cursor <= today) {
        const key = dayKey(cursor);
        days.push({ date: key, plays: perDay.get(key) ?? 0 });
        cursor.setDate(cursor.getDate() + 1);
      }

      const top = [...perTrack.entries()]
        .map(([id, count]) => {
          const stat = stats[id];
          return stat ? { track: stat.track, count } : null;
        })
        .filter((entry): entry is { track: Track; count: number } => entry !== null)
        .sort((a, b) => b.count - a.count || a.track.title.localeCompare(b.track.title))
        .slice(0, 10);

      let total = 0;
      for (const count of perTrack.values()) total += count;
      return { total, days, top };
    },
    [stats],
  );

  const value: PlayStatsContextValue = {
    topTracks,
    recentTracks,
    counts,
    distinctTracks: Object.keys(stats).length,
    totalPlays,
    recordPlay,
    clearStats,
    playsSince,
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
      days: bumpDays(existing?.days),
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

/** Two weeks of local-day buckets is enough for the rolling weekly view. */
const MAX_DAY_KEYS = 14;

/** Local calendar day, not UTC — plays should roll over at the user's midnight. */
function dayKey(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function bumpDays(days: Record<string, number> | undefined): Record<string, number> {
  const next = { ...(days ?? {}) };
  const key = dayKey(new Date());
  next[key] = (next[key] ?? 0) + 1;
  const keptKeys = Object.keys(next).sort().slice(-MAX_DAY_KEYS);
  return Object.fromEntries(keptKeys.map((entry) => [entry, next[entry] ?? 0]));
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
    isTrack(stat.track) &&
    (stat.days === undefined || isDayMap(stat.days))
  );
}

function isDayMap(value: unknown): value is Record<string, number> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  return Object.entries(value as Record<string, unknown>).every(
    ([date, plays]) =>
      /^\d{4}-\d{2}-\d{2}$/.test(date) &&
      typeof plays === 'number' &&
      Number.isFinite(plays) &&
      plays > 0,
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
