import { getCountry } from '@/state/preferences';
import { normalizeText } from '@/utils/track-text';

import type { Track, YoutubeTrack } from './types';
import { IS_WEB, pageProxyUrl, youtubeProxyUrl } from './web-proxy';

// `gl` follows the region picked during setup; `hl` deliberately stays 'en'
// because rowType() matches the English Song/Video type tags InnerTube
// localizes with hl — changing it would silently break result parsing.
const SEARCH_KEY = 'AIzaSyAO_FJ2SlqU8Q4STEHLGCilw_Y9_11qcW8';
const SEARCH_API = 'https://music.youtube.com/youtubei/v1/search';
const SUGGEST_API = 'https://music.youtube.com/youtubei/v1/music/get_search_suggestions';
const BROWSE_API = 'https://music.youtube.com/youtubei/v1/browse';
const NEXT_API = 'https://music.youtube.com/youtubei/v1/next';
const PLAYER_API = 'https://youtubei.googleapis.com/youtubei/v1/player';
const VISITOR_API = 'https://youtubei.googleapis.com/youtubei/v1/visitor_id';

const WEB_REMIX = { clientName: 'WEB_REMIX', clientVersion: '1.20240101.00.00' };

// The WEB client's player response is the only one carrying the like/view
// microformat — VISIONOS (our streaming client) and WEB_REMIX omit it.
const WEB_CLIENT = { clientName: 'WEB', clientVersion: '2.20250101.00.00' };

/**
 * Params blob for the "Songs" filter chip on YouTube Music's search page.
 */
const FILTER_SONGS = 'EgWKAQIIAWoSEAQQAxAJEAoQBRAVEA4QERAQ';

/** Rows InnerTube returns per search page. */
const SEARCH_PAGE_SIZE = 20;

/**
 * Row kinds that can never appear in music results: user uploads (lyric rips,
 * slowed edits, farm re-uploads) and podcast episodes that matched song
 * words. Everything else — ATV audio, OMV official videos, rows with no tag
 * at all — passes through, so a tag YouTube invents tomorrow can't blank
 * results. Checked at parse time, so search, playlists, and the related mix
 * are all guarded by the same line.
 */
const DROPPED_VIDEO_TYPES: ReadonlySet<string> = new Set(['UGC', 'PODCAST_EPISODE']);

// VISIONOS returns direct (unciphered) stream URLs that serve the complete
// file, and needs no JS player. ANDROID_VR (our old client) now requires a
// GVS PO token: without one the CDN serves only the first ~1MB (~60s of
// audio) then 403s — see yt-dlp #17456. Keep these values in sync with
// yt-dlp's `visionos` client definition if playback breaks again.
const VISIONOS = {
  clientName: 'VISIONOS',
  clientVersion: '1.02',
  deviceMake: 'Apple',
  deviceModel: 'RealityDevice17,1',
  osName: 'visionOS',
  osVersion: '26.5.23O471',
};
const VISIONOS_USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 15_7_3) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15';

const WEB_USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0 Safari/537.36';

const STREAM_CACHE_TTL_MS = 5 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 12_000;

export interface YouTubeStream {
  url: string;
  duration: number;
}

let visitorData: string | null = null;
const STREAM_MAX_ENTRIES = 150;
const STATS_MAX_ENTRIES = 200;
const streamCache = new Map<string, { url: string; duration: number; expiresAt: number }>();

function pruneStreamCache(): void {
  const now = Date.now();
  for (const [key, entry] of streamCache) {
    if (entry.expiresAt <= now) streamCache.delete(key);
  }
  while (streamCache.size >= STREAM_MAX_ENTRIES) {
    const oldest = streamCache.keys().next().value;
    if (oldest === undefined) break;
    streamCache.delete(oldest);
  }
}

/** JS-cache inventory for the cache inspector screen. */
export function streamCacheStats(): { entries: number; bytes: number } {
  return { entries: streamCache.size, bytes: streamCache.size * 300 };
}

export function clearStreamCache(): void {
  streamCache.clear();
}

async function postJson(
  url: string,
  body: unknown,
  headers: Record<string, string>,
): Promise<Record<string, any>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    // Browsers forbid the `User-Agent` header and the InnerTube hosts send
    // no CORS headers, so web goes through the local dev proxy (which adds
    // the UA server-side). Native keeps the direct path.
    const requestUrl = IS_WEB ? youtubeProxyUrl(url) : url;
    const requestHeaders = { ...headers };
    if (IS_WEB) delete requestHeaders['User-Agent'];
    const response = await fetch(requestUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...requestHeaders },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`YouTube request failed (HTTP ${response.status})`);
    }
    const text = await response.text();
    try {
      return JSON.parse(text);
    } catch {
      throw new Error('YouTube returned an unexpected response.');
    }
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      throw new Error('YouTube took too long to respond.');
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

function collectKey(node: unknown, key: string, out: any[] = []): any[] {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const item of node) collectKey(item, key, out);
    return out;
  }
  for (const [entryKey, value] of Object.entries(node)) {
    if (entryKey === key) out.push(value);
    collectKey(value, key, out);
  }
  return out;
}

function toSeconds(duration: string): number {
  const parts = duration.split(':').map(Number);
  if (parts.some((part) => Number.isNaN(part))) return 0;
  return parts.reduce((total, part) => total * 60 + part, 0);
}

const PLAYS_RE = /([\d.,]+)\s*([KMB])?\s*plays/i;

/**
 * YouTube Music writes lifetime plays in the third flex column of a Song row
 * (`422K plays`, `1.2B plays`, `247 plays`). `mapItem` reads only the first
 * two columns, so this is the column that carried the ranking signal all
 * along. Scanning from index 2 keeps the title and the artist subtitle out of
 * the match.
 */
function parsePlayCount(columns: any[][]): number | undefined {
  for (let index = 2; index < columns.length; index += 1) {
    const columnText = columns[index].map((run: any) => String(run?.text ?? '')).join('');
    const match = PLAYS_RE.exec(columnText);
    if (!match) continue;
    const value = Number(match[1].replace(/,/g, ''));
    if (!Number.isFinite(value)) return undefined;
    const suffix = match[2]?.toUpperCase();
    const scale = suffix === 'K' ? 1e3 : suffix === 'M' ? 1e6 : suffix === 'B' ? 1e9 : 1;
    const plays = value * scale;
    return Number.isFinite(plays) && plays > 0 ? plays : undefined;
  }
  return undefined;
}

function parseArtistLabel(label: string, title: string): string {
  const rest = label.startsWith('Play ') ? label.slice(5) : label;
  if (rest.startsWith(title)) {
    return stripLabelDuration(rest.slice(title.length).replace(/^\s*-\s*/, '').trim());
  }
  return '';
}

/**
 * The accessibility label ends with a spoken duration
 * (`… - Arijit Singh - 3 minutes, 25 seconds`); that tail is not part of the
 * artist credit.
 */
function stripLabelDuration(text: string): string {
  return text
    .replace(/\s*[-–]\s*\d{1,2}:\d{2}(?::\d{2})?\s*$/, '')
    .replace(/\s*[-–]\s*\d+\s+minutes?(?:\s*,\s*\d+\s+seconds?)?\s*$/, '')
    .replace(/\s*[-–]\s*\d+\s+seconds?\s*$/, '');
}

