import { getLanguage, languageLabel } from '@/state/preferences';
import { normalizeText } from '@/utils/track-text';

import { getAlbumTracks, searchAlbums, type Album, type Playlist } from './jiosaavn';
import type { Track } from './types';

/**
 * Movie soundtrack lookup for the chat tool.
 *
 * The profile language is the single source of truth: a query with no album in
 * that language is a miss, never a reason to answer in another language.
 * JioSaavn's album search already indexes soundtrack albums by film name, so
 * this is search → score → album details, with the noise (singles, covers,
 * tribute/karaoke records) scored out.
 */

export type MovieSong = {
  title: string;
  artist: string;
  duration: number;
  url: string;
};

export type MovieSongsResult =
  | {
      found: true;
      album: {
        title: string;
        artist: string;
        year: string;
        language: string;
        url: string;
      };
      songs: MovieSong[];
      /** Full album length, even when `songs` is capped for the model. */
      totalSongs: number;
    }
  | {
      found: false;
      /** The cleaned query, echoed back so the tool result reads naturally. */
      movie: string;
      /** Profile language as a display label, e.g. `Telugu`. */
      language: string;
    };

const LANGUAGE_WORDS = [
  'hindi',
  'telugu',
  'tamil',
  'english',
  'kannada',
  'malayalam',
  'punjabi',
  'marathi',
  'bengali',
  'gujarati',
  'urdu',
  'bhojpuri',
] as const;

const LANGUAGE_WORD_SET = new Set<string>(LANGUAGE_WORDS);

/**
 * Format phrases are stripped anywhere in the title, but language words only
 * as a suffix: "Hindi Medium" must keep both words, while "Jawan (Hindi)" and
 * "Jawan - Original Motion Picture Soundtrack" both reduce to "jawan".
 */
const FORMAT_PHRASES = [
  'original motion picture soundtrack',
  'motion picture soundtrack',
  'original soundtrack',
  'original score',
  'soundtrack',
  'ost',
  'deluxe edition',
  'special edition',
] as const;

