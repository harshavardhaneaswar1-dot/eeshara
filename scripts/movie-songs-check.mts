/**
 * Movie soundtrack lookup check: proves the strict profile-language rule and
 * the album scorer against the live JioSaavn catalogue. Run with:
 *
 *   npx tsx --tsconfig tsconfig.scripts.json scripts/movie-songs-check.mts
 *
 * The scripts tsconfig maps `react-native` and AsyncStorage to the lightweight
 * shims in `scripts/shims/`, since the real packages cannot load under Node.
 *
 * `found` cases must return at least one playable song URL; `missing` cases
 * must return no album at all — never another language as a substitute.
 */
import { getMovieSongs } from '../src/api/movie-songs';
import { resolveMusicLink } from '../src/api/music-link';
import { applyLanguage, type LanguageCode } from '../src/state/preferences';

type Expectation = 'found' | 'missing';

type Case = {
  language: LanguageCode;
  movie: string;
  expect: Expectation;
};

const CASES: Case[] = [
  // Telugu profile
  { language: 'te', movie: 'Jawan', expect: 'found' },
  { language: 'te', movie: 'RRR', expect: 'found' },
  { language: 'te', movie: 'Kalki 2898 AD', expect: 'found' },
  { language: 'te', movie: 'Interstellar', expect: 'missing' },
  { language: 'te', movie: 'This Film Does Not Exist 9999', expect: 'missing' },

  // Hindi profile
  { language: 'hi', movie: 'Jawan', expect: 'found' },
  { language: 'hi', movie: 'Animal', expect: 'found' },

  // Tamil profile
  { language: 'ta', movie: 'RRR', expect: 'found' },

  // English profile — Indian soundtracks are tagged hindi/telugu/tamil, so a
  // strict lookup must miss rather than leak another language.
  { language: 'en', movie: 'Jawan', expect: 'missing' },
];

let failures = 0;

async function main(): Promise<void> {
  for (const test of CASES) {
    await applyLanguage(test.language);
    const label = `${test.language.toUpperCase()} · ${test.movie}`;
    try {
      const result = await getMovieSongs(test.movie, 5);
      if (test.expect === 'missing') {
        if (result.found) {
          failures += 1;
          console.log(
            `FAIL ${label} — expected no album, got “${result.album.title}” ` +
              `(${result.album.language}, ${result.totalSongs} songs)`,
          );
        } else {
          console.log(`ok   ${label} — correctly missing (no ${result.language} album)`);
        }
        continue;
      }

      if (!result.found) {
        failures += 1;
        console.log(`FAIL ${label} — expected an album, got none`);
        continue;
      }

      const badUrl = result.songs.find((song) => !/^https?:\/\//i.test(song.url));
      const wrongLanguage =
        result.album.language.length > 0 &&
        !result.album.language.toLowerCase().includes(test.language === 'te' ? 'telugu' : test.language === 'hi' ? 'hindi' : test.language === 'ta' ? 'tamil' : 'english');

      if (result.songs.length === 0 || badUrl || wrongLanguage) {
        failures += 1;
        console.log(
          `FAIL ${label} — “${result.album.title}” (${result.album.language}) ` +
            `${result.songs.length} songs, badUrl=${Boolean(badUrl)}, wrongLanguage=${wrongLanguage}`,
        );
        continue;
      }

      console.log(
        `ok   ${label} — “${result.album.title}” (${result.album.year}, ` +
          `${result.album.language}) · ${result.totalSongs} songs · ` +
          `first: “${result.songs[0]?.title ?? ''}”`,
      );
    } catch (error) {
      failures += 1;
      console.log(
        `FAIL ${label} — threw: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  // The tool hands `play_music`/`queue_music` an album page URL, so the whole
  // soundtrack must resolve from that link — the "play the whole album" path.
  await applyLanguage('te');
  const jawan = await getMovieSongs('Jawan', 5);
  if (!jawan.found || !jawan.album.url) {
    failures += 1;
    console.log('FAIL album link — Telugu “Jawan” has no album URL to resolve');
  } else {
    try {
      const resolved = await resolveMusicLink(jawan.album.url);
      if (resolved.kind !== 'playlist') {
        failures += 1;
        console.log(`FAIL album link — resolved as ${resolved.kind}, not a playlist`);
      } else if (resolved.playlist.tracks.length < 3) {
        failures += 1;
        console.log(
          `FAIL album link — only ${resolved.playlist.tracks.length} tracks from ` +
            `“${resolved.playlist.title}”`,
        );
      } else {
        console.log(
          `ok   album link — “${resolved.playlist.title}” · ` +
            `${resolved.playlist.tracks.length} tracks`,
        );
      }
    } catch (error) {
      failures += 1;
      console.log(
        `FAIL album link — threw: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  const total = CASES.length + 1;
  if (failures > 0) {
    console.log(`\n${failures} check(s) failed.`);
    process.exitCode = 1;
    return;
  }
  console.log(`\nAll ${total} checks passed.`);
}

void main();
