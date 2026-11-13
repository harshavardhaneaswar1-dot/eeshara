/**
 * AI-native web search and page extraction powered by Tavily's API, with
 * keyless Jina/HTML readers as page-read fallbacks.
 *
 * Tavily supports a multi-key ring: up to 5 keys, auto-rotating across rate
 * limits and monthly quotas so a dead slot never stalls the reply.
 */

import { getKeyRing, saveActiveSlot } from '@/state/api-keys';

export type WebSearchResult = {
  title: string;
  url: string;
  snippet: string;
  engine: string;
};

export type WebSearchOutcome = {
  query: string;
  results: WebSearchResult[];
  engine: string | null;
  directAnswer?: string | null;
  /** Direct image URLs Tavily surfaced with the results, best first. */
  images?: string[];
};

export type WebSearchOptions = {
  /** How many results to return. Defaults to 6. */
  maxResults?: number;
  /** Cancels the in-flight fetches when the user stops the chat. */
  signal?: AbortSignal;
};

export type ReadPageOptions = {
  /** Cancels the in-flight fetches when the user stops the chat. */
  signal?: AbortSignal;
};

export type PageRead = {
  url: string;
  title: string | null;
  text: string;
  via: 'tavily' | 'jina' | 'html';
};

const MAX_PAGE_CHARS = 30_000;
const JINA_READER = 'https://r.jina.ai/';
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36';

// Search results and page text are reused for a few minutes so a retry or a
// follow-up question does not re-fetch the same sites.
const CACHE_TTL_MS = 5 * 60_000;
const CACHE_MAX_ENTRIES = 20;

type CacheEntry<T> = { value: T; expiresAt: number };

function cacheGet<T>(cache: Map<string, CacheEntry<T>>, key: string): T | null {
  const entry = cache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    cache.delete(key);
    return null;
  }
  return entry.value;
}

function cacheSet<T>(cache: Map<string, CacheEntry<T>>, key: string, value: T): void {
  if (cache.size >= CACHE_MAX_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
}

const searchCache = new Map<string, CacheEntry<WebSearchOutcome>>();
const pageCache = new Map<string, CacheEntry<PageRead>>();

function decodeEntities(value: string): string {
  return value
    .replace(/&nbsp;/gi, ' ')
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) =>
      String.fromCharCode(parseInt(hex, 16)),
    )
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCharCode(Number(dec)))
    .replace(/&amp;/gi, '&');
}

function trimPage(text: string): string {
  const clean = text
    .replace(/\r/g, '')
    .replace(/!\[[^\]]*\]\([^)]+\)/g, ' ')
    .replace(/\[\]\([^)]+\)/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (clean.length <= MAX_PAGE_CHARS) return clean;
  return `${clean.slice(0, MAX_PAGE_CHARS).trim()}\n\n[…page truncated]`;
}

// ── Tavily key ring helpers ────────────────────────────────────────────────

async function getTavilyKeySlots(): Promise<{ key: string; slot: number }[]> {
  const ring = await getKeyRing('tavily');
  const slots = ring.keys
    .map((key, index) => ({ key: key?.trim() || '', slot: index + 1 }))
    .filter((entry) => Boolean(entry.key));
  if (slots.length === 0) return [];

  // Start at the active cursor slot and wrap around
  const rotated = [
    ...slots.filter((entry) => entry.slot >= ring.activeSlot),
    ...slots.filter((entry) => entry.slot < ring.activeSlot),
  ];
  const seen = new Set<string>();
  return rotated.filter((entry) => {
    if (seen.has(entry.key)) return false;
    seen.add(entry.key);
    return true;
  });
}

// ── Tavily client ──────────────────────────────────────────────────────────

type TavilySearchResponse = {
  answer?: string;
  query?: string;
  results?: {
    title?: string;
    url?: string;
    content?: string;
    score?: number;
  }[];
  // Tavily returns plain URLs, but older shapes used { url } objects — both accepted.
  images?: unknown[];
};

type TavilyExtractResponse = {
  results?: {
    url?: string;
    raw_content?: string;
  }[];
};

