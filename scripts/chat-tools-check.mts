/**
 * Offline chat wire-format check: proves the model is actually offered the
 * `movie_songs` declaration and that soundtrack phrasings force the right tool.
 * Stubs `fetch`, so no network or real API key is needed. Run with:
 *
 *   npx tsx --tsconfig tsconfig.scripts.json scripts/chat-tools-check.mts
 */
import { requestChatReply } from '../src/api/chat-ai';
import { saveApiKey } from '../src/state/api-keys';

type Captured = { url: string; body: Record<string, any> | null };

const captured: Captured[] = [];
const realFetch = globalThis.fetch;

globalThis.fetch = (async (input: any, init: any) => {
  captured.push({
    url: String(input),
    body: init?.body ? JSON.parse(String(init.body)) : null,
  });
  return new Response(
    JSON.stringify({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
}) as typeof fetch;

/** A forced tool name, or `null` when the turn must be left to model choice. */
const CASES: { text: string; forced: string | null }[] = [
  { text: 'songs from Jawan', forced: 'movie_songs' },
  { text: 'play Jawan movie songs', forced: 'movie_songs' },
  { text: 'Jawan soundtrack', forced: 'movie_songs' },
  { text: 'play Jawan songs', forced: null },
  {
    text: 'lyrics of https://www.youtube.com/watch?v=Umqb9KENgmk',
    forced: 'get_lyrics',
  },
  {
    text: 'show me the lyrics for this song https://www.jiosaavn.com/song/tum-hi-ho/EToxUyFpcwQ',
    forced: 'get_lyrics',
  },
  // A bare link still means "play this", not "read its lyrics".
  { text: 'play https://youtu.be/Umqb9KENgmk', forced: 'play_music' },
  // No link, but "this song" points at the full player — forced straight away.
  { text: 'show me the lyrics of this song', forced: 'get_lyrics' },
  { text: 'what are the lyrics of the song playing now?', forced: 'get_lyrics' },
  // A named song with no link needs a search first, so it stays unforced.
  { text: 'lyrics of Kesariya', forced: null },
];

const REQUIRED_TOOLS = [
  'search_music',
  'search_youtube',
  'movie_songs',
  'play_music',
  'queue_music',
  'get_lyrics',
  'web_search',
];

let failures = 0;

async function main(): Promise<void> {
  // The ring reader ignores the `keys` argument, so seed the shim the same way
  // the app seeds SecureStore.
  await saveApiKey('gemini', 'test-key');

  for (const test of CASES) {
    captured.length = 0;
    await requestChatReply(
      [{ role: 'user', content: test.text }],
      { gemini: null, freeai: null, tavily: null },
      [],
      { model: 'gemini-3.5-flash-lite' },
    );

    const body = captured[0]?.body ?? null;
    const tools: { name?: string }[] =
      body?.tools?.[0]?.functionDeclarations ?? [];
    const names = tools.map((tool) => tool.name ?? '');
    const missing = REQUIRED_TOOLS.filter((name) => !names.includes(name));
    const config = body?.toolConfig?.functionCallingConfig ?? {};
    const mode = config.mode ?? 'MISSING';
    const allowed = config.allowedFunctionNames?.[0] ?? null;
    const routingOk =
      test.forced === null
        ? mode === 'AUTO'
        : mode === 'ANY' && allowed === test.forced;

    if (!body || missing.length > 0 || !routingOk) {
      failures += 1;
      console.log(
        `FAIL “${test.text}” — tools=${names.join(',') || 'none'} ` +
          `missing=${missing.join(',') || 'none'} mode=${mode} allowed=${allowed ?? 'none'}`,
      );
      continue;
    }
    console.log(
      `ok   “${test.text}” — ${names.length} tools incl. movie_songs · ` +
        `mode=${mode}${allowed ? ` (${allowed})` : ''}`,
    );
  }

  globalThis.fetch = realFetch;
  if (failures > 0) {
    console.log(`\n${failures} check(s) failed.`);
    process.exitCode = 1;
    return;
  }
  console.log(`\nAll ${CASES.length} checks passed.`);
}

void main().catch((error) => {
  globalThis.fetch = realFetch;
  console.error(error);
  process.exitCode = 1;
});
