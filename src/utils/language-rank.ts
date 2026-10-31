import type { Track } from '@/api/types';

/**
 * Puts the user's preferred language first in a source's already-ranked
 * results. This is a stable partition, not a sort: matching tracks move to the
 * front keeping their existing order, and everything else follows keeping its
 * existing order — so play-count ranking still decides within each group and
 * nothing is ever removed. Other-language songs stay fully reachable further
 * down the list.
 *
 * One language signal per row, in strict order:
 * - JioSaavn rows carry a real language tag (mapped into `track.language`) —
 *   authoritative and final, even when the title is romanized.
 * - Untagged rows (YouTube, sparse feeds) fall back to the written script of
 *   title/artist: Telugu, Tamil and Devanagari (Hindi) ranges are unambiguous. A
 *   Latin-only row matches nothing — the old "Latin reads as English" guess
 *   classified romanized Hindi/Telugu titles ("Kesariya", "Butta Bomma") as
 *   English, which leaked other-language songs and their singers into
 *   English-scoped shelves and derived artist lists. A miss only ever means
 *   "no boost" in the ranker, never a block.
 */

const SCRIPTS: { label: string; pattern: RegExp }[] = [
  { label: 'Telugu', pattern: /[ఀ-౿]/ },
  { label: 'Tamil', pattern: /[஀-௿]/ },
  { label: 'Hindi', pattern: /[ऀ-ॿ]/ },
];

function detectLanguage(track: Track): string | null {
  const text = `${track.title} ${track.artist}`;
  for (const script of SCRIPTS) {
    if (script.pattern.test(text)) return script.label;
  }
  return null;
}

function isPreferred(track: Track, pref: string): boolean {
  // The tag is the whole truth when the row has one — rows can exist with a
  // `language` field but a romanized title, and the old Latin fallback
  // classified those as English, letting other-language songs and their
  // singers into English-scoped shelves. Only untagged rows fall back to the
  // unambiguous Indian-script detection; Latin-only text matches nothing.
  const tag = track.language?.toLowerCase();
  if (tag) return tag === pref;
  const detected = detectLanguage(track);
  return detected !== null && detected.toLowerCase() === pref;
}

/** True when the track is in the preferred language, by tag or by written script. */
export function matchesLanguage(track: Track, prefLabel: string): boolean {
  return isPreferred(track, prefLabel.toLowerCase());
}

export function preferLanguage(tracks: Track[], prefLabel: string): Track[] {
  const pref = prefLabel.toLowerCase();
  const matches: Track[] = [];
  const rest: Track[] = [];
  for (const track of tracks) {
    if (isPreferred(track, pref)) matches.push(track);
    else rest.push(track);
  }
  return matches.length === 0 ? tracks : [...matches, ...rest];
}