/**
 * Type tags InnerTube writes in the first subtitle column of a search row.
 *
 * The tag no longer decides admission — video rows are valid songs too — but
 * `rowType()` still needs this set to tell a type label apart from real byline
 * content: an untagged row puts the channel name in that first slot, so only a
 * recognized tag may be stripped before the artist credit is read.
 */
const KNOWN_ROW_TYPES = new Set([
  'album',
  'artist',
  'channel',
  'episode',
  'playlist',
  'podcast',
  'profile',
  'short',
  'show',
  'single',
  'video',
  'song',
]);

/**
 * Returns the row's type tag, or null when the row has none. Playlist and
 * album pages never tag their rows — that column holds the channel name there —
 * so an untagged row is a real track and must be kept.
 */
function rowType(subtitleRuns: any[]): string | null {
  const first = String(subtitleRuns?.[0]?.text ?? '')
    .trim()
    .toLowerCase();
  return KNOWN_ROW_TYPES.has(first) ? first : null;
}

/** A run holding only the `•` glyph that separates two subtitle segments. */
const SEGMENT_SEPARATOR = /^\s*[•·]\s*$/;

/** `4:22` or `1:02:03` — a subtitle segment that is a runtime, not a name. */
const DURATION_SEGMENT = /^\d{1,2}:\d{2}(:\d{2})?$/;

/**
 * Splits the subtitle column into its segments, dropping the leading type tag
 * and the trailing runtime.
 *
 * The same column carries two layouts depending on the request: an unfiltered
 * search writes `Song • Arijit Singh` (or `Song • 4:22` when it omits the
 * credit), while the songs filter writes `Artist • Album • Duration`. Reading
 * segments instead of joining the whole column keeps the album and the runtime
 * out of the artist credit — welding them together is what made filtered rows
 * compare as `Arijit Singh Aashiqui 2 4:22` against JioSaavn's plain name.
 */
function subtitleSegments(subtitleRuns: any[], hasTypeTag: boolean): string[] {
  const segments: string[] = [];
  let current = '';
  for (const run of subtitleRuns) {
    const text = String(run?.text ?? '');
    if (SEGMENT_SEPARATOR.test(text)) {
      if (current.trim()) segments.push(current.trim());
      current = '';
    } else {
      current += text;
    }
  }
  if (current.trim()) segments.push(current.trim());

  const body = hasTypeTag ? segments.slice(1) : segments;
  if (body.length > 0 && DURATION_SEGMENT.test(body[body.length - 1])) body.pop();
  return body;
}

/**
 * Per-row content tag from a watch endpoint (`MUSIC_VIDEO_TYPE_ATV` and kin).
 * Only the suffix is kept; null when the endpoint carries none. Lives beside
 * the mappers because both search rows and panel rows bury it at the same
 * `watchEndpointMusicSupportedConfigs.watchEndpointMusicConfig` address.
 */
function endpointVideoType(endpoint: Record<string, any> | undefined): string | null {
  const raw: unknown =
    endpoint?.watchEndpointMusicSupportedConfigs?.watchEndpointMusicConfig?.musicVideoType;
  if (typeof raw !== 'string') return null;
  return raw.replace(/^MUSIC_VIDEO_TYPE_/, '') || null;
}

/**
 * Case- and whitespace-insensitive equality. A byline that just echoes the
 * title carries no album, so the two read as the same string here.
 */
function sameText(left: string, right: string): boolean {
  const fold = (value: string) => value.toLowerCase().replace(/\s+/g, ' ').trim();
  return fold(left) === fold(right);
}

function mapItem(item: Record<string, any>, keepNonMusic = true): YoutubeTrack | null {
  const columns: any[][] = (item.flexColumns ?? []).map(
    (column: any) => column?.musicResponsiveListItemFlexColumnRenderer?.text?.runs ?? [],
  );
  const titleRuns = columns[0] ?? [];
  const title = titleRuns.map((run: any) => run?.text ?? '').join('');
  const watchEndpoint: Record<string, any> | undefined =
    titleRuns.find((run: any) => run?.navigationEndpoint?.watchEndpoint?.videoId)?.navigationEndpoint
      ?.watchEndpoint ??
    item?.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer
      ?.playNavigationEndpoint?.watchEndpoint;
  const videoId: string | undefined = watchEndpoint?.videoId;
  if (!videoId || !title) return null;
  // UGC uploads and podcast episodes never belong in SEARCH results — but a
  // playlist is explicit user intent, so the browse path opts out of this.
  const videoType = endpointVideoType(watchEndpoint);
  if (keepNonMusic && videoType !== null && DROPPED_VIDEO_TYPES.has(videoType)) return null;

  const subtitleRuns = columns[1] ?? [];
  const type = rowType(subtitleRuns);

  const durationRun = subtitleRuns.find((run: any) => DURATION_SEGMENT.test(run?.text ?? ''));

  const label: string =
    item?.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer
      ?.accessibilityPlayData?.accessibilityData?.label ?? '';
  const segments = subtitleSegments(subtitleRuns, type !== null);
  const artist = segments[0] || parseArtistLabel(label, title) || 'Unknown artist';
  // Single-segment rows repeat the title in the byline slot — storing that as
  // the album would show the song name twice.
  const albumSegment = segments[1] ?? '';
  const album = sameText(albumSegment, title) ? '' : albumSegment;

  const thumbnails: any[] = item?.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails ?? [];
  const lastThumb = thumbnails[thumbnails.length - 1];
  const artwork =
    typeof lastThumb?.url === 'string' ? lastThumb.url.replace(/w\d+-h\d+/, 'w544-h544') : '';

  return {
    id: `yt:${videoId}`,
    source: 'youtube',
    videoId,
    title,
    artist,
    album,
    artwork,
    duration: toSeconds(durationRun?.text ?? ''),
    playCount: parsePlayCount(columns),
    ...(videoType ? { musicVideoType: videoType } : null),
  };
}

async function ensureVisitorData(): Promise<string> {
  if (visitorData) return visitorData;
  const data = await postJson(
    `${VISITOR_API}?key=${SEARCH_KEY}`,
    { context: { client: { ...WEB_REMIX, hl: 'en', gl: getCountry() } } },
    { 'User-Agent': WEB_USER_AGENT },
  );
  const token = data?.responseContext?.visitorData;
  if (typeof token !== 'string' || !token) {
    throw new Error('Could not reach YouTube (visitor token missing).');
  }
  visitorData = token;
  return token;
}

function pickAudioUrl(data: Record<string, any>): string | null {
  const formats: any[] = data?.streamingData?.adaptiveFormats ?? [];
  const playable = formats.filter(
    (format) => typeof format?.url === 'string' && (format.mimeType ?? '').startsWith('audio/'),
  );
  const mp4 = playable.filter((format) => (format.mimeType ?? '').startsWith('audio/mp4'));
  const byBitrate = (a: any, b: any) => (b.averageBitrate ?? 0) - (a.averageBitrate ?? 0);
  const preferred =
    mp4.find((format) => format.itag === 140) ?? mp4.sort(byBitrate)[0] ?? playable.sort(byBitrate)[0];
  return preferred?.url ?? null;
}

