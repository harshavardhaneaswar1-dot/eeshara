import AsyncStorage from '@react-native-async-storage/async-storage';

import type { Track } from '@/api/types';
import type { RepeatMode } from '@/state/player';

/**
 * Resumable playback session.
 *
 * Three keys, on purpose:
 *   - the queue can be thousands of rows and only changes on queue edits;
 *   - the cursor (index + shuffle/repeat) is tiny and changes on every skip;
 *   - the position changes every few seconds.
 *
 * Keeping them apart means skipping a track in a 2,000-row playlist writes a
 * few dozen bytes instead of re-serializing the whole order.
 *
 * The keys are consumed once on launch — the provider reads them, restores
 * the session, then removes all three. Writes resume only once the user
 * actually plays/seeks/edits the queue (or the app backgrounds), so the next
 * launch resumes from the new state instead of replaying a stale one.
 */
const QUEUE_KEY = '@music/playerQueue-v1';
const SESSION_KEY = '@music/playerSession-v1';
const POSITION_KEY = '@music/playerPosition-v1';

const SESSION_VERSION = 1;

export type PlayerQueue = {
  version: number;
  savedAt: number;
  order: Track[];
};

export type PlayerSession = {
  version: number;
  savedAt: number;
  index: number;
  /** The current row's id, so a lagging queue write can still be resolved. */
  trackId: string;
  shuffle: boolean;
  repeat: RepeatMode;
};

export type PlayerPosition = {
  savedAt: number;
  trackId: string;
  position: number;
  /** Decoded media length, so a restored queue can show it before loading. */
  duration: number;
};

/** Structural check for a row that survived JSON (no runtime classes here). */
function isTrack(value: unknown): value is Track {
  if (!value || typeof value !== 'object') return false;
  const track = value as Record<string, unknown>;
  if (typeof track.id !== 'string' || track.id.length === 0) return false;
  if (typeof track.title !== 'string' || track.title.length === 0) return false;
  if (typeof track.artist !== 'string') return false;
  if (typeof track.album !== 'string') return false;
  if (typeof track.artwork !== 'string') return false;
  if (typeof track.duration !== 'number' || !Number.isFinite(track.duration)) return false;
  if (track.source === 'jiosaavn') return typeof track.encryptedMediaUrl === 'string';
  if (track.source === 'youtube') return typeof track.videoId === 'string';
  return false;
}

function savedAt(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

export async function savePlayerQueue(queue: PlayerQueue): Promise<void> {
  await AsyncStorage.setItem(QUEUE_KEY, JSON.stringify(queue));
}

export async function loadPlayerQueue(): Promise<PlayerQueue | null> {
  try {
    const raw = await AsyncStorage.getItem(QUEUE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const data = parsed as Partial<PlayerQueue>;
    if (data.version !== SESSION_VERSION) return null;
    if (!Array.isArray(data.order) || data.order.length === 0) return null;
    if (!data.order.every(isTrack)) return null;
    return {
      version: SESSION_VERSION,
      savedAt: savedAt(data.savedAt),
      order: data.order,
    };
  } catch {
    return null;
  }
}

export async function savePlayerSession(session: PlayerSession): Promise<void> {
  await AsyncStorage.setItem(SESSION_KEY, JSON.stringify(session));
}

export async function loadPlayerSession(): Promise<PlayerSession | null> {
  try {
    const raw = await AsyncStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const data = parsed as Partial<PlayerSession>;
    if (data.version !== SESSION_VERSION) return null;
    if (typeof data.index !== 'number' || !Number.isFinite(data.index)) return null;
    if (typeof data.trackId !== 'string' || data.trackId.length === 0) return null;
    return {
      version: SESSION_VERSION,
      savedAt: savedAt(data.savedAt),
      index: Math.max(Math.trunc(data.index), 0),
      trackId: data.trackId,
      shuffle: data.shuffle === true,
      repeat: data.repeat === 'all' || data.repeat === 'one' ? data.repeat : 'off',
    };
  } catch {
    return null;
  }
}

export async function savePlayerPosition(position: PlayerPosition): Promise<void> {
  await AsyncStorage.setItem(POSITION_KEY, JSON.stringify(position));
}

export async function loadPlayerPosition(): Promise<PlayerPosition | null> {
  try {
    const raw = await AsyncStorage.getItem(POSITION_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const data = parsed as Partial<PlayerPosition>;
    if (typeof data.trackId !== 'string' || data.trackId.length === 0) return null;
    if (typeof data.position !== 'number' || !Number.isFinite(data.position)) return null;
    if (data.position < 0) return null;
    return {
      savedAt: savedAt(data.savedAt),
      trackId: data.trackId,
      position: data.position,
      // Older records have no duration; 0 means "unknown until playback".
      duration:
        typeof data.duration === 'number' && Number.isFinite(data.duration) && data.duration > 0
          ? data.duration
          : 0,
    };
  } catch {
    return null;
  }
}

/** Removes all three keys. Used after a restore, on stop, and by Reset App. */
export async function clearPlayerSession(): Promise<void> {
  try {
    await AsyncStorage.multiRemove([QUEUE_KEY, SESSION_KEY, POSITION_KEY]);
  } catch {
    // best-effort — a failed cleanup must never block playback
  }
}
