import { getTrackLyrics } from './jiosaavn';
import { getLrcLibLyrics } from './lrclib';
import type { Track } from './types';

/**
 * One lyrics lookup for the whole app: LRCLIB first (it carries synced lines
 * and covers YouTube tracks too), JioSaavn's own lyrics as the fallback
 * (LRCLIB is thin on Bollywood, so most Hindi tracks land here, unsynced).
 *
 * DEMAND-ONLY. The cache below is written by exactly one caller path — the
 * lyrics page's mount effect, which only runs because a user opened it. There
 * is deliberately no prefetch, no queue-adjacent warm-up and no module-level
 * timer here: reopening a song is fast because the user asked for it before,
 * never because something fetched in the background.
 */

export type LyricsPayload = {
  /** Line-per-line text, preferred for display. */
  text: string | null;
  /** Raw LRC when the source had timings; null when unsynced. */
  synced: string | null;
  instrumental: boolean;
  /** Where the words came from — surfaced in the UI footer. */
  source: 'lrclib' | 'jiosaavn' | 'none';
};

export const EMPTY_LYRICS: LyricsPayload = {
  text: null,
  synced: null,
  instrumental: false,
  source: 'none',
};

/** Bounded so a long session can't grow the cache without limit. */
const MAX_CACHE_ENTRIES = 20;
const cache = new Map<string, { payload: LyricsPayload; bytes: number }>();

function payloadBytes(payload: LyricsPayload): number {
  return (payload.text?.length ?? 0) + (payload.synced?.length ?? 0);
}

function cacheKey(track: Track): string {
  // YouTube rows already carry the `yt:` prefix on their id (see youtube.ts),
  // so prefixing again would key them as `yt:yt:<videoId>`.
  return track.source === 'youtube' ? track.id : `jio:${track.id}`;
}

/** LRC timestamps stripped down to readable words, one line per lyric line. */
function stripLrc(lrc: string): string {
  return lrc
    .split('\n')
    .map((line) => line.replace(/\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\]/g, '').trim())
    .filter((line) => line.length > 0)
    .join('\n');
}

/** Metadata-only lookups match badly on titles carrying "(Remix)", "- Live" etc. */
function baseTitle(title: string): string {
  return title
    .replace(/\s*[\(\[][^\)\]]*(remix|live|cover|version|edit|mix|acoustic)[^\)\]]*[\)\]]/gi, '')
    .replace(/\s+-\s+(remix|live|cover|version|edit|mix|acoustic).*$/i, '')
    .trim();
}

export async function getLyrics(track: Track, signal?: AbortSignal): Promise<LyricsPayload> {
  const key = cacheKey(track);
  const hit = cache.get(key);
  if (hit) {
    // Re-seen moves to the back so the bound evicts true least-recently-used.
    cache.delete(key);
    cache.set(key, hit);
    return hit.payload;
  }

  let payload: LyricsPayload = EMPTY_LYRICS;

  // Stripping qualifiers can empty the title entirely ("(Acoustic)" alone);
  // LRCLIB misses on an empty title, so fall back to the raw title.
  const title = baseTitle(track.title) || track.title.trim();
  let lrclib: Awaited<ReturnType<typeof getLrcLibLyrics>>;
  try {
    lrclib = await getLrcLibLyrics(
      {
        title,
        artist: track.artist,
        album: track.album,
        duration: track.duration,
      },
      signal,
    );
  } catch {
    // Nothing reaching here is a miss: lrclib.ts throws on its own timeout and
    // on any non-404 status, and rethrows those rather than reporting "no
    // lyrics". A caller abort returns null instead of throwing and is caught by
    // the signal checks below. Either way the answer is unknown, so return
    // without caching — recording EMPTY_LYRICS here would turn a 503 into a
    // permanent miss for the rest of the session.
    return EMPTY_LYRICS;
  }
  if (signal?.aborted) return EMPTY_LYRICS;

  if (lrclib?.syncedLyrics) {
    payload = {
      text: stripLrc(lrclib.syncedLyrics),
      synced: lrclib.syncedLyrics,
      instrumental: lrclib.instrumental,
      source: 'lrclib',
    };
  } else if (lrclib?.plainLyrics) {
    payload = {
      text: lrclib.plainLyrics,
      synced: null,
      instrumental: lrclib.instrumental,
      source: 'lrclib',
    };
  } else if (track.source === 'jiosaavn' && !signal?.aborted) {
    const text = await getTrackLyrics(track);
    if (signal?.aborted) return EMPTY_LYRICS;
    payload = text ? { text, synced: null, instrumental: false, source: 'jiosaavn' } : EMPTY_LYRICS;
  }

  // Aborted lookups are never cached — a navigation-away isn't a miss.
  if (signal?.aborted) return EMPTY_LYRICS;
  // A miss is cached too — reopening a lyric-less track shouldn't re-ask.
  if (cache.size >= MAX_CACHE_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, { payload, bytes: payloadBytes(payload) });
  return payload;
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
