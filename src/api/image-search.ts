/**
 * Keyless image search for the assistant.
 *
 * Wikimedia Commons is queried first because its files carry explicit license
 * metadata; Openverse fills the remaining slots. Both responses include the
 * creator, license and source page so the chat can show real credit under each
 * image. No API keys, signup or paid tier are involved.
 */

import { IS_WEB, apiProxyUrl } from '@/api/web-proxy';

export type ImageProvider = 'wikimedia' | 'openverse';

export type ImageSearchResult = {
  /** Direct https image URL ready for show_image. */
  url: string;
  /** Short caption containing title, creator, license and provider. */
  caption: string;
  /** Longer attribution text, with source/license links. */
  credit: string;
  /** Source file or landing page, for a chat source card. */
  sourceUrl: string | null;
  provider: ImageProvider;
  providerLabel: string;
};

export type ImageSearchOutcome = {
  query: string;
  results: ImageSearchResult[];
  providers: ImageProvider[];
  errors: string[];
};

export type ImageSearchOptions = {
  maxResults?: number;
  signal?: AbortSignal;
};

const APP_UA =
  'Eeshara/1.0 (https://github.com/harsha123456/music) image-search/1.0';
const DEFAULT_MAX_RESULTS = 6;
const MAX_RESULTS = 8;
const MAX_QUERY_CHARS = 180;
const FETCH_TIMEOUT_MS = 7_000;
const TOTAL_BUDGET_MS = 12_000;
const CACHE_TTL_MS = 5 * 60_000;
const CACHE_MAX_ENTRIES = 20;

type CacheEntry = { value: ImageSearchOutcome; expiresAt: number };

const cache = new Map<string, CacheEntry>();

type JsonRecord = Record<string, unknown>;

function asRecord(value: unknown): JsonRecord | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as JsonRecord)
    : null;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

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