/**
 * A search hands back its next page as `nextContinuationData` — a
 * different shape from the `continuationItemRenderer` playlist browsing uses,
 * since a search shelf never renders an explicit "load more" row.
 */
function searchContinuation(node: unknown): string | undefined {
  const hit = collectKey(node, 'nextContinuationData')[0];
  const token = hit?.continuation;
  return typeof token === 'string' && token ? token : undefined;
}

export type YouTubeSearchCursor = {
  token: string;
  /** Songs-filter params; absent while the unfiltered fallback is active. */
  params?: string;
};

export interface YouTubeSearchBatch {
  tracks: Track[];
  next: YouTubeSearchCursor | null;
}

/**
 * One page of YouTube Music search. Omit `cursor` for the first page — it
 * sends the official Songs filter and, when that catalog is thin, retries
 * unfiltered, exactly as the old single-shot search did. Pass the returned
 * cursor back to continue the same mode; the continuation token already
 * carries the query.
 */
export async function searchYouTubePaged(
  query: string,
  cursor?: YouTubeSearchCursor,
  limit = 40,
): Promise<YouTubeSearchBatch> {
  const context = { client: { ...WEB_REMIX, hl: 'en', gl: getCountry() } };
  const headers = { 'User-Agent': WEB_USER_AGENT };
  const url = `${SEARCH_API}?key=${SEARCH_KEY}`;

  const seen = new Set<string>();
  const tracks: Track[] = [];

  const collectPage = (page: Record<string, any>): void => {
    for (const item of collectKey(page, 'musicResponsiveListItemRenderer')) {
      const track = mapItem(item);
      if (!track || seen.has(track.videoId)) continue;
      seen.add(track.videoId);
      tracks.push(track);
      if (tracks.length >= limit) return;
    }
  };

  const maxPages = Math.ceil(limit / SEARCH_PAGE_SIZE) + 2;

  /** Follows `token` until the limit is reached or the shelf ends. */
  const follow = async (
    token: string | undefined,
    params: string | undefined,
  ): Promise<string | undefined> => {
    let next = token;
    let guard = 0;
    while (next && tracks.length < limit && guard < maxPages) {
      const requested = next;
      const page = await postJson(
        url,
        { context, continuation: requested, ...(params ? { params } : {}) },
        headers,
      );
      collectPage(page);
      const following = searchContinuation(page);
      next = following === requested ? undefined : following;
      guard += 1;
    }
    return next;
  };

  if (cursor) {
    const page = await postJson(
      url,
      { context, continuation: cursor.token, ...(cursor.params ? { params: cursor.params } : {}) },
      headers,
    );
    collectPage(page);
    const next = await follow(searchContinuation(page), cursor.params);
    return { tracks, next: next ? { token: next, params: cursor.params } : null };
  }

  let page = await postJson(url, { context, query, params: FILTER_SONGS }, headers);

  const visitor = page?.responseContext?.visitorData;
  if (typeof visitor === 'string' && visitor) visitorData = visitor;

  collectPage(page);

  let next = await follow(searchContinuation(page), FILTER_SONGS);
  let nextParams: string | undefined = FILTER_SONGS;

  if (tracks.length < 5) {
    page = await postJson(url, { context, query }, headers);
    collectPage(page);
    next = await follow(searchContinuation(page), undefined);
    nextParams = undefined;
  }

  return { tracks, next: next ? { token: next, params: nextParams } : null };
}

/**
 * Searches YouTube Music, following continuations until `limit`. Thin wrapper
 * over the paged form for callers that need the whole list in one shot.
 */
export async function searchYouTube(query: string, limit = 40): Promise<Track[]> {
  return (await searchYouTubePaged(query, undefined, limit)).tracks;
}

/** Max suggestions returned per query — matches the old Google Suggest cap. */
const MAX_SUGGESTIONS = 10;

/**
 * Live autocomplete from YouTube Music (`music/get_search_suggestions`).
 * Same key/client as `searchYouTube`, unauthenticated. Returns plain text
 * only; any failure throws and the caller (`suggest.ts`) maps it to `[]`
 * so chips stay cosmetic and can never break search.
 */
export async function getYouTubeMusicSuggestions(query: string): Promise<string[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];

  const context = { client: { ...WEB_REMIX, hl: 'en', gl: getCountry() } };
  const headers = { 'User-Agent': WEB_USER_AGENT };
  const url = `${SUGGEST_API}?key=${SEARCH_KEY}`;
  const page = await postJson(url, { context, input: trimmed }, headers);

  const section = Array.isArray(page?.contents)
    ? page.contents[0]?.searchSuggestionsSectionRenderer
    : undefined;
  const rows: any[] = Array.isArray(section?.contents) ? section.contents : [];

  const needle = trimmed.toLowerCase();
  const seen = new Set<string>();
  const out: string[] = [];
  for (const row of rows) {
    const renderer = row?.searchSuggestionRenderer;
    const suggestion = renderer?.suggestion;
    let text = '';
    if (typeof suggestion === 'string') {
      text = suggestion;
    } else if (Array.isArray(suggestion?.runs)) {
      text = suggestion.runs.map((run: any) => String(run?.text ?? '')).join('');
    } else if (typeof suggestion?.text === 'string') {
      text = suggestion.text;
    }
    if (!text && typeof renderer?.navigationEndpoint?.searchEndpoint?.query === 'string') {
      text = renderer.navigationEndpoint.searchEndpoint.query;
    }
    const value = text.trim();
    const key = value.toLowerCase();
    if (!value || key === needle || seen.has(key)) continue;
    seen.add(key);
    out.push(value);
    if (out.length >= MAX_SUGGESTIONS) break;
  }
  return out;
}

export interface YouTubePlaylist {
  id: string;
  title: string;
  artwork: string;
  tracks: YoutubeTrack[];
  /** Total songs YouTube reports — not capped by the caller's `limit`. */
  total: number;
}

/**
 * Accepts a pasted YouTube link (`playlist?list=…`, `watch?v=…&list=…`,
 * `youtu.be/…?list=…`) or a bare playlist id.
 */
export function parseYouTubePlaylistId(input: string): string | null {
  const raw = input.trim();
  if (!raw) return null;

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    // Bare playlist ids are long, URL-safe strings with no separators.
    return /^[A-Za-z0-9_-]{12,}$/.test(raw) ? raw : null;
  }

  const host = url.hostname.replace(/^www\.|^m\./, '');
  if (host !== 'youtube.com' && host !== 'music.youtube.com' && host !== 'youtu.be') return null;

  const list = url.searchParams.get('list');
  return list && /^[\w-]{12,}$/.test(list) ? list : null;
}

const YOUTUBE_VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

/**
 * Accepts a pasted YouTube video link (`watch?v=…`, `youtu.be/…`, Shorts,
 * live, embed) or a bare video id. A watch link that also carries `list=…`
 * still resolves to the single video — the playlist form is `/playlist?list=…`.
 */
