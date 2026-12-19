import CryptoJS from 'crypto-js';

import { getCountry } from '@/state/preferences';
import { recordError } from '@/state/diagnostics';

import { IS_WEB, jiosaavnProxyUrl, pageProxyUrl } from './web-proxy';
import { matchesLanguage } from '@/utils/language-rank';
import { decodeEntities, dedupeTracks, createDeduper, normalizeText } from '@/utils/track-text';

import type { JiosaavnTrack, Track } from './types';

export type { Track } from './types';

const API_BASE = 'https://www.jiosaavn.com/api.php';
const REFERER = 'https://www.jiosaavn.com';
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const DES_KEY = '38346591';

export interface Album {
  id: string;
  title: string;
  artist: string;
  artwork: string;
  year: string;
  /** JioSaavn's language tag (`hindi`, `telugu`, …). */
  language: string;
  /** Album page URL — the play/queue tools accept it as a whole-album link. */
  permaUrl: string;
}

export interface Playlist {
  id: string;
  title: string;
  artist: string;
  artwork?: string;
  tracks: Track[];
}

function buildQuery(params: Record<string, string>): string {
  const pairs: string[] = [];
  for (const [key, value] of Object.entries({ ...params, _format: 'json', _marker: '0' })) {
    pairs.push(`${encodeURIComponent(key)}=${encodeURIComponent(value)}`);
  }
  return pairs.join('&');
}

const REQUEST_TIMEOUT_MS = 12_000;

async function callApi(params: Record<string, string>): Promise<Record<string, any>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    // Web browsers block the direct call (CORS + forbidden `User-Agent`
    // header), so route through the local dev proxy which adds the headers
    // server-side. Native keeps the direct path.
    const query = buildQuery(params);
    const url = IS_WEB ? jiosaavnProxyUrl(query) : `${API_BASE}?${query}`;
    const headers: Record<string, string> = IS_WEB
      ? { Accept: 'application/json, text/javascript, */*' }
      : {
          Referer: REFERER,
          'User-Agent': USER_AGENT,
          Accept: 'application/json, text/javascript, */*',
        };
    const response = await fetch(url, {
      headers,
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new Error(`JioSaavn request failed (HTTP ${response.status})`);
    }

    const body = await response.text();
    let data: Record<string, any>;
    try {
      data = JSON.parse(body);
    } catch {
      throw new Error('JioSaavn returned an unexpected response.');
    }
    if (data && typeof data === 'object' && 'error' in data) {
      throw new Error(data.error?.msg || 'JioSaavn API error');
    }
    return data;
  } catch (error) {
    const reported = error instanceof Error && error.name === 'AbortError'
      ? new Error('JioSaavn took too long to respond.')
      : error;
    void recordError('JioSaavn API', reported, 'error', 'api');
    throw reported;
  } finally {
    clearTimeout(timer);
  }
}

