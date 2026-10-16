import type { Track } from '@/api/types';
import { searchYouTube } from '@/api/youtube';

/**
 * YouTube-seeded queue suggestions.
 *
 * When a standalone song starts playing (Home song cards, not playlist rows),
 * its `title + artist` goes to YouTube search once and the hits merge into the
 * queue behind it. Playback never waits — the search runs fire-and-forget and
 * the queue grows when it lands.
 *
 * Keyed by `title|artist` (lowercased, trimmed) rather than track id so a
 * JioSaavn row and its YouTube twin share one entry.
 */

const TTL_MS = 10 * 60_000;
const CAP = 20;
const LIMIT = 20;

type Entry = { tracks: Track[]; expiresAt: number };

const cache = new Map<string, Entry>();

export function suggestionKeyFor(track: Track): string {
  return `${track.title.trim().toLowerCase()}|${track.artist.trim().toLowerCase()}`;
}

/** JS-cache inventory for the cache inspector screen. */
export function suggestionsCacheStats(): { entries: number; bytes: number } {
  let bytes = 0;
  for (const entry of cache.values()) {
    bytes += entry.tracks.length * 800;
  }
  return { entries: cache.size, bytes };
}

export function clearSuggestionsCache(): void {
  cache.clear();
}

function prune(): void {
  if (cache.size < CAP) return;
  const keys = [...cache.keys()];
  for (let i = 0; i <= keys.length - CAP; i += 1) {
    cache.delete(keys[i]);
  }
}

export async function fetchTrackSuggestions(track: Track): Promise<Track[]> {
  const key = suggestionKeyFor(track);
  const hit = cache.get(key);
  if (hit && hit.expiresAt > Date.now()) return hit.tracks;

  const query = `${track.title} ${track.artist}`.trim();
  const tracks = await searchYouTube(query, LIMIT);
  // Drop the seed itself when YouTube echoes it back.
  const filtered = tracks.filter((t) => t.id !== track.id);
  prune();
  cache.set(key, { tracks: filtered, expiresAt: Date.now() + TTL_MS });
  return filtered;
}
