import CryptoJS from 'crypto-js';
import {
  decodeEntities,
  dedupeTracks,
  languageFromQuery,
  rankJiosaavnRows,
} from './rank-bundle.mjs';

const API = 'https://www.jiosaavn.com/api.php';
const DES_KEY = '38346591';
const HEADERS = {
  Referer: 'https://www.jiosaavn.com',
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  Accept: 'application/json, text/javascript, */*',
};

const text = (v) => (v == null ? '' : decodeEntities(String(v)));
const upscale = (url) => (url ? url.replace(/(\d{2,4}x\d{2,4})(?=[.?#]|$)/, '500x500') : '');
const fmt = (s) => {
  const n = Number(s) || 0;
  return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`;
};

async function page(q, p) {
  const params = new URLSearchParams({
    __call: 'search.getResults',
    q,
    n: '40',
    p: String(p),
    _format: 'json',
    _marker: '0',
  });
  const res = await fetch(`${API}?${params}`, { headers: HEADERS });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

function mapTrack(raw) {
  return {
    id: String(raw.id ?? ''),
    source: 'jiosaavn',
    title: text(raw.song) || text(raw.title) || 'Unknown title',
    artist: text(raw.primary_artists) || text(raw.singers) || text(raw.music) || 'Unknown artist',
    album: text(raw.album) || text(raw.albumid),
    artwork: upscale(text(raw.image)),
    duration: Number(raw.duration ?? 0),
    permaUrl: text(raw.perma_url),
    encryptedMediaUrl: text(raw.encrypted_media_url),
    playCount: Number(raw.play_count) || undefined,
    language: text(raw.language) || undefined,
    year: text(raw.year) || undefined,
    hasLyrics: raw.has_lyrics === 'true' || raw.has_lyrics === true ? true : undefined,
  };
}

const isPlayable = (raw) => Boolean(raw?.id && raw?.encrypted_media_url && (raw.song || raw.title));

const query = process.argv[2] ?? 'om namo venkateshaya movie';
const pref = process.argv[3] ?? 'English';

const [a, b] = await Promise.all([page(query, 1), page(query, 2)]);
const rawRows = [...(a.results ?? []), ...(b.results ?? [])];
const tracks = dedupeTracks(rawRows.filter(isPlayable).map(mapTrack));
const ranked = rankJiosaavnRows(tracks, query, pref);

const movie = (t) => {
  const album = (t.album || '').toLowerCase().replace(/h/g, '');
  return album === 'om namo venkatesaya' && String(t.year) === '2017';
};

console.log(`Query   : "${query}"`);
console.log(`Source  : JioSaavn (search.getResults pages 1-2, deduped)`);
console.log(`Rows    : ${rawRows.length} raw -> ${tracks.length} unique`);
console.log(`Pref    : ${pref}${languageFromQuery(query) ? ' (from query)' : ' (saved setting)'}`);
console.log(`Ranker  : rankJiosaavnRows (same code the app runs)`);
console.log(`Movie   : ${ranked.filter(movie).length} tracks from Om Namo Venkatesaya (2017)`);
console.log('');

ranked.slice(0, 40).forEach((t, i) => {
  const mark = movie(t) ? '  <-- MOVIE' : '';
  console.log(`${String(i + 1).padStart(2)}. ${t.title}  (${fmt(t.duration)})${mark}`);
  console.log(`    ${t.artist}`);
  console.log(`    ${t.album} | ${t.year ?? '—'} | ${t.language ?? '—'}`);
});
