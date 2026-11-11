import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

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

/**
 * Storage v2 wraps the old bare stats map in an envelope so the bounded play
 * log can travel with it. v1 payloads are still accepted (see parsePersisted).
 */
const STORAGE_VERSION = 2;

/**
 * Range views only need timestamps, not another copy of the metadata. 3000
 * rows is ~120 KB of JSON and covers months of normal listening; plays older
 * than a year are dropped even when there is room left.
 */
const MAX_EVENTS = 3000;
const EVENT_RETENTION_MS = 365 * 24 * 60 * 60 * 1000;

/** The stats screen renders ten rows; aggregation still sees every track. */
const MAX_RANGE_TOP = 10;

export type PlayStat = {
  count: number;
  lastPlayedAt: number;
  track: Track;
  /** Local-day play counts, YYYY-MM-DD → plays. Kept for the weekly view. */
  days?: Record<string, number>;
};

export type PlayStatsMap = Record<string, PlayStat>;

/**
 * One timestamped play. Track metadata lives in the stats map, so an event is
 * two small fields instead of another full Track snapshot.
 */
export type PlayEvent = {
  trackId: string;
  /** Epoch milliseconds. */
  at: number;
};

/** One day of the listening window, oldest first. */
export type PlayDay = { date: string; plays: number };

/** Rolling listening window used by chat stats. */
export type PlayWindow = {
  total: number;
  days: PlayDay[];
  top: { track: Track; count: number }[];
};

export type StatsRange = 'week' | 'month' | 'all';

export type RangeTrackStat = { track: Track; count: number };

export type RangeArtistStat = { artist: string; plays: number; tracks: number };

/** Range-aware slice returned by `usePlayStatsRange`. */
export type PlayStatsRange = {
  range: StatsRange;
  /** Most-played first in the window, capped for the stats screen. */
  topTracks: RangeTrackStat[];
  /** Most-played first in the window, capped for the stats screen. */
  topArtists: RangeArtistStat[];
  /** Play count per track id, only tracks played in this window. */
  counts: Record<string, number>;
  totalPlays: number;
  distinctTracks: number;
  distinctArtists: number;
  /** Play-weighted duration for the tracks played in this window. */
  listenedSeconds: number;
  /** Start of the window (epoch ms), or null for all-time. */
  since: number | null;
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
  /**
   * Raw entries for `usePlayStatsRange`. Prefer the derived fields above for
   * display; these are exposed so range selectors can read track snapshots.
   */
  statsById: PlayStatsMap;
  /** Raw bounded play log for `usePlayStatsRange`. */
  events: readonly PlayEvent[];
};

type PlayStatsState = {
  stats: PlayStatsMap;
  events: PlayEvent[];
};

type PersistedPlayStats = {
  version: number;
  stats: PlayStatsMap;
  events: PlayEvent[];
};

type PendingPlay = { track: Track; at: number };

const PlayStatsContext = createContext<PlayStatsContextValue | null>(null);