export function parseYouTubeVideoId(input: string): string | null {
  const raw = input.trim();
  if (!raw) return null;

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return YOUTUBE_VIDEO_ID.test(raw) ? raw : null;
  }

  const host = url.hostname.replace(/^www\.|^m\./, '');
  if (host === 'youtu.be') {
    const id = url.pathname.split('/').filter(Boolean)[0] ?? '';
    return YOUTUBE_VIDEO_ID.test(id) ? id : null;
  }
  if (host !== 'youtube.com' && host !== 'music.youtube.com') return null;

  const path = url.pathname;
  if (path === '/' || path === '/watch' || path === '/watch/') {
    const direct = url.searchParams.get('v') ?? '';
    if (YOUTUBE_VIDEO_ID.test(direct)) return direct;
  }

  const match = /^\/(?:shorts|live|embed)\/([A-Za-z0-9_-]{11})(?:\/|$)/.exec(path);
  return match ? match[1] : null;
}

/**
 * Just the header of a playlist — title and cover art — without walking any
 * continuation pages. The home shelf draws one card per mood, and a full
 * `getYouTubePlaylist` call there would pull every track of every playlist
 * only to render a thumbnail.
 */
export async function getYouTubePlaylistMeta(
  playlistId: string,
): Promise<{ id: string; title: string; artwork: string }> {
  const context = { client: { ...WEB_REMIX, hl: 'en', gl: getCountry() } };
  const headers = { 'User-Agent': WEB_USER_AGENT };
  const page = await postJson(
    `${BROWSE_API}?key=${SEARCH_KEY}`,
    { context, browseId: `VL${playlistId}` },
    headers,
  );

  const micro = collectKey(page, 'microformatDataRenderer')[0];
  const header = collectKey(page, 'musicResponsiveHeaderRenderer')[0];
  const title = micro?.title || runsText(header?.title) || 'YouTube playlist';
  const thumbs: any[] = micro?.thumbnail?.thumbnails?.length
    ? micro.thumbnail.thumbnails
    : (header?.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails ?? []);
  const artwork = String(thumbs[thumbs.length - 1]?.url ?? '');

  return { id: playlistId, title, artwork };
}

function continuationToken(node: unknown): string | undefined {
  const hit = collectKey(node, 'continuationItemRenderer')[0];
  return hit?.continuationEndpoint?.continuationCommand?.token;
}

function runsText(node: any): string {
  return (node?.runs ?? []).map((run: any) => String(run?.text ?? '')).join('');
}

/**
 * YouTube's header prints the full song count before any continuation walk,
 * so a preview fetch still knows the real size of a playlist it only
 * partially downloaded. The count isn't always first — public playlists lead
 * with views ("1B views • 182 tracks • 13+ hours") — so match it anywhere.
 */
function headerTotal(header: any): number | undefined {
  const text = (runsText(header?.secondSubtitle) || runsText(header?.subtitle)).trim();
  const match = /([\d,]+)\s+(?:songs?|videos?|tracks?)(?![a-z])/i.exec(text);
  if (!match) return undefined;
  const value = Number(match[1].replace(/,/g, ''));
  return Number.isFinite(value) && value > 0 ? value : undefined;
}

/**
 * Runaway backstop for the continuation walk. Not a content limit — the
 * caller's `limit` is what stops it. This only exists so a malformed token
 * chain can't loop forever.
 */
const YT_MAX_PAGES = 200;

/**
 * Browse a YouTube Music playlist, following continuation pages up to `limit`.
 *
 * Deliberately unfiltered: every row YouTube returns is kept, including live
 * takes, remixes and the same recording uploaded more than once. The
 * recording-level dedupe that used to run here collapsed legitimate variants
 * — `normalizeText` strips punctuation, so "Song", "Song (Live)" and
 * "Song - Remix" all shared one key and all but the first were dropped.
 *
 * Two guards remain, neither of which hides content:
 *   - a row must resolve to a videoId + title, or it cannot be played at all
 *   - a videoId already seen is skipped, because continuation pages re-serve
 *     rows they have already delivered
 */
export async function getYouTubePlaylist(
  playlistId: string,
  limit = 200,
): Promise<YouTubePlaylist> {
  const context = { client: { ...WEB_REMIX, hl: 'en', gl: getCountry() } };
  const headers = { 'User-Agent': WEB_USER_AGENT };
  const url = `${BROWSE_API}?key=${SEARCH_KEY}`;

  const seen = new Set<string>();
  const tracks: YoutubeTrack[] = [];

  const collectPage = (page: Record<string, any>): boolean => {
    const items: any[] = collectKey(page, 'musicResponsiveListItemRenderer');
    for (const item of items) {
      // keepNonMusic=false: an imported playlist is explicit user intent, so
      // UGC uploads and podcast episodes are kept too.
      const track = mapItem(item, false);
      if (!track || seen.has(track.videoId)) continue;
      seen.add(track.videoId);
      tracks.push(track);
      if (tracks.length >= limit) return true;
    }
    return false;
  };

  let page = await postJson(url, { context, browseId: `VL${playlistId}` }, headers);

  const micro = collectKey(page, 'microformatDataRenderer')[0];
  const header = collectKey(page, 'musicResponsiveHeaderRenderer')[0];
  const title = micro?.title || runsText(header?.title) || 'YouTube playlist';
  const thumbs: any[] = micro?.thumbnail?.thumbnails?.length
    ? micro.thumbnail.thumbnails
    : (header?.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails ?? []);
  const artwork = String(thumbs[thumbs.length - 1]?.url ?? '');
  const total = headerTotal(header);

  collectPage(page);

  let token = continuationToken(page);
  // Page guard is only a runaway backstop now — the `tracks.length < limit`
  // condition is what actually stops the walk, so a playlist longer than the
  // old 12-page ceiling is no longer silently truncated.
  for (let guard = 0; token && tracks.length < limit && guard < YT_MAX_PAGES; guard += 1) {
    page = await postJson(url, { context, continuation: token }, headers);
    if (collectPage(page)) break;
    const next = continuationToken(page);
    if (next === token) break;
    token = next;
  }

  return { id: playlistId, title, artwork, tracks, total: total ?? tracks.length };
}

const VIEWS_SEGMENT = /^\d[\d.,]*[KMB]?\s*views$/i;
const YEAR_SEGMENT = /^\d{4}$/;

/**
 * Second slot of the byline, where a proper song row keeps its album. Plain
 * videos carry the view count or the release year there instead, and neither
 * reads as an album, so they are left blank rather than stored as one.
 */
function panelAlbum(segments: string[]): string {
  const value = segments[1] ?? '';
  if (!value) return '';
  if (VIEWS_SEGMENT.test(value) || YEAR_SEGMENT.test(value)) return '';
  if (DURATION_SEGMENT.test(value)) return '';
  return value;
}

/**
 * Queue artwork. Panel thumbnails are the biggest `wN-hN` frame unless the row
 * only carries the legacy `…default.jpg` names, which have no crop params —
 * and `hqdefault` is a 4:3 letterbox, so those rows take the square 320px
 * `mqdefault` instead.
 */
function panelArtwork(url: string): string {
  if (/w\d+-h\d+/.test(url)) return url.replace(/w\d+-h\d+/, 'w544-h544');
  if (/[^/]*(?:hq|mq|sd|maxres)?default\.jpg$/.test(url)) {
    return url.replace(/[^/]+$/, 'mqdefault.jpg');
  }
  return url;
}

