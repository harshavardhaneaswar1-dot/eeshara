/**
 * Search → play smoke test: 15 different queries run through the app's real
 * `runSearch` pipeline (language fallback, rank, dedupe, exact-first merge),
 * then the top row — the one a user would tap — is resolved through the
 * player's `resolveStreamUrl` and its first audio bytes pulled, proving the
 * song actually plays. Run with:
 *
 *   npx tsx scripts/search-play-test.mts
 */
import { resolveStreamUrl } from '../src/api/stream';
import type { Track } from '../src/api/types';
import { runSearch } from '../src/hooks/use-track-search';

const QUERIES = [
  'kesariya',
  'tum hi ho',
  'channa mereya',
  'kolvery di',
  'vaathi coming',
  'semma body',
  'samajavaragamana',
  'butta bomma',
  'naatu naatu',
  'o antava',
  'arijit singh',
  'brown munde',
  'blinding lights',
  'shape of you',
  'love songs',
];

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

const FETCH_TIMEOUT_MS = 15_000;

type Verdict = { ok: boolean; detail: string };

function normalize(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

/** Longest common substring, short-circuited at `min` characters. */
function hasFuzzyToken(token: string, words: string[], min: number): boolean {
  if (token.length < min) return words.some((word) => word === token);
  return words.some((word) => {
    if (word.includes(token) || token.includes(word)) return true;
    for (let i = 0; i + min <= token.length; i += 1) {
      if (word.includes(token.slice(i, i + min))) return true;
    }
    return false;
  });
}

/** Soft relevance: at least one query token survives into title or artist. */
function isRelevant(track: Track, query: string): boolean {
  const haystack = normalize(`${track.title} ${track.artist}`).split(' ').filter(Boolean);
  const tokens = normalize(query).split(' ').filter(Boolean);
  return tokens.some((token) => hasFuzzyToken(token, haystack, 3));
}

/** Container sniff off the first bytes — proves real audio, not an error page. */
function sniffContainer(bytes: Uint8Array): string | null {
  const ascii = (start: number, end: number): string =>
    String.fromCharCode(...bytes.slice(start, end));
  if (bytes.length >= 12 && ascii(4, 8) === 'ftyp') return 'm4a';
  if (bytes.length >= 3 && ascii(0, 3) === 'ID3') return 'mp3';
  if (bytes.length >= 2 && bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0) return 'mp3';
  if (bytes.length >= 4 && ascii(0, 4) === 'OggS') return 'ogg';
  if (bytes.length >= 4 && ascii(0, 4) === 'fLaC') return 'flac';
  if (bytes.length >= 12 && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WAVE') return 'wav';
  return null;
}

/** Pulls the head of the stream the way a player's first buffer fill would. */
async function playHead(url: string): Promise<Verdict> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      headers: { 'User-Agent': UA, Range: 'bytes=0-16383' },
      signal: controller.signal,
    });
    const contentType = response.headers.get('content-type') ?? '';
    if (!response.ok && response.status !== 206) {
      return { ok: false, detail: `HTTP ${response.status} ${contentType}` };
    }

    const reader = response.body?.getReader();
    const first = reader ? await reader.read() : undefined;
    await reader?.cancel().catch(() => undefined);
    const bytes = first?.value ?? new Uint8Array(0);
    await response.body?.cancel().catch(() => undefined);

    if (bytes.length === 0) return { ok: false, detail: 'stream returned 0 bytes' };

    const container = sniffContainer(bytes);
    const typedAudio = /audio|video|octet-stream/i.test(contentType);
    if (!container && !typedAudio) {
      return { ok: false, detail: `unrecognised body (${contentType || 'no content-type'})` };
    }
    const kind = container ?? contentType.split(';')[0];
    return { ok: true, detail: `${bytes.length} bytes · ${kind} · HTTP ${response.status}` };
  } catch (error) {
    return { ok: false, detail: error instanceof Error ? error.message : 'fetch failed' };
  } finally {
    clearTimeout(timer);
  }
}

function label(track: Track): string {
  return `${track.title} — ${track.artist} [${track.source}]`;
}

async function main(): Promise<void> {
  let played = 0;
  let failed = 0;
  let warned = 0;

  process.stdout.write(`search → play: ${QUERIES.length} queries, combine source\n\n`);

  for (const query of QUERIES) {
    const startedAt = Date.now();
    let tracks: Track[];
    try {
      tracks = (await runSearch(query, 'combine')).tracks;
    } catch (error) {
      failed += 1;
      process.stdout.write(
        `  FAIL "${query}" — search failed: ${
          error instanceof Error ? error.message : 'unknown error'
        }\n`,
      );
      continue;
    }

    if (tracks.length === 0) {
      failed += 1;
      process.stdout.write(`  FAIL "${query}" — 0 results\n`);
      continue;
    }

    const top = tracks[0];
    const relevant = isRelevant(top, query);
    if (!relevant) warned += 1;

    const streamStarted = Date.now();
    try {
      const { url } = await resolveStreamUrl(top);
      const host = new URL(url).host;
      const verdict = await playHead(url);
      const ms = Date.now() - startedAt;
      if (verdict.ok) {
        played += 1;
        process.stdout.write(
          `  ok   "${query}" → ${label(top)}\n` +
            `       stream ${host} · resolved ${Date.now() - streamStarted}ms · ${verdict.detail} · ${ms}ms` +
            `${relevant ? '' : '  ⚠ relevance'}\n`,
        );
      } else {
        failed += 1;
        process.stdout.write(
          `  FAIL "${query}" → ${label(top)} — ${verdict.detail} (${Date.now() - streamStarted}ms)\n`,
        );
      }
    } catch (error) {
      failed += 1;
      process.stdout.write(
        `  FAIL "${query}" → ${label(top)} — stream resolve: ${
          error instanceof Error ? error.message : 'unknown error'
        }\n`,
      );
    }
  }

  process.stdout.write(
    `\n${played} played, ${failed} failed, ${warned} relevance warnings (of ${QUERIES.length})\n`,
  );
  if (failed > 0) process.exitCode = 1;
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
