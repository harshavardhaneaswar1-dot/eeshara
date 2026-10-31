// src/utils/language-rank.ts
var SCRIPTS = [
  { label: "Telugu", pattern: /[ఀ-౿]/ },
  { label: "Tamil", pattern: /[஀-௿]/ },
  { label: "Hindi", pattern: /[ऀ-ॿ]/ }
];
function detectLanguage(track) {
  const text = `${track.title} ${track.artist}`;
  for (const script of SCRIPTS) {
    if (script.pattern.test(text)) return script.label;
  }
  return null;
}
function isPreferred(track, pref) {
  const tag = track.language?.toLowerCase();
  if (tag) return tag === pref;
  const detected = detectLanguage(track);
  return detected !== null && detected.toLowerCase() === pref;
}
function matchesLanguage(track, prefLabel) {
  return isPreferred(track, prefLabel.toLowerCase());
}
function preferLanguage(tracks, prefLabel) {
  const pref = prefLabel.toLowerCase();
  const matches = [];
  const rest = [];
  for (const track of tracks) {
    if (isPreferred(track, pref)) matches.push(track);
    else rest.push(track);
  }
  return matches.length === 0 ? tracks : [...matches, ...rest];
}

// src/utils/query-language.ts
var LANGUAGES_BY_NAME = [
  { label: "Telugu", words: ["telugu", "\u0C24\u0C46\u0C32\u0C41\u0C17\u0C41"] },
  { label: "Hindi", words: ["hindi", "\u0939\u093F\u0902\u0926\u0940", "\u0939\u093F\u0928\u094D\u0926\u0940"] },
  { label: "Tamil", words: ["tamil", "\u0BA4\u0BAE\u0BBF\u0BB4\u0BCD"] },
  { label: "English", words: ["english"] },
  // Beyond the four settings languages — JioSaavn tags these too, so naming
  // one in a query still narrows and boosts the right rows.
  { label: "Kannada", words: ["kannada", "\u0C95\u0CA8\u0CCD\u0CA8\u0CA1"] },
  { label: "Malayalam", words: ["malayalam", "\u0D2E\u0D32\u0D2F\u0D3E\u0D33\u0D02"] },
  { label: "Punjabi", words: ["punjabi", "\u0A2A\u0A70\u0A1C\u0A3E\u0A2C\u0A40"] },
  { label: "Bengali", words: ["bengali", "bangla", "\u09AC\u09BE\u0982\u09B2\u09BE"] },
  { label: "Marathi", words: ["marathi", "\u092E\u0930\u093E\u0920\u0940"] },
  { label: "Gujarati", words: ["gujarati", "\u0A97\u0AC1\u0A9C\u0AB0\u0ABE\u0AA4\u0AC0"] },
  { label: "Urdu", words: ["urdu"] }
];
var REGEX_ESCAPE = /[.*+?^${}()|[\]\\]/g;
function mentions(text, word) {
  if (/^[\x00-\x7F]+$/.test(word)) {
    const escaped = word.replace(REGEX_ESCAPE, "\\$&");
    return new RegExp(`(?:^|[^a-z0-9])${escaped}(?:[^a-z0-9]|$)`).test(text);
  }
  return text.includes(word);
}
function languageFromQuery(query) {
  const text = query.toLowerCase();
  if (!text.trim()) return null;
  for (const language of LANGUAGES_BY_NAME) {
    for (const word of language.words) {
      if (mentions(text, word)) return language.label;
    }
  }
  return null;
}

