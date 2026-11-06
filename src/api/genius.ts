/**
 * Genius lyrics client.
 *
 * Genius has no public lyrics endpoint — the official API returns metadata
 * only — so the words are read from the server-rendered song page. Search runs
 * against the same endpoint the website uses: title + artist first, then title
 * alone, because Genius often credits the composer rather than the singer.
 *
 * DEMAND-ONLY: `api/lyrics.ts` calls this only when the user opens the lyrics
 * screen or asks the chat for words. Nothing here prefetches or runs on a timer.
 */
import { Platform } from 'react-native';

import type { Track } from './types';
import { IS_WEB, pageProxyUrl } from './web-proxy';

const SEARCH_API = 'https://genius.com/api/search/song';
const TIMEOUT_MS = 10_000;
const MIN_LYRICS_CHARS = 80;
const EXCLUDE_MARKER = 'data-exclude-from-selection="true"';
// Android's runtime UA (OkHttp) is answered with a 401 by Genius's search API,
// while a mobile Chrome UA is served normally. iOS/CFNetwork and the web proxy
// need no override.
const ANDROID_USER_AGENT =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

type GeniusArtist = { name?: string };

type GeniusHit = {
  title?: string;
  url?: string;
  instrumental?: boolean;
  primary_artist?: GeniusArtist;
  artist_names?: string;
  primary_artists?: GeniusArtist[];
  featured_artists?: GeniusArtist[];
  release_date_for_display?: string;
  stats?: { pageviews?: number };
};

type GeniusSearchResponse = {
  response?: {
    sections?: { hits?: { result?: GeniusHit }[] }[];
  };
};

class HttpError extends Error {
  constructor(readonly status: number) {
    super(`Genius request failed (HTTP ${status})`);
  }
}

/** Web has no CORS for genius.com, so page reads go through the dev proxy. */
function proxied(url: string): string {
  return IS_WEB ? pageProxyUrl(url) : url;
}

/**
 * Runs one request and its body read under a single deadline, so a stalled
 * page download or a navigation away also aborts the bytes, not just the
 * headers.
 */
async function fetchWithin<T>(
  url: string,
  accept: string,
  signal: AbortSignal | undefined,
  read: (response: Response) => Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  const forwardAbort = () => controller.abort();
  if (signal?.aborted) controller.abort();
  else signal?.addEventListener('abort', forwardAbort);
  try {
    const headers: Record<string, string> = { accept };
    // See ANDROID_USER_AGENT: only Android's stock client needs the override.
    if (Platform.OS === 'android') headers['User-Agent'] = ANDROID_USER_AGENT;
    const response = await fetch(proxied(url), {
      headers,
      signal: controller.signal,
    });
    if (!response.ok) throw new HttpError(response.status);
    return await read(response);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', forwardAbort);
  }
}

async function search(query: string, signal?: AbortSignal): Promise<GeniusHit[]> {
  const body = await fetchWithin(
    `${SEARCH_API}?q=${encodeURIComponent(query)}`,
    'application/json',
    signal,
    (response) => response.json() as Promise<GeniusSearchResponse>,
  );
  if (!body.response?.sections) {
    throw new Error('Genius search returned an unexpected response.');
  }
  return body.response.sections.flatMap((section) =>
    (section.hits ?? [])
      .map((hit) => hit.result)
      .filter((hit): hit is GeniusHit => Boolean(hit)),
  );
}

function isBlockedPage(html: string): boolean {
  if (html.includes('data-lyrics-container')) return false;
  return /request for access|just a moment|challenge-platform|cf_chl|captcha|access denied/i.test(
    html,
  );
}

async function fetchSongPage(url: string, signal?: AbortSignal): Promise<string> {
  const html = await fetchWithin(url, 'text/html', signal, (response) => response.text());
  if (isBlockedPage(html)) throw new Error('Genius blocked the lyrics request.');
  return html;
}