function stripHtml(value: string | null): string {
  if (!value) return '';
  return decodeEntities(value.replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

function clip(value: string, max: number): string {
  const clean = value.replace(/\s+/g, ' ').trim();
  return clean.length <= max ? clean : `${clean.slice(0, max - 1).trimEnd()}…`;
}

function httpsUrl(value: unknown): string | null {
  const raw = asString(value);
  if (!raw) return null;
  const normalized = raw.replace(/^http:\/\//i, 'https://');
  if (!/^https:\/\//i.test(normalized)) return null;
  return normalized.slice(0, 2048);
}

function licenseLabel(value: string | null): string {
  if (!value) return '';
  const labels: Record<string, string> = {
    by: 'CC BY',
    'by-sa': 'CC BY-SA',
    'by-nc': 'CC BY-NC',
    'by-nc-sa': 'CC BY-NC-SA',
    'by-nd': 'CC BY-ND',
    'by-nc-nd': 'CC BY-NC-ND',
    cc0: 'CC0',
    pdm: 'Public domain',
  };
  return labels[value.toLowerCase()] ?? value.toUpperCase();
}

function makeCaption(
  title: string,
  creator: string,
  license: string,
  providerLabel: string,
): string {
  const parts = [clip(title || 'Image', 64)];
  if (creator) parts.push(clip(creator, 36));
  if (license) parts.push(clip(license, 22));
  parts.push(providerLabel);
  return clip(parts.join(' · '), 150);
}

function metaValue(meta: JsonRecord | null, key: string): string {
  const entry = asRecord(meta?.[key]);
  return stripHtml(asString(entry?.value));
}

async function fetchJson(
  url: string,
  signal: AbortSignal | undefined,
  timeoutMs: number,
): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort, { once: true });
  try {
    const response = await fetch(IS_WEB ? apiProxyUrl(url) : url, {
      headers: IS_WEB
        ? { Accept: 'application/json' }
        : { Accept: 'application/json', 'Api-User-Agent': APP_UA },
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.json();
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message || 'request failed';
  return 'request failed';
}

/**
 * Commons search results are file pages; `thumburl` is a rendered image at a
 * sane width, while `descriptionurl` is the human-readable credit page.
 */
async function searchWikimedia(
  query: string,
  limit: number,
  signal: AbortSignal | undefined,
  timeoutMs: number,
): Promise<ImageSearchResult[]> {
  const params = new URLSearchParams({
    action: 'query',
    format: 'json',
    formatversion: '2',
    origin: '*',
    generator: 'search',
    gsrsearch: `filetype:bitmap ${query}`,
    gsrnamespace: '6',
    gsrlimit: String(Math.min(limit + 4, 12)),
    prop: 'imageinfo',
    iiprop: 'url|mime|extmetadata',
    iiurlwidth: '960',
  });
  const data = await fetchJson(
    `https://commons.wikimedia.org/w/api.php?${params.toString()}`,
    signal,
    timeoutMs,
  );
  const root = asRecord(data);
  const pagesValue = asRecord(root?.query)?.pages;
  const pages = Array.isArray(pagesValue)
    ? pagesValue
    : Object.values(asRecord(pagesValue) ?? {});

  const results: ImageSearchResult[] = [];
  for (const page of pages) {
    const record = asRecord(page);
    const info = asRecord(asArray(record?.imageinfo)[0]);
    if (!record || !info) continue;

    const mime = asString(info.mime) ?? '';
    if (mime && !/^image\/(jpeg|png|webp|gif|avif|bmp)$/i.test(mime)) continue;

    const url = httpsUrl(info.thumburl ?? info.url);
    if (!url) continue;

    const meta = asRecord(info.extmetadata);
    const title = stripHtml(asString(record.title)) || 'Image';
    const creator =
      metaValue(meta, 'Artist') || metaValue(meta, 'Credit') || '';
    const license =
      metaValue(meta, 'LicenseShortName') || metaValue(meta, 'UsageTerms') || '';
    const licenseUrl = httpsUrl(metaValue(meta, 'LicenseUrl'));
    const sourceUrl = httpsUrl(info.descriptionurl) || licenseUrl;

    const links = [
      sourceUrl ? `[file page](${sourceUrl})` : '',
      licenseUrl ? `[license](${licenseUrl})` : '',
    ]
      .filter(Boolean)
      .join(' · ');
    const credit = clip(
      `${title}${creator ? ` by ${creator}` : ''}${license ? ` · ${license}` : ''}` +
        ` · Wikimedia Commons${links ? ` · ${links}` : ''}`,
      280,
    );

    results.push({
      url,
      caption: makeCaption(title, creator, license, 'Wikimedia Commons'),
      credit,
      sourceUrl,
      provider: 'wikimedia',
      providerLabel: 'Wikimedia Commons',
    });
    if (results.length >= limit + 2) break;
  }
  return results;
}

/**
 * Openverse aggregates Creative Commons images from several providers. The
 * commercial/modification filter keeps NC/ND results out; attribution always
 * comes straight from the API response.
 */
async function searchOpenverse(
  query: string,
  limit: number,
  signal: AbortSignal | undefined,
  timeoutMs: number,
): Promise<ImageSearchResult[]> {
  const params = new URLSearchParams({
    q: query,
    page_size: String(Math.min(limit + 2, 20)),
    license_type: 'commercial,modification',
    mature: 'false',
  });
  const data = await fetchJson(
    `https://api.openverse.org/v1/images/?${params.toString()}`,
    signal,
    timeoutMs,
  );
  const rows = asArray(asRecord(data)?.results);
  const results: ImageSearchResult[] = [];

  for (const row of rows) {
    const item = asRecord(row);
    if (!item) continue;
    const url = httpsUrl(item.url);
    if (!url) continue;

    const title = stripHtml(asString(item.title)) || 'Image';
    const creator = stripHtml(asString(item.creator));
    const license = licenseLabel(asString(item.license));
    const licenseUrl = httpsUrl(item.license_url);
    const sourceUrl = httpsUrl(item.foreign_landing_url) || licenseUrl;
    const apiAttribution = stripHtml(asString(item.attribution));
    const attribution =
      apiAttribution ||
      `${title}${creator ? ` by ${creator}` : ''}${license ? ` · ${license}` : ''}`;
    const links = sourceUrl ? ` · [source](${sourceUrl})` : '';

    results.push({
      url,
      caption: makeCaption(title, creator, license, 'Openverse'),
      credit: clip(`${attribution} · Openverse${links}`, 280),
      sourceUrl,
      provider: 'openverse',
      providerLabel: 'Openverse',
    });
    if (results.length >= limit + 2) break;
  }
  return results;
}

function dedupeImages(items: ImageSearchResult[]): ImageSearchResult[] {
  const seen = new Set<string>();
  const unique: ImageSearchResult[] = [];
  for (const item of items) {
    const key = item.url.split(/[?#]/)[0]?.toLowerCase() ?? item.url;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(item);
  }
  return unique;
}

function cacheGet(key: string): ImageSearchOutcome | null {
  const entry = cache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    cache.delete(key);
    return null;
  }
  return entry.value;
}

function cacheSet(key: string, value: ImageSearchOutcome): void {
  if (cache.size >= CACHE_MAX_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
}

/**
 * Queries both providers on every call: Commons supplies the first, largest
 * share and Openverse fills the rest. A provider failure never hides results
 * from the other one.
 */
export async function searchImages(
  query: string,
  options: ImageSearchOptions = {},
): Promise<ImageSearchOutcome> {
  const normalized = query.replace(/\s+/g, ' ').trim().slice(0, MAX_QUERY_CHARS);
  const maxResults = Math.min(
    MAX_RESULTS,
    Math.max(1, Math.floor(options.maxResults ?? DEFAULT_MAX_RESULTS)),
  );
  if (!normalized) {
    return { query: '', results: [], providers: [], errors: [] };
  }

  const cacheKey = `${normalized}\u0000${maxResults}`;
  const cached = cacheGet(cacheKey);
  if (cached) return cached;

  const started = Date.now();
  const remaining = () => Math.max(1000, TOTAL_BUDGET_MS - (Date.now() - started));
  const errors: string[] = [];

  let commons: ImageSearchResult[] = [];
  try {
    commons = await searchWikimedia(
      normalized,
      maxResults,
      options.signal,
      Math.min(FETCH_TIMEOUT_MS, remaining()),
    );
  } catch (error) {
    errors.push(`Wikimedia Commons: ${errorMessage(error)}`);
  }

  let openverse: ImageSearchResult[] = [];
  if (!options.signal?.aborted) {
    try {
      openverse = await searchOpenverse(
        normalized,
        maxResults,
        options.signal,
        Math.min(FETCH_TIMEOUT_MS, remaining()),
      );
    } catch (error) {
      errors.push(`Openverse: ${errorMessage(error)}`);
    }
  }

  // Commons keeps the first 60% of the slots; Openverse fills the remainder.
  const commonsQuota = Math.max(1, Math.ceil(maxResults * 0.6));
  const combined = dedupeImages([
    ...commons.slice(0, commonsQuota),
    ...openverse,
    ...commons.slice(commonsQuota),
  ]).slice(0, maxResults);

  const providers: ImageProvider[] = [];
  if (commons.length > 0) providers.push('wikimedia');
  if (openverse.length > 0) providers.push('openverse');

  const outcome: ImageSearchOutcome = {
    query: normalized,
    results: combined,
    providers,
    errors,
  };
  cacheSet(cacheKey, outcome);
  return outcome;
}
