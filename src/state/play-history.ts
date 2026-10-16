import AsyncStorage from '@react-native-async-storage/async-storage';

import type { Track } from '@/api/types';

const KEY = '@music/playHistory';
export const MAX_PLAY_HISTORY = 40;

// In-memory serialization chain for the read-modify-write below.
let pending: Promise<unknown> = Promise.resolve();

export async function loadPlayHistory(): Promise<Track[]> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is Track => isTrack(item)).slice(0, MAX_PLAY_HISTORY);
  } catch {
    return [];
  }
}

export async function addPlayHistory(track: Track): Promise<Track[]> {
  // Serialized through an in-memory chain: concurrent taps read-modify-write
  // the same key, so without this the second write clobbers the first.
  const run: Promise<Track[]> = pending.then(() => writePlayHistory(track));
  pending = run.catch(() => []);
  return run;
}

async function writePlayHistory(track: Track): Promise<Track[]> {
  try {
    const existing = await loadPlayHistory();
    const next = [track, ...existing.filter((item) => item.id !== track.id)].slice(
      0,
      MAX_PLAY_HISTORY,
    );
    await AsyncStorage.setItem(KEY, JSON.stringify(next));
    return next;
  } catch {
    return loadPlayHistory();
  }
}

export async function clearPlayHistory(): Promise<void> {
  const run: Promise<void> = pending.then(async () => {
    try {
      await AsyncStorage.removeItem(KEY);
    } catch {
      // ignore — history clear is best-effort
    }
  });
  pending = run.catch(() => {});
  return run;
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
