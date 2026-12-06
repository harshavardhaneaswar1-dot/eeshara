import { decode as decodeJpeg } from 'jpeg-js';

import { decodePng, isPng } from './png';
import { thumbArtwork } from './thumb-artwork';

type RgbaImage = { width: number; height: number; data: Uint8Array };

const cache = new Map<string, string | null>();
const MAX_CACHE_ENTRIES = 64;
const GRID = 16;

/** Stores a lookup (hits and misses alike) with LRU refresh on re-seen keys. */
function storeColor(uri: string, value: string | null): void {
  if (cache.has(uri)) cache.delete(uri);
  else if (cache.size >= MAX_CACHE_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(uri, value);
}

/**
 * JPEG-only decoders cover both catalogs, but JioSaavn's radio rows sometimes
 * point at a `.webp` rendition of the same cover. The CDN serves the JPEG twin
 * at the same path, so try it before giving up.
 */
function artworkCandidates(uri: string): string[] {
  const candidates = [uri];
  if (/\.webp(?=[?#]|$)/i.test(uri)) {
    const jpeg = uri.replace(/\.webp(?=[?#]|$)/i, '.jpg');
    if (jpeg !== uri) candidates.push(jpeg);
  }
  return candidates;
}

/**
 * Returns a representative hex color ('#rrggbb') for artwork, or null when
 * the bytes cannot be fetched/decoded (corrupt data, network failure,
 * unsupported format) so callers can fall back to their default palette.
 * Decoding is pure JS (jpeg-js + fflate) — no native code, safe in Expo Go and
 * on web. Two variants of the same URI (webp/jpeg twin) share one cache entry.
 */
export async function getArtworkColors(uri: string): Promise<string | null> {
  const cached = cache.get(uri);
  if (cached !== undefined) {
    // Re-seen moves to the back so the bound evicts true least-recently-used.
    cache.delete(uri);
    cache.set(uri, cached);
    return cached;
  }
  // The 150px thumb carries the same tones as full art at ~1/10th the bytes —
  // color sampling never needs full resolution.
  const thumb = thumbArtwork(uri) ?? uri;
  for (const candidate of artworkCandidates(thumb)) {
    try {
      const bytes = await fetchBytes(candidate);
      const image = decodeImage(bytes);
      if (!image) continue;
      const dominant = dominantColor(image.width, image.height, image.data);
      if (dominant) {
        storeColor(uri, dominant);
        return dominant;
      }
    } catch {
      // Try the next candidate; a total miss caches a negative marker below.
    }
  }
  storeColor(uri, null);
  return null;
}

async function fetchBytes(uri: string): Promise<Uint8Array> {
  const response = await fetch(uri);
  if (!response.ok) throw new Error(`Artwork request failed (HTTP ${response.status})`);

  if (typeof response.arrayBuffer === 'function') {
    try {
      return new Uint8Array(await response.arrayBuffer());
    } catch {
      // some React Native runtimes lack arrayBuffer() — fall back to FileReader
    }
  }

  const blob = await response.blob();
  return new Promise<Uint8Array>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result;
      if (result instanceof ArrayBuffer) resolve(new Uint8Array(result));
      else reject(new Error('Unexpected FileReader result.'));
    };
    reader.onerror = () => reject(reader.error ?? new Error('Could not read artwork bytes.'));
    reader.readAsArrayBuffer(blob);
  });
}

function decodeImage(bytes: Uint8Array): RgbaImage | null {
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    try {
      const jpeg = decodeJpeg(bytes, { useTArray: true });
      return { width: jpeg.width, height: jpeg.height, data: jpeg.data };
    } catch {
      return null;
    }
  }
  if (isPng(bytes)) return decodePng(bytes);
  return null;
}

/**
 * Samples a coarse grid and picks the bucket that best represents the cover's
 * character, not merely its most frequent colour: saturation and mid-tone
 * presence are weighted in, so a white border or a black backdrop cannot wash
 * the derived player palette out to grey. Frequency still matters (a true
 * dominant tone is preferred over a tiny vivid detail), and the chosen bucket
 * is averaged into a single colour rather than leaving a quantised one.
 */
function dominantColor(width: number, height: number, data: Uint8Array): string | null {
  if (width <= 0 || height <= 0 || data.length < width * height * 4) return null;

  const stepX = Math.max(1, Math.floor(width / GRID));
  const stepY = Math.max(1, Math.floor(height / GRID));
  const buckets = new Map<number, { count: number; r: number; g: number; b: number }>();
  let samples = 0;

  for (let y = Math.floor(stepY / 2); y < height; y += stepY) {
    for (let x = Math.floor(stepX / 2); x < width; x += stepX) {
      const i = (y * width + x) * 4;
      if (data[i + 3] < 128) continue;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
      const bucket = buckets.get(key);
      samples += 1;
      if (bucket) {
        bucket.count += 1;
        bucket.r += r;
        bucket.g += g;
        bucket.b += b;
      } else {
        buckets.set(key, { count: 1, r, g, b });
      }
    }
  }

  if (buckets.size === 0) return null;

  // Ignore speckle: at most a couple of sampled pixels can never carry a song.
  const minCount = Math.max(1, Math.floor(samples * 0.02));
  let best: { count: number; r: number; g: number; b: number } | null = null;
  let bestScore = -Infinity;
  for (const bucket of buckets.values()) {
    if (bucket.count < minCount) continue;
    const r = bucket.r / bucket.count / 255;
    const g = bucket.g / bucket.count / 255;
    const b = bucket.b / bucket.count / 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const l = (max + min) / 2;
    const delta = max - min;
    const s = delta === 0 ? 0 : delta / (1 - Math.abs(2 * l - 1));
    const presence = 1 - Math.abs(2 * l - 1);
    const score = Math.sqrt(bucket.count) * (0.4 + s * 1.5 + presence * 0.7);
    if (score > bestScore) {
      bestScore = score;
      best = bucket;
    }
  }
  if (best === null) return null;

  const r = Math.round(best.r / best.count);
  const g = Math.round(best.g / best.count);
  const b = Math.round(best.b / best.count);
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
}

/**
 * Synchronous cache probe for callers that mount with artwork already on
 * screen: `undefined` means "not sampled yet", `null` means "sampled and
 * failed". Lets the player open straight into the last known palette instead
 * of painting one base-theme frame first.
 */
export function peekArtworkColor(uri: string): string | null | undefined {
  return cache.get(uri);
}

/** JS-cache inventory for the cache inspector screen. */
export function artColorCacheStats(): { entries: number; bytes: number } {
  return { entries: cache.size, bytes: cache.size * 60 };
}

export function clearArtColorCache(): void {
  cache.clear();
}