/**
 * One row of the "Up next" queue. Its byline reads `Artist • Album • Year`,
 * the same segment layout the songs search filter writes, so the splitter
 * built for search reads it unchanged; the runtime lives in `lengthText`
 * rather than in the byline.
 */
function mapPanelItem(item: Record<string, any>): YoutubeTrack | null {
  const videoId = String(item?.videoId ?? '');
  const title = runsText(item?.title);
  if (!videoId || !title) return null;
  // Same denylist as search rows — a podcast or re-upload in the mix or a
  // playlist is dropped before it can reach the queue.
  const videoType = endpointVideoType(item?.navigationEndpoint?.watchEndpoint);
  if (videoType !== null && DROPPED_VIDEO_TYPES.has(videoType)) return null;

  const byline: any[] = item?.longBylineText?.runs ?? item?.shortBylineText?.runs ?? [];
  const segments = subtitleSegments(byline, false);

  const thumbnails: any[] = item?.thumbnail?.thumbnails ?? [];
  const lastThumb = thumbnails[thumbnails.length - 1];

  return {
    id: `yt:${videoId}`,
    source: 'youtube',
    videoId,
    title,
    artist: segments[0] || 'Unknown artist',
    album: panelAlbum(segments),
    artwork: typeof lastThumb?.url === 'string' ? panelArtwork(lastThumb.url) : '',
    duration: toSeconds(runsText(item?.lengthText)),
    ...(videoType ? { musicVideoType: videoType } : null),
  };
}

/**
 * The related-songs list YouTube Music shows under a playing song.
 *
 * `next` on its own only echoes the current video back, so the request also
 * carries `playlistId: 'RD' + videoId` — that prefix asks InnerTube for the
 * auto-generated mix that opens with this song, and that mix is the list
 * (50 rows; the seed itself is the first, and is dropped here).
 */
export async function getYouTubeRelated(videoId: string, limit = 25): Promise<Track[]> {
  const context = { client: { ...WEB_REMIX, hl: 'en', gl: getCountry() } };
  const headers = { 'User-Agent': WEB_USER_AGENT };
  const page = await postJson(
    `${NEXT_API}?key=${SEARCH_KEY}`,
    { context, videoId, playlistId: `RD${videoId}` },
    headers,
  );

  const seen = new Set<string>();
  const tracks: YoutubeTrack[] = [];
  for (const item of collectKey(page, 'playlistPanelVideoRenderer')) {
    const track = mapPanelItem(item);
    if (!track || track.videoId === videoId || seen.has(track.videoId)) continue;
    seen.add(track.videoId);
    tracks.push(track);
    if (tracks.length >= limit) break;
  }

  return tracks;
}

/**
 * Cross-source matching for Up Next. A JioSaavn row has no YouTube id, so the
 * related mix needs the closest YouTube video for the same recording first.
 * Search rows are compared locally; a weak match returns null and the caller
 * keeps the local recommendations instead of queueing a different song.
 */
const MATCH_SCORE_THRESHOLD = 90;
const MATCH_MIN_TITLE_SCORE = 0.9;
const MATCH_CACHE_TTL_MS = 30 * 60 * 1000;
const MATCH_MAX_ENTRIES = 200;

type MatchSource = 'music' | 'video';

const matchCache = new Map<string, { videoId: string | null; expiresAt: number }>();

function pruneMatchCache(): void {
  const now = Date.now();
  for (const [key, entry] of matchCache) {
    if (entry.expiresAt <= now) matchCache.delete(key);
  }
  while (matchCache.size >= MATCH_MAX_ENTRIES) {
    const oldest = matchCache.keys().next().value;
    if (oldest === undefined) break;
    matchCache.delete(oldest);
  }
}

/** Common precomposed Latin accents, including the macrons transliterations use. */
const LATIN_FOLD: Record<string, string> = {
  á: 'a', à: 'a', â: 'a', ä: 'a', ã: 'a', å: 'a', ā: 'a', ă: 'a', ą: 'a',
  é: 'e', è: 'e', ê: 'e', ë: 'e', ē: 'e', ė: 'e', ę: 'e', ě: 'e',
  í: 'i', ì: 'i', î: 'i', ï: 'i', ī: 'i', į: 'i',
  ó: 'o', ò: 'o', ô: 'o', ö: 'o', õ: 'o', ō: 'o', ø: 'o',
  ú: 'u', ù: 'u', û: 'u', ü: 'u', ū: 'u', ų: 'u',
  ç: 'c', ñ: 'n', ý: 'y', ÿ: 'y',
  ś: 's', š: 's', ş: 's', ṣ: 's',
  ł: 'l', đ: 'd', ṭ: 't', ḍ: 'd', ṇ: 'n', ḥ: 'h', ṛ: 'r', ṃ: 'm', ṅ: 'n',
  æ: 'ae', œ: 'oe', ß: 'ss',
};

/** Lowercase, punctuation-free text with Latin diacritics folded away. */
function foldText(value: string): string {
  return normalizeText(value)
    .replace(/[^\x00-\x7F]/g, (char) => LATIN_FOLD[char] ?? char)
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Marketing words that do not identify a different recording. */
const MATCH_TITLE_NOISE =
  /\b(video|song|songs|lyrics?|lyrical|audio|official|full|hd|4k|8k|music|from|feat|ft|with|movie|film|telugu|tamil|hindi|malayalam|kannada|english|version)\b/g;

/**
 * YouTube titles append the movie, channel and quality after `|` or ` - `;
 * compare only the leading song name. Bracketed qualifiers and marketing words
 * are removed too, so `Buttabomma` and `Butta Bomma Video Song (4K)` meet at
 * `buttabomma`.
 */
function coreTitle(value: string): string {
  const firstSegment = value.split(/\s*\|\s*/)[0] ?? '';
  const beforeDash = firstSegment.split(/\s+-\s+/)[0] ?? firstSegment;
  const withoutBrackets = beforeDash.replace(/\([^)]*\)|\[[^\]]*\]/g, ' ');
  return foldText(withoutBrackets)
    .replace(MATCH_TITLE_NOISE, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function editDistance(left: string, right: string): number {
  if (left === right) return 0;
  if (!left) return right.length;
  if (!right) return left.length;
  let previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let i = 1; i <= left.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= right.length; j += 1) {
      const substitution = previous[j - 1] + (left[i - 1] === right[j - 1] ? 0 : 1);
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, substitution);
    }
    previous = current;
  }
  return previous[right.length];
}

/**
 * Fuzzy title similarity in the 0–1 range. Short titles use character distance
 * (`Putta Bomma` vs `Butta Bomma` = 0.90); longer titles also accept a full
 * token overlap so `Aashiqui 2: Tum Hi Ho` still matches `Tum Hi Ho`.
 */