export function PlayStatsProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<PlayStatsState>({ stats: {}, events: [] });
  const [loaded, setLoaded] = useState(false);
  // Plays recorded before hydration finishes: the load below would clobber
  // them, so they are buffered here and merged into the loaded state on arrival.
  const pendingRef = useRef<PendingPlay[]>([]);
  const loadedRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    loadPlayStats().then((items) => {
      if (cancelled) return;
      const pending = pendingRef.current;
      pendingRef.current = [];
      setState(mergePending(items, pending));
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
    const payload: PersistedPlayStats = {
      version: STORAGE_VERSION,
      stats: state.stats,
      events: state.events,
    };
    AsyncStorage.setItem(KEY, JSON.stringify(payload)).catch(() => {
      // play-stat persistence is best-effort
    });
  }, [state, loaded]);

  // "Reset app" wipes `@music/playStats`; without clearing memory the Top 50
  // keeps rendering the old ranking, and the next `recordPlay` would
  // re-persist the pre-reset counts over the wipe.
  useEffect(
    () =>
      registerReset(() => {
        // Drop plays buffered before hydration too, or the pending merge would
        // fold them into the freshly-wiped map.
        pendingRef.current = [];
        setState({ stats: {}, events: [] });
      }),
    [],
  );

  const recordPlay = useCallback((track: Track) => {
    // One timestamp per play, shared by the aggregate and the event log so the
    // two can never disagree about which day the play belongs to.
    const at = Date.now();
    // Buffer pre-hydration plays so the load above can merge them instead of
    // wiping them; the state update below keeps the UI responsive meanwhile.
    if (!loadedRef.current) pendingRef.current.push({ track, at });
    setState((prev) => applyPlay(prev, track, at));
  }, []);

  const clearStats = useCallback(() => {
    setState({ stats: {}, events: [] });
  }, []);

  const { topTracks, recentTracks, counts, totalPlays } = useMemo(() => {
    const entries = Object.entries(state.stats);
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
  }, [state.stats]);

  const playsSince = useCallback(
    (since: number): PlayWindow => {
      const start = new Date(since);
      start.setHours(0, 0, 0, 0);
      const startKey = dayKey(start);
      const perDay = new Map<string, number>();
      const perTrack = new Map<string, number>();

      for (const stat of Object.values(state.stats)) {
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
          const stat = state.stats[id];
          return stat ? { track: stat.track, count } : null;
        })
        .filter((entry): entry is { track: Track; count: number } => entry !== null)
        .sort((a, b) => b.count - a.count || a.track.title.localeCompare(b.track.title))
        .slice(0, 10);

      let total = 0;
      for (const count of perTrack.values()) total += count;
      return { total, days, top };
    },
    [state.stats],
  );

  const value: PlayStatsContextValue = {
    topTracks,
    recentTracks,
    counts,
    distinctTracks: Object.keys(state.stats).length,
    totalPlays,
    recordPlay,
    clearStats,
    playsSince,
    statsById: state.stats,
    events: state.events,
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

/**
 * Range-aware stats for the stats screen.
 *
 * `week` and `month` are calendar-day windows ending today (last 7 / last 30
 * local days), so the answer only changes when the date changes. The day clock
 * below is timer-driven — never `Date.now()` in render — and bails out of
 * re-rendering when the minute tick stays inside the same day.
 */
export function usePlayStatsRange(range: StatsRange): PlayStatsRange {
  const { statsById, events } = usePlayStats();
  const dayStart = useLocalDayClock();
  return useMemo(
    () => deriveRangeStats(statsById, events, range, dayStart),
    [statsById, events, range, dayStart],
  );
}

/** Local midnight, refreshed once a day; 0 until the first timer tick. */
function useLocalDayClock(): number {
  const [dayStart, setDayStart] = useState(0);

  useEffect(() => {
    const tick = () => {
      const now = new Date();
      now.setHours(0, 0, 0, 0);
      const next = now.getTime();
      // Same day → same value → React bails out, so this is a no-op render.
      setDayStart((current) => (current === next ? current : next));
    };
    const timeout = setTimeout(tick, 0);
    const interval = setInterval(tick, 60_000);
    return () => {
      clearTimeout(timeout);
      clearInterval(interval);
    };
  }, []);

  return dayStart;
}

const RANGE_DAYS = { week: 7, month: 30 } as const;

function deriveRangeStats(
  stats: PlayStatsMap,
  events: readonly PlayEvent[],
  range: StatsRange,
  dayStart: number,
): PlayStatsRange {
  if (range === 'all') return allTimeRange(stats);
  // The clock has not ticked yet. Reporting an empty window for one frame is
  // safer than treating every event as in-range.
  if (dayStart <= 0) return emptyRange(range, null);

  const since = rangeStart(dayStart, range);
  const perTrack = new Map<string, { count: number; lastAt: number }>();

  for (const event of events) {
    if (event.at < since) continue;
    const stat = stats[event.trackId];
    if (!stat) continue; // pruned tracks drop their events too
    const bucket = perTrack.get(event.trackId) ?? { count: 0, lastAt: 0 };
    bucket.count += 1;
    if (event.at > bucket.lastAt) bucket.lastAt = event.at;
    perTrack.set(event.trackId, bucket);
  }

  const rows: { track: Track; count: number; lastAt: number }[] = [];
  for (const [trackId, bucket] of perTrack) {
    const stat = stats[trackId];
    if (stat) rows.push({ track: stat.track, count: bucket.count, lastAt: bucket.lastAt });
  }
  rows.sort(
    (a, b) =>
      b.count - a.count ||
      b.lastAt - a.lastAt ||
      a.track.title.localeCompare(b.track.title),
  );

  const counts: Record<string, number> = {};
  const artists = new Map<string, ArtistBucket>();
  let totalPlays = 0;
  let listenedSeconds = 0;
  for (const row of rows) {
    counts[row.track.id] = row.count;
    totalPlays += row.count;
    listenedSeconds += (row.track.duration || 0) * row.count;
    addArtistPlays(artists, row.track, row.count);
  }

  return {
    range,
    topTracks: rows
      .slice(0, MAX_RANGE_TOP)
      .map(({ track, count }) => ({ track, count })),
    topArtists: rankArtists(artists),
    counts,
    totalPlays,
    distinctTracks: rows.length,
    distinctArtists: artists.size,
    listenedSeconds,
    since,
  };
}

function allTimeRange(stats: PlayStatsMap): PlayStatsRange {
  const entries = Object.entries(stats);
  entries.sort((a, b) => {
    if (b[1].count !== a[1].count) return b[1].count - a[1].count;
    return b[1].lastPlayedAt - a[1].lastPlayedAt;
  });

  const counts: Record<string, number> = {};
  const artists = new Map<string, ArtistBucket>();
  let totalPlays = 0;
  let listenedSeconds = 0;
  for (const [id, stat] of entries) {
    counts[id] = stat.count;
    totalPlays += stat.count;
    listenedSeconds += (stat.track.duration || 0) * stat.count;
    addArtistPlays(artists, stat.track, stat.count);
  }

  return {
    range: 'all',
    topTracks: entries
      .slice(0, MAX_RANGE_TOP)
      .map(([, stat]) => ({ track: stat.track, count: stat.count })),
    topArtists: rankArtists(artists),
    counts,
    totalPlays,
    distinctTracks: entries.length,
    distinctArtists: artists.size,
    listenedSeconds,
    since: null,
  };
}

function emptyRange(range: StatsRange, since: number | null): PlayStatsRange {
  return {
    range,
    topTracks: [],
    topArtists: [],
    counts: {},
    totalPlays: 0,
    distinctTracks: 0,
    distinctArtists: 0,
    listenedSeconds: 0,
    since,
  };
}

type ArtistBucket = { plays: number; tracks: Set<string> };

function addArtistPlays(
  byArtist: Map<string, ArtistBucket>,
  track: Track,
  plays: number,
): void {
  const bucket = byArtist.get(track.artist) ?? { plays: 0, tracks: new Set<string>() };
  bucket.plays += plays;
  bucket.tracks.add(track.id);
  byArtist.set(track.artist, bucket);
}

function rankArtists(byArtist: Map<string, ArtistBucket>): RangeArtistStat[] {
  return [...byArtist.entries()]
    .map(([artist, bucket]) => ({
      artist,
      plays: bucket.plays,
      tracks: bucket.tracks.size,
    }))
    .sort((a, b) => b.plays - a.plays || a.artist.localeCompare(b.artist))
    .slice(0, MAX_RANGE_TOP);
}

function rangeStart(dayStart: number, range: Exclude<StatsRange, 'all'>): number {
  const date = new Date(dayStart);
  date.setDate(date.getDate() - (RANGE_DAYS[range] - 1));
  return date.getTime();
}

/** Records one play in both the aggregate and the bounded event log. */
function applyPlay(state: PlayStatsState, track: Track, at: number): PlayStatsState {
  const existing = state.stats[track.id];
  const withPlay: PlayStatsMap = {
    ...state.stats,
    [track.id]: {
      count: (existing?.count ?? 0) + 1,
      lastPlayedAt: at,
      track,
      days: bumpDays(existing?.days, at),
    },
  };
  const stats = Object.keys(withPlay).length > MAX_ENTRIES ? prune(withPlay) : withPlay;
  const events = pruneEvents(
    [...state.events, { trackId: track.id, at }],
    stats,
    at,
  );
  return { stats, events };
}

/** Folds pre-hydration plays into the loaded state, preserving their times. */
function mergePending(base: PlayStatsState, pending: PendingPlay[]): PlayStatsState {
  let next = base;
  for (const play of pending) next = applyPlay(next, play.track, play.at);
  return next;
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

function bumpDays(
  days: Record<string, number> | undefined,
  at: number,
): Record<string, number> {
  const next = { ...(days ?? {}) };
  const key = dayKey(new Date(at));
  next[key] = (next[key] ?? 0) + 1;
  const keptKeys = Object.keys(next).sort().slice(-MAX_DAY_KEYS);
  return Object.fromEntries(keptKeys.map((entry) => [entry, next[entry] ?? 0]));
}

async function loadPlayStats(): Promise<PlayStatsState> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    if (!raw) return { stats: {}, events: [] };
    return parsePersisted(JSON.parse(raw));
  } catch {
    return { stats: {}, events: [] };
  }
}

