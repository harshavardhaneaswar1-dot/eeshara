/**
 * Query suggestions from YouTube Music's `music/get_search_suggestions`
 * endpoint — the same source that powers music.youtube.com's search box.
 * Artist/song-aware, keyless with the app's existing InnerTube key.
 *
 * Strictly cosmetic: every failure — offline, timeout, CORS on web — resolves
 * to `[]`, so a dead suggest host can never surface an error screen or touch
 * the search itself.
 */

import { getYouTubeMusicSuggestions } from './youtube';

/** The endpoint's practical maximum — capped to match the old chip row. */
const MAX_SUGGESTIONS = 10;

/** Prefix -> suggestions for it. Capped so fast typing can't grow it forever. */
const cache = new Map<string, string[]>();
const CACHE_LIMIT = 30;

function remember(key: string, items: string[]): void {
  if (cache.size >= CACHE_LIMIT) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, items);
}

/** JS-cache inventory for the cache inspector screen. */
export function suggestCacheStats(): { entries: number; bytes: number } {
  let bytes = 0;
  for (const items of cache.values()) {
    for (const item of items) bytes += item.length;
  }
  return { entries: cache.size, bytes };
}

export function clearSuggestCache(): void {
  cache.clear();
}

/**
 * Resolves to at most 10 suggestions for `query`, or `[]`. Cached per prefix so
 * backspace-and-retype costs nothing; only successful responses are cached,
 * a failed attempt just tries again next time.
 */
export async function fetchSuggestions(query: string): Promise<string[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];

  const key = trimmed.toLowerCase();
  const cached = cache.get(key);
  if (cached) return cached;

  try {
    const items = (await getYouTubeMusicSuggestions(trimmed)).slice(0, MAX_SUGGESTIONS);
    // Only successful responses are cached — a 200 that carried no suggestions
    // is a miss, not an answer, so the next keystroke tries again.
    if (items.length > 0) remember(key, items);
    return items;
  } catch {
    return [];
  }
}