function titleScore(seedTitle: string, candidateTitle: string): number {
  // The seed is already a song name, so keep every word it carries. Only the
  // YouTube row needs marketing words stripped from its display title.
  const seed = foldText(seedTitle);
  const candidate = coreTitle(candidateTitle);
  if (!seed || !candidate) return 0;

  const seedCompact = seed.replace(/ /g, '');
  const candidateCompact = candidate.replace(/ /g, '');
  const compactScore =
    1 - editDistance(seedCompact, candidateCompact) / Math.max(seedCompact.length, candidateCompact.length);

  const seedTokens = seed.split(' ').filter(Boolean);
  if (seedTokens.length < 3) return compactScore;

  const candidateTokens = new Set(candidate.split(' ').filter(Boolean));
  const matched = seedTokens.filter((token) => candidateTokens.has(token)).length;
  return Math.max(compactScore, matched / seedTokens.length);
}

function artistNames(value: string): string[] {
  return value
    .split(/\s*(?:[,;/|&]|\band\b|\bfeat\.?\b|\bft\.?\b)\s*/i)
    .map((name) => foldText(name))
    .filter(Boolean);
}

function artistMatch(seedArtist: string, candidateArtist: string): boolean {
  const seedNames = artistNames(seedArtist);
  const candidateNames = artistNames(candidateArtist);
  const ignored = (name: string) => name === 'unknown artist' || name === 'various artists';
  return seedNames.some(
    (seedName) =>
      !ignored(seedName) &&
      candidateNames.some(
        (candidateName) =>
          !ignored(candidateName) &&
          (seedName === candidateName ||
            (seedName.length >= 4 &&
              candidateName.length >= 4 &&
              (seedName.includes(candidateName) || candidateName.includes(seedName)))),
      ),
  );
}

function albumMatchScore(seedAlbum: string, haystack: string): number {
  const album = foldText(seedAlbum);
  const compactAlbum = album.replace(/ /g, '');
  if (!album || compactAlbum.length < 3 || album === 'unknown') return 0;

  const hay = foldText(haystack);
  if (!hay) return 0;
  if (hay.replace(/ /g, '').includes(compactAlbum)) return 10;

  const albumTokens = album.split(' ').filter(Boolean);
  const hayTokens = new Set(hay.split(' ').filter(Boolean));
  let matched = 0;
  for (const token of albumTokens) {
    if (token.length >= 2 && hayTokens.has(token)) matched += 1;
  }
  return albumTokens.length > 0 && matched / albumTokens.length >= 0.75 ? 8 : 0;
}

const TRUSTED_CHANNEL =
  /(official|music|records|vevo|topic|label|audio|saregama|t-series|tseries|aditya|sony|zee|tips|yrf|yash raj|dharma|eros|universal|warner|capitol|interscope|republic|playback|lahari|mango|think|divo|shemaroo|rajshri|ultra|speed|junglee|sangeet)/i;

function trustedChannel(value: string): boolean {
  return TRUSTED_CHANNEL.test(value);
}

/** Clearly non-song rows that can still carry the seed's title. */
const MATCH_NON_SONG =
  /\b(full movies?|full[- ]length|movie scenes?|clips?|scenes?|trailers?|teasers?|rhymes?|kids?|child(?:ren)?|episodes?|podcasts?|reactions?|status(?:es)?|whatsapp|interviews?|speeches?|press meets?|audio launches?|success meets?|behind the scenes|making)\b/i;

function hasUnallowedNonSong(seedTitle: string, candidateTitle: string): boolean {
  return MATCH_NON_SONG.test(candidateTitle) && !MATCH_NON_SONG.test(seedTitle);
}

const MATCH_DERIVATIVE_WORDS = [
  'remix',
  'dance mix',
  'afro house',
  'chillout mix',
  'chill mix',
  'lofi',
  'lo fi',
  'slowed',
  'reverb',
  '8d',
  'bass boost',
  'mashup',
  'medley',
  'cover',
  'karaoke',
  'instrumental',
  'live',
  'concert',
  'performance',
  'making',
  'behind the scenes',
  'teaser',
  'trailer',
  'reaction',
  'status',
  'episode',
  'dub',
  'rendition',
  'reprise',
  'female version',
  'male version',
  'unplugged',
  'acoustic',
  'piano',
  'violin',
  'flute',
  'jukebox',
];

function hasUnallowedDerivative(seedTitle: string, candidateTitle: string): boolean {
  const seed = foldText(seedTitle);
  const candidate = foldText(candidateTitle);
  return MATCH_DERIVATIVE_WORDS.some((word) => {
    // Suffixes matter: `Remixed`, `Covered`, `Bass Boosted` are still covers.
    const pattern = new RegExp(`\\b${word}\\w*\\b`, 'i');
    return pattern.test(candidate) && !pattern.test(seed);
  });
}

const LANGUAGE_HINTS: { label: string; pattern: RegExp }[] = [
  { label: 'Telugu', pattern: /\btelugu\b/i },
  { label: 'Tamil', pattern: /\btamil\b/i },
  { label: 'Hindi', pattern: /\bhindi\b/i },
  { label: 'Malayalam', pattern: /\bmalayalam\b/i },
  { label: 'Kannada', pattern: /\bkannada\b/i },
  { label: 'Punjabi', pattern: /\bpunjabi\b/i },
  { label: 'English', pattern: /\benglish\b/i },
];

