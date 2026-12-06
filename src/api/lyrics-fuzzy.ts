/**
 * Shared fuzzy-matching helpers for the lyrics providers.
 *
 * Catalog titles and artist credits rarely agree: uploads carry `Official
 * Video`, soundtrack suffixes, remix parentheses, split artist lists or a
 * transliteration typo. These helpers clean those variants once and score them
 * the same way for LRCLib's search results and for lyrics.ovh's URL-only API.
 *
 * The score is deliberately coarse (0–8): LRCLib uses it as its title gate,
 * where 8 is an exact hit and 6 is a safe variant. Never let artist or duration
 * bonuses alone clear that gate — a wrong song with a matching singer is still
 * the wrong song.
 */
import { decodeEntities, normalizeText, SOUNDTRACK_TAG } from '@/utils/track-text';

import type { Track } from './types';

/** Marketing copy that hides the real title in YouTube/JioSaavn metadata. */
const NOISE_BRACKET =
  /\([^)]*\b(?:official|lyrical?|video|audio|music|full|hd|4k|8k|remaster(?:ed)?|lyrics?|song)\b[^)]*\)|\[[^\]]*\b(?:official|lyrical?|video|audio|music|full|hd|4k|8k|remaster(?:ed)?|lyrics?|song)\b[^\]]*\]/gi;
/** A dash-separated segment that is only marketing, e.g. `- Lyrical Video`. */
const ONLY_NOISE =
  /^(?:(?:the\s+)?official\s+)?(?:(?:music|lyric|lyrical|full|hd|4k|8k)\s+)*(?:video|audio|song|lyrics?|remaster(?:ed)?)(?:\s+(?:video|song|version|lyrics?|hd|4k|8k))*$/i;
const DASH_SEGMENT = /\s+[-–—]\s+/;
const ARTIST_SPLIT =
  /\s*(?:[,;/|&]|\bfeat\.?\b|\bft\.?\b|\bwith\b|\band\b)\s*/i;
const UNKNOWN = /^(?:unknown|unknown artist|unknown title|n\/?a|none)$/i;
/** Edit distance is O(n²); longer names are covered by token/containment scoring. */
const MAX_EDIT_LENGTH = 80;

export type LyricsOvhCandidate = { artist: string; title: string };

/** Fold entities, accents and punctuation into a comparable key. */
function matchKey(value: string): string {
  return normalizeText(
    decodeEntities(value)
      .replace(/&/g, ' and ')
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, ''),
  );
}

/** Dedupe while keeping the incoming priority order. */
function dedupe(values: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values) {
    const trimmed = value.replace(/\s+/g, ' ').trim();
    if (!trimmed) continue;
    const key = matchKey(trimmed);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}

/** True for Latin word characters and any non-ASCII script letter/mark. */
function isWordChar(char: string | undefined): boolean {
  if (!char) return false;
  return /[a-z0-9_]/i.test(char) || char.charCodeAt(0) > 127;
}

/** Whole-token containment; `love` must not match the start of `lover`. */
function containsToken(short: string, long: string): boolean {
  const index = long.indexOf(short);
  if (index < 0) return false;
  const before = long[index - 1];
  const after = long[index + short.length];
  return !isWordChar(before) && !isWordChar(after);
}

function levenshtein(left: string, right: string): number {
  if (left === right) return 0;
  if (left.length === 0) return right.length;
  if (right.length === 0) return left.length;

  let previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  let current = new Array<number>(right.length + 1);
  for (let i = 1; i <= left.length; i += 1) {
    current[0] = i;
    for (let j = 1; j <= right.length; j += 1) {
      const cost = left[i - 1] === right[j - 1] ? 0 : 1;
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + cost);
    }
    const swap = previous;
    previous = current;
    current = swap;
  }
  return previous[right.length];
}

/**
 * Score two titles/artists from 0 (unrelated) to 8 (identical). Exact matches
 * stay strongest; token swaps and small typos sit just below; boundary-safe
 * containment is the loosest accepted relationship.
 */