/**
 * Accepts both storage shapes:
 *   v1 — the bare `{ [trackId]: PlayStat }` map shipped before range stats.
 *   v2 — `{ version: 2, stats, events }`.
 *
 * A v1 payload has no timestamps for plays older than its 14-day day buckets,
 * so those plays only appear under "All". The day buckets that do exist are
 * turned into noon-local events, which keeps the weekly view populated for
 * existing users instead of starting from zero.
 */
function parsePersisted(value: unknown): PlayStatsState {
  if (!isRecord(value)) return { stats: {}, events: [] };

  if (typeof value.version === 'number') {
    const stats = parseStats(value.stats);
    return { stats, events: parseEvents(value.events, stats) };
  }

  const stats = parseStats(value);
  return { stats, events: migrateEventsFromDays(stats) };
}

function parseStats(value: unknown): PlayStatsMap {
  if (!isRecord(value)) return {};
  const next: PlayStatsMap = {};
  for (const [id, entry] of Object.entries(value)) {
    if (isPlayStat(entry)) next[id] = entry;
  }
  return Object.keys(next).length > MAX_ENTRIES ? prune(next) : next;
}

function parseEvents(value: unknown, stats: PlayStatsMap): PlayEvent[] {
  if (!Array.isArray(value)) return [];
  const cutoff = Date.now() - EVENT_RETENTION_MS;
  const next: PlayEvent[] = [];
  for (const entry of value) {
    if (!isPlayEvent(entry)) continue;
    if (entry.at < cutoff) continue;
    if (!stats[entry.trackId]) continue;
    next.push(entry);
  }
  next.sort((a, b) => a.at - b.at);
  return next.length > MAX_EVENTS ? next.slice(next.length - MAX_EVENTS) : next;
}

