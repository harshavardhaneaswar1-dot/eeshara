/**
 * Free web search for the chat tool — ported from the holiday project's
 * WebSearchTool (no API keys, HTML scraping, per-engine rate limits).
 *
 * Engines are raced in parallel and the first one with results wins, so a
 * blocked or slow engine never stalls the reply. Startpage/Qwant are kept in
 * the list but disabled: Startpage now serves an anti-bot proof-of-work
 * challenge and Qwant renders its results with JavaScript, so neither can be
 * scraped from plain fetch.
 */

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

type RateLimit = {
  maxTokens: number;
  tokens: number;
  lastRefill: number;
  refillInterval: number;
};

type Engine = {
  name: string;
  buildUrl: (query: string) => string;
  timeout: number;
  priority: number;
  enabled: boolean;
  rateLimit: RateLimit;
  parse: (html: string) => WebSearchResult[] | null;
};

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36';

const MAX_SNIPPET_CHARS = 300;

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

function rateLimit(maxTokens: number, perMinute: number): RateLimit {
  return {
    maxTokens,
    tokens: maxTokens,
    lastRefill: Date.now(),
    refillInterval: 60_000 / perMinute,
  };
}

// ── HTML helpers ───────────────────────────────────────────────────────────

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

function stripHtml(value: string): string {
  return decodeEntities(
    value
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim(),
  );
}

function matchAll(regex: RegExp, text: string): RegExpExecArray[] {
  const matches: RegExpExecArray[] = [];
  regex.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    matches.push(match);
    if (match.index === regex.lastIndex) {
      regex.lastIndex += 1; // never loop on zero-length matches
    }
  }
  return matches;
}

function attr(tag: string, name: string): string | null {
  const match = new RegExp(`${name}\\s*=\\s*["']([^"']*)["']`, 'i').exec(tag);
  return match ? match[1] : null;
}

