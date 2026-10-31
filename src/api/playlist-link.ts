import { getPlaylistTracks, type Playlist } from './jiosaavn';
import type { Track } from './types';
import { IS_WEB, pageProxyUrl } from './web-proxy';
import { getYouTubePlaylist, parseYouTubePlaylistId } from './youtube';

export type PlaylistSource = 'jiosaavn' | 'youtube';

/** Resolved metadata for a playlist the user pasted as a link. */
export type ResolvedPlaylist = {
  source: PlaylistSource;
  url: string;
  /** JioSaavn listid, or the YouTube playlist id. */
  refId: string;
  title: string;
  artwork: string;
  count: number;
  /** The fetched queue, so chat can start playing without a second fetch. */
  tracks: Track[];
};

const PAGE_HEADERS = {
  Referer: 'https://www.jiosaavn.com',
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
};

const REQUEST_TIMEOUT_MS = 12_000;

/**
 * Reads the listid out of a JioSaavn playlist page. Their share links
 * (`/featured/<slug>/<token>`) don't carry the id, but the page embeds it.
 */
async function fetchJiosaavnListId(url: string): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  // Page HTML has no CORS headers either, so web scrapes via the dev proxy.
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
    const match = /"listid"\s*:\s*"(\d+)"/.exec(html) ?? /listid=(\d+)/.exec(html);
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

function normalizeInput(input: string): string {
  const trimmed = input.trim().replace(/^["'<]+|["'>]+$/g, '');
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
 * Turns whatever the user pasted into a saved-playlist record: a JioSaavn
 * playlist page or a YouTube link (playlist / watch / youtu.be / bare id).
 */
export async function resolvePlaylistLink(input: string): Promise<ResolvedPlaylist> {
  const url = normalizeInput(input);
  if (!url) {
    throw new Error('Paste a playlist link first.');
  }

  const host = hostOf(url);

  if (host === 'youtube.com' || host === 'music.youtube.com' || host === 'youtu.be') {
    const playlistId = parseYouTubePlaylistId(url);
    if (!playlistId) {
      throw new Error('That YouTube link has no playlist in it. Open the playlist and copy its link.');
    }
    // Match the playlist screen's cap. The old 200-row chat limit silently
    // truncated long YouTube playlists, so "play this playlist" and the saved
    // playlist disagreed about how many songs existed.
    const playlist = await getYouTubePlaylist(playlistId, 2000);
    return {
      source: 'youtube',
      url: `https://www.youtube.com/playlist?list=${playlistId}`,
      refId: playlistId,
      title: playlist.title,
      artwork: playlist.artwork,
      count: playlist.total || playlist.tracks.length,
      tracks: playlist.tracks,
    };
  }

  if (host === 'jiosaavn.com' || host.endsWith('.jiosaavn.com')) {
    if (/(^|\/)song\//.test(new URL(url).pathname)) {
      throw new Error("That's a song link — open the playlist's link instead.");
    }
    const listId = await fetchJiosaavnListId(url);
    if (!listId) {
      throw new Error("Couldn't find a playlist in that link.");
    }
    const playlist: Playlist = await getPlaylistTracks(listId, true);
    return {
      source: 'jiosaavn',
      url,
      refId: listId,
      title: playlist.title,
      artwork: playlist.artwork ?? '',
      count: playlist.tracks.length,
      tracks: playlist.tracks,
    };
  }

  throw new Error('Only JioSaavn and YouTube playlist links are supported.');
}