function migrateEventsFromDays(stats: PlayStatsMap): PlayEvent[] {
  const cutoff = Date.now() - EVENT_RETENTION_MS;
  const buckets: { trackId: string; at: number; plays: number }[] = [];

  for (const [trackId, stat] of Object.entries(stats)) {
    for (const [date, plays] of Object.entries(stat.days ?? {})) {
      if (plays <= 0) continue;
      const at = dayTimestamp(date);
      if (at === null || at < cutoff) continue;
      buckets.push({ trackId, at, plays });
    }
  }

  // Newest days first so the cap spends itself on the plays that still matter
  // to week/month, then reverse back into chronological order.
  buckets.sort((a, b) => b.at - a.at);
  const events: PlayEvent[] = [];
  for (const bucket of buckets) {
    const room = MAX_EVENTS - events.length;
    if (room <= 0) break;
    const take = Math.min(bucket.plays, room);
    for (let i = 0; i < take; i += 1) {
      events.push({ trackId: bucket.trackId, at: bucket.at });
    }
  }
  return events.reverse();
}

/** Local noon avoids DST edges while staying inside the day's bucket. */
function dayTimestamp(date: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) return null;
  const at = new Date(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]),
    12,
    0,
    0,
    0,
  ).getTime();
  return Number.isFinite(at) ? at : null;
}

function pruneEvents(
  events: PlayEvent[],
  stats: PlayStatsMap,
  now: number,
): PlayEvent[] {
  const cutoff = now - EVENT_RETENTION_MS;
  const kept: PlayEvent[] = [];
  for (const event of events) {
    if (event.at < cutoff) continue;
    if (!stats[event.trackId]) continue;
    kept.push(event);
  }
  return kept.length > MAX_EVENTS ? kept.slice(kept.length - MAX_EVENTS) : kept;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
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

function isPlayEvent(value: unknown): value is PlayEvent {
  if (!isRecord(value)) return false;
  return (
    typeof value.trackId === 'string' &&
    typeof value.at === 'number' &&
    Number.isFinite(value.at) &&
    value.at > 0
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
