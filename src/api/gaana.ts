/**
 * Gaana lyrics client.
 *
 * Gaana has no public lyrics API and renders both its search results and its
 * lyrics pages client-side, but it ships the state for each page in a
 * `<script id="preloaded-state">` JSON blob. The lookup reads that blob:
 * search for the track to resolve its `seo` slug, then fetch
 * `/lyrics/<seo>` and read `lyrics.songLyrics.lyrics_html`.
 *
 * DEMAND-ONLY: `api/lyrics.ts` calls this only when the user opens the lyrics
 * screen or asks the chat for words. Nothing here prefetches or runs on a timer.
 */
import { decodeEntities, normalizeText } from '@/utils/track-text';

import type { Track } from './types';
import { IS_WEB, pageProxyUrl } from './web-proxy';

const SEARCH_BASE = 'https://gaana.com/search/';
const LYRICS_BASE = 'https://gaana.com/lyrics/';
const TIMEOUT_MS = 12_000;
const MIN_LYRICS_CHARS = 80;
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

/** One row of `search.searchAll.data.gr[].gd[]` — only `Track` rows matter. */
type GaanaRow = {
  ty?: string;
  ti?: string;
  sti?: string;
  seo?: string;
  scoreF?: number;
};

type PreloadedState = {
  search?: {
    searchAll?: {
      data?: {
        gr?: { gd?: GaanaRow[] }[];
      };
    };
  };
  lyrics?: {
    songLyrics?: {
      flag?: boolean | string;
      lyrics_html?: string;
      track_title?: string;
    };
  };
};

class HttpError extends Error {
  constructor(readonly status: number) {
    super(`Gaana request failed (HTTP ${status})`);
  }
}

/** Web has no CORS for gaana.com, so page reads go through the dev proxy. */
function proxied(url: string): string {
  return IS_WEB ? pageProxyUrl(url) : url;
}

/**
 * Runs one request and its body read under a single deadline, so a stalled
 * page download or a navigation away also aborts the bytes, not just the
 * headers.
 */
async function fetchPage(url: string, signal?: AbortSignal): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  const forwardAbort = () => controller.abort();
  if (signal?.aborted) controller.abort();
  else signal?.addEventListener('abort', forwardAbort);
  try {
    const headers: Record<string, string> = { Accept: 'text/html,*/*' };
    // The dev proxy sets its own headers; native requests need Gaana's.
    if (!IS_WEB) {
      headers.Referer = 'https://gaana.com/';
      headers['User-Agent'] = USER_AGENT;
    }
    const response = await fetch(proxied(url), { headers, signal: controller.signal });
    if (!response.ok) throw new HttpError(response.status);
    return await response.text();
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', forwardAbort);
  }
}