function cleanUrl(raw: string): string | null {
  let url = decodeEntities(raw.trim());
  if (!url) return null;

  // DuckDuckGo wraps results in //duckduckgo.com/l/?uddg=<encoded target>
  if (url.includes('uddg=')) {
    const match = /[?&]uddg=([^&]+)/.exec(url);
    if (!match) return null;
    try {
      url = decodeURIComponent(match[1]);
    } catch {
      return null;
    }
  }

  if (url.startsWith('//')) url = `https:${url}`;
  if (!/^https?:\/\//i.test(url)) return null;
  if (/duckduckgo\.com\/l\//i.test(url)) return null;
  // DuckDuckGo occasionally appends a Unicode replacement character to a
  // href; it is never valid in a URL and makes the page read 404.
  url = url.replace(/[\uFFFD]+/g, '').replace(/%EF%BF%BD/gi, '');
  return url || null;
}

function finalize(
  engineName: string,
  rows: { title: string; url: string; snippet: string }[],
): WebSearchResult[] | null {
  const results: WebSearchResult[] = [];
  const seen = new Set<string>();

  for (const row of rows) {
    const url = cleanUrl(row.url);
    const title = stripHtml(row.title);
    if (!url || !title || seen.has(url)) continue;
    seen.add(url);
    results.push({
      title,
      url,
      snippet: stripHtml(row.snippet).slice(0, MAX_SNIPPET_CHARS),
      engine: engineName,
    });
  }

  return results.length > 0 ? results : null;
}

// ── Parsers ────────────────────────────────────────────────────────────────

/** lite.duckduckgo.com — rows of result-link anchors + result-snippet cells. */
function parseDuckDuckGoLite(html: string): WebSearchResult[] | null {
  const anchors = matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi, html).filter((match) =>
    /result-link/i.test(match[1]),
  );
  if (anchors.length === 0) return null;

  const snippets = matchAll(
    /<td[^>]*class=["'][^"']*result-snippet[^"']*["'][^>]*>([\s\S]*?)<\/td>/gi,
    html,
  );

  return finalize(
    'DuckDuckGo',
    anchors.map((match, index) => ({
      title: match[2],
      url: attr(match[1], 'href') ?? '',
      snippet: snippets[index]?.[1] ?? '',
    })),
  );
}

/** html.duckduckgo.com — same results, result__a / result__snippet classes. */
function parseDuckDuckGoHtml(html: string): WebSearchResult[] | null {
  const anchors = matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi, html);
  const links = anchors.filter((match) => /result__a/i.test(match[1]));
  if (links.length === 0) return null;

  const snippets = anchors.filter((match) => /result__snippet/i.test(match[1]));

  return finalize(
    'DuckDuckGo',
    links.map((match, index) => ({
      title: match[2],
      url: attr(match[1], 'href') ?? '',
      snippet: snippets[index]?.[2] ?? '',
    })),
  );
}

/** bing.com — b_algo blocks with an h2 anchor and a paragraph snippet. */
function parseBing(html: string): WebSearchResult[] | null {
  const blocks = matchAll(/<li class="b_algo"[\s\S]*?<\/li>/gi, html);
  if (blocks.length === 0) return null;

  const rows: { title: string; url: string; snippet: string }[] = [];
  for (const block of blocks) {
    const heading = /<h2[^>]*>([\s\S]*?)<\/h2>/i.exec(block[0]);
    if (!heading) continue;
    const anchor = /<a\b([^>]*)>([\s\S]*?)<\/a>/i.exec(heading[1]);
    if (!anchor) continue;
    const href = attr(anchor[1], 'href');
    if (!href) continue;
    const paragraph = /<p[^>]*>([\s\S]*?)<\/p>/i.exec(block[0]);
    rows.push({
      title: anchor[2],
      url: href,
      snippet: paragraph?.[1] ?? '',
    });
  }

  return finalize('Bing', rows);
}

/** search.yahoo.com — h3 anchors, snippets from the result paragraph. */
function parseYahoo(html: string): WebSearchResult[] | null {
  const blocks = matchAll(/<div class="dd algo[\s\S]*?<\/div>\s*<\/div>/gi, html);
  const scope = blocks.length > 0 ? blocks.map((block) => block[0]) : [html];

  const rows: { title: string; url: string; snippet: string }[] = [];
  for (const chunk of scope) {
    const anchor = /<h3[^>]*>[\s\S]*?<a\b([^>]*)>([\s\S]*?)<\/a>[\s\S]*?<\/h3>/i.exec(chunk);
    if (!anchor) continue;
    const href = attr(anchor[1], 'href');
    if (!href) continue;
    const paragraph = /<p[^>]*>([\s\S]*?)<\/p>/i.exec(chunk);
    rows.push({
      title: anchor[2],
      url: href,
      snippet: paragraph?.[1] ?? '',
    });
  }

  return finalize('Yahoo', rows);
}

// ── Engines ────────────────────────────────────────────────────────────────

const ENGINES: Engine[] = [
  {
    name: 'DuckDuckGo Lite',
    buildUrl: (query) => `https://lite.duckduckgo.com/lite/?q=${encodeURIComponent(query)}`,
    timeout: 8000,
    priority: 1,
    enabled: true,
    rateLimit: rateLimit(10, 20),
    parse: parseDuckDuckGoLite,
  },
  {
    name: 'DuckDuckGo HTML',
    buildUrl: (query) => `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`,
    timeout: 8000,
    priority: 2,
    enabled: true,
    rateLimit: rateLimit(10, 20),
    parse: parseDuckDuckGoHtml,
  },
  {
    name: 'Yahoo',
    buildUrl: (query) => `https://search.yahoo.com/search?p=${encodeURIComponent(query)}`,
    timeout: 10_000,
    priority: 3,
    enabled: true,
    rateLimit: rateLimit(10, 40),
    parse: parseYahoo,
  },
  {
    name: 'Bing',
    buildUrl: (query) => `https://www.bing.com/search?q=${encodeURIComponent(query)}`,
    timeout: 10_000,
    priority: 4,
    // Bing increasingly serves ad pages/bot walls to scraped requests; keep it
    // as a last resort only.
    enabled: false,
    rateLimit: rateLimit(10, 30),
    parse: parseBing,
  },
  {
    name: 'Startpage',
    buildUrl: (query) => `https://www.startpage.com/do/dsearch?query=${encodeURIComponent(query)}`,
    timeout: 10_000,
    priority: 5,
    // Disabled: now behind an Anubis proof-of-work challenge.
    enabled: false,
    rateLimit: rateLimit(10, 30),
    parse: () => null,
  },
  {
    name: 'Qwant',
    buildUrl: (query) => `https://www.qwant.com/?q=${encodeURIComponent(query)}`,
    timeout: 10_000,
    priority: 6,
    // Disabled: results are rendered client-side (no results in raw HTML).
    enabled: false,
    rateLimit: rateLimit(10, 30),
    parse: () => null,
  },
];

// ── Rate limiting + fetching ───────────────────────────────────────────────

function refill(engine: Engine): void {
  const now = Date.now();
  const elapsed = now - engine.rateLimit.lastRefill;
  const gained = Math.floor(elapsed / engine.rateLimit.refillInterval);
  if (gained > 0) {
    engine.rateLimit.tokens = Math.min(
      engine.rateLimit.maxTokens,
      engine.rateLimit.tokens + gained,
    );
    engine.rateLimit.lastRefill += gained * engine.rateLimit.refillInterval;
  }
}

async function waitForToken(engine: Engine): Promise<void> {
  refill(engine);
  if (engine.rateLimit.tokens > 0) {
    engine.rateLimit.tokens -= 1;
    return;
  }
  const wait = Math.max(
    250,
    engine.rateLimit.refillInterval - (Date.now() - engine.rateLimit.lastRefill),
  );
  await new Promise((resolve) => setTimeout(resolve, wait));
  refill(engine);
  engine.rateLimit.tokens = Math.max(0, engine.rateLimit.tokens - 1);
}

async function fetchHtml(
  url: string,
  timeout: number,
  signal?: AbortSignal,
): Promise<string | null> {
  if (signal?.aborted) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort, { once: true });
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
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

async function searchWithEngine(
  query: string,
  engine: Engine,
  signal?: AbortSignal,
): Promise<WebSearchResult[] | null> {
  const html = await fetchHtml(engine.buildUrl(query), engine.timeout, signal);
  if (!html) return null;
  try {
    return engine.parse(html);
  } catch {
    return null;
  }
}

/**
 * Races every enabled engine and resolves with the first non-empty result.
 * Resolves with null only after every engine has failed or the signal aborts.
 */
function raceEngines(
  query: string,
  signal?: AbortSignal,
): Promise<{ results: WebSearchResult[]; engine: string } | null> {
  const engines = ENGINES.filter((engine) => engine.enabled).sort(
    (a, b) => a.priority - b.priority,
  );

  return new Promise((resolve) => {
    let remaining = engines.length;
    let settled = false;

    const finish = (value: { results: WebSearchResult[]; engine: string } | null) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener('abort', onAbort);
      resolve(value);
    };
    const onAbort = () => finish(null);

    if (remaining === 0 || signal?.aborted) {
      finish(null);
      return;
    }
    signal?.addEventListener('abort', onAbort, { once: true });

    for (const engine of engines) {
      (async () => {
        try {
          await waitForToken(engine);
          if (signal?.aborted) return;
          const results = await searchWithEngine(query, engine, signal);
          if (results && results.length > 0) {
            finish({ results, engine: engine.name });
          }
        } catch {
          // Another engine can still answer.
        } finally {
          remaining -= 1;
          if (remaining === 0) finish(null);
        }
      })();
    }
  });
}

/** Search the free engines; never throws — an empty result means "no web". */
export async function searchWeb(
  query: string,
  options: WebSearchOptions = {},
): Promise<WebSearchOutcome> {
  const maxResults = Math.min(10, Math.max(1, Math.round(options.maxResults ?? 6)));
  const trimmed = query.replace(/\s+/g, ' ').trim();
  if (!trimmed) {
    return { query: trimmed, results: [], engine: null };
  }

  const cacheKey = `${trimmed}\u0000${maxResults}`;
  const cached = cacheGet(searchCache, cacheKey);
  if (cached) return cached;

  const winner = await raceEngines(trimmed, options.signal);
  if (!winner) {
    return { query: trimmed, results: [], engine: null };
  }

  const seen = new Set<string>();
  const results = winner.results
    .filter((result) => {
      if (seen.has(result.url)) return false;
      seen.add(result.url);
      return true;
    })
    .slice(0, maxResults);

  const outcome = { query: trimmed, results, engine: winner.engine };
  if (!options.signal?.aborted) cacheSet(searchCache, cacheKey, outcome);
  return outcome;
}

// ── Page reading ───────────────────────────────────────────────────────────

export type PageRead = {
  url: string;
  title: string | null;
  text: string;
  via: 'jina' | 'html';
};

const MAX_PAGE_CHARS = 4500;
const JINA_READER = 'https://r.jina.ai/';

const pageCache = new Map<string, CacheEntry<PageRead>>();

async function fetchText(
  url: string,
  timeout: number,
  headers: Record<string, string>,
  signal?: AbortSignal,
): Promise<string | null> {
  if (signal?.aborted) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort, { once: true });
  try {
    const response = await fetch(url, { signal: controller.signal, headers });
    if (!response.ok) return null;
    return await response.text();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}

function trimPage(text: string): string {
  const clean = text
    .replace(/\r/g, '')
    // Images are noise in a text-only read; keep links and prose.
    .replace(/!\[[^\]]*\]\([^)]+\)/g, ' ')
    .replace(/\[\]\([^)]+\)/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (clean.length <= MAX_PAGE_CHARS) return clean;
  return `${clean.slice(0, MAX_PAGE_CHARS).trim()}\n\n[…page truncated]`;
}