function languageHint(text: string): string | null {
  // Keep language words inside `(From "… - Tamil")`; normalizeText would strip
  // the whole soundtrack tag before the hint could see them.
  const folded = text
    .toLowerCase()
    .replace(/[^a-z]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  for (const { label, pattern } of LANGUAGE_HINTS) {
    if (pattern.test(folded)) return label;
  }
  if (/[\u0C00-\u0C7F]/.test(text)) return 'Telugu';
  if (/[\u0C80-\u0CFF]/.test(text)) return 'Kannada';
  if (/[\u0B80-\u0BFF]/.test(text)) return 'Tamil';
  if (/[\u0D00-\u0D7F]/.test(text)) return 'Malayalam';
  if (/[\u0A00-\u0A7F]/.test(text)) return 'Punjabi';
  if (/[\u0900-\u097F]/.test(text)) return 'Hindi';
  return null;
}

function seedLanguage(track: Track): string | null {
  const tag = foldText(track.language ?? '');
  if (tag) {
    for (const { label } of LANGUAGE_HINTS) {
      if (tag.includes(label.toLowerCase())) return label;
    }
  }
  return languageHint(track.title);
}

function languageCompatible(seed: Track, candidate: YoutubeTrack): boolean {
  const seedLang = seedLanguage(seed);
  const candidateLang = languageHint(`${candidate.title} ${candidate.artist}`);
  return !seedLang || !candidateLang || seedLang === candidateLang;
}

const VIEWS_RE = /([\d.,]+)\s*([KMB])?\s*views?/i;

function parseViewText(value: string): number | undefined {
  const match = VIEWS_RE.exec(value);
  if (!match) return undefined;
  const amount = Number(match[1].replace(/,/g, ''));
  if (!Number.isFinite(amount)) return undefined;
  const suffix = match[2]?.toUpperCase();
  const scale = suffix === 'K' ? 1e3 : suffix === 'M' ? 1e6 : suffix === 'B' ? 1e9 : 1;
  const views = amount * scale;
  return Number.isFinite(views) && views > 0 ? views : undefined;
}

/** One regular-YouTube `videoRenderer`; search rows use a different shape. */
function mapVideoItem(item: Record<string, any>): YoutubeTrack | null {
  const videoId = String(item?.videoId ?? '');
  const title = runsText(item?.title);
  if (!videoId || !title) return null;
  if (item?.upcomingEventData) return null;

  const badges: any[] = Array.isArray(item?.badges) ? item.badges : [];
  if (badges.some((badge: any) => /live/i.test(String(badge?.metadataBadgeRenderer?.label ?? '')))) {
    return null;
  }

  const thumbnails: any[] = item?.thumbnail?.thumbnails ?? [];
  const lastThumb = thumbnails[thumbnails.length - 1];
  return {
    id: `yt:${videoId}`,
    source: 'youtube',
    videoId,
    title,
    artist: runsText(item?.ownerText) || runsText(item?.longBylineText) || 'Unknown artist',
    album: '',
    artwork: typeof lastThumb?.url === 'string' ? panelArtwork(lastThumb.url) : '',
    duration: toSeconds(item?.lengthText?.simpleText ?? runsText(item?.lengthText)),
    playCount: parseViewText(item?.viewCountText?.simpleText ?? runsText(item?.viewCountText)),
  };
}

/**
 * Regular YouTube search on the same InnerTube host the rest of this module
 * uses. The WEB client returns `videoRenderer` rows (official videos, lyric
 * uploads, movies and clips); the Songs filter is a YouTube Music concept and
 * does not apply here.
 */
async function searchYouTubeVideos(query: string, limit = 15): Promise<YoutubeTrack[]> {
  const context = { client: { ...WEB_CLIENT, hl: 'en', gl: getCountry() } };
  const headers = { 'User-Agent': WEB_USER_AGENT };
  const page = await postJson(`${SEARCH_API}?key=${SEARCH_KEY}`, { context, query }, headers);

  const visitor = page?.responseContext?.visitorData;
  if (typeof visitor === 'string' && visitor) visitorData = visitor;

  const seen = new Set<string>();
  const tracks: YoutubeTrack[] = [];
  for (const item of collectKey(page, 'videoRenderer')) {
    const track = mapVideoItem(item);
    if (!track || seen.has(track.videoId)) continue;
    seen.add(track.videoId);
    tracks.push(track);
    if (tracks.length >= limit) break;
  }
  return tracks;
}

function durationScore(seedDuration: number, candidateDuration: number): number {
  if (!seedDuration || !candidateDuration) return 0;
  const diff = Math.abs(seedDuration - candidateDuration);
  if (diff <= 3) return 8;
  if (diff <= 8) return 6;
  if (diff <= 15) return 3;
  if (diff <= 30) return 1;
  if (diff <= 45) return 0;
  if (diff <= 60) return -15;
  return -30;
}

function viewScore(playCount?: number): number {
  if (!playCount || playCount <= 0) return 0;
  return Math.log10(playCount + 1) * 2.5;
}

function scoreCandidate(seed: Track, candidate: YoutubeTrack, source: MatchSource): number | null {
  if (!languageCompatible(seed, candidate)) return null;
  if (hasUnallowedNonSong(seed.title, candidate.title)) return null;
  if (hasUnallowedDerivative(seed.title, candidate.title)) return null;
  if (seed.duration > 0 && candidate.duration > 0 && candidate.duration < seed.duration * 0.5) {
    return null;
  }
  if (candidate.duration > 20 * 60) return null;

  const title = titleScore(seed.title, candidate.title);
  if (title < MATCH_MIN_TITLE_SCORE) return null;

  const artist = artistMatch(seed.artist, candidate.artist);
  const album = albumMatchScore(seed.album, `${candidate.title} ${candidate.album} ${candidate.artist}`);
  const trusted = trustedChannel(candidate.artist) || trustedChannel(candidate.title);

  // A 0.90 score is exactly what Putta Bomma and Butta Bomma produce. Without
  // an independent artist/album signal that is a different song, not a typo.
  if (title < 0.95 && !artist && album === 0) return null;

  if (source === 'music') {
    if (!artist && album === 0) return null;
  } else if (!artist && album === 0 && !(title >= 0.95 && trusted)) {
    return null;
  }

  let score = title * 100 + durationScore(seed.duration, candidate.duration) + viewScore(candidate.playCount);
  if (artist) score += 12;
  score += album;
  if (trusted) score += 8;
  if (source === 'music') score += 4;
  return score;
}

function pickBestMatch(
  seed: Track,
  candidates: Track[],
  source: MatchSource,
): YoutubeTrack | null {
  let best: { track: YoutubeTrack; score: number } | null = null;
  const seen = new Set<string>();
  for (const candidate of candidates) {
    if (candidate.source !== 'youtube') continue;
    if (seen.has(candidate.videoId)) continue;
    seen.add(candidate.videoId);
    const score = scoreCandidate(seed, candidate, source);
    if (score === null || score < MATCH_SCORE_THRESHOLD) continue;
    if (
      !best ||
      score > best.score ||
      (score === best.score && (candidate.playCount ?? 0) > (best.track.playCount ?? 0))
    ) {
      best = { track: candidate, score };
    }
  }
  return best?.track ?? null;
}

function matchCacheKey(track: Track): string {
  return [
    foldText(track.title),
    foldText(track.artist),
    foldText(track.album),
    foldText(track.language ?? ''),
    String(track.duration),
  ].join('|');
}

/**
 * YouTube Music Songs first, then regular YouTube with title + artist and
 * title + language. The top five are not trusted by position: every row is
 * scored, and only a confident same-recording match supplies a video id.
 */
async function searchForYouTubeMatch(seed: Track): Promise<string | null> {
  const title = foldText(seed.title) || seed.title;
  const artist = seed.artist && !/unknown/i.test(seed.artist) ? seed.artist : '';
  const musicQuery = [title, artist].filter(Boolean).join(' ').trim();
  if (!musicQuery) return null;

  const music = await searchYouTube(musicQuery, 12).catch((): Track[] => []);
  const musicBest = pickBestMatch(seed, music, 'music');
  if (musicBest) return musicBest.videoId;

  const language = seedLanguage(seed);
  const languageQuery = language ? `${title} ${language}` : title;
  const queries = musicQuery === languageQuery ? [musicQuery] : [musicQuery, languageQuery];
  const pages = await Promise.allSettled(queries.map((query) => searchYouTubeVideos(query, 15)));
  const candidates: Track[] = [];
  for (const page of pages) {
    if (page.status === 'fulfilled') candidates.push(...page.value);
  }

  return pickBestMatch(seed, candidates, 'video')?.videoId ?? null;
}

async function findYouTubeMatch(track: Track): Promise<string | null> {
  if (track.source === 'youtube') return track.videoId;

  const key = matchCacheKey(track);
  const cached = matchCache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.videoId;

  const videoId = await searchForYouTubeMatch(track);
  pruneMatchCache();
  matchCache.set(key, { videoId, expiresAt: Date.now() + MATCH_CACHE_TTL_MS });
  return videoId;
}

/**
 * Related mix for any source. YouTube rows already carry the id; JioSaavn
 * rows are matched to the same recording first. Returns [] when no confident
 * match exists, so the player keeps its local recommendations.
 */
export async function getYouTubeRelatedForTrack(track: Track, limit = 25): Promise<Track[]> {
  const videoId = await findYouTubeMatch(track);
  if (!videoId) return [];
  return getYouTubeRelated(videoId, limit);
}

export async function resolveYouTubeStream(
  videoId: string,
  refresh = false,
): Promise<YouTubeStream> {
  // A stall retry asks for a genuinely new URL — the cached one is the very
  // link the CDN just refused.
  if (refresh) streamCache.delete(videoId);
  const cached = streamCache.get(videoId);
  if (cached && cached.expiresAt > Date.now()) return { url: cached.url, duration: cached.duration };

  // Three attempts: a stale visitor token or a refused CDN URL fails one
  // attempt, refreshes the token, and retries — a stall beats a dead song.
  let lastError = 'Playback unavailable.';
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) visitorData = null;
    const token = await ensureVisitorData();
    const data = await postJson(
      PLAYER_API,
      {
        context: {
          client: {
            ...VISIONOS,
            userAgent: VISIONOS_USER_AGENT,
            hl: 'en',
            gl: getCountry(),
            visitorData: token,
          },
        },
        videoId,
        contentCheckOk: true,
        racyCheckOk: true,
      },
      {
        'User-Agent': VISIONOS_USER_AGENT,
        'X-YouTube-Client-Name': '101',
        'X-YouTube-Client-Version': VISIONOS.clientVersion,
        'X-Goog-Visitor-Id': token,
      },
    );

    const status: string | undefined = data?.playabilityStatus?.status;
    if (status === 'OK') {
      const url = pickAudioUrl(data);
      if (url) {
        // No liveness probe here. The mix regularly hands back URLs the CDN
        // then refuses, but probing every tap cost a round-trip (~half a
        // second) on EVERY play, including the ~90% that were fine. Play it
        // directly instead and let the player's stall watchdog re-resolve
        // with a fresh visitor token if the audio never actually starts.
        const duration = Number(data?.videoDetails?.lengthSeconds ?? 0) || 0;
        pruneStreamCache();
        streamCache.set(videoId, { url, duration, expiresAt: Date.now() + STREAM_CACHE_TTL_MS });
        return { url, duration };
      }
      lastError = 'This video has no downloadable audio stream.';
      break;
    }
    lastError = data?.playabilityStatus?.reason || `Playback unavailable (${status ?? 'unknown error'}).`;
    if (status === 'LOGIN_REQUIRED' && attempt === 0) {
      visitorData = null;
      continue;
    }
    // Any other non-OK answer on the first attempt gets one retry with a fresh
    // token too — a stale visitor token surfaces as an opaque error status, and
    // bailing here is what left the loop below with nothing to retry.
    if (attempt === 0) {
      visitorData = null;
      continue;
    }
    break;
  }
  throw new Error(lastError);
}