/** A "single" masquerading as an album: `Ammayi (From "ANIMAL")`. */
const SINGLE_TAG = /\(\s*from\s+/i;
const NOISE =
  /\b(cover|tribute|karaoke|instrumental|lofi|lo-fi|remix|mashup|nightcore|8d audio)\b/i;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function stripFormatPhrases(value: string): string {
  let text = value;
  for (const phrase of FORMAT_PHRASES) {
    text = text.replace(new RegExp(`\\b${escapeRegExp(phrase)}\\b`, 'g'), ' ');
  }
  return text.replace(/\s+/g, ' ').trim();
}

function stripLanguageSuffix(value: string): string {
  const words = value.split(' ').filter(Boolean);
  while (words.length > 1) {
    const last = words[words.length - 1] ?? '';
    if (!LANGUAGE_WORD_SET.has(last)) break;
    words.pop();
  }
  return words.join(' ');
}

/** The comparable film title: no language tag, no soundtrack boilerplate. */
function baseTitle(value: string): string {
  let text = normalizeText(value).replace(/\b(?:version|dubbed|audio)\b/g, ' ');
  for (let index = 0; index < 3; index += 1) {
    const before = text;
    text = stripLanguageSuffix(stripFormatPhrases(text));
    if (text === before) break;
  }
  return text;
}

function tokenOverlap(query: string, title: string): number {
  const queryWords = query.split(' ').filter(Boolean);
  if (queryWords.length === 0) return 0;
  const titleWords = new Set(title.split(' ').filter(Boolean));
  let matched = 0;
  for (const word of queryWords) {
    if (titleWords.has(word)) matched += 1;
  }
  return matched / queryWords.length;
}

/** 0 means "not the same film"; higher is a better title match. */
function titleScore(query: string, title: string): number {
  const wanted = baseTitle(query);
  const candidate = baseTitle(title);
  if (!wanted || !candidate) return 0;
  if (wanted === candidate) return 100;
  if (candidate.startsWith(`${wanted} `) || wanted.startsWith(`${candidate} `)) return 70;
  const overlap = tokenOverlap(wanted, candidate);
  if (overlap >= 0.999) return 60;
  if (overlap >= 0.75) return 35;
  if (overlap >= 0.5) return 15;
  return 0;
}

/** JioSaavn tags albums with `language`; fall back to a title suffix. */
function albumLanguages(album: Album): string[] {
  const tagged = album.language
    .split(/[,/&]+/)
    .map((value) => value.trim())
    .filter(Boolean);
  if (tagged.length > 0) return tagged;

  const title = normalizeText(album.title);
  return LANGUAGE_WORDS.filter((word) => new RegExp(`\\b${word}\\b`).test(title));
}

function albumMatchesLanguage(album: Album, target: string): boolean {
  return albumLanguages(album).includes(target);
}

function scoreAlbum(query: string, album: Album, target: string): number {
  const base = titleScore(query, album.title);
  if (base === 0) return 0;

  let score = base;
  if (SINGLE_TAG.test(album.title)) score -= 90;
  if (NOISE.test(`${album.title} ${album.artist}`)) score -= 70;
  if (album.language.toLowerCase().includes(target)) score += 20;

  // Prefer the newest edition when two albums carry the same film title.
  const year = Number(album.year);
  if (Number.isFinite(year) && year > 1900) {
    score += Math.min(8, Math.max(0, (year - 1990) / 5));
  }
  return score;
}

type CacheEntry = { value: MovieSongsResult; expiresAt: number };

/**
 * A soundtrack album has a full track list; 1–2 song "albums" are singles,
 * promo cuts or unrelated records that happen to share the film's name. When
 * every candidate is below this, the lookup is a miss rather than a wrong pick.
 */
const MIN_SOUNDTRACK_SONGS = 3;

const CACHE_TTL_MS = 30 * 60_000;
const CACHE_MAX_ENTRIES = 40;
const cache = new Map<string, CacheEntry>();

async function cached(
  key: string,
  loader: () => Promise<MovieSongsResult>,
): Promise<MovieSongsResult> {
  const hit = cache.get(key);
  if (hit && hit.expiresAt > Date.now()) return hit.value;

  const value = await loader();
  const now = Date.now();
  for (const [entryKey, entry] of cache) {
    if (entry.expiresAt <= now) cache.delete(entryKey);
  }
  while (cache.size >= CACHE_MAX_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
  cache.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
  return value;
}

async function loadMovieSongs(
  query: string,
  target: string,
  displayLabel: string,
): Promise<MovieSongsResult> {
  const albums = new Map<string, Album>();
  const collect = (items: Album[]) => {
    for (const album of items) {
      if (album.id && !albums.has(album.id)) albums.set(album.id, album);
    }
  };

  collect(await searchAlbums(query, 20));
  if (![...albums.values()].some((album) => albumMatchesLanguage(album, target))) {
    // A native-language edition is often only surfaced when the language is
    // part of the query ("Jawan Telugu"), so one retry is worth the request.
    await searchAlbums(`${query} ${displayLabel}`, 20).then(collect, () => undefined);
  }

  const ranked = [...albums.values()]
    .filter((album) => albumMatchesLanguage(album, target))
    .map((album) => ({ album, score: scoreAlbum(query, album, target) }))
    .filter((item) => item.score > 0)
    .sort((left, right) => right.score - left.score)
    .slice(0, 3);

  // Candidates are already ordered by title match, so the first one with a
  // real track list wins; singles are skipped rather than chosen as a runner-up.
  let best: { album: Album; tracks: Track[] } | null = null;
  for (const { album } of ranked) {
    let details: Playlist;
    try {
      details = await getAlbumTracks(album.id);
    } catch {
      continue;
    }
    const playable = details.tracks.filter((track) => Boolean(track.permaUrl));
    if (playable.length < MIN_SOUNDTRACK_SONGS) continue;
    best = { album, tracks: playable };
    break;
  }

  if (!best) return { found: false, movie: query, language: displayLabel };

  return {
    found: true,
    album: {
      title: best.album.title,
      artist: best.album.artist,
      year: best.album.year,
      language: best.album.language || target,
      url: best.album.permaUrl,
    },
    songs: best.tracks.map((track) => ({
      title: track.title,
      artist: track.artist,
      duration: track.duration,
      url: track.permaUrl ?? '',
    })),
    totalSongs: best.tracks.length,
  };
}

/**
 * Looks up a film's soundtrack in the profile language only. `limit` caps the
 * rows returned; the cache always holds the full album so a longer follow-up
 * request costs nothing.
 */
export async function getMovieSongs(movie: string, limit = 15): Promise<MovieSongsResult> {
  const query = movie.trim().replace(/\s+/g, ' ');
  // `target` is JioSaavn's lower-case tag; `displayLabel` is what the model and
  // the cache stats read as user-facing text.
  const displayLabel = languageLabel(getLanguage());
  const target = displayLabel.toLowerCase();
  if (!query) return { found: false, movie: '', language: displayLabel };

  const safeLimit = Math.min(30, Math.max(1, Math.round(limit)));
  const key = `${normalizeText(query)}|${target}`;
  const full = await cached(key, () => loadMovieSongs(query, target, displayLabel));
  if (!full.found) return full;
  return { ...full, songs: full.songs.slice(0, safeLimit) };
}

export function movieSongsCacheStats(): { entries: number; bytes: number } {
  let bytes = 0;
  for (const entry of cache.values()) {
    try {
      bytes += JSON.stringify(entry.value).length * 2;
    } catch {
      // best effort — a value that cannot serialize has no useful estimate
    }
  }
  return { entries: cache.size, bytes };
}

export function clearMovieSongsCache(): void {
  cache.clear();
}
