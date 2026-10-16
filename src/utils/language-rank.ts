import type { Track } from '@/api/types';

/**
 * Puts the user's preferred language first in a source's already-ranked
 * results. This is a stable partition, not a sort: matching tracks move to the
 * front keeping their existing order, and everything else follows keeping its
 * existing order — so play-count ranking still decides within each group and
 * nothing is ever removed. Other-language songs stay fully reachable further
 * down the list.
 *
 * Two sources of truth for a track's language:
 * - JioSaavn rows carry a real language tag (mapped into `track.language`) —
 *   authoritative when present.
 * - YouTube has no tag at all, so the written script of title/artist is the
 *   heuristic: Telugu/Tamil/Devanagari ranges are unambiguous, Latin reads as
 *   English. Known limit: Hindi titles written in Latin script ("Kesariya")
 *   read as English, so a Hindi preference cannot boost them — a guess, never
 *   a filter, so a miss only means "no boost".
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
  if (/[a-z]/i.test(text)) return 'English';
  return null;
}

function isPreferred(track: Track, pref: string): boolean {
  const language = track.language ?? detectLanguage(track);
  return language !== null && language !== undefined && language.toLowerCase() === pref;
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


