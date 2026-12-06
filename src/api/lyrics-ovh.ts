/**
 * lyrics.ovh client — the last plain-text fallback.
 *
 * Keyless HTTPS, no signup: `GET /v1/{artist}/{title}` returns `{ "lyrics": …
 * }` and a 404 when the site has no sheet. There is no metadata, timestamp or
 * source confirmation in the response, so variants are cleaned and capped by
 * `lyrics-fuzzy` before a request is spent. LRCLib, Genius, JioSaavn and Gaana
 * are all tried ahead of this service.
 *
 * DEMAND-ONLY: called by `api/lyrics.ts` only when a lookup has exhausted the
 * earlier providers. No prefetch, no timers outside the request itself.
 */
import { cleanLyricsText, lyricsOvhCandidates } from './lyrics-fuzzy';
import type { Track } from './types';
import { IS_WEB, pageProxyUrl } from './web-proxy';

const API_BASE = 'https://api.lyrics.ovh/v1';
const TIMEOUT_MS = 7_000;
/** Total spend for all variants, so a never-found song stays responsive. */
const BUDGET_MS = 12_000;
const MAX_CANDIDATES = 4;
/** A full song is 1–3k chars; this only guards stub/error pages. */
const MIN_LYRICS_CHARS = 80;
const MIN_LYRICS_LINES = 2;

/** 404 is a clean miss; other statuses throw so an outage isn't cached. */
async function fetchLyrics(
  artist: string,
  title: string,
  signal?: AbortSignal,
): Promise<string | null> {
  const url = `${API_BASE}/${encodeURIComponent(artist)}/${encodeURIComponent(title)}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  const forwardAbort = () => controller.abort();
  if (signal?.aborted) controller.abort();
  else signal?.addEventListener('abort', forwardAbort);

  try {
    const response = await fetch(IS_WEB ? pageProxyUrl(url) : url, {
      headers: { Accept: 'application/json, text/plain, */*' },
      signal: controller.signal,
    });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`lyrics.ovh request failed (HTTP ${response.status})`);

    const data: unknown = await response.json();
    const raw = (data as { lyrics?: unknown } | null)?.lyrics;
    if (typeof raw !== 'string') return null;

    const text = cleanLyricsText(raw);
    if (text.length < MIN_LYRICS_CHARS) return null;
    const lines = text.split('\n').filter(Boolean);
    if (lines.length < MIN_LYRICS_LINES && text.length < MIN_LYRICS_CHARS * 2) return null;
    return text;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', forwardAbort);
  }
}

/**
 * Full, unsynced lyrics for one track, or null when lyrics.ovh has no sheet.
 * A failed request throws instead of masquerading as a miss, matching the
 * contract of the other providers in the pipeline.
 */
export async function getLyricsOvh(track: Track, signal?: AbortSignal): Promise<string | null> {
  if (signal?.aborted) return null;

  const candidates = lyricsOvhCandidates(track).slice(0, MAX_CANDIDATES);
  if (candidates.length === 0) return null;

  const deadline = Date.now() + BUDGET_MS;
  let lastError: unknown = null;

  for (const candidate of candidates) {
    if (signal?.aborted) return null;
    if (Date.now() >= deadline) break;

    try {
      const text = await fetchLyrics(candidate.artist, candidate.title, signal);
      if (signal?.aborted) return null;
      if (text) return text;
    } catch (error) {
      if (signal?.aborted) return null;
      // One server/timeout failure is an outage, not proof the song has no
      // words. Stop spending variants and let the caller offer a retry.
      lastError = error;
      break;
    }
  }

  if (lastError) throw lastError;
  return null;
}