type TavilySearchResult = {
  ok: boolean;
  results?: WebSearchResult[];
  images?: string[];
  directAnswer?: string | null;
  status?: number;
};

/** Largest count of image URLs kept per search; the model only needs a few picks. */
const MAX_SEARCH_IMAGES = 8;

/**
 * Accepts one entry of Tavily's `images` array — a plain URL string or a
 * `{ url }` object — and returns the URL when it looks like a direct image
 * link a chat reply can actually render.
 */
function normalizeTavilyImage(entry: unknown): string | null {
  let candidate: unknown = entry;
  if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) {
    candidate = (candidate as { url?: unknown }).url;
  }
  if (typeof candidate !== 'string') return null;
  const url = candidate.trim();
  if (!/^https:\/\//i.test(url)) return null;
  // Strip query strings only for the extension check; the URL itself stays as-is.
  const path = url.split('?')[0] ?? '';
  if (/\.(png|jpe?g|webp|gif|avif)$/i.test(path) || /\/og?image|\/image\//i.test(url)) {
    return url;
  }
  // Extension-less CDN URLs are still renderable; keep them but only after
  // extensioned ones (callers sort by this later if needed).
  return url;
}

function collectTavilyImages(data: TavilySearchResponse): string[] {
  const entries = Array.isArray(data.images) ? data.images : [];
  const seen = new Set<string>();
  const images: string[] = [];
  for (const entry of entries) {
    const url = normalizeTavilyImage(entry);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    images.push(url);
    if (images.length >= MAX_SEARCH_IMAGES) break;
  }
  return images;
}

async function searchTavily(
  query: string,
  key: string,
  maxResults: number,
  signal?: AbortSignal,
): Promise<TavilySearchResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort, { once: true });
  try {
    const response = await fetch('https://api.tavily.com/search', {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        api_key: key,
        query,
        search_depth: 'basic',
        max_results: maxResults,
        include_answer: true,
        include_raw_content: false,
        include_images: true,
      }),
    });
    if (!response.ok) {
      return { ok: false, status: response.status };
    }
    const data = (await response.json()) as TavilySearchResponse;
    const items = Array.isArray(data?.results) ? data.results : [];
    const results: WebSearchResult[] = [];
    for (const item of items) {
      const url = item.url?.trim() ?? '';
      if (!/^https?:\/\//i.test(url)) continue;
      results.push({
        title: item.title?.trim() || 'Untitled',
        url,
        snippet: (item.content?.trim() ?? '').slice(0, 400),
        engine: 'Tavily',
      });
    }
    return {
      ok: true,
      results,
      images: collectTavilyImages(data),
      directAnswer: typeof data?.answer === 'string' && data.answer.trim() ? data.answer.trim() : null,
    };
  } catch {
    return { ok: false };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}

async function extractTavily(
  url: string,
  key: string,
  signal?: AbortSignal,
): Promise<{ ok: boolean; content?: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort, { once: true });
  try {
    const response = await fetch('https://api.tavily.com/extract', {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        api_key: key,
        urls: [url],
      }),
    });
    if (!response.ok) {
      return { ok: false };
    }
    const data = (await response.json()) as TavilyExtractResponse;
    const rawContent = data?.results?.[0]?.raw_content;
    const content = typeof rawContent === 'string' && rawContent.trim().length > 50
      ? rawContent.trim()
      : undefined;
    return { ok: true, content };
  } catch {
    return { ok: false };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}

// ── Web search entry point ─────────────────────────────────────────────────

/**
 * Searches the web via the Tavily key ring (multi-key rotation across up to
 * 5 slots). Returns an empty outcome when every slot fails or none are set.
 */
