import type { Track } from '@/api/types';

import { matchesLanguage, preferLanguage } from '@/utils/language-rank';
import { languageFromQuery } from '@/utils/query-language';
import { decodeEntities, normalizeText } from '@/utils/track-text';

/**
 * Same cleanup as `normalizeText` but keeps the `(From "…")` soundtrack tag,
 * so a movie name inside it stays searchable — `Love Song (From "Kannappa")`
 * normalizes to `love song from kannappa`. Punctuation-only chars are dropped
 * via the same KEY_NOISE-style class so quotes/parens don't block a match.
 */
function fullTitle(title: string): string {
  return decodeEntities(title)
    .toLowerCase()
    .replace(/[\s!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~–—‘’“”…]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Curated mainstream artists whose songs surface first. Order is priority
 * (earlier = stronger boost). Matched as normalized substrings of the artist
 * credit, so "ar rahman" catches "A.R. Rahman" and both spellings of Thaman
 * are listed because JioSaavn credits him either way.
 */
const TOP_ARTISTS = [
  'sid sriram',
  'anirudh ravichander',
  'ar rahman',
  's thaman',
  'thaman s',
  'devi sri prasad',
  'gv prakash kumar',
  'shreya ghoshal',
  'rahul sipligunj',
  'mangli',
  'kaala bhairava',
  'sp balasubrahmanyam',
  'k s chithra',
  'anurag kulkarni',
  'nakash aziz',
  'armaan malik',
  'sunitha',
  'geetha madhuri',
  'haricharan',
  'bheems ceciroleo',
  'ram miriyala',
  'revanth',
  'mano',
];

const TOP_ARTIST_NORM = TOP_ARTISTS.map((name) => normalizeText(name));

/**
 * Credits matched as a whole word instead of a substring: `mano` alone is a
 * common name, so plain substring matching also lifted Manoj, Manorama and
 * Manoranjan rows. The multi-word credits keep the substring rule — it is
 * what lets `ar rahman` catch `A.R. Rahman`.
 */
const WHOLE_WORD_ONLY = new Set(['mano']);

/** Index into TOP_ARTISTS for the row's credit, or -1. */
function topArtistIndex(artist: string): number {
  const credit = normalizeText(artist);
  if (!credit) return -1;
  const padded = ` ${credit} `;
  for (let i = 0; i < TOP_ARTIST_NORM.length; i += 1) {
    const name = TOP_ARTIST_NORM[i];
    if (WHOLE_WORD_ONLY.has(name)) {
      if (padded.includes(` ${name} `)) return i;
    } else if (credit.includes(name)) return i;
  }
  return -1;
}

/** How many rows one top artist may keep in a result list. */
const TOP_ROWS_PER_ARTIST = 3;

function capTopArtists(rows: Track[]): Track[] {
  const counts = new Map<number, number>();
  const out: Track[] = [];
  const overflow: Track[] = [];
  for (const row of rows) {
    const artist = topArtistIndex(row.artist);
    if (artist >= 0) {
      const used = counts.get(artist) ?? 0;
      if (used >= TOP_ROWS_PER_ARTIST) {
        overflow.push(row);
        continue;
      }
      counts.set(artist, used + 1);
    }
    out.push(row);
  }
  return [...out, ...overflow];
}

/**
 * Style words marking a derivative upload — lofi flips, remixes, covers,
 * slowed/reverb, karaoke, instrumentals and friends. Matched as whole words
 * against the normalized title; `(From "…")` soundtrack tags carry none of
 * these, so official rows survive untouched.
 */
const DERIVATIVE_WORDS = [
  'lofi', 'lo fi', 'remix', 'remade', 'remake', 'cover', 'slowed', 'reverb',
  'sped up', 'speed up', '8d', '9d', 'karaoke', 'unplugged', 'acoustic',
  'ringtone', 'mashup', 'flip', 'nightcore', 'reversed', 'instrumental',
  'mix',
];

const DERIVATIVE_SET = new Set(DERIVATIVE_WORDS);

function containsDerivativeWord(normalized: string): boolean {
  const padded = ` ${normalized} `;
  for (const word of DERIVATIVE_SET) {
    if (padded.includes(` ${word} `)) return true;
  }
  return false;
}

/**
 * Drops lofi/remix/cover-style uploads and vocal-less `instrumental`-tagged
 * rows so official songs lead. A query that itself asks for a style word
 * ("kesariya lofi") disables the filter — the user wants exactly that. If
 * filtering would empty the list, the unfiltered rows are returned: a bad
 * result beats no result.
 */
function dropDerivatives(rows: Track[], queryNorm: string): Track[] {
  if (containsDerivativeWord(queryNorm)) return rows;
  const kept = rows.filter(
    (row) =>
      (row.language ?? '').toLowerCase() !== 'instrumental' &&
      !containsDerivativeWord(normalizeText(row.title)) &&
      !containsDerivativeWord(fullTitle(row.title)),
  );
  return kept.length > 0 ? kept : rows;
}

/**
 * Native-only narrowing for non-English preferences: when the fetched pool
 * holds enough rows in the preferred language (≥10), everything else is
 * dropped — "search only Telugu songs". A scarce native count falls back to
 * the full pool so generic queries ("love songs") never starve. English
 * preferences never narrow — the catalog is mixed-language by default.
 */
const NATIVE_ONLY_MIN_ROWS = 10;

function restrictToNative(rows: Track[], prefLabel: string): Track[] {
  const pref = prefLabel.toLowerCase();
  if (pref === 'english') return rows;
  const native = rows.filter((row) => (row.language ?? '').toLowerCase() === pref);
  return native.length >= NATIVE_ONLY_MIN_ROWS ? native : rows;
}

/**
 * Query words that describe the *search*, not an album: format chatter
 * ("movie", "songs"), playlist-speak ("top", "hits"), mood words ("love",
 * "romantic") and plain English glue ("the", "from"). A leftover word is
 * treated as the name of the album the user means — so these must be stripped
 * or "romantic songs" would bless every romantic compilation as official.
 */
const OFFICIAL_NOISE = new Set([
  'song', 'songs', 'movie', 'movies', 'album', 'albums', 'track', 'tracks',
  'video', 'videos', 'audio', 'lyrics', 'lyric', 'official', 'soundtrack',
  'full', 'remastered', 'ringtone', 'jiosaavn', 'hd', 'mp3',
  'top', 'best', 'hit', 'hits', 'chart', 'charts', 'playlist', 'playlists',
  'mix', 'new', 'latest', 'old', 'trending', 'popular', 'evergreen',
  'superhit', 'blockbuster',
  'love', 'romantic', 'sad', 'happy', 'party', 'dance', 'melody', 'melodies',
  'the', 'and', 'for', 'from', 'with', 'all',
]);

/**
 * The album-name candidates in a query: words long enough to be a name, minus
 * format/mood chatter and minus language names — "pushpa 2 songs in telugu"
 * points at *pushpa*, while "telugu" only narrows (that's the query-language
 * step's job). Empty result means nothing detectable: the search then behaves
 * exactly as it did before this step existed.
 */
function officialTokens(queryNorm: string): string[] {
  const tokens = new Set<string>();
  for (const word of queryNorm.split(' ')) {
    if (/^\d+$/.test(word)) {
      tokens.add(word);
      continue;
    }
    if (word.length < 3) continue;
    if (OFFICIAL_NOISE.has(word) || languageFromQuery(word)) continue;
    tokens.add(word);
  }
  return [...tokens];
}

/**
 * The row belongs to the album the query is naming: the row's own *album
 * title* contains every candidate word. Matching the album — never the song
 * title — is what separates `Pushpa 2 The Rule - (Telugu)` (the movie's
 * soundtrack) from `Top 10 Dance Dhamaka Hits`, which merely lists a Pushpa
 * song in its track list.
 */
function isOfficialSoundtrack(row: Track, tokens: string[]): boolean {
  if (tokens.length === 0) return false;
  const albumWords = new Set(normalizeText(row.album).split(' ').filter(Boolean));
  return tokens.every((token) => albumWords.has(token));
}

/**
 * Lifts curated top artists to the top of everything below the official
 * soundtrack group — priority order, then plays, capped at
 * TOP_ROWS_PER_ARTIST each. Running it last on its half means a
 * spelling-variant hit like "Buttabomma" for query "butta bomma" still leads
 * even though it didn't text-match.
 *
 * The lift obeys the same language rule as the rest of the pipeline: only a
 * row in the preferred language rises (real tag first, written script as the
 * fallback — the same test everything else uses). A top singer's row in some
 * other language stays exactly where the text match and language partition
 * put it — never dropped, just not promoted — so "Telugu first" now means
 * Telugu singers first as well.
 */
function liftTopArtists(rows: Track[], prefLabel: string): Track[] {
  const top: { row: Track; artist: number; plays: number; index: number }[] = [];
  const others: Track[] = [];
  rows.forEach((row, index) => {
    const artist = topArtistIndex(row.artist);
    if (artist >= 0 && matchesLanguage(row, prefLabel)) {
      top.push({ row, artist, plays: row.playCount ?? 0, index });
    } else {
      others.push(row);
    }
  });
  top.sort((a, b) => a.artist - b.artist || b.plays - a.plays || a.index - b.index);
  return capTopArtists([...top.map((entry) => entry.row), ...others]);
}

/**
 * JioSaavn ordering — pipeline:
 *
 * 1. Derivatives (lofi/remix/cover/…) and `instrumental` rows are dropped
 *    unless the query asks for them.
 * 2. Non-English preferences narrow to the native language when at least
 *    NATIVE_ONLY_MIN_ROWS native rows exist.
 * 3. Album answer first: when the query names what an album is named after
 *    ("pushpa 2 movie songs", "orange movie songs"), rows from *that album*
 *    are set above everything else — the movie's official soundtrack beats
 *    compilation copies that only mention it in a title, singer lift
 *    included. Inside the group, `preferLanguage` still leads with native
 *    rows.
 * 4. Everything below splits into match vs rest: title contains the query
 *    (tag-stripped or full title) OR the artist credit contains it — an
 *    artist query like "arijit singh" gets the same priority as a title
 *    query. Inside each, `preferLanguage` moves native-language rows up,
 *    keeping relative order.
 * 5. Finally curated top artists lift to the top of everything below group 3
 *    (priority order, then plays, capped per artist) — but only rows in the
 *    preferred language rise, so the lift follows the language rule too.
 *
 * Final order: official soundtrack → top artists → match (native → other)
 * → rest (native → other). Queries with no album word take the exact path
 * they did before step 3 existed. YouTube rows never pass through here; they
 * rank on likes/views/date instead.
 */
export function rankJiosaavnRows(rows: Track[], query: string, prefLabel: string): Track[] {
  const needle = normalizeText(query);
  if (!needle) return preferLanguage(rows, prefLabel);
  const needleFull = fullTitle(query);

  const pool = restrictToNative(dropDerivatives(rows, needle), prefLabel);

  const albumTokens = officialTokens(needle);
  const official: Track[] = [];
  const rankedPool: Track[] = [];
  if (albumTokens.length > 0) {
    for (const row of pool) {
      if (isOfficialSoundtrack(row, albumTokens)) official.push(row);
      else rankedPool.push(row);
    }
  } else {
    rankedPool.push(...pool);
  }

  const match: Track[] = [];
  const rest: Track[] = [];
  for (const row of rankedPool) {
    const main = normalizeText(row.title);
    const full = fullTitle(row.title);
    const artist = normalizeText(row.artist);
    if (main.includes(needle) || full.includes(needleFull) || artist.includes(needle)) {
      match.push(row);
    } else {
      rest.push(row);
    }
  }

  const ranked = liftTopArtists(
    [...preferLanguage(match, prefLabel), ...preferLanguage(rest, prefLabel)],
    prefLabel,
  );
  return official.length > 0 ? [...preferLanguage(official, prefLabel), ...ranked] : ranked;
}