/** Jina Reader prefixes the markdown with a Title/URL/Publish metadata block. */
function parseJina(text: string): { title: string | null; body: string } {
  const titleMatch = /^Title:\s*(.+)$/m.exec(text);
  const marker = 'Markdown Content:';
  const index = text.indexOf(marker);
  return {
    title: titleMatch ? titleMatch[1].trim() : null,
    body: (index >= 0 ? text.slice(index + marker.length) : text).trim(),
  };
}

/** Keeps paragraph/list boundaries when stripping a raw HTML page. */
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

/**
 * Reads a page as clean text. Jina Reader is free and keyless, so it is tried
 * first; if it fails or is rate-limited, the page is fetched directly and its
 * HTML is stripped here. Returns null only when both routes fail.
 */
export async function readPage(
  rawUrl: string,
  options: ReadPageOptions = {},
): Promise<PageRead | null> {
  const url = rawUrl.trim();
  if (!/^https?:\/\//i.test(url)) return null;

  const cached = cacheGet(pageCache, url);
  if (cached) return cached;

  // Target the page's main content so site menus don't eat the character
  // budget. Wikipedia's <main> is a language-link list, so it gets its own
  // content selector.
  const targeted = await readWithJina(url, jinaSelector(url), 120, options.signal);
  if (targeted) {
    cacheSet(pageCache, url, targeted);
    return targeted;
  }
  if (options.signal?.aborted) return null;

  // Some sites have no <main>; fall back to the full reader output.
  const bare = await readWithJina(url, null, 400, options.signal);
  if (bare) {
    cacheSet(pageCache, url, bare);
    return bare;
  }
  if (options.signal?.aborted) return null;

  const html = await fetchText(
    url,
    15_000,
    {
      'User-Agent': USER_AGENT,
      Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'en-US,en;q=0.9',
    },
    options.signal,
  );
  if (!html) return null;

  const text = trimPage(htmlToText(html));
  if (text.length < 80) return null;

  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  const page: PageRead = {
    url,
    title: titleMatch ? stripHtml(titleMatch[1]) || null : null,
    text,
    via: 'html',
  };
  cacheSet(pageCache, url, page);
  return page;
}

function jinaSelector(url: string): string {
  const host = /^https?:\/\/([^/]+)/i.exec(url)?.[1] ?? '';
  if (/(^|\.)wikipedia\.org$/i.test(host)) return '#mw-content-text';
  return 'main';
}

async function readWithJina(
  url: string,
  selector: string | null,
  minChars: number,
  signal?: AbortSignal,
): Promise<PageRead | null> {
  const headers: Record<string, string> = {
    Accept: 'text/plain',
    'X-Return-Format': 'markdown',
  };
  if (selector) headers['X-Target-Selector'] = selector;

  const raw = await fetchText(`${JINA_READER}${url}`, 20_000, headers, signal);
  if (!raw) return null;

  const parsed = parseJina(raw);
  const body = trimPage(parsed.body);
  if (body.length < minChars) return null;

  return { url, title: parsed.title, text: body, via: 'jina' };
}