type YouTubeOEmbed = {
  title?: unknown;
  author_name?: unknown;
  thumbnail_url?: unknown;
};

async function fetchYouTubeOEmbed(videoId: string): Promise<YouTubeOEmbed> {
  const target = `https://www.youtube.com/oembed?url=${encodeURIComponent(
    `https://www.youtube.com/watch?v=${videoId}`,
  )}&format=json`;
  const url = IS_WEB ? pageProxyUrl(target) : target;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) {
      throw new Error('That YouTube video is unavailable.');
    }
    const data = (await response.json()) as YouTubeOEmbed;
    const title = typeof data?.title === 'string' ? data.title.trim() : '';
    if (!title) {
      throw new Error('That YouTube video is unavailable.');
    }
    return data;
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      throw new Error('YouTube took too long to respond.');
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Resolves a single YouTube video for chat playback: title/artist/artwork from
 * oEmbed, duration and playability from the same stream resolver the player
 * uses. The preflight also warms the stream cache, so tapping play is instant.
 */
export async function getYouTubeVideo(videoId: string): Promise<YoutubeTrack> {
  const [stream, meta] = await Promise.all([
    resolveYouTubeStream(videoId),
    fetchYouTubeOEmbed(videoId).catch(() => null),
  ]);
  const title = meta && typeof meta.title === 'string' ? meta.title.trim() : '';
  const artist = meta && typeof meta.author_name === 'string' ? meta.author_name.trim() : '';
  const artwork = meta && typeof meta.thumbnail_url === 'string' ? meta.thumbnail_url : '';
  return {
    id: `yt:${videoId}`,
    source: 'youtube',
    videoId,
    title: title || 'YouTube video',
    artist: artist || 'Unknown artist',
    album: '',
    artwork,
    duration: stream.duration,
    permaUrl: `https://www.youtube.com/watch?v=${videoId}`,
  };
}

export interface YouTubeStats {
  likeCount: number;
  viewCount: number;
  publishDate: string;
}

const STATS_CACHE_TTL_MS = 30 * 60 * 1000;
const statsCache = new Map<string, { stats: YouTubeStats; expiresAt: number }>();

function pruneStatsCache(): void {
  const now = Date.now();
  for (const [key, entry] of statsCache) {
    if (entry.expiresAt <= now) statsCache.delete(key);
  }
  while (statsCache.size >= STATS_MAX_ENTRIES) {
    const oldest = statsCache.keys().next().value;
    if (oldest === undefined) break;
    statsCache.delete(oldest);
  }
}

/** JS-cache inventory for the cache inspector screen. */
export function statsCacheStats(): { entries: number; bytes: number } {
  return { entries: statsCache.size, bytes: statsCache.size * 120 };
}

export function clearStatsCache(): void {
  statsCache.clear();
}

/**
 * Likes, exact view count and publish date — none of which the WEB_REMIX
 * search rows or the VISIONOS streaming client expose. Only the WEB client's
 * player microformat carries them, so this is one extra metadata-only request
 * per video, cached for 30 minutes. Throws on network/API failure; callers
 * treat likes as optional UI and swallow the error.
 */
export async function getYouTubeStats(videoId: string): Promise<YouTubeStats> {
  const cached = statsCache.get(videoId);
  if (cached && cached.expiresAt > Date.now()) return cached.stats;

  const data = await postJson(
    PLAYER_API,
    {
      context: {
        client: {
          ...WEB_CLIENT,
          hl: 'en',
          gl: getCountry(),
        },
      },
      videoId,
      contentCheckOk: true,
      racyCheckOk: true,
    },
    {
      'User-Agent': WEB_USER_AGENT,
      'X-YouTube-Client-Name': '1',
      'X-YouTube-Client-Version': WEB_CLIENT.clientVersion,
    },
  );

  const micro = data?.microformat?.playerMicroformatRenderer;
  const likeCount = Number(micro?.likeCount);
  const viewCount = Number(micro?.viewCount);
  const publishDate = typeof micro?.publishDate === 'string' ? micro.publishDate : '';

  if (!Number.isFinite(likeCount) && !Number.isFinite(viewCount)) {
    throw new Error('YouTube returned no stats for this video.');
  }

  const stats: YouTubeStats = {
    likeCount: Number.isFinite(likeCount) ? likeCount : 0,
    viewCount: Number.isFinite(viewCount) ? viewCount : 0,
    publishDate,
  };
  pruneStatsCache();
  statsCache.set(videoId, { stats, expiresAt: Date.now() + STATS_CACHE_TTL_MS });
  return stats;
}
