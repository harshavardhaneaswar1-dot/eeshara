import { getAlbumTracks, getSongById, searchTracks } from './jiosaavn';
import { resolvePlaylistLink, type ResolvedPlaylist } from './playlist-link';
import type { Track } from './types';
import { IS_WEB, pageProxyUrl } from './web-proxy';
import { getYouTubeVideo, parseYouTubeVideoId } from './youtube';

export type ResolvedMusic =
  | { kind: 'track'; track: Track }
  | { kind: 'playlist'; playlist: ResolvedPlaylist };

const PAGE_HEADERS = {
  Referer: 'https://www.jiosaavn.com',
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
};

const REQUEST_TIMEOUT_MS = 12_000;

function normalizeInput(input: string): string {
  const trimmed = input.trim().replace(/^["'<]+|["'>]+$/g, '').replace(/&amp;/g, '&');
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^(www\.|m\.)?(jiosaavn\.com|youtube\.com|music\.youtube\.com|youtu\.be)\//i.test(trimmed)) {
    return `https://${trimmed}`;
  }
  return trimmed;
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\.|^m\./, '').toLowerCase();
  } catch {
    return '';
  }
}

/**
 * True when the text is a pasted JioSaavn or YouTube page URL — with or
 * without the scheme. Search uses this to route link submissions straight to
 * the player instead of running them through the song-title search APIs.
 */
export function isMusicLinkQuery(input: string): boolean {
  const url = normalizeInput(input);
  if (!/^https?:\/\//i.test(url)) return false;
  const host = hostOf(url);
  return (
    host === 'youtube.com' ||
    host === 'music.youtube.com' ||
    host === 'youtu.be' ||
    host === 'jiosaavn.com' ||
    host.endsWith('.jiosaavn.com')
  );
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function pathParts(url: string): string[] {
  try {
    return new URL(url).pathname.split('/').filter(Boolean);
  } catch {
    return [];
  }
}

/**
 * Reads the song id out of a JioSaavn song page. The link ends in a share
 * token (`/song/kesariya/AgIAQyBeWlI`), not the id, but the embedded song
 * object carries both — the id sits within a few hundred characters of the
 * matching `perma_url`.
 */
async function fetchJiosaavnSongId(url: string): Promise<string | null> {
  const token = pathParts(url).pop() ?? '';
  if (!token) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  // Page HTML has no CORS headers, so web scrapes via the dev proxy.
  const target = IS_WEB ? pageProxyUrl(url) : url;
  const init = IS_WEB
    ? { signal: controller.signal }
    : { headers: PAGE_HEADERS, signal: controller.signal };
  try {
    const response = await fetch(target, init);
    if (!response.ok) {
      throw new Error(`That link did not load (HTTP ${response.status}).`);
    }
    const html = await response.text();
    const escaped = escapeRegExp(token);
    const before = new RegExp(
      `"id"\\s*:\\s*"([^"]+)"[\\s\\S]{0,600}?"perma_url"\\s*:\\s*"[^"]*${escaped}[^"]*"`,
    ).exec(html);
    if (before) return before[1];
    const after = new RegExp(
      `"perma_url"\\s*:\\s*"[^"]*${escaped}[^"]*"[\\s\\S]{0,600}?"id"\\s*:\\s*"([^"]+)"`,
    ).exec(html);
    return after ? after[1] : null;
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      throw new Error('That link took too long to load.');
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

async function resolveJiosaavnSong(url: string): Promise<Track> {
  const parts = pathParts(url);
  const token = parts[parts.length - 1] ?? '';

  // The page scrape is the reliable path; if it fails, search by the slug and
  // match the exact share token in the permalink before giving up.
  try {
    const id = await fetchJiosaavnSongId(url);
    if (id) {
      const track = await getSongById(id);
      if (track) return track;
    }
  } catch {
    // Fall through to the search fallback.
  }

  const slug = (parts[1] ?? '').replace(/-/g, ' ').trim();
  if (slug) {
    const results = await searchTracks(slug, 30);
    const match = results.find((track) => track.permaUrl?.endsWith(`/${token}`));
    if (match) return match;
  }

  throw new Error("Couldn't find that JioSaavn song. Open the song and copy its link again.");
}

/**
 * Reads the numeric album id out of a JioSaavn album page. The share URL
 * (`/album/<slug>/<token>`) carries only a token; the page embeds the id that
 * `content.getAlbumDetails` expects.
 */
async function fetchJiosaavnAlbumId(url: string): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  const target = IS_WEB ? pageProxyUrl(url) : url;
  const init = IS_WEB
    ? { signal: controller.signal }
    : { headers: PAGE_HEADERS, signal: controller.signal };
  try {
    const response = await fetch(target, init);
    if (!response.ok) {
      throw new Error(`That link did not load (HTTP ${response.status}).`);
    }
    const html = await response.text();
    const match = /"albumid"\s*:\s*"(\d+)"/.exec(html);
    return match ? match[1] : null;
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      throw new Error('That link took too long to load.');
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

async function resolveJiosaavnAlbum(url: string): Promise<ResolvedPlaylist> {
  const albumId = await fetchJiosaavnAlbumId(url);
  if (!albumId) {
    throw new Error("Couldn't find that album. Open the album and copy its link again.");
  }
  const album = await getAlbumTracks(albumId);
  if (album.tracks.length === 0) {
    throw new Error('That album has no playable songs.');
  }
  return {
    source: 'jiosaavn',
    url,
    refId: albumId,
    title: album.title,
    artwork: album.artwork ?? '',
    count: album.tracks.length,
    tracks: album.tracks,
  };
}

/**
 * Resolves a pasted music link into either one track or a playlist. JioSaavn
 * song pages become a single track; YouTube watch/shorts links become a single
 * video; `/playlist?list=…` and JioSaavn playlist pages load the full queue,
 * and a JioSaavn album page loads its whole soundtrack.
 */
export async function resolveMusicLink(input: string): Promise<ResolvedMusic> {
  const url = normalizeInput(input);
  if (!url) {
    throw new Error('Paste a JioSaavn or YouTube link first.');
  }

  const host = hostOf(url);

  if (host === 'youtube.com' || host === 'music.youtube.com' || host === 'youtu.be') {
    const videoId = parseYouTubeVideoId(url);
    if (videoId) {
      return { kind: 'track', track: await getYouTubeVideo(videoId) };
    }
    return { kind: 'playlist', playlist: await resolvePlaylistLink(url) };
  }

  if (host === 'jiosaavn.com' || host.endsWith('.jiosaavn.com')) {
    const kind = (pathParts(url)[0] ?? '').toLowerCase();
    if (kind === 'song') {
      return { kind: 'track', track: await resolveJiosaavnSong(url) };
    }
    if (kind === 'album') {
      return { kind: 'playlist', playlist: await resolveJiosaavnAlbum(url) };
    }
    return { kind: 'playlist', playlist: await resolvePlaylistLink(url) };
  }

  throw new Error('Only JioSaavn and YouTube links are supported.');
}