export function fuzzyMatchScore(expected: string, actual: string): number {
  const left = matchKey(expected);
  const right = matchKey(actual);
  if (!left || !right) return 0;
  if (left === right) return 8;

  let score = 0;

  const leftTokens = [...new Set(left.split(' ').filter((token) => token.length >= 2))];
  const rightTokens = [...new Set(right.split(' ').filter((token) => token.length >= 2))];
  if (leftTokens.length > 0 && rightTokens.length > 0) {
    const overlap = leftTokens.filter((token) => rightTokens.includes(token)).length;
    const smallest = Math.min(leftTokens.length, rightTokens.length);
    const largest = Math.max(leftTokens.length, rightTokens.length);
    if (overlap === smallest && largest <= smallest + 1) {
      score = Math.max(score, smallest > 1 ? 7 : 6);
    } else if (overlap >= 2 && overlap / smallest >= 0.6 && largest <= smallest + 2) {
      score = Math.max(score, 6);
    }
  }

  const short = left.length <= right.length ? left : right;
  const long = left.length <= right.length ? right : left;
  if (
    short.length >= 4 &&
    long.length <= short.length * 2 + 8 &&
    containsToken(short, long)
  ) {
    score = Math.max(score, 6);
  }

  if (Math.max(left.length, right.length) <= MAX_EDIT_LENGTH) {
    const similarity = 1 - levenshtein(left, right) / Math.max(left.length, right.length);
    if (similarity >= 0.86 && Math.min(left.length, right.length) >= 4) {
      score = Math.max(score, 7);
    } else if (similarity >= 0.72 && Math.min(left.length, right.length) >= 6) {
      score = Math.max(score, 6);
    }
  }

  return score;
}

/** Normalize returned plain-text lyrics without changing their line breaks. */
export function cleanLyricsText(value: string): string {
  return decodeEntities(value)
    .replace(/\r\n?/g, '\n')
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<\s*\/\s*(?:p|div)\s*>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .split('\n')
    .map((line) => line.replace(/[ \t\u00a0]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Split a credit like `Pritam, Arijit Singh feat. Shilpa Rao` into singers. */
export function artistCandidates(value: string): string[] {
  const decoded = decodeEntities(value).trim();
  if (!decoded || UNKNOWN.test(decoded)) return [];
  const cleaned = decoded.replace(NOISE_BRACKET, ' ').replace(/\s+/g, ' ').trim() || decoded;
  return dedupe(cleaned.split(ARTIST_SPLIT))
    .filter((name) => name.length >= 2 && !UNKNOWN.test(name))
    .slice(0, 4);
}

/**
 * Cleaned display titles in priority order: full name, a tighter lead segment,
 * a version-free base, then the raw value as a last resort. The raw value stays
 * last because over-cleaning is possible, but it must never crowd out the good
 * candidates from the fixed request budget.
 */
export function titleCandidates(value: string): string[] {
  const decoded = decodeEntities(value).trim();
  if (!decoded || UNKNOWN.test(decoded)) return [];

  const stripped = decoded.replace(SOUNDTRACK_TAG, ' ').replace(NOISE_BRACKET, ' ');
  const head = stripped.split('|')[0] ?? '';
  const parts = head.split(DASH_SEGMENT);
  const kept = parts.filter((part, index) => index === 0 || !ONLY_NOISE.test(part.trim()));
  const full = kept.join(' ').replace(/\s+/g, ' ').trim() || decoded;
  const variants = [full];

  const lead = (kept[0] ?? '').replace(/\s+/g, ' ').trim();
  if (lead.length >= 3 && lead !== full) variants.push(lead);

  const base = full
    .replace(/\s*\([^()]*\)\s*/g, ' ')
    .replace(/\s*\[[^\]]*\]\s*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (base.length >= 3 && base !== full) variants.push(base);

  variants.push(decoded);
  return dedupe(variants).filter((title) => !UNKNOWN.test(title)).slice(0, 4);
}

/**
 * URL pairs for lyrics.ovh, artist-major so a correct primary credit gets every
 * title variant before a secondary singer is tried. Capped because this is the
 * last source in the pipeline and must not turn a miss into a long stall.
 */
export function lyricsOvhCandidates(track: Track): LyricsOvhCandidate[] {
  const artists = artistCandidates(track.artist);
  const titles = titleCandidates(track.title);
  if (artists.length === 0 || titles.length === 0) return [];

  const out: LyricsOvhCandidate[] = [];
  const seen = new Set<string>();
  for (const artist of artists) {
    for (const title of titles) {
      const key = `${matchKey(artist)}::${matchKey(title)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ artist, title });
    }
  }
  return out.slice(0, 4);
}