/** Finds the `</div>` that closes the element opened just before `start`. */
function findMatchingDivEnd(html: string, start: number): number {
  let depth = 1;
  const tags = /<div\b|<\/div>/g;
  tags.lastIndex = start;
  let match: RegExpExecArray | null;
  while ((match = tags.exec(html))) {
    if (match[0] === '</div>') depth -= 1;
    else depth += 1;
    if (depth === 0) return match.index;
  }
  return -1;
}

/** Removes contributor headers and in-read ads before the text is flattened. */
function removeExcludedBlocks(html: string): string {
  let out = html;
  let index = 0;
  while ((index = out.indexOf(EXCLUDE_MARKER, index)) !== -1) {
    const start = out.lastIndexOf('<div', index);
    if (start === -1 || out.slice(start, start + 4).toLowerCase() !== '<div') break;
    const openEnd = out.indexOf('>', index);
    if (openEnd === -1) break;
    const end = findMatchingDivEnd(out, openEnd + 1);
    if (end === -1) break;
    out = out.slice(0, start) + out.slice(end + 6);
    index = start;
  }
  return out;
}

function decodeEntities(value: string): string {
  return value
    .replace(/&#x[0-9a-f]+;/gi, (entity) =>
      String.fromCodePoint(parseInt(entity.slice(3, -1), 16)),
    )
    .replace(/&#\d+;/g, (entity) => String.fromCodePoint(parseInt(entity.slice(2, -1), 10)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ');
}

function htmlToText(value: string): string {
  return decodeEntities(value.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ''))
    .replace(/\u200b/g, '')
    .replace(/[ \t]+\n/g, '\n');
}

/** Reads every lyrics container in document order and drops section labels. */
function extractLyrics(html: string): string | null {
  const marker = 'data-lyrics-container="true"';
  const parts: string[] = [];
  let index = 0;
  while ((index = html.indexOf(marker, index)) !== -1) {
    const openEnd = html.indexOf('>', index);
    if (openEnd === -1) break;
    const end = findMatchingDivEnd(html, openEnd + 1);
    if (end === -1) break;
    parts.push(removeExcludedBlocks(html.slice(openEnd + 1, end)));
    index = end + 6;
  }
  if (parts.length === 0) return null;

  const text = parts
    .map(htmlToText)
    .join('\n\n')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => !/^\[[^\]]*\]$/.test(line))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return text.length >= MIN_LYRICS_CHARS ? text : null;
}

/** Lower-cased, punctuation-free text that keeps Indic scripts intact. */
function normalize(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/&/g, ' and ')
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
    .replace(/[^a-z0-9\u00c0-\u024f\u0900-\u0dff]+/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Strips qualifiers that make catalog titles miss on Genius. */
function searchTitle(title: string): string {
  return (
    title
      .replace(/\s*[\(\[]\s*(?:from|feat\b\.?|ft\b\.?|with\b)[^\)\]]*[\)\]]/gi, ' ')
      .replace(
        /\s*[\(\[]\s*(?:remix|live|cover|version|edit|mix|acoustic|instrumental|karaoke)\b[^\)\]]*[\)\]]/gi,
        ' ',
      )
      .replace(
        /\s+-\s+(?:from|remix|live|cover|version|edit|mix|acoustic|instrumental|karaoke)\b.*$/i,
        ' ',
      )
      .replace(/\s+/g, ' ')
      .trim() || title.trim()
  );
}

function artistNames(artist: string): string[] {
  return artist
    .split(/\s*[,&]\s*|\s+(?:feat\.?|ft\.?|with)\s+/i)
    .map((name) => normalize(name))
    .filter(Boolean);
}

function isUsable(hit: GeniusHit): boolean {
  if (!hit.url || !/-lyrics(?:\?|$)/.test(hit.url)) return false;
  if (hit.instrumental === true) return false;
  return !/romaniz|translation|transliteration/i.test(
    `${hit.title ?? ''} ${hit.primary_artist?.name ?? ''} ${hit.artist_names ?? ''}`,
  );
}

