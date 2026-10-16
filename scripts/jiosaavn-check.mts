/**
 * JioSaavn API health check. Exercises every endpoint the app calls and, for
 * songs, decrypts the stream URL and pulls real audio bytes — proving the
 * "song getter" end to end. Run with:
 *
 *   npx tsx scripts/jiosaavn-check.mts
 */
import {
  decryptMediaUrl,
  getAlbumTracks,
  getCharts,
  getFeaturedPlaylists,
  getLanguagePlaylists,
  getLanguageTrendingSongs,
  getPlaylistTracks,
  getTrending,
  searchAlbums,
  searchPlaylists,
  searchTracks,
} from '../src/api/jiosaavn';
import type { JiosaavnTrack } from '../src/api/types';

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

type Line = { name: string; ok: boolean; detail: string; ms: number };

const lines: Line[] = [];

async function check(name: string, fn: () => Promise<string>): Promise<void> {
  const startedAt = Date.now();
  try {
    const detail = await fn();
    lines.push({ name, ok: true, detail, ms: Date.now() - startedAt });
  } catch (error) {
    lines.push({
      name,
      ok: false,
      detail: error instanceof Error ? error.message : 'unknown error',
      ms: Date.now() - startedAt,
    });
  }
}

function sniffContainer(bytes: Uint8Array): string | null {
  const ascii = (start: number, end: number): string =>
    String.fromCharCode(...bytes.slice(start, end));
  if (bytes.length >= 12 && ascii(4, 8) === 'ftyp') return 'm4a';
  if (bytes.length >= 3 && ascii(0, 3) === 'ID3') return 'mp3';
  if (bytes.length >= 2 && bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0) return 'mp3';
  if (bytes.length >= 4 && ascii(0, 4) === 'OggS') return 'ogg';
  if (bytes.length >= 4 && ascii(0, 4) === 'fLaC') return 'flac';
  return null;
}

async function pullAudioHead(url: string): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const response = await fetch(url, {
      headers: { 'User-Agent': UA, Range: 'bytes=0-16383' },
      signal: controller.signal,
    });
    const contentType = response.headers.get('content-type') ?? '';
    const reader = response.body?.getReader();
    const first = reader ? await reader.read() : undefined;
    await reader?.cancel().catch(() => undefined);
    await response.body?.cancel().catch(() => undefined);
    const bytes = first?.value ?? new Uint8Array(0);
    if (bytes.length === 0) throw new Error('stream returned 0 bytes');
    const container = sniffContainer(bytes);
    if (!container && !/audio|video|octet-stream/i.test(contentType)) {
      throw new Error(`unrecognised body (HTTP ${response.status}, ${contentType || 'no type'})`);
    }
    return `${bytes.length} bytes · ${container ?? contentType.split(';')[0]} · HTTP ${response.status}`;
  } finally {
    clearTimeout(timer);
  }
}

/** The app's real path: track object in, playable stream out. */
async function playViaApp(track: JiosaavnTrack): Promise<string> {
  const url = decryptMediaUrl(track.encryptedMediaUrl, '320');
  if (!url) throw new Error('decryptMediaUrl returned null');
  const host = new URL(url).host;
  const head = await pullAudioHead(url);
  return `320kbps → ${host} · ${head}`;
}

