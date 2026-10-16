/**
 * Reads a language name out of a typed query — "kalyani song in hindi" →
 * "Hindi". Detection keys on the *word*, never on the script, so it works for
 * the Latin text everyone actually types: saying "hindi" is an explicit
 * request, there is nothing to guess.
 *
 * Scope: this only picks the ranking preference for that one search (see
 * `runSearch`). The query itself is sent to the APIs exactly as typed — "in
 * hindi" is a useful hint to them too — and when no language word appears the
 * caller falls back to the saved setting.
 */

type LanguageNames = { label: string; words: string[] };

/** Labels follow JioSaavn's own tags; matching is case-insensitive. */
const LANGUAGES_BY_NAME: LanguageNames[] = [
  { label: 'Telugu', words: ['telugu', 'తెలుగు'] },
  { label: 'Hindi', words: ['hindi', 'हिंदी', 'हिन्दी'] },
  { label: 'Tamil', words: ['tamil', 'தமிழ்'] },
  { label: 'English', words: ['english'] },
  // Beyond the four settings languages — JioSaavn tags these too, so naming
  // one in a query still narrows and boosts the right rows.
  { label: 'Kannada', words: ['kannada', 'ಕನ್ನಡ'] },
  { label: 'Malayalam', words: ['malayalam', 'മലയാളം'] },
  { label: 'Punjabi', words: ['punjabi', 'ਪੰਜਾਬੀ'] },
  { label: 'Bengali', words: ['bengali', 'bangla', 'বাংলা'] },
  { label: 'Marathi', words: ['marathi', 'मराठी'] },
  { label: 'Gujarati', words: ['gujarati', 'ગુજરાતી'] },
  { label: 'Urdu', words: ['urdu'] },
];

const REGEX_ESCAPE = /[.*+?^${}()|[\]\\]/g;

/**
 * Whole-word match for ASCII words — `hindi-song` mentions it, `hindiprav`
 * does not. Non-ASCII scripts get a plain substring check: Latin letter
 * boundaries say nothing about where a Telugu or Devanagari word ends.
 */
function mentions(text: string, word: string): boolean {
  if (/^[\x00-\x7F]+$/.test(word)) {
    const escaped = word.replace(REGEX_ESCAPE, '\\$&');
    return new RegExp(`(?:^|[^a-z0-9])${escaped}(?:[^a-z0-9]|$)`).test(text);
  }
  return text.includes(word);
}

/**
 * The label of the language `query` names, or null when it names none — the
 * caller then uses the saved preference, so behaviour is unchanged for every
 * query that doesn't ask for a language.
 */
export function languageFromQuery(query: string): string | null {
  const text = query.toLowerCase();
  if (!text.trim()) return null;
  for (const language of LANGUAGES_BY_NAME) {
    for (const word of language.words) {
      if (mentions(text, word)) return language.label;
    }
  }
  return null;
}
