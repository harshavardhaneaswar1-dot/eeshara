import { getGaanaLyrics } from './gaana';
import { getGeniusLyrics } from './genius';
import { getJiosaavnLyrics } from './jiosaavn';
import { getLrclibLyrics, type TimedLyricLine } from './lrclib';
import { getLyricsOvh } from './lyrics-ovh';
import type { Track } from './types';

/**
 * One lyrics lookup for the whole app. LRCLib is tried first because it can
 * return words AND timing in a single keyless request; Genius, JioSaavn and
 * Gaana then fill the gaps with plain sheets, with keyless lyrics.ovh as the
 * final fuzzy fallback. A hit from any source is cached in memory, and the
 * screen decides between the synced and plain views.
 *
 * DEMAND-ONLY. The cache below is written only when a user opens the lyrics
 * page or asks the chat for words. There is deliberately no prefetch, no
 * queue-adjacent warm-up and no module-level timer here: reopening a song is
 * fast because the user asked for it before, never because something fetched
 * in the background.
 */

export type { TimedLyricLine } from './lrclib';

export type LyricsSource = 'lrclib' | 'genius' | 'jiosaavn' | 'gaana' | 'lyricsovh';

/** Display names for the lyrics footer and the chat tool result. */
export const LYRICS_SOURCE_LABELS: Record<LyricsSource, string> = {
  lrclib: 'LRCLib',
  genius: 'Genius',
  jiosaavn: 'JioSaavn',
  gaana: 'Gaana',
  lyricsovh: 'lyrics.ovh',
};

export type LyricsPayload = {
  /** One lyric line per row, with stanza breaks preserved. */
  text: string | null;
  /**
   * Timed lines when the source provides them. Null for the plain scrapers.
   * `text` stays populated alongside it so the chat tool and copying keep
   * working without knowing about timing.
   */
  synced: TimedLyricLine[] | null;
  /** Where the words came from — surfaced in the UI footer. */
  source: LyricsSource | 'none';
};

export const EMPTY_LYRICS: LyricsPayload = {
  text: null,
  synced: null,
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
  { source: 'lyricsovh', fetch: getLyricsOvh },
];

/** Bounded so a long session can't grow the cache without limit. */
const MAX_CACHE_ENTRIES = 20;
const cache = new Map<string, { payload: LyricsPayload; bytes: number }>();

function payloadBytes(payload: LyricsPayload): number {
  const lineBytes =
    payload.synced?.reduce((sum, line) => sum + line.text.length + 16, 0) ?? 0;
  return (payload.text?.length ?? 0) + lineBytes;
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

  let found: LyricsPayload = EMPTY_LYRICS;
  let failed = false;
  let answered = false;
  let lastError: unknown = null;

  // Timed source first: one keyless request can supply both the words and
  // their timing. A miss or an outage falls through to the plain providers.
  if (signal?.aborted) return EMPTY_LYRICS;
  try {
    const timed = await getLrclibLyrics(track, signal);
    answered = true;
    if (signal?.aborted) return EMPTY_LYRICS;
    if (timed?.synced) {
      const words =
        timed.plain ??
        timed.synced
          .map((line) => line.text)
          .filter((line) => line.length > 0)
          .join('\n');
      found = { text: words || null, synced: timed.synced, source: 'lrclib' };
    } else if (timed?.plain) {
      found = { text: timed.plain, synced: null, source: 'lrclib' };
    }
  } catch (error) {
    // A timeout or HTTP error from LRCLib says nothing about the other
    // sources, so keep going and remember the failure for the retry state.
    failed = true;
    lastError = error;
  }

  if (!found.text) {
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
          found = { text, synced: null, source: provider.source };
          break;
        }
      } catch (error) {
        // A timeout, dead network, HTTP error or challenge from one source says
        // nothing about whether the song has lyrics, nor about the next source.
        failed = true;
        lastError = error;
      }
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
