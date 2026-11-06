import { getGaanaLyrics } from './gaana';
import { getGeniusLyrics } from './genius';
import { getJiosaavnLyrics } from './jiosaavn';
import type { Track } from './types';

/**
 * One lyrics lookup for the whole app. Genius is tried first because it has
 * the deepest catalogue; JioSaavn and Gaana fill the regional gaps Genius
 * misses. None of the sources return timings — the lyrics screen is a plain
 * reader, not a karaoke view.
 *
 * DEMAND-ONLY. The cache below is written only when a user opens the lyrics
 * page or asks the chat for words. There is deliberately no prefetch, no
 * queue-adjacent warm-up and no module-level timer here: reopening a song is
 * fast because the user asked for it before, never because something fetched
 * in the background.
 */

export type LyricsSource = 'genius' | 'jiosaavn' | 'gaana';

/** Display names for the lyrics footer and the chat tool result. */
export const LYRICS_SOURCE_LABELS: Record<LyricsSource, string> = {
  genius: 'Genius',
  jiosaavn: 'JioSaavn',
  gaana: 'Gaana',
};

export type LyricsPayload = {
  /** One lyric line per row, with stanza breaks preserved. */
  text: string | null;
  /** Where the words came from — surfaced in the UI footer. */
  source: LyricsSource | 'none';
};

export const EMPTY_LYRICS: LyricsPayload = {
  text: null,
  source: 'none',
};

type LyricsProvider = {
  source: LyricsSource;
  fetch: (track: Track, signal?: AbortSignal) => Promise<string | null>;
};

/** First non-empty sheet wins; a provider that throws does not stop the rest. */
const PROVIDERS: LyricsProvider[] = [
  { source: 'genius', fetch: getGeniusLyrics },
  { source: 'jiosaavn', fetch: getJiosaavnLyrics },
  { source: 'gaana', fetch: getGaanaLyrics },
];

/** Bounded so a long session can't grow the cache without limit. */
const MAX_CACHE_ENTRIES = 20;
const cache = new Map<string, { payload: LyricsPayload; bytes: number }>();

function payloadBytes(payload: LyricsPayload): number {
  return payload.text?.length ?? 0;
}

function cacheKey(track: Track): string {
  return `${track.source}:${track.id}`;
}

function store(key: string, payload: LyricsPayload): void {
  // A hit moves to the back so the bound evicts true least-recently-used.
  cache.delete(key);
  cache.set(key, { payload, bytes: payloadBytes(payload) });
  while (cache.size > MAX_CACHE_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

export async function getLyrics(track: Track, signal?: AbortSignal): Promise<LyricsPayload> {
  const key = cacheKey(track);
  const hit = cache.get(key);
  if (hit) {
    store(key, hit.payload);
    return hit.payload;
  }

  let found = EMPTY_LYRICS;
  let failed = false;
  let answered = false;
  let lastError: unknown = null;

  for (const provider of PROVIDERS) {
    // JioSaavn's sheet lives on its own song page, so it only applies to
    // tracks that came from its catalogue; skipping keeps a "not applicable"
    // answer from hiding a real Genius/Gaana outage.
    if (provider.source === 'jiosaavn' && track.source !== 'jiosaavn') continue;
    if (signal?.aborted) return EMPTY_LYRICS;
    try {
      const text = await provider.fetch(track, signal);
      answered = true;
      if (signal?.aborted) return EMPTY_LYRICS;
      if (text) {
        found = { text, source: provider.source };
        break;
      }
    } catch (error) {
      // A timeout, dead network, HTTP error or challenge from one source says
      // nothing about whether the song has lyrics, nor about the next source.
      failed = true;
      lastError = error;
    }
  }

  // Aborted lookups are never cached — a navigation-away isn't a miss.
  if (signal?.aborted) return EMPTY_LYRICS;
  if (!found.text) {
    // Every source failed (network, timeout, block) — let the caller show its
    // retry state instead of claiming the song has no words.
    if (!answered && lastError) throw lastError;
    // No sheet found but a source was down: unknown, not a miss, so a later
    // retry can still fill the gap. A success is always safe to cache.
    if (failed) return EMPTY_LYRICS;
  }

  // A clean miss is cached too — reopening a lyric-less track shouldn't re-ask.
  store(key, found);
  return found;
}

/** JS-cache inventory for the cache inspector screen. */
export function lyricsCacheStats(): { entries: number; bytes: number } {
  let bytes = 0;
  for (const entry of cache.values()) bytes += entry.bytes;
  return { entries: cache.size, bytes };
}

export function clearLyricsCache(): void {
  cache.clear();
}
