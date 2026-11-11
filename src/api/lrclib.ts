/**
 * LRCLib timed-lyrics client.
 *
 * LRCLib is a free, keyless, community database of synced lyrics. Unlike the
 * plain-text scrapers in this folder it returns LRC timestamps, which is what
 * turns the lyrics screen into a karaoke view. It is tried FIRST by
 * `api/lyrics.ts`: a hit here means words + timing in one request, and a miss
 * costs one search before the scrapers run.
 *
 * DEMAND-ONLY: called when the user opens the lyrics screen or asks the chat
 * for words. No prefetching, no timers.
 */
import { Platform } from 'react-native';

import { normalizeText, SOUNDTRACK_TAG } from '@/utils/track-text';

import type { Track } from './types';

const SEARCH_API = 'https://lrclib.net/api/search';
const TIMEOUT_MS = 8_000;
/** A lyric sheet is never this long; the cap only guards a malformed payload. */
const MAX_SYNCED_LINES = 400;
/** Title-match floor: below this the row is a different song, not a variant. */
const MIN_SCORE = 8;

export type TimedLyricLine = {
  /** Seconds from the start of the track, already offset-corrected. */
  at: number;
  /** Line text; empty for an instrumental gap. */
  text: string;
};

export type LrclibLookup = {
  synced: TimedLyricLine[] | null;
  plain: string | null;
};

type LrclibRow = {
  trackName?: string;
  artistName?: string;
  albumName?: string;
  duration?: number;
  instrumental?: boolean;
  plainLyrics?: string | null;
  syncedLyrics?: string | null;
};

/** One timestamp tag: `[mm:ss]`, `[mm:ss.xx]` or `[mm:ss:xx]`. */
const TIME_TAG = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
const OFFSET_TAG = /\[offset:\s*([+-]?\d+)\s*\]/i;
const WORD_TAG = /<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/g;

/**
 * YouTube uploads decorate real song titles with marketing copy:
 * `Kesariya - Official Video | Brahmastra | Ranbir Kapoor | ...`. Those words
 * are poison for a token search — LRCLib indexes the song, not the film cast —
 * so they are stripped before a query is built and before a hit is scored.
 * Only bracket groups that contain a known marketing word are removed, which
 * leaves genuine variants like `(Lofi Flip)` or `(Live)` in place.
 */
const NOISE_BRACKET =
  /\([^)]*\b(?:official|lyrical?|video|audio|music|full|hd|4k|8k|remaster(?:ed)?|lyrics?|song)\b[^)]*\)|\[[^\]]*\b(?:official|lyrical?|video|audio|music|full|hd|4k|8k|remaster(?:ed)?|lyrics?|song)\b[^\]]*\]/gi;
/** A dash-separated segment that is only marketing, e.g. `- Lyrical Video`. */
const ONLY_NOISE =
  /^(?:(?:the\s+)?official\s+)?(?:(?:music|lyric|lyrical|full|hd|4k|8k)\s+)*(?:video|audio|song|lyrics?|remaster(?:ed)?)(?:\s+(?:video|song|version|lyrics?|hd|4k|8k))*$/i;
const DASH_SEGMENT = /\s+[-–—]\s+/;

/**
 * Cleaned, normalized search/match titles for one name. The full cleaned title
 * comes first; when a dash still splits it, the leading segment is offered as
 * a second, tighter candidate (`Kesariya - Brahmastra` → `Kesariya`).
 */
function titleVariants(value: string): string[] {
  const stripped = value.replace(SOUNDTRACK_TAG, ' ').replace(NOISE_BRACKET, ' ');
  // Everything after the first pipe is a credit roll, not the song name.
  const head = stripped.split('|')[0] ?? '';
  const parts = head.split(DASH_SEGMENT);
  const kept = parts.filter((part, index) => index === 0 || !ONLY_NOISE.test(part.trim()));
  const full = kept.join(' ').replace(/\s+/g, ' ').trim();
  const lead = (kept[0] ?? '').trim();
  const variants = [full];
  if (lead.length >= 3 && lead !== full) variants.push(lead);
  return variants.map(normalizeText).filter(Boolean);
}