function readPreloadedState(html: string): PreloadedState | null {
  const match = /<script[^>]*\bid=["']preloaded-state["'][^>]*>([\s\S]*?)<\/script>/i.exec(html);
  if (!match) return null;
  try {
    return JSON.parse(match[1]) as PreloadedState;
  } catch {
    return null;
  }
}

/** Flattens the faceted search response into its track rows. */
function trackRows(state: PreloadedState | null): GaanaRow[] {
  const groups = state?.search?.searchAll?.data?.gr ?? [];
  return groups.flatMap((group) => (group.gd ?? []).filter((row) => row.ty === 'Track'));
}

/** Splits `Mithoon,Arijit Singh` into individually comparable names. */
function artistNames(value: string): string[] {
  return decodeEntities(value)
    .split(/\s*(?:[,;/|]|\bfeat\.?\b|\bft\.?\b|\band\b)\s*/i)
    .map((name) => normalizeText(name))
    .filter(Boolean);
}

function scoreRow(row: GaanaRow, title: string, artist: string): number {
  const rowTitle = normalizeText(row.ti ?? '');
  if (!rowTitle) return 0;
  const wantedTitle = normalizeText(title);
  let score = 0;
  if (wantedTitle) {
    if (rowTitle === wantedTitle) score += 4;
    else if (rowTitle.includes(wantedTitle) || wantedTitle.includes(rowTitle)) score += 2;
  }
  const wantedArtists = artistNames(artist);
  const rowArtists = new Set(artistNames(row.sti ?? ''));
  if (wantedArtists.some((name) => rowArtists.has(name))) score += 3;
  return score;
}

/** Prefers an original over a teaser or a remix when the scores tie. */
function versionPenalty(row: GaanaRow): number {
  return /\b(?:teaser|remix|live|cover|karaoke|instrumental|lofi|slowed|reverb|dance mix)\b/i.test(
    row.ti ?? '',
  )
    ? 1
    : 0;
}

function rankedRows(rows: GaanaRow[], title: string, artist: string): GaanaRow[] {
  return rows
    .filter((row) => Boolean(row.seo))
    .map((row) => ({ row, score: scoreRow(row, title, artist) }))
    .filter(({ score }) => score >= 4)
    // Popularity (`scoreF`) breaks same-title ties before the version penalty,
    // so a well-known original beats an unrelated cover with the same title.
    .sort(
      (a, b) =>
        b.score - a.score ||
        (b.row.scoreF ?? 0) - (a.row.scoreF ?? 0) ||
        versionPenalty(a.row) - versionPenalty(b.row),
    )
    .map(({ row }) => row);
}

/**
 * Flattens the lyrics markup to one line per lyric line. Gaana wraps lines in
 * `<p>` or `<br>` but never encodes stanza breaks, so blank lines are dropped
 * rather than turned into false stanza gaps.
 */
function lyricsHtmlToText(html: string): string {
  return decodeEntities(
    html
      .replace(/\r\n?/g, '\n')
      .replace(/<\s*br\s*\/?>/gi, '\n')
      .replace(/<\s*\/\s*(?:p|div)\s*>/gi, '\n')
      .replace(/<\s*(?:p|div)\b[^>]*>/gi, '\n')
      .replace(/<[^>]+>/g, ''),
  )
    .split('\n')
    .map((line) => line.replace(/[ \t\u00a0]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}

/**
 * Full, unsynced lyrics for one track, or null when Gaana has no lyrics page
 * for it. Network, timeout and HTTP failures throw so the caller can avoid
 * caching an outage as a permanent miss.
 */
export async function getGaanaLyrics(track: Track, signal?: AbortSignal): Promise<string | null> {
  const query = [track.title, track.artist].map((part) => part.trim()).filter(Boolean).join(' ');
  if (!query) return null;

  let searchHtml: string;
  try {
    searchHtml = await fetchPage(`${SEARCH_BASE}${encodeURIComponent(query)}`, signal);
  } catch (error) {
    // A rejected search is a miss; an outage is not.
    if (error instanceof HttpError && error.status === 404) return null;
    throw error;
  }
  if (signal?.aborted) return null;

  const state = readPreloadedState(searchHtml);
  if (!state) throw new Error('Gaana returned an unexpected search page.');

  // A remix or teaser often has no sheet of its own while the original it is
  // derived from does, so the next-best match is tried before giving up.
  const candidates = rankedRows(trackRows(state), track.title, track.artist).slice(0, 3);
  const visited = new Set<string>();

  for (const row of candidates) {
    if (!row.seo || visited.has(row.seo)) continue;
    visited.add(row.seo);
    if (signal?.aborted) return null;

    let lyricsHtml: string;
    try {
      lyricsHtml = await fetchPage(`${LYRICS_BASE}${encodeURIComponent(row.seo)}`, signal);
    } catch (error) {
      // Gaana serves a 404 for a track it has no lyric sheet for.
      if (error instanceof HttpError && error.status === 404) continue;
      throw error;
    }

    const lyricsState = readPreloadedState(lyricsHtml);
    if (!lyricsState) throw new Error('Gaana returned an unexpected lyrics page.');
    const lyrics = lyricsState.lyrics?.songLyrics;
    if (!lyrics?.lyrics_html) continue;
    const text = lyricsHtmlToText(lyrics.lyrics_html);
    if (text.length >= MIN_LYRICS_CHARS) return text;
  }

  return null;
}
