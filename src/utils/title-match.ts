import { normalizeText } from './track-text';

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
export function foldText(value: string): string {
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
export function titleScore(seedTitle: string, candidateTitle: string): number {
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