function fractionMs(fraction: string | undefined): number {
  if (!fraction) return 0;
  if (fraction.length === 1) return Number(fraction) * 100;
  if (fraction.length === 2) return Number(fraction) * 10;
  return Number(fraction.slice(0, 3));
}

/**
 * Parse an LRC sheet into sorted, de-duplicated timed lines.
 *
 * Handles the shapes lyric databases actually emit: multiple timestamps on one
 * line (repeated choruses), `[offset:±ms]`, `mm:ss.xx` / `mm:ss:xx`
 * fractions, enhanced `<mm:ss.xx>` word tags, and metadata-only rows. Empty
 * lines are kept as instrumental gaps — the screen renders them as a beat
 * instead of silently closing the space.
 */
export function parseLrc(lrc: string): TimedLyricLine[] {
  const offsetMatch = lrc.match(OFFSET_TAG);
  const offsetSeconds = offsetMatch ? Number(offsetMatch[1]) / 1000 : 0;
  const lines: TimedLyricLine[] = [];

  for (const rawLine of lrc.split(/\r?\n/)) {
    if (!rawLine.includes('[')) continue;
    TIME_TAG.lastIndex = 0;
    const stamps: number[] = [];
    let match: RegExpExecArray | null;
    while ((match = TIME_TAG.exec(rawLine)) !== null) {
      const at = Number(match[1]) * 60 + Number(match[2]) + fractionMs(match[3]) / 1000;
      stamps.push(at);
    }
    if (stamps.length === 0) continue;

    // Re-create the regex for replace so the exec loop's lastIndex can't leak.
    const text = rawLine
      .replace(/\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g, '')
      .replace(WORD_TAG, '')
      .trim();

    for (const stamp of stamps) {
      lines.push({ at: Math.max(0, stamp + offsetSeconds), text });
    }
  }

  lines.sort((a, b) => a.at - b.at);

  // Some sheets duplicate the same timestamp (a repeated tag on a chorus).
  // Keep the first text for a timestamp instead of rendering two rows.
  const seen = new Set<number>();
  const unique: TimedLyricLine[] = [];
  for (const line of lines) {
    const key = Math.round(line.at * 1000);
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(line);
    if (unique.length >= MAX_SYNCED_LINES) break;
  }
  return unique;
}

function usableSynced(lrc: string | null | undefined): TimedLyricLine[] | null {
  if (!lrc || !lrc.trim()) return null;
  const lines = parseLrc(lrc);
  // A single timestamp is a poster, not a sing-along. Require at least two
  // timed rows with actual words before taking over the screen.
  if (lines.length < 2 || !lines.some((line) => line.text.length > 0)) return null;
  return lines;
}

function plainText(value: string | null | undefined): string | null {
  const text = value?.trim();
  return text ? text : null;
}

/** First artist credit — LRCLib rows rarely carry a full comma list. */
function primaryArtist(track: Track): string {
  const first = track.artist.split(',')[0]?.trim();
  return first && !/^unknown/i.test(first) ? first : '';
}

function durationBoost(row: LrclibRow, track: Track): number {
  if (!row.duration || !track.duration) return 0;
  const delta = Math.abs(row.duration - track.duration);
  if (delta <= 2) return 4;
  if (delta <= 5) return 2;
  if (delta <= 10) return 1;
  return 0;
}

/**
 * Score a search hit against the playing track. Title relationship is the
 * gate; artist and duration break ties and guard against covers. A synced
 * sheet outranks a plain one at the same match quality.
 */
function scoreRow(row: LrclibRow, track: Track): number {
  const wantedTitles = titleVariants(track.title);
  const rowTitles = titleVariants(row.trackName ?? '');
  if (wantedTitles.length === 0 || rowTitles.length === 0) return -1;

  let titleScore = -1;
  for (const wanted of wantedTitles) {
    for (const found of rowTitles) {
      if (wanted === found) {
        titleScore = Math.max(titleScore, 8);
      } else if (
        (wanted.length >= 4 && found.includes(wanted)) ||
        (found.length >= 4 && wanted.includes(found))
      ) {
        // Partial containment beats no match but must sit below an exact
        // title, otherwise a remix or a film-name suffix could outrank the
        // real sheet. Two- and three-letter titles only match exactly —
        // substring matching on them pulls unrelated songs from a fuzzy
        // search.
        titleScore = Math.max(titleScore, 6);
      }
    }
  }
  if (titleScore < 0) return -1;

  let score = titleScore;
  const artist = normalizeText(primaryArtist(track));
  const rowArtist = normalizeText(row.artistName ?? '');
  if (artist && rowArtist && (rowArtist.includes(artist) || artist.includes(rowArtist))) score += 4;

  score += durationBoost(row, track);
  if (usableSynced(row.syncedLyrics)) score += 3;
  return score;
}

