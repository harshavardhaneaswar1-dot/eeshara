/** `(From "…")` soundtrack tags — same rule as `track-text`'s dedupe, needed
 *  here on the raw string before punctuation erases the paren structure. */
const SOUNDTRACK_TAG = /\(\s*from\s+[^()]*\)/gi;

/**
 * Qualifier parens a listener would not call part of the title. Matches the
 * group only when it carries a qualifier keyword, so meaningful parens —
 * `(feat. X)`, album tags — survive into ranking.
 */
const QUALIFIER_PARENS =
  /\s*\([^()]*\b(?:remix(?:ed)?|lo-?fi(?:\s+flip)?|cover|official\s+(?:music\s+)?video|lyric(?:al)?(?:\s+video)?|remastered|part\s*\d+)\b[^()]*\)/gi;

/** Bare trailing `Part 2` — YouTube uploads often carry it unwrapped. */
const TRAILING_PART = /\s+\bpart\s*\d+\s*$/i;

/**
 * Ranking-only title normalizer. `normalizeText` is untouched so dedupe
 * behavior cannot shift; this copy first removes the qualifier groups that
 * otherwise make a real exact match miss the +100 bonus —
 * `Vaathi Coming (Remix)` → `vaathi coming`, `Song Part 2` → `song`.
 * Runs on the raw string because `normalizeText` collapses parentheses into
 * spaces, which would erase the grouping before it could be inspected.
 */
export function stripQualifiers(value: string): string {
  return value
    .replace(SOUNDTRACK_TAG, ' ')
    .replace(QUALIFIER_PARENS, ' ')
    .replace(TRAILING_PART, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
