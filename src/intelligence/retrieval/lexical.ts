/**
 * Shared lexical retrieval helpers used by document, conversation and memory
 * search. Keyword matching is the fallback whenever Gemini embeddings are
 * unavailable, so it needs to handle everyday English function words, simple
 * inflections and locale-independent lowercasing.
 */

const STOP_WORDS = new Set([
  'a', 'about', 'above', 'after', 'again', 'against', 'all', 'am', 'an', 'and',
  'any', 'are', 'as', 'at', 'be', 'because', 'been', 'before', 'being', 'below',
  'between', 'both', 'but', 'by', 'can', 'could', 'did', 'do', 'does', 'doing',
  'done', 'down', 'during', 'each', 'few', 'for', 'from', 'further', 'get', 'give',
  'had', 'has', 'have', 'having', 'he', 'her', 'here', 'hers', 'herself', 'him',
  'himself', 'his', 'how', 'i', 'if', 'in', 'into', 'is', 'it', 'its', 'itself',
  'just', 'let', 'like', 'made', 'make', 'many', 'may', 'me', 'might', 'more',
  'most', 'much', 'must', 'my', 'myself', 'no', 'nor', 'not', 'now', 'of', 'off',
  'on', 'once', 'only', 'or', 'other', 'ought', 'our', 'ours', 'ourselves', 'out',
  'over', 'own', 'please', 'same', 'she', 'should', 'show', 'so', 'some', 'such',
  'tell', 'than', 'that', 'the', 'their', 'theirs', 'them', 'themselves', 'then',
  'there', 'these', 'they', 'this', 'those', 'through', 'to', 'too', 'under',
  'until', 'up', 'us', 'use', 'used', 'very', 'was', 'we', 'were', 'what', 'when',
  'where', 'which', 'while', 'who', 'whom', 'whose', 'why', 'will', 'with',
  'would', 'you', 'your', 'yours', 'yourself', 'yourselves',
]);

const WORD_PATTERN = /[\p{L}\p{N}]+/gu;

/** Locale-independent, punctuation-free lowercase phrase used for phrase matches. */
export function normalizePhrase(value: string): string {
  return value.toLowerCase().normalize('NFKC').match(WORD_PATTERN)?.join(' ') ?? '';
}

/** Light English stemmer: enough to match common plurals and verb endings. */
export function stemTerm(word: string): string {
  if (word.length <= 3 || /^\d+$/.test(word)) return word;
  if (word.endsWith('ies') && word.length > 4) return `${word.slice(0, -3)}y`;
  if (word.endsWith('sses') && word.length > 4) return word.slice(0, -2);
  if (word.endsWith('ing') && word.length > 5) {
    const base = word.slice(0, -3);
    return /([a-z])\1$/.test(base) ? base.slice(0, -1) : base;
  }
  if (word.endsWith('ed') && word.length > 4) {
    const base = word.slice(0, -2);
    return /([a-z])\1$/.test(base) ? base.slice(0, -1) : base;
  }
  if (/(?:s|x|z|ch|sh)es$/.test(word) && word.length > 4) return word.slice(0, -2);
  if (word.endsWith('s') && !/(?:ss|us|is)$/.test(word) && word.length > 3) {
    return word.slice(0, -1);
  }
  return word;
}

/** Tokenizes text into distinct content terms with stop words removed and simple stemming. */
export function lexicalTerms(value: string, options: { distinct?: boolean } = {}): string[] {
  const lower = value.toLowerCase().normalize('NFKC');
  const words = lower.match(WORD_PATTERN) ?? [];
  const result: string[] = [];
  const seen = new Set<string>();
  for (const raw of words) {
    const word = raw.replace(/['’]s$/u, '');
    if (word.length < 2 || STOP_WORDS.has(word)) continue;
    const term = stemTerm(word);
    if (!term || term.length < 2) continue;
    if (options.distinct) {
      if (seen.has(term)) continue;
      seen.add(term);
    }
    result.push(term);
  }
  return result;
}

export type LexicalQuery = {
  terms: string[];
  phrase: string;
};

export function buildLexicalQuery(query: string): LexicalQuery {
  return {
    terms: lexicalTerms(query, { distinct: true }),
    phrase: normalizePhrase(query),
  };
}

/**
 * Fraction of query terms found in the text, plus a phrase bonus when the
 * normalized query phrase appears verbatim in the normalized content.
 */
export function lexicalScore(query: LexicalQuery, text: string): number {
  if (query.terms.length === 0) return 0;
  const contentTerms = new Set(lexicalTerms(text));
  let matches = 0;
  for (const term of query.terms) {
    if (contentTerms.has(term)) matches += 1;
  }
  if (matches === 0) return 0;
  const content = normalizePhrase(text);
  const phraseBonus =
    query.terms.length > 1 && query.phrase.length > 0 && content.includes(query.phrase)
      ? 0.3
      : 0;
  return Math.min(1, matches / query.terms.length + phraseBonus);
}

/** Minimum hybrid score accepted when there is no lexical overlap at all. */
export const MIN_SEMANTIC_ONLY_SCORE = 0.25;

/**
 * Combines cosine similarity with lexical overlap. A strong keyword hit gets
 * a score floor so a poor embedding cannot veto an exact match, and a
 * negative cosine never subtracts from lexical evidence.
 */
export function combineHybridScore(semantic: number, lexical: number): number {
  const semanticPart = semantic > 0 ? semantic : 0;
  const hybrid = semanticPart * 0.8 + lexical * 0.2;
  return lexical > 0 ? Math.max(hybrid, lexical * 0.4) : hybrid;
}