async function fetchSearch(url: string, signal: AbortSignal | undefined): Promise<LrclibRow[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  const forwardAbort = () => controller.abort();
  if (signal?.aborted) controller.abort();
  else signal?.addEventListener('abort', forwardAbort);

  try {
    const headers: Record<string, string> = { accept: 'application/json' };
    // Browsers own the User-Agent header; setting it on web triggers a
    // preflight LRCLib may not answer. Native clients should identify
    // themselves, as the service asks.
    if (Platform.OS !== 'web') headers['User-Agent'] = 'Eeshara/1.0 (music app)';

    const response = await fetch(url, { headers, signal: controller.signal });
    if (response.status === 404) return [];
    if (!response.ok) throw new Error(`LRCLib request failed (HTTP ${response.status})`);
    const data: unknown = await response.json();
    if (!Array.isArray(data)) throw new Error('LRCLib returned an unexpected response.');
    return data.filter((row): row is LrclibRow => Boolean(row) && typeof row === 'object');
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', forwardAbort);
  }
}

/** Stop trying narrower queries after this long, so a miss stays quick. */
const SEARCH_BUDGET_MS = 12_000;

/**
 * Look up timed lyrics for a track. Returns null when LRCLib simply doesn't
 * know the song; network/server failures throw so the lyrics pipeline can tell
 * "no lyrics" apart from "the service is down".
 */
export async function getLrclibLyrics(
  track: Track,
  signal?: AbortSignal,
): Promise<LrclibLookup | null> {
  const artist = primaryArtist(track);
  const titles = titleVariants(track.title);
  if (titles.length === 0) return null;

  // Precision first, recall second. The full cleaned title plus the artist is
  // the narrowest useful query; title-only variants catch uploads whose artist
  // credit is a channel name (T-Series) rather than the singer. Three at most,
  // so a song LRCLib has never heard of costs one round trip, not five.
  const queries: string[] = [];
  const addQuery = (value: string) => {
    const query = value.trim();
    if (query && !queries.includes(query)) queries.push(query);
  };
  for (const title of titles) addQuery([title, artist].filter(Boolean).join(' '));
  // Tightest title alone before the full one: a channel-name artist can poison
  // every combined query, and the single-word title is the best recall shot.
  if (titles.length > 1) addQuery(titles[titles.length - 1]);
  for (const title of titles) addQuery(title);

  const deadline = Date.now() + SEARCH_BUDGET_MS;
  let best: LrclibRow | null = null;
  let bestScore = MIN_SCORE - 1;
  let bestDelta = Number.POSITIVE_INFINITY;

  for (const query of queries.slice(0, 3)) {
    if (signal?.aborted) return null;
    if (Date.now() > deadline) break;

    let rows: LrclibRow[];
    try {
      rows = await fetchSearch(`${SEARCH_API}?q=${encodeURIComponent(query)}`, signal);
    } catch (error) {
      // A hit from an earlier query is still good; only a total failure is
      // worth propagating to the pipeline's error state.
      if (best) break;
      throw error;
    }

    for (const row of rows) {
      const score = scoreRow(row, track);
      if (score < MIN_SCORE) continue;
      const delta = row.duration
        ? Math.abs(row.duration - track.duration)
        : Number.POSITIVE_INFINITY;
      if (score > bestScore || (score === bestScore && delta < bestDelta)) {
        best = row;
        bestScore = score;
        bestDelta = delta;
      }
    }

    // Exact title + artist is as good as a query can get; narrower variants
    // would only return the same rows.
    if (bestScore >= 12) break;
  }

  if (!best) return null;

  const synced = usableSynced(best.syncedLyrics);
  const plain = plainText(best.plainLyrics);
  if (!synced && !plain) return null;
  return { synced, plain };
}
