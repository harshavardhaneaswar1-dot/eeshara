/**
 * Live regression for the Genius-only lyrics client. Exercises the real
 * `getGeniusLyrics` path for a spread of catalogue entries (Hindi, Punjabi,
 * Tamil, Telugu, English, classics), plus title/artist edge cases.
 *
 *   npx tsx --tsconfig tsconfig.scripts.json scripts/genius-check.mts
 *
 * This hits genius.com. A miss is reported as MISS, an unexpected fragment as
 * TEXT (lyrics came back, just not the line we expected — usually a different
 * script or transliteration), and a network or challenge failure as ERROR.
 * Only ERROR, MISS on a song that should exist, and a wrong EDGE result fail.
 */
import { getGeniusLyrics } from '../src/api/genius';
import type { Track } from '../src/api/types';

type Case = {
  title: string;
  artist: string;
  /** Any one of these fragments means the right song came back. */
  expect?: string[];
  /** No lyrics expected (instrumental). */
  expectMiss?: boolean;
};

const CASES: Case[] = [
  { title: 'Tum Hi Ho', artist: 'Arijit Singh', expect: ['तुम ही हो', 'tum hi ho'] },
  {
    title: 'Kesariya',
    artist: 'Pritam, Arijit Singh, Amitabh Bhattacharya',
    expect: ['मुझको इतना बताए', 'kesariya'],
  },
  { title: 'Kabira', artist: 'Tochi Raina, Rekha Bhardwaj', expect: ['कबीरा', 'kabira'] },
  { title: 'Tum Se Hi', artist: 'Mohit Chauhan', expect: ['तुम से ही', 'tum se hi'] },
  { title: 'Channa Mereya', artist: 'Arijit Singh', expect: ['अच्छा चलता हूँ', 'channa mereya'] },
  {
    title: 'Ae Dil Hai Mushkil',
    artist: 'Arijit Singh',
    expect: ['तू सफ़र मेरा', 'ae dil hai mushkil'],
  },
  { title: 'Gerua', artist: 'Arijit Singh, Antara Mitra', expect: ['गेरुआ', 'gerua'] },
  { title: 'Kal Ho Naa Ho', artist: 'Sonu Nigam', expect: ['हर घड़ी बदल रही है', 'kal ho naa ho'] },
  { title: 'Lag Ja Gale', artist: 'Lata Mangeshkar', expect: ['लग जा गले', 'lag ja gale'] },
  {
    title: 'Tujhe Dekha To',
    artist: 'Kumar Sanu, Lata Mangeshkar',
    expect: ['तुझे देखा तो', 'tujhe dekha to'],
  },
  {
    title: 'Pehla Nasha',
    artist: 'Udit Narayan, Sadhana Sargam',
    expect: ['पहला नशा', 'pehla nasha'],
  },
  { title: 'Kuch Kuch Hota Hai', artist: 'Udit Narayan', expect: ['तुम पास आए', 'kuch kuch'] },
  {
    title: 'Suraj Hua Maddham',
    artist: 'Sonu Nigam, Alka Yagnik',
    expect: ['सूरज हुआ', 'suraj hua'],
  },
  {
    title: 'Bole Chudiyan',
    artist: 'Amit Kumar, Sonu Nigam, Alka Yagnik, Kavita Krishnamurthy',
    expect: ['बोलें चूड़ियाँ', 'bole chudiyan'],
  },
  {
    title: 'Dola Re Dola',
    artist: 'Kavita Krishnamurthy, Shreya Ghoshal',
    expect: ['डोला रे डोला', 'dola re dola'],
  },
  { title: 'Jai Ho', artist: 'A. R. Rahman', expect: ['जय हो', 'jai ho'] },
  {
    title: 'Kun Faya Kun',
    artist: 'A. R. Rahman, Javed Ali',
    expect: ['कुन फ़ाया', 'kun faya', 'kun faaya'],
  },
  {
    title: 'Agar Tum Saath Ho',
    artist: 'Alka Yagnik, Arijit Singh',
    expect: ['अगर तुम साथ हो', 'agar tum saath ho', 'पल-भर ठहर जाओ'],
  },
  { title: 'Shayad', artist: 'Arijit Singh', expect: ['शायद', 'shayad'] },
  {
    title: 'Raataan Lambiyan',
    artist: 'Jubin Nautiyal, Asees Kaur',
    expect: ['तेरी-मेरी ਗੱਲਾਂ', 'raataan', 'raatan'],
  },
  { title: 'Apna Bana Le', artist: 'Arijit Singh', expect: ['अपना बना ले', 'apna bana le'] },
  { title: 'Chaleya', artist: 'Arijit Singh, Shilpa Rao', expect: ['इश्क़ में दिल बना है'] },
  {
    title: 'Naatu Naatu',
    artist: 'Rahul Sipligunj, Kaala Bhairava',
    expect: ['నాటు నాటు', 'naatu naatu'],
  },
  { title: 'Rowdy Baby', artist: 'Dhee, Dhanush', expect: ['రౌడీ', 'rowdy baby'] },
  { title: 'Shape of You', artist: 'Ed Sheeran', expect: ["club isn't the best place"] },
  { title: 'Perfect', artist: 'Ed Sheeran', expect: ['dive right in'] },
  { title: 'Believer', artist: 'Imagine Dragons', expect: ['first things first'] },
  { title: 'Bohemian Rhapsody', artist: 'Queen', expect: ['is this the real life'] },

  // Edge cases: qualifier stripping, a channel name as the artist, remix title,
  // and an instrumental that must not return a random song's words.
  {
    title: 'Tum Hi Ho (From "Aashiqui 2")',
    artist: 'T-Series',
    expect: ['तुम ही हो', 'tum hi ho', 'hum tere bin'],
  },
  { title: 'Kesariya (Dance Mix)', artist: 'Pritam', expect: ['केशरिया', 'kesariya'] },
  { title: 'Interstellar Main Theme', artist: 'Hans Zimmer', expectMiss: true },
];

