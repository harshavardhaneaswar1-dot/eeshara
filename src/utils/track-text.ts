import type { Track } from '@/api/types';

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  apos: "'",
  gt: '>',
  lt: '<',
  nbsp: ' ',
  quot: '"',
  // Gaana lyric markup uses typographic entities (`&rsquo;`), and JioSaavn
  // occasionally ships the same marks escaped in titles.
  rsquo: '\u2019',
  lsquo: '\u2018',
  rdquo: '\u201d',
  ldquo: '\u201c',
  mdash: '\u2014',
  ndash: '\u2013',
  hellip: '\u2026',
};

/**
 * JioSaavn ships titles and artist credits HTML-escaped (`&quot;`, `&#39;`).
 * React Native renders those literally, so every string coming out of that API
 * is decoded before it reaches state or the UI.
 */
export function decodeEntities(input: string): string {
  if (!input || !input.includes('&')) return input;
  const codePoint = (value: number) =>
    Number.isFinite(value) && value > 0 && value <= 0x10ffff ? String.fromCodePoint(value) : '';
  return input
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => codePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => codePoint(parseInt(dec, 10)))
    .replace(/&([a-z]+);/gi, (match, name: string) => NAMED_ENTITIES[name.toLowerCase()] ?? match);
}

/** ASCII punctuation, whitespace and the typographic marks the APIs emit. */
const KEY_NOISE = /[\s!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~–—‘’“”…]+/g;

/** `Tum Hi Ho (From "Aashiqui 2")` and `Tum Hi Ho` are the same recording. */
export const SOUNDTRACK_TAG = /\(\s*from\s+[^()]*\)/gi;

/** Splits `Pritam, Arijit Singh & Shilpa Rao` into individual artist names. */
const ARTIST_SPLIT = /\s*(?:[,;/|]|\bfeat\.?\b|\bft\.?\b|\band\b)\s*/gi;

export function normalizeText(value: string): string {
  return decodeEntities(value)
    .replace(SOUNDTRACK_TAG, ' ')
    .toLowerCase()
    .replace(KEY_NOISE, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function artistNames(value: string): Set<string> {
  return new Set(
    decodeEntities(value)
      .toLowerCase()
      .split(ARTIST_SPLIT)
      .map((name) => name.replace(KEY_NOISE, ' ').replace(/\s+/g, ' ').trim())
      .filter(Boolean),
  );
}

function isSubset(smaller: Set<string>, larger: Set<string>): boolean {
  for (const name of smaller) if (!larger.has(name)) return false;
  return true;
}

/** True when the two credits describe the same song: identical, or one is a
 *  trimmed version of the other — compilation uploads credit an extra composer
 *  or drop the featured artist for the very same recording. */
function sameArtists(left: Set<string>, right: Set<string>): boolean {
  if (left.size === 0 || right.size === 0) return true;
  return isSubset(left, right) || isSubset(right, left);
}

/**
 * Keeps the first occurrence of each recording, preserving the incoming order.
 * Two rows collapse when the normalized title matches and one artist credit
 * contains the other, so `Mast Magan` and `Mast Magan (From "2 States")` land
 * once while genuinely different songs — `Kesariya` vs `Kesariya (Lofi Flip)` —
 * both survive.
 *
 * Exposed as a stateful filter too, so a merge can ask "does this still fit?"
 * as it goes instead of accepting a slot and deleting it afterwards — the
 * latter is what lets one source's duplicate cluster collapse an interleaved
 * list into a single run.
 */
export function createDeduper(): { accept: (track: Track) => boolean } {
  const groups = new Map<string, Set<string>[]>();

  return {
    accept(track: Track): boolean {
      const title = normalizeText(track.title);
      const artists = artistNames(track.artist);
      const group = groups.get(title);
      if (group) {
        if (group.some((keptArtists) => sameArtists(keptArtists, artists))) return false;
        group.push(artists);
      } else {
        groups.set(title, [artists]);
      }
      return true;
    },
  };
}

export function dedupeTracks(tracks: Track[]): Track[] {
  const deduper = createDeduper();
  return tracks.filter((track) => deduper.accept(track));
}