function upscaleArtwork(url: string): string {
  if (!url) return '';
  return url.replace(/(\d{2,4}x\d{2,4})(?=[.?#]|$)/, '500x500');
}

/** Reads a response field as display text, decoding its HTML entities. */
function text(value: unknown): string {
  return value == null ? '' : decodeEntities(String(value));
}

/**
 * Rows without an id, an encrypted stream URL or a real title cannot be played
 * and would render as blank/placeholder entries, so they are dropped everywhere
 * a song list is built — search, albums and playlists alike.
 */
function isPlayableSong(raw: Record<string, any> | null | undefined): boolean {
  return Boolean(raw?.id && raw?.encrypted_media_url && (raw.song || raw.title));
}

function mapTrack(raw: Record<string, any>): JiosaavnTrack {
  return {
    id: String(raw.id ?? ''),
    source: 'jiosaavn',
    title: text(raw.song) || text(raw.title) || 'Unknown title',
    artist: text(raw.primary_artists) || text(raw.singers) || text(raw.music) || 'Unknown artist',
    album: text(raw.album) || text(raw.albumid),
    artwork: upscaleArtwork(text(raw.image)),
    duration: Number(raw.duration ?? 0),
    permaUrl: text(raw.perma_url),
    encryptedMediaUrl: text(raw.encrypted_media_url),
    playCount: Number(raw.play_count) || undefined,
    language: text(raw.language) || undefined,
    year: text(raw.year) || undefined,
    albumId: text(raw.albumid) || undefined,
    hasLyrics: raw.has_lyrics === 'true' || raw.has_lyrics === true ? true : undefined,
  };
}

function mapAlbum(raw: Record<string, any>): Album {
  return {
    id: String(raw.albumid ?? raw.id ?? ''),
    title: text(raw.title) || text(raw.name) || 'Unknown album',
    artist: text(raw.primary_artists) || text(raw.music) || text(raw.subtitle) || 'Unknown artist',
    artwork: upscaleArtwork(text(raw.image)),
    year: String(raw.year ?? ''),
    language: text(raw.language).toLowerCase(),
    permaUrl: text(raw.perma_url),
  };
}

export function decryptMediaUrl(
  encryptedMediaUrl: string,
  quality: '96' | '320' = '320',
): string | null {
  if (!encryptedMediaUrl) return null;
  try {
    const ciphertext = CryptoJS.enc.Base64.parse(encryptedMediaUrl.trim());
    const key = CryptoJS.enc.Utf8.parse(DES_KEY);
    const decrypted = CryptoJS.DES.decrypt(
      CryptoJS.lib.CipherParams.create({ ciphertext }),
      key,
      { mode: CryptoJS.mode.ECB, padding: CryptoJS.pad.Pkcs7 },
    );
    let url = decrypted
      .toString(CryptoJS.enc.Utf8)
      .replace(/\0+$/, '')
      .trim();
    if (!url.startsWith('http')) return null;
    url = url.replace(/^http:\/\//, 'https://');
    if (quality !== '96') url = url.replace('_96', `_${quality}`);
    return url;
  } catch {
    return null;
  }
}

/**
 * A single search page is heavy with duplicates — the same recording is
 * re-listed under every compilation album it appears on — so two pages are
 * fetched together, merged and collapsed. JioSaavn's `start` overlaps the
 * previous page (page 2 can begin inside page 1's rows), which a pair handles
 * without a special case.
 */
const SEARCH_PAGE_SIZE = 40;
const SEARCH_PAGES = 2;
/** Raw rows one page pair covers, used to tell when the catalog is exhausted. */
const SEARCH_BATCH_ROWS = SEARCH_PAGE_SIZE * SEARCH_PAGES;

type RawSearchPage = {
  rows: Record<string, any>[];
  total: number | null;
};

function searchPage(query: string, page: number): Promise<RawSearchPage> {
  return callApi({
    __call: 'search.getResults',
    q: query,
    n: String(SEARCH_PAGE_SIZE),
    p: String(page),
  }).then((data) => {
    const total = Number(data?.total);
    return {
      rows: Array.isArray(data?.results) ? data.results : [],
      total: Number.isFinite(total) && total >= 0 ? total : null,
    };
  });
}

export interface SearchBatch {
  tracks: Track[];
  /** Total hits the catalog reports for the query, or null when absent. */
  total: number | null;
  /** True while the catalog reports raw rows past this page pair. */
  hasMore: boolean;
}

/**
 * One pagination step: pages `2·page−1` and `2·page`, merged and deduped.
 * `page` is 1-based, so the initial search is page 1 and "load more" starts at
 * page 2. Returns every unique track in the pair (not a caller-sized slice) so
 * the first follow-up can use the remainder of pages 1–2 instead of skipping
 * it.
 */
export async function searchTracksPage(query: string, page: number): Promise<SearchBatch> {
  const pages = await Promise.allSettled(
    Array.from({ length: SEARCH_PAGES }, (_, index) =>
      searchPage(query, (page - 1) * SEARCH_PAGES + index + 1),
    ),
  );

  const rows = pages.flatMap((result) =>
    result.status === 'fulfilled' ? result.value.rows : [],
  );
  if (rows.length === 0) {
    const failure = pages.find(
      (result): result is PromiseRejectedResult => result.status === 'rejected',
    );
    if (failure) throw failure.reason;
  }

  const total = pages.reduce<number | null>(
    (known, result) => known ?? (result.status === 'fulfilled' ? result.value.total : null),
    null,
  );

  return {
    tracks: dedupeTracks(rows.filter(isPlayableSong).map(mapTrack)),
    total,
    hasMore: total === null || page * SEARCH_BATCH_ROWS < total,
  };
}

export async function searchTracks(query: string, limit = 20): Promise<Track[]> {
  const pages = await Promise.allSettled(
    Array.from({ length: SEARCH_PAGES }, (_, index) => searchPage(query, index + 1)),
  );

  const rows = pages.flatMap((page) => (page.status === 'fulfilled' ? page.value.rows : []));
  if (rows.length === 0) {
    const failure = pages.find((page) => page.status === 'rejected');
    if (failure?.status === 'rejected') throw failure.reason;
  }

  return dedupeTracks(rows.filter(isPlayableSong).map(mapTrack)).slice(0, limit);
}

export async function searchAlbums(query: string, limit = 12): Promise<Album[]> {
  const data = await callApi({
    __call: 'search.getAlbumResults',
    q: query,
    n: String(limit),
    p: '1',
  });
  const results: Record<string, any>[] = data?.results ?? [];
  return results.map(mapAlbum).filter((album) => album.id);
}

const DEFAULT_ARTIST_IMAGE = 'artist-default-music.png';
const ARTIST_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export interface ArtistProfile {
  /** JioSaavn's own spelling of the artist's name. */
  name: string;
  image: string;
}

const artistProfileInflight = new Map<string, Promise<ArtistProfile | null>>();

/**
 * Verified artist entity for a name, from the artist search: JioSaavn's own
 * canonical spelling plus the profile photo. Rows with the generic default
 * avatar are skipped, and a row whose name matches the query
 * (punctuation-insensitive) wins over looser first hits, so combo-credit
 * artists returned by the search don't steal the identity. Artist profiles
 * rarely change, so results hold for a week; concurrent lookups share one
 * request.
 */
export function getArtistProfile(name: string): Promise<ArtistProfile | null> {
  const key = `artist-profile:${normalizeText(name)}`;
  const inflight = artistProfileInflight.get(key);
  if (inflight) return inflight;

  const request = cached(
    key,
    async () => {
      const data = await callApi({
        __call: 'search.getArtistResults',
        q: name,
        n: '5',
        p: '1',
      });
      const results: Record<string, any>[] = Array.isArray(data.results) ? data.results : [];
      const usable = results
        .map((raw) => ({
          name: text(raw.name),
          image: upscaleArtwork(text(raw.image)),
        }))
        .filter((row) => row.image.length > 0 && !row.image.includes(DEFAULT_ARTIST_IMAGE));

      const target = normalizeText(name);
      const match =
        usable.find((row) => normalizeText(row.name) === target) ??
        usable.find((row) => normalizeText(row.name).includes(target) || target.includes(normalizeText(row.name)));
      if (!match) return null;
      return { name: match.name, image: match.image };
    },
    false,
    ARTIST_TTL_MS,
  ).catch(() => null);

  artistProfileInflight.set(key, request);
  request.finally(() => artistProfileInflight.delete(key));
  return request;
}

export async function getAlbumTracks(albumId: string): Promise<Playlist> {
  const data = await callApi({
    __call: 'content.getAlbumDetails',
    albumid: albumId,
  });
  const songs: Record<string, any>[] = data?.songs ?? [];
  return {
    id: albumId,
    title: text(data?.title) || text(data?.name) || 'Playlist',
    artist: text(data?.primary_artists),
    artwork: upscaleArtwork(text(data?.image)),
    tracks: songs.filter(isPlayableSong).map(mapTrack),
  };
}

export interface ChartRef {
  id: string;
  title: string;
  artwork: string;
  count: number;
  permaUrl: string;
}

export interface MediaCard {
  kind: 'album' | 'playlist' | 'song';
  id: string;
  title: string;
  subtitle: string;
  artwork: string;
  permaUrl: string;
  language?: string;
  track?: JiosaavnTrack;
}

/** Charts are playlists under the hood, so they open like any other shelf. */
export function chartToCard(chart: ChartRef): MediaCard {
  return {
    kind: 'playlist',
    id: chart.id,
    title: chart.title,
    subtitle: chart.count > 0 ? `${chart.count} songs` : 'Chart',
    artwork: chart.artwork,
    permaUrl: chart.permaUrl,
  };
}

type CacheEntry = { value: unknown; expiresAt: number };

const FEED_TTL_MS = 2 * 60_000;
const FEED_MAX_ENTRIES = 30;
const feedCache = new Map<string, CacheEntry>();

/**
 * Home feed payloads are shared across the home screen, the charts screen and
 * the "see all" screens, so they live in a short-lived module cache. Callers
 * that must bypass it (pull-to-refresh) pass `force`.
 */
async function cached<T>(
  key: string,
  loader: () => Promise<T>,
  force = false,
  ttlMs = FEED_TTL_MS,
): Promise<T> {
  const hit = feedCache.get(key) as CacheEntry | undefined;
  if (!force && hit && hit.expiresAt > Date.now()) return hit.value as T;
  const value = await loader();
  pruneFeedCache();
  feedCache.set(key, { value, expiresAt: Date.now() + ttlMs });
  return value;
}

/** Drops expired entries and enforces the cap (oldest first). */
function pruneFeedCache(): void {
  const now = Date.now();
  for (const [key, entry] of feedCache) {
    if (entry.expiresAt <= now) feedCache.delete(key);
  }
  while (feedCache.size >= FEED_MAX_ENTRIES) {
    const oldest = feedCache.keys().next().value;
    if (oldest === undefined) break;
    feedCache.delete(oldest);
  }
}

/** JS-cache inventory for the cache inspector screen. */
export function feedCacheStats(): { entries: number; bytes: number } {
  return { entries: feedCache.size, bytes: approxBytes(feedCache.values()) };
}

export function clearFeedCache(): void {
  feedCache.clear();
}

function approxBytes(values: Iterable<{ value: unknown }>): number {
  let bytes = 0;
  for (const entry of values) {
    try {
      bytes += JSON.stringify(entry.value)?.length ?? 0;
    } catch {
      // unmeasurable entry — skip it
    }
  }
  return bytes;
}

export interface TrendingSnapshot {
  ids: Set<string>;
  titles: Set<string>;
}

/**
 * Synchronous peek at the trending-songs cache for the search ranker. Returns
 * the ids and normalized titles of trending song rows when the entry is still
 * fresh, otherwise an empty snapshot — search never waits on a network fetch
 * for this signal; a cold cache simply means "no boost this time".
 */
export function peekTrending(): TrendingSnapshot {
  const empty: TrendingSnapshot = { ids: new Set(), titles: new Set() };
  const hit = feedCache.get('trending');
  if (!hit || hit.expiresAt <= Date.now()) return empty;
  const cards = hit.value as MediaCard[] | undefined;
  if (!Array.isArray(cards)) return empty;
  const snapshot: TrendingSnapshot = { ids: new Set(), titles: new Set() };
  for (const card of cards) {
    const track = card.kind === 'song' ? card.track : undefined;
    if (!track) continue;
    snapshot.ids.add(track.id);
    const title = normalizeText(track.title);
    if (title) snapshot.titles.add(title);
  }
  return snapshot;
}

function asList(data: Record<string, any>): Record<string, any>[] {
  return Array.isArray(data) ? data : [];
}

export async function getCharts(force = false): Promise<ChartRef[]> {
  return cached(
    'charts',
    async () => {
      const data = await callApi({ __call: 'content.getCharts' });
      return asList(data)
        .map((raw) => ({
          // Charts ship as playlist refs: `listid`/`listname`, not `id`/`title`.
          id: String(raw.listid ?? raw.id ?? ''),
          title: text(raw.listname ?? raw.title),
          artwork: upscaleArtwork(text(raw.image)),
          // The feed carries no song count (`songs` is null), so this stays 0
          // and the card falls back to a plain "Chart" subtitle.
          count: Number(raw.count ?? 0),
          permaUrl: text(raw.perma_url),
        }))
        .filter((chart) => chart.id && chart.title);
    },
    force,
  );
}

export async function getFeaturedPlaylists(force = false): Promise<MediaCard[]> {
  return cached(
    'featured',
    async () => {
      const data = await callApi({ __call: 'content.getFeaturedPlaylists' });
      return asList(data)
        .map((raw): MediaCard => {
          const count = Number(raw.count ?? 0);
          const owner = text(raw.firstname).trim();
          return {
            kind: 'playlist',
            id: String(raw.listid ?? ''),
            title: text(raw.listname),
            subtitle: owner ? `${owner} · ${count} songs` : `${count} songs`,
            artwork: upscaleArtwork(text(raw.image)),
            permaUrl: text(raw.perma_url),
          };
        })
        .filter((item) => item.id && item.title);
    },
    force,
  );
}

export async function getTrending(force = false): Promise<MediaCard[]> {
  return cached(
    'trending',
    async () => {
      const data = await callApi({ __call: 'content.getTrending' });
      return asList(data)
        .map((raw): MediaCard | null => {
          const details = (raw.details ?? {}) as Record<string, any>;
          const kind = raw.type === 'playlist' ? 'playlist' : raw.type === 'song' ? 'song' : 'album';
          const artwork = upscaleArtwork(text(details.image));

          if (kind === 'playlist') {
            const id = String(details.listid ?? '');
            if (!id) return null;
            const songCount = Number(details.song_count ?? 0);
            return {
              kind,
              id,
              title: text(details.listname),
              subtitle: songCount > 0 ? `${songCount} songs` : 'Playlist',
              artwork,
              permaUrl: text(details.perma_url),
            };
          }

          if (kind === 'song') {
            if (!isPlayableSong(details)) return null;
            const track = mapTrack(details);
            return {
              kind,
              id: track.id,
              title: track.title,
              subtitle: track.artist,
              artwork,
              permaUrl: track.permaUrl ?? '',
              track,
            };
          }

          const id = String(details.albumid ?? '');
          if (!id) return null;
          const artistName = text(details.artist?.name) || text(details.secondary_subtitle);
          const songCount = Number(details.song_count ?? 0);
          return {
            kind,
            id,
            title: text(details.title),
            subtitle: artistName ? `${artistName} · ${songCount} songs` : `${songCount} songs`,
            artwork,
            permaUrl: text(details.perma_url),
          };
        })
        .filter((item): item is MediaCard => item !== null && item.title.length > 0);
    },
    force,
  );
}

export async function getPlaylistTracks(listid: string, force = false): Promise<Playlist> {
  return cached(
    `playlist:${listid}`,
    async () => {
      const data = await callApi({
        __call: 'playlist.getDetails',
        listid,
        cc: getCountry().toLowerCase(),
      });
      const songs: Record<string, any>[] = Array.isArray(data.songs) ? data.songs : [];
      return {
        id: listid,
        title: text(data.listname) || text(data.title) || 'Playlist',
        artist: text(data.firstname) || text(data.lastname) || text(data.username),
        artwork: upscaleArtwork(text(data.image)),
        tracks: songs.filter(isPlayableSong).map(mapTrack),
      };
    },
    force,
  );
}

/**
 * One song by its JioSaavn id. Chat song links end in a share token rather than
 * the id, so the caller resolves the token from the page first.
 */
export async function getSongById(id: string): Promise<Track | null> {
  return cached(`song:${id}`, async () => {
    const data = await callApi({
      __call: 'song.getDetails',
      pids: id,
      cc: getCountry().toLowerCase(),
    });
    // `song.getDetails` returns an object keyed by the song id (not a `songs`
    // array like the playlist endpoint), so check both shapes.
    const direct = data[id];
    const collection = Array.isArray(data.songs)
      ? data.songs
      : data.songs && typeof data.songs === 'object'
        ? Object.values(data.songs)
        : Object.values(data);
    const raw =
      direct && typeof direct === 'object' && !Array.isArray(direct)
        ? (direct as Record<string, any>)
        : collection.find(
            (item): item is Record<string, any> =>
              Boolean(item && typeof item === 'object' && !Array.isArray(item)) &&
              isPlayableSong(item as Record<string, any>),
          );
    return raw && isPlayableSong(raw) ? mapTrack(raw) : null;
  });
}

/**
 * Station rows (`webradio.getSong`) use the playlist shape with the playable
 * fields nested under `more_info`, unlike the flat search rows `mapTrack`
 * reads, so they get their own mapper.
 */
function mapSuggestionTrack(raw: Record<string, any>): JiosaavnTrack | null {
  const info = (raw.more_info ?? {}) as Record<string, any>;
  const encryptedMediaUrl = text(info.encrypted_media_url);
  if (!raw.id || !encryptedMediaUrl) return null;
  const primaryArtists = Array.isArray(info.artistMap?.primary_artists)
    ? info.artistMap.primary_artists
        .map((artist: Record<string, any>) => text(artist?.name))
        .filter(Boolean)
        .join(', ')
    : '';
  return {
    id: String(raw.id),
    source: 'jiosaavn',
    title: text(raw.title) || 'Unknown title',
    artist: primaryArtists || text(raw.subtitle) || 'Unknown artist',
    album: text(info.album) || text(raw.album),
    artwork: upscaleArtwork(text(raw.image)),
    duration: Number(info.duration) || 0,
    permaUrl: text(raw.perma_url),
    encryptedMediaUrl,
    playCount: Number(raw.play_count) || undefined,
    language: text(raw.language) || undefined,
    year: text(raw.year) || undefined,
    albumId: text(info.album_id) || undefined,
    hasLyrics:
      info.has_lyrics === 'true' || info.has_lyrics === true ? true : undefined,
  };
}

/**
 * JioSaavn's own "songs like this" station for a seed song, used as the queue
 * tail when a JioSaavn track starts. The Android web-radio endpoints take the
 * seed id to create a station, then return its first batch.
 *
 * The seed's own language tag (never the app's preferred language) filters
 * rows JioSaavn tags as another language; rows with no tag stay, since the
 * station already groups related recordings. The seed is reserved in the
 * deduper, so a re-upload of the playing song can never be queued again.
 */
export async function getJioSaavnSuggestions(
  seed: JiosaavnTrack,
  limit = 20,
): Promise<Track[]> {
  const size = Math.min(Math.max(Math.trunc(limit), 1), 50);
  return cached(`song-suggestions:${seed.id}:${size}`, async () => {
    const station = await callApi({
      __call: 'webradio.createEntityStation',
      api_version: '4',
      ctx: 'android',
      entity_id: JSON.stringify([encodeURIComponent(seed.id)]),
      entity_type: 'queue',
    });
    const stationId = text(station?.stationid);
    if (!stationId) return [];

    const data = await callApi({
      __call: 'webradio.getSong',
      api_version: '4',
      ctx: 'android',
      stationid: stationId,
      k: String(size),
    });

    const rows: Record<string, any>[] = [];
    for (const value of Object.values(data)) {
      if (!value || typeof value !== 'object') continue;
      const song = (value as Record<string, any>).song;
      if (song && typeof song === 'object') rows.push(song as Record<string, any>);
    }

    const seedLanguage = seed.language?.trim().toLowerCase() ?? '';
    const deduper = createDeduper();
    deduper.accept(seed);

    const suggestions: Track[] = [];
    for (const row of rows) {
      const track = mapSuggestionTrack(row);
      if (!track) continue;
      if (seedLanguage) {
        const tag = track.language?.trim().toLowerCase();
        if (tag && tag !== seedLanguage) continue;
      }
      if (!deduper.accept(track)) continue;
      suggestions.push(track);
    }
    return suggestions.slice(0, size);
  });
}

/**
 * JioSaavn ignores language params on the feed endpoints, so the only way to
 * get language-scoped playlists is to search for them — results come back
 * tagged with a `language` field we can filter on.
 */
export async function searchPlaylists(query: string, limit = 12): Promise<MediaCard[]> {
  const data = await callApi({
    __call: 'search.getPlaylistResults',
    q: query,
    n: String(limit),
    p: '1',
  });
  const results: Record<string, any>[] = Array.isArray(data.results) ? data.results : [];
  return results
    .map((raw): MediaCard => {
      const count = Number(raw.count ?? 0);
      const owner = text(raw.firstname).trim();
      return {
        kind: 'playlist',
        id: String(raw.listid ?? ''),
        title: text(raw.listname),
        subtitle: owner ? `${owner} · ${count} songs` : `${count} songs`,
        artwork: upscaleArtwork(text(raw.image)),
        permaUrl: text(raw.perma_url),
        language: text(raw.language),
      };
    })
    .filter((item) => item.id && item.title);
}

const LANGUAGE_QUERIES = ['top charts', 'hit songs', 'new songs', 'romantic songs'];

/**
 * Builds the language-scoped shelf for the home page from several targeted
 * searches, merged and de-duplicated. `language` is a display label such as
 * "Telugu" — results whose own `language` tag doesn't match are dropped when
 * at least one matching result exists, so mixed-language searches degrade
 * gracefully instead of returning an empty shelf.
 */
export async function getLanguagePlaylists(language: string, force = false): Promise<MediaCard[]> {
  const key = `language:${language.toLowerCase()}`;
  return cached(
    key,
    async () => {
      const queries = LANGUAGE_QUERIES.map((suffix) => `${language} ${suffix}`);
      const settled = await Promise.allSettled(
        queries.map((query) => searchPlaylists(query, 8)),
      );

      const seen = new Set<string>();
      const merged: MediaCard[] = [];
      for (const result of settled) {
        if (result.status !== 'fulfilled') continue;
        for (const item of result.value) {
          if (seen.has(item.id)) continue;
          seen.add(item.id);
          merged.push(item);
        }
      }

      const target = language.toLowerCase();
      const matching = merged.filter(
        (item) => (item.language ?? '').toLowerCase() === target,
      );
      return matching.length > 0 ? matching.slice(0, 12) : merged.slice(0, 12);
    },
    force,
  );
}

const SONG_QUERIES = ['top songs', 'hit songs', 'trending songs', 'new songs'];

const ALL_TRENDING_QUERIES = ['trending songs', 'viral songs'];

/**
 * Language-scoped trending songs for the home page, built from several
 * targeted song searches merged and de-duplicated. `language` is a display
 * label such as "Telugu" — a track counts as matching when its own language
 * tag says so, or when its title/artist is written in that language's script
 * (search rows often ship no tag at all). No unfiltered fallback: an empty
 * result hides the shelf rather than showing another language's songs.
 */
export async function getLanguageTrendingSongs(language: string, force = false): Promise<Track[]> {
  const key = `lang-songs-v3:${language.toLowerCase()}`;
  return cached(
    key,
    async () => {
      const queries = SONG_QUERIES.map((suffix) => `${language} ${suffix}`);
      const settled = await Promise.allSettled(queries.map((query) => searchTracks(query, 20)));

      const failures = settled.filter(
        (result): result is PromiseRejectedResult => result.status === 'rejected',
      );
      if (failures.length === settled.length && failures.length > 0) {
        throw failures[0].reason instanceof Error
          ? failures[0].reason
          : new Error('Could not load trending songs.');
      }

      const deduper = createDeduper();
      const merged: Track[] = [];
      for (const result of settled) {
        if (result.status !== 'fulfilled') continue;
        for (const track of result.value) {
          if (!matchesLanguage(track, language)) continue;
          if (!deduper.accept(track)) continue;
          merged.push(track);
        }
      }

      return merged.slice(0, 20);
    },
    force,
  );
}

/**
 * Trending songs across *every* language — the global counterpart to the
 * language-scoped shelf. Built from two broad queries whose results together
 * span a dozen languages ("trending songs" carries the Indian-language charts,
 * "viral songs" adds the long tail: Malayalam, Bhojpuri, Gujarati, Marathi,
 * Korean); narrower phrasings collapse to Hindi or English only.
 *
 * No language filtering here by design — a mixed row is the point. Duplicate
 * recordings collapse via the recording-level deduper, the same rule search
 * and playlists use.
 */
export async function getAllTrendingSongs(force = false): Promise<Track[]> {
  return cached(
    'all-trending-v1',
    async () => {
      const settled = await Promise.allSettled(
        ALL_TRENDING_QUERIES.map((query) => searchTracks(query, 20)),
      );

      const failures = settled.filter(
        (result): result is PromiseRejectedResult => result.status === 'rejected',
      );
      if (failures.length === settled.length && failures.length > 0) {
        throw failures[0].reason instanceof Error
          ? failures[0].reason
          : new Error('Could not load trending songs.');
      }

      const deduper = createDeduper();
      const merged: Track[] = [];
      for (const result of settled) {
        if (result.status !== 'fulfilled') continue;
        for (const track of result.value) {
          if (!deduper.accept(track)) continue;
          merged.push(track);
        }
      }

      return merged.slice(0, 20);
    },
    force,
  );
}

const LYRICS_TIMEOUT_MS = 12_000;
/** A full song is 1–3k characters; the threshold only guards empty pages. */
const MIN_LYRICS_CHARS = 80;
/** Song pages embed the lyric sheet as an escaped JSON object. */
const LYRICS_OBJECT_RE =
  /"lyrics"\s*:\s*\{\s*"content"\s*:\s*"((?:[^"\\]|\\.)*)"/g;

/**
 * Fetches one JioSaavn page and reads its body under a single deadline. A 404
 * is a stale share link, not an outage, so it returns null.
 */
async function fetchSongPage(url: string, signal?: AbortSignal): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), LYRICS_TIMEOUT_MS);
  const forwardAbort = () => controller.abort();
  if (signal?.aborted) controller.abort();
  else signal?.addEventListener('abort', forwardAbort);
  try {
    // Web browsers block the direct page read (CORS), so it goes through the
    // dev proxy; native keeps the JioSaavn referer/UA it expects.
    const headers: Record<string, string> = { Accept: 'text/html,*/*' };
    if (!IS_WEB) {
      headers.Referer = `${REFERER}/`;
      headers['User-Agent'] = USER_AGENT;
    }
    const response = await fetch(IS_WEB ? pageProxyUrl(url) : url, {
      headers,
      signal: controller.signal,
    });
    if (response.status === 404) return null;
    if (!response.ok) {
      throw new Error(`JioSaavn page request failed (HTTP ${response.status})`);
    }
    return await response.text();
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', forwardAbort);
  }
}