/** Edit distance capped at two, for credits with a typo (Siplingunj). */
function closeEnough(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 2) return false;
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= b.length; j += 1) {
      current[j] = Math.min(
        previous[j] + 1,
        current[j - 1] + 1,
        previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    previous = current;
  }
  return previous[b.length] <= 2;
}

/**
 * Artist credit is a boost, not a requirement: JioSaavn credits composers and
 * lyricists, while YouTube rows carry the channel name. The primary artist
 * scores highest, any credited name next, then a near-match for catalog typos.
 */
function artistScore(hit: GeniusHit, artist: string): number {
  const wanted = artistNames(artist);
  if (wanted.length === 0) return 0;

  const primary = normalize(hit.primary_artist?.name ?? '');
  if (primary && wanted.includes(primary)) return 4;

  const candidates = [
    hit.artist_names ?? '',
    ...(hit.primary_artists ?? []).map((entry) => entry.name ?? ''),
    ...(hit.featured_artists ?? []).map((entry) => entry.name ?? ''),
  ]
    .flatMap((value) => value.split(/\s*(?:,|&|\(Ft\.|feat\.?|ft\.?|with)\s*/i))
    .map((name) => normalize(name))
    .filter(Boolean);

  if (wanted.some((name) => candidates.includes(name))) return 3;
  if (wanted.some((name) => candidates.some((candidate) => closeEnough(name, candidate)))) {
    return 2;
  }
  return 0;
}

function scoreHit(hit: GeniusHit, title: string, artist: string): number {
  const hitTitle = normalize(hit.title ?? '');
  const wantedTitle = normalize(title);
  let score = 0;
  if (wantedTitle) {
    if (hitTitle === wantedTitle) score += 4;
    else if (hitTitle.includes(wantedTitle) || wantedTitle.includes(hitTitle)) score += 2;
  }
  return score + artistScore(hit, artist);
}

/** Prefers an original over an "(Encore)" / "(Remix)" when scores tie. */
function versionPenalty(hit: GeniusHit): number {
  return /\b(?:encore|remix|live|cover|karaoke|instrumental)\b/i.test(hit.title ?? '') ? 1 : 0;
}

function releaseRank(hit: GeniusHit): number {
  return hit.release_date_for_display ? 1 : 0;
}

function pageviews(hit: GeniusHit): number {
  return hit.stats?.pageviews ?? 0;
}

function pickBest(hits: GeniusHit[], title: string, artist: string): GeniusHit | null {
  const ranked = hits
    .filter(isUsable)
    .map((hit) => ({ hit, score: scoreHit(hit, title, artist) }))
    .filter(({ score }) => score >= 4)
    // Popularity and a release date break same-title ties (e.g. Kabira) before
    // the version penalty, so a well-known original beats an unrelated cover.
    .sort(
      (a, b) =>
        b.score - a.score ||
        pageviews(b.hit) - pageviews(a.hit) ||
        releaseRank(b.hit) - releaseRank(a.hit) ||
        versionPenalty(a.hit) - versionPenalty(b.hit),
    );
  return ranked[0]?.hit ?? null;
}

/**
 * Full, unsynced lyrics for one track, or null when Genius has no page for it.
 * Network, timeout, HTTP and challenge failures throw so the caller can avoid
 * caching an outage as a permanent miss.
 */
export async function getGeniusLyrics(track: Track, signal?: AbortSignal): Promise<string | null> {
  const title = searchTitle(track.title);
  const queries = [...new Set([`${title} ${track.artist}`.trim(), title])].filter(Boolean);
  const visited = new Set<string>();

  for (const query of queries) {
    if (signal?.aborted) return null;
    const hit = pickBest(await search(query, signal), title, track.artist);
    if (!hit?.url || visited.has(hit.url)) continue;
    visited.add(hit.url);

    let html: string;
    try {
      html = await fetchSongPage(hit.url, signal);
    } catch (error) {
      // A stale search result is a miss, not an outage.
      if (error instanceof HttpError && error.status === 404) continue;
      throw error;
    }

    const text = extractLyrics(html);
    if (text) return text;
  }

  return null;
}
