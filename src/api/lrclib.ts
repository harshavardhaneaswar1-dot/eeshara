/**
 * LRCLIB client (https://lrclib.net) — plain + synced lyrics by metadata.
 *
 * Demand-only by contract: callers fetch only when the user opens the lyrics
 * page. Nothing here warms a cache, prefetches a queue neighbour, or runs on
 * its own — a normal listening session issues zero LRCLIB requests.
 */

export type LrcLibResult = {
  plainLyrics: string | null;
  /** Raw LRC text (`[mm:ss.xx] line`), or null when the entry is unsynced. */
  syncedLyrics: string | null;
  instrumental: boolean;
};

const GET_API = 'https://lrclib.net/api/get';
const REQUEST_TIMEOUT_MS = 10000;

/** Thrown when our own request timer fires (not an external abort) — the
 * lookup neither hit nor missed, so callers must not cache the outcome. */
export class LrclibTimeoutError extends Error {
  constructor() {
    super('LRCLIB request timed out');
  }
}

function clean(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

export async function getLrcLibLyrics(
  track: { title: string; artist: string; album: string; duration: number },
  signal?: AbortSignal,
): Promise<LrcLibResult | null> {
  const params = new URLSearchParams({
    artist_name: track.artist,
    track_name: track.title,
  });
  // An empty album param makes LRCLIB miss on tracks it otherwise knows, so
  // it is omitted rather than sent blank.
  const album = track.album.trim();
  if (album) params.set('album_name', album);
  if (track.duration > 0) params.set('duration', String(Math.round(track.duration)));

  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, REQUEST_TIMEOUT_MS);
  const onAbort = () => controller.abort();
  signal?.addEventListener('abort', onAbort);
  try {
    // LRCLIB sends permissive CORS headers, so web hits it directly — no dev
    // proxy needed (unlike the InnerTube hosts).
    const response = await fetch(`${GET_API}?${params.toString()}`, {
      signal: controller.signal,
    });
    // 404 is the documented "no match" answer, not a failure.
    if (!response.ok) return null;
    const data = (await response.json()) as {
      plainLyrics?: unknown;
      syncedLyrics?: unknown;
      instrumental?: unknown;
    };
    const plain = clean(data.plainLyrics);
    const synced = clean(data.syncedLyrics);
    const instrumental = data.instrumental === true;
    if (!plain && !synced && !instrumental) return null;
    return { plainLyrics: plain, syncedLyrics: synced, instrumental };
  } catch {
    // A timeout is neither hit nor miss — throw so the caller skips caching.
    // An external abort just reads as a miss; the caller checks the signal.
    if (timedOut && !signal?.aborted) throw new LrclibTimeoutError();
    return null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}