/**
 * JioSaavn only exposes lyrics on the song page, embedded as
 * `"lyrics":{"content":"…"}` inside the server-rendered state. The content is
 * a JSON-escaped string, so each match is decoded before cleaning.
 */
function extractJiosaavnLyrics(html: string): string | null {
  let best: string | null = null;
  for (const match of html.matchAll(LYRICS_OBJECT_RE)) {
    let content: string;
    try {
      content = JSON.parse(`"${match[1]}"`) as string;
    } catch {
      continue;
    }
    if (!content.trim()) continue;
    const text = decodeEntities(
      content
        .replace(/<\s*br\s*\/?>/gi, '\n')
        .replace(/<\s*\/\s*(?:p|div)\s*>/gi, '\n')
        .replace(/<[^>]+>/g, ''),
    )
      .split('\n')
      .map((line) => line.replace(/[ \t\u00a0]+/g, ' ').trim())
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    if (text && (!best || text.length > best.length)) best = text;
  }
  return best && best.length >= MIN_LYRICS_CHARS ? best : null;
}

/**
 * Full, unsynced lyrics from the song's JioSaavn page, or null when the track
 * has none. `permaUrl` carries a share token the API id does not, so it is
 * used as-is; tracks built from links or the player always carry one, while a
 * bare id is resolved through `getSongById` first.
 */
export async function getJiosaavnLyrics(
  track: Track,
  signal?: AbortSignal,
): Promise<string | null> {
  if (track.source !== 'jiosaavn') return null;

  let permaUrl = track.permaUrl?.trim() ?? '';
  if (!permaUrl) {
    const song = await getSongById(track.id);
    permaUrl = song?.permaUrl?.trim() ?? '';
  }
  if (!permaUrl) return null;

  const html = await fetchSongPage(permaUrl, signal);
  if (!html || signal?.aborted) return null;
  // Every real song page carries the playability flag; a challenge or error
  // page does not. Throwing keeps a block from being cached as a miss.
  if (!html.includes('"has_lyrics"')) {
    throw new Error('JioSaavn returned an unexpected song page.');
  }
  return extractJiosaavnLyrics(html);
}

export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}