// src/utils/track-text.ts
var NAMED_ENTITIES = {
  amp: "&",
  apos: "'",
  gt: ">",
  lt: "<",
  nbsp: " ",
  quot: '"'
};
function decodeEntities(input) {
  if (!input || !input.includes("&")) return input;
  const codePoint = (value) => Number.isFinite(value) && value > 0 && value <= 1114111 ? String.fromCodePoint(value) : "";
  return input.replace(/&#x([0-9a-f]+);/gi, (_, hex) => codePoint(parseInt(hex, 16))).replace(/&#(\d+);/g, (_, dec) => codePoint(parseInt(dec, 10))).replace(/&([a-z]+);/gi, (match, name) => NAMED_ENTITIES[name.toLowerCase()] ?? match);
}
var KEY_NOISE = /[\s!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~–—‘’“”…]+/g;
var SOUNDTRACK_TAG = /\(\s*from\s+[^()]*\)/gi;
var ARTIST_SPLIT = /\s*(?:[,;/|]|\bfeat\.?\b|\bft\.?\b|\band\b)\s*/gi;
function normalizeText(value) {
  return decodeEntities(value).replace(SOUNDTRACK_TAG, " ").toLowerCase().replace(KEY_NOISE, " ").replace(/\s+/g, " ").trim();
}
function artistNames(value) {
  return new Set(
    decodeEntities(value).toLowerCase().split(ARTIST_SPLIT).map((name) => name.replace(KEY_NOISE, " ").replace(/\s+/g, " ").trim()).filter(Boolean)
  );
}
function isSubset(smaller, larger) {
  for (const name of smaller) if (!larger.has(name)) return false;
  return true;
}
function sameArtists(left, right) {
  if (left.size === 0 || right.size === 0) return true;
  return isSubset(left, right) || isSubset(right, left);
}
function createDeduper() {
  const groups = /* @__PURE__ */ new Map();
  return {
    accept(track) {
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
    }
  };
}
function dedupeTracks(tracks) {
  const deduper = createDeduper();
  return tracks.filter((track) => deduper.accept(track));
}

// src/utils/jiosaavn-rank.ts
function fullTitle(title) {
  return decodeEntities(title).toLowerCase().replace(/[\s!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~–—‘’“”…]+/g, " ").replace(/\s+/g, " ").trim();
}
var TOP_ARTISTS = [
  "sid sriram",
  "anirudh ravichander",
  "ar rahman",
  "s thaman",
  "thaman s",
  "devi sri prasad",
  "gv prakash kumar",
  "shreya ghoshal",
  "rahul sipligunj",
  "mangli",
  "kaala bhairava",
  "sp balasubrahmanyam",
  "k s chithra",
  "anurag kulkarni",
  "nakash aziz",
  "armaan malik",
  "sunitha",
  "geetha madhuri",
  "haricharan",
  "bheems ceciroleo",
  "ram miriyala",
  "revanth",
  "mano"
];
var TOP_ARTIST_NORM = TOP_ARTISTS.map((name) => normalizeText(name));
var WHOLE_WORD_ONLY = /* @__PURE__ */ new Set(["mano"]);
function topArtistIndex(artist) {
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
var TOP_ROWS_PER_ARTIST = 3;
function capTopArtists(rows) {
  const counts = /* @__PURE__ */ new Map();
  const out = [];
  const overflow = [];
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
var DERIVATIVE_WORDS = [
  "lofi",
  "lo fi",
  "remix",
  "remade",
  "remake",
  "cover",
  "slowed",
  "reverb",
  "sped up",
  "speed up",
  "8d",
  "9d",
  "karaoke",
  "unplugged",
  "acoustic",
  "ringtone",
  "mashup",
  "flip",
  "nightcore",
  "reversed",
  "instrumental",
  "mix"
];
var DERIVATIVE_SET = new Set(DERIVATIVE_WORDS);
function containsDerivativeWord(normalized) {
  const padded = ` ${normalized} `;
  for (const word of DERIVATIVE_SET) {
    if (padded.includes(` ${word} `)) return true;
  }
  return false;
}
function dropDerivatives(rows, queryNorm) {
  if (containsDerivativeWord(queryNorm)) return rows;
  const kept = rows.filter(
    (row) => (row.language ?? "").toLowerCase() !== "instrumental" && !containsDerivativeWord(normalizeText(row.title)) && !containsDerivativeWord(fullTitle(row.title))
  );
  return kept.length > 0 ? kept : rows;
}
var NATIVE_ONLY_MIN_ROWS = 10;
function restrictToNative(rows, prefLabel) {
  const pref = prefLabel.toLowerCase();
  if (pref === "english") return rows;
  const native = rows.filter((row) => (row.language ?? "").toLowerCase() === pref);
  return native.length >= NATIVE_ONLY_MIN_ROWS ? native : rows;
}
var OFFICIAL_NOISE = /* @__PURE__ */ new Set([
  "song",
  "songs",
  "movie",
  "movies",
  "album",
  "albums",
  "track",
  "tracks",
  "video",
  "videos",
  "audio",
  "lyrics",
  "lyric",
  "official",
  "soundtrack",
  "full",
  "remastered",
  "ringtone",
  "jiosaavn",
  "hd",
  "mp3",
  "top",
  "best",
  "hit",
  "hits",
  "chart",
  "charts",
  "playlist",
  "playlists",
  "mix",
  "new",
  "latest",
  "old",
  "trending",
  "popular",
  "evergreen",
  "superhit",
  "blockbuster",
  "love",
  "romantic",
  "sad",
  "happy",
  "party",
  "dance",
  "melody",
  "melodies",
  "the",
  "and",
  "for",
  "from",
  "with",
  "all"
]);
function officialTokens(queryNorm) {
  const tokens = /* @__PURE__ */ new Set();
  for (const word of queryNorm.split(" ")) {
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
function isOfficialSoundtrack(row, tokens) {
  if (tokens.length === 0) return false;
  const albumWords = new Set(normalizeText(row.album).split(" ").filter(Boolean));
  return tokens.every((token) => albumWords.has(token));
}
function liftTopArtists(rows, prefLabel) {
  const top = [];
  const others = [];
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
function rankJiosaavnRows(rows, query, prefLabel) {
  const needle = normalizeText(query);
  if (!needle) return preferLanguage(rows, prefLabel);
  const needleFull = fullTitle(query);
  const pool = restrictToNative(dropDerivatives(rows, needle), prefLabel);
  const albumTokens = officialTokens(needle);
  const official = [];
  const rankedPool = [];
  if (albumTokens.length > 0) {
    for (const row of pool) {
      if (isOfficialSoundtrack(row, albumTokens)) official.push(row);
      else rankedPool.push(row);
    }
  } else {
    rankedPool.push(...pool);
  }
  const match = [];
  const rest = [];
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
    prefLabel
  );
  return official.length > 0 ? [...preferLanguage(official, prefLabel), ...ranked] : ranked;
}
export {
  decodeEntities,
  dedupeTracks,
  languageFromQuery,
  rankJiosaavnRows
};