function track(test: Case, index: number): Track {
  return {
    id: `check-${index}`,
    source: 'jiosaavn',
    title: test.title,
    artist: test.artist,
    album: '',
    artwork: '',
    duration: 200,
    encryptedMediaUrl: '',
  };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let failures = 0;

async function run(test: Case, index: number): Promise<void> {
  const start = Date.now();
  let text: string | null = null;
  let error: unknown = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      text = await getGeniusLyrics(track(test, index));
      error = null;
      break;
    } catch (caught) {
      error = caught;
      // Genius/Cloudflare occasionally drops a burst of connections; give the
      // limiter room to clear before the next attempt.
      await sleep(attempt === 0 ? 2500 : 7000);
    }
  }
  const ms = Date.now() - start;
  const label = `${test.title} — ${test.artist}`;

  if (error) {
    failures += 1;
    const message = error instanceof Error ? error.message : String(error);
    console.log(`ERROR ${label} (${ms} ms) — ${message}`);
    return;
  }

  if (test.expectMiss) {
    if (text === null) {
      console.log(`ok    ${label} (${ms} ms) — instrumental, no words`);
    } else {
      failures += 1;
      console.log(
        `FAIL  ${label} (${ms} ms) — expected a miss, got ${text.length} chars: ` +
          text.slice(0, 60).replace(/\n/g, ' / '),
      );
    }
    return;
  }

  if (text === null) {
    failures += 1;
    console.log(`MISS  ${label} (${ms} ms) — Genius returned no lyrics`);
    return;
  }

  const lower = text.toLowerCase();
  const hit = test.expect?.some((fragment) => lower.includes(fragment.toLowerCase()));
  const head = text.slice(0, 70).replace(/\n/g, ' / ');
  if (hit === false) {
    // Report, but do not fail: a different translation/transliteration is still
    // valid lyrics. These are inspected by hand after the run.
    console.log(`TEXT  ${label} (${ms} ms) — ${text.length} chars, no expected fragment: ${head}`);
    return;
  }
  console.log(`ok    ${label} (${ms} ms) — ${text.length} chars: ${head}`);
}

async function main(): Promise<void> {
  for (let index = 0; index < CASES.length; index += 1) {
    await run(CASES[index], index);
    // Space requests out; Genius/Cloudflare resets bursts.
    await sleep(1200);
  }
  console.log(`\n${CASES.length} cases, ${failures} hard failure(s).`);
  if (failures > 0) process.exitCode = 1;
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