export async function searchWeb(
  query: string,
  options: WebSearchOptions = {},
): Promise<WebSearchOutcome> {
  const maxResults = Math.min(10, Math.max(1, Math.round(options.maxResults ?? 6)));
  const trimmed = query.replace(/\s+/g, ' ').trim();
  if (!trimmed) {
    return { query: trimmed, results: [], engine: null, directAnswer: null };
  }

  const cacheKey = `${trimmed}\u0000${maxResults}`;
  const cached = cacheGet(searchCache, cacheKey);
  if (cached) return cached;

  // 1. Try Tavily key ring (multi-key with automatic slot rotation)
  const tavilySlots = await getTavilyKeySlots();
  for (const { key, slot } of tavilySlots) {
    if (options.signal?.aborted) break;
    const outcome = await searchTavily(trimmed, key, maxResults, options.signal);
    if (outcome.ok) {
      saveActiveSlot('tavily', slot).catch(() => undefined);
      if (outcome.results && outcome.results.length > 0) {
        const result: WebSearchOutcome = {
          query: trimmed,
          results: outcome.results.slice(0, maxResults),
          engine: 'Tavily',
          directAnswer: outcome.directAnswer,
          ...(outcome.images && outcome.images.length > 0 ? { images: outcome.images } : {}),
        };
        if (!options.signal?.aborted) cacheSet(searchCache, cacheKey, result);
        return result;
      }
      // Valid query returned 0 results; stop rotating and report no results
      break;
    }
    // Key failed (rate limit / quota / error); loop rotates to next key slot
  }

  return { query: trimmed, results: [], engine: null, directAnswer: null };
}

// ── Page reading entry point ───────────────────────────────────────────────

function htmlToText(html: string): string {
  return decodeEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|section|article|li|h[1-6]|tr)>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
      .replace(/[ \t]+/g, ' ')
      .replace(/ *\n */g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim(),
  );
}

async function fetchRawHtml(url: string, signal?: AbortSignal): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort, { once: true });
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
      },
    });
    if (!response.ok) return null;
    return await response.text();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}

async function fetchJinaReader(url: string, signal?: AbortSignal): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort, { once: true });
  try {
    const response = await fetch(`${JINA_READER}${url}`, {
      signal: controller.signal,
      headers: {
        Accept: 'text/plain',
        'X-Return-Format': 'markdown',
      },
    });
    if (!response.ok) return null;
    const text = await response.text();
    const marker = 'Markdown Content:';
    const index = text.indexOf(marker);
    return (index >= 0 ? text.slice(index + marker.length) : text).trim();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}

/**
 * Reads a web page as clean text using Tavily Extract (with key rotation)
 * or the keyless Jina/HTML reader fallbacks.
 */
export async function readPage(
  rawUrl: string,
  options: ReadPageOptions = {},
): Promise<PageRead | null> {
  const url = rawUrl.trim();
  if (!/^https?:\/\//i.test(url)) return null;

  const cached = cacheGet(pageCache, url);
  if (cached) return cached;

  // 1. Tavily extract API across key ring
  const tavilySlots = await getTavilyKeySlots();
  for (const { key, slot } of tavilySlots) {
    if (options.signal?.aborted) break;
    const outcome = await extractTavily(url, key, options.signal);
    if (outcome.ok && outcome.content) {
      saveActiveSlot('tavily', slot).catch(() => undefined);
      const page: PageRead = {
        url,
        title: null,
        text: trimPage(outcome.content),
        via: 'tavily',
      };
      cacheSet(pageCache, url, page);
      return page;
    }
    if (outcome.ok && !outcome.content) {
      break;
    }
  }

  // 2. Keyless fallback reader for user-provided URLs
  const jinaText = await fetchJinaReader(url, options.signal);
  if (jinaText && jinaText.length > 80) {
    const page: PageRead = {
      url,
      title: null,
      text: trimPage(jinaText),
      via: 'jina',
    };
    cacheSet(pageCache, url, page);
    return page;
  }

  // 3. Raw HTML fallback
  const html = await fetchRawHtml(url, options.signal);
  if (html) {
    const text = trimPage(htmlToText(html));
    if (text.length > 80) {
      const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
      const page: PageRead = {
        url,
        title: titleMatch ? decodeEntities(titleMatch[1].trim()) : null,
        text,
        via: 'html',
      };
      cacheSet(pageCache, url, page);
      return page;
    }
  }

  return null;
}