async function main(): Promise<void> {
  process.stdout.write('JioSaavn API check\n\n');

  // --- search (the song getter) ---
  let sample: JiosaavnTrack | null = null;

  await check('search.getResults "kesariya"', async () => {
    const tracks = await searchTracks('kesariya', 5);
    if (tracks.length === 0) throw new Error('0 results');
    sample = tracks[0] as JiosaavnTrack;
    const missingEncrypted = tracks.filter((t) => !t.encryptedMediaUrl).length;
    const langs = [...new Set(tracks.map((t) => t.language ?? '?'))].join(', ');
    return `${tracks.length} tracks · ${missingEncrypted} missing encryptedMediaUrl · langs [${langs}] · top: ${tracks[0].title}`;
  });

  await check('search.getResults Telugu', async () => {
    const tracks = await searchTracks('butta bomma', 5);
    if (tracks.length === 0) throw new Error('0 results');
    return `${tracks.length} tracks · top: ${tracks[0].title} — ${tracks[0].artist}`;
  });

  await check('search.getResults nonsense query', async () => {
    const tracks = await searchTracks('zzqqxxjj nonsense 12345', 5);
    return `${tracks.length} tracks (empty is fine)`;
  });

  await check('search.getAlbumResults', async () => {
    const albums = await searchAlbums('animal', 5);
    if (albums.length === 0) throw new Error('0 albums');
    return `${albums.length} albums · top: ${albums[0].title}`;
  });

  await check('search.getPlaylistResults', async () => {
    const playlists = await searchPlaylists('top hindi songs', 5);
    if (playlists.length === 0) throw new Error('0 playlists');
    return `${playlists.length} playlists · top: ${playlists[0].title}`;
  });

  // --- the actual song stream ---
  if (sample) {
    await check('decryptMediaUrl (320kbps)', async () => {
      const url = decryptMediaUrl(sample!.encryptedMediaUrl, '320');
      if (!url) throw new Error('returned null');
      if (!url.startsWith('https://')) throw new Error(`not https: ${url.slice(0, 60)}`);
      return `${new URL(url).host} · ${url.includes('_320') ? 'has _320' : 'NO _320 marker'}`;
    });

    await check('song stream (320kbps bytes)', () => playViaApp(sample!));

    await check('song stream (96kbps bytes)', async () => {
      const url = decryptMediaUrl(sample!.encryptedMediaUrl, '96');
      if (!url) throw new Error('decryptMediaUrl returned null');
      return `${new URL(url).host} · ${await pullAudioHead(url)}`;
    });
  }

  // --- second sample: a Tamil track, to be sure it is not query-specific ---
  await check('song stream (Tamil sample)', async () => {
    const tracks = await searchTracks('naatu naatu', 3);
    const jio = tracks.find((t) => t.source === 'jiosaavn') as JiosaavnTrack | undefined;
    if (!jio) throw new Error('no jiosaavn row in results');
    return `${jio.title} — ${await playViaApp(jio)}`;
  });

  // --- content endpoints ---
  await check('content.getCharts', async () => {
    const charts = await getCharts(true);
    if (charts.length === 0) throw new Error('0 charts');
    const withCount = charts.filter((c) => c.count > 0).length;
    return `${charts.length} charts · ${withCount} with counts · e.g. ${charts[0].title} (${charts[0].count})`;
  });

  await check('content.getTrending', async () => {
    const cards = await getTrending(true);
    if (cards.length === 0) throw new Error('0 cards');
    const kinds = cards.reduce<Record<string, number>>((acc, c) => {
      acc[c.kind] = (acc[c.kind] ?? 0) + 1;
      return acc;
    }, {});
    return `${cards.length} cards · ${JSON.stringify(kinds)}`;
  });

  await check('content.getFeaturedPlaylists', async () => {
    const cards = await getFeaturedPlaylists(true);
    if (cards.length === 0) throw new Error('0 playlists');
    return `${cards.length} playlists · e.g. ${cards[0].title}`;
  });

  await check('content.getAlbumDetails', async () => {
    const albums = await searchAlbums('animal', 1);
    if (albums.length === 0) throw new Error('no album to open');
    const album = await getAlbumTracks(albums[0].id);
    if (album.tracks.length === 0) throw new Error('album opened but 0 tracks');
    const playable = album.tracks.filter((t) => t.encryptedMediaUrl).length;
    return `${album.title} · ${album.tracks.length} tracks · ${playable} with streams`;
  });

  await check('playlist.getDetails', async () => {
    const playlists = await searchPlaylists('top hindi songs', 1);
    if (playlists.length === 0) throw new Error('no playlist to open');
    const list = await getPlaylistTracks(playlists[0].id, true);
    if (list.tracks.length === 0) throw new Error('playlist opened but 0 tracks');
    const playable = list.tracks.filter((t) => t.encryptedMediaUrl).length;
    return `${list.title} · ${list.tracks.length} tracks · ${playable} with streams`;
  });

  // --- derived helpers ---
  await check('getLanguagePlaylists("Telugu")', async () => {
    const cards = await getLanguagePlaylists('Telugu', true);
    return `${cards.length} playlists`;
  });

  await check('getLanguageTrendingSongs("Telugu")', async () => {
    const tracks = await getLanguageTrendingSongs('Telugu', true);
    return `${tracks.length} songs · e.g. ${tracks[0]?.title ?? '—'}`;
  });

  // --- report ---
  process.stdout.write('\n');
  const width = Math.max(...lines.map((l) => l.name.length));
  let failed = 0;
  for (const line of lines) {
    if (!line.ok) failed += 1;
    const mark = line.ok ? 'ok  ' : 'FAIL';
    process.stdout.write(
      `  ${mark}  ${line.name.padEnd(width)}  ${String(line.ms).padStart(5)}ms  ${line.detail}\n`,
    );
  }
  process.stdout.write(`\n${lines.length - failed}/${lines.length} passed\n`);
  if (failed > 0) process.exitCode = 1;
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
