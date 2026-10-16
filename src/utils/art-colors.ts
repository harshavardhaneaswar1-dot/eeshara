import { decode as decodeJpeg } from 'jpeg-js';

import { decodePng, isPng } from './png';
import { thumbArtwork } from './thumb-artwork';

type RgbaImage = { width: number; height: number; data: Uint8Array };

const cache = new Map<string, string | null>();
const MAX_CACHE_ENTRIES = 64;const GRID = 16;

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
 * Returns a dominant hex color ('#rrggbb') for artwork, or null when the
 * bytes cannot be fetched/decoded (webP, corrupt data, network failure) so
 * callers can fall back to their default gradient. Decoding is pure JS
 * (jpeg-js + fflate) — no native code, safe in Expo Go and on web.
 * Successful lookups are cached per URI.
 */
export async function getArtworkColors(uri: string): Promise<string | null> {
  const cached = cache.get(uri);
  if (cached !== undefined) {
    // Re-seen moves to the back so the bound evicts true least-recently-used.
    cache.delete(uri);
    cache.set(uri, cached);
    return cached;
  }
  try {
    // The 150px thumb carries the same dominant tone as full art at ~1/10th
    // the bytes — color sampling never needs full resolution.
    const bytes = await fetchBytes(thumbArtwork(uri) ?? uri);
    const image = decodeImage(bytes);
    const dominant = image ? dominantColor(image.width, image.height, image.data) : null;
    storeColor(uri, dominant);
    return dominant;
  } catch {
    // Failures are cached too (negative marker) so a bad URI isn't refetched.
    storeColor(uri, null);
    return null;
  }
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
 * Samples a coarse grid and picks the most frequent 4-bit color bucket,
 * averaging the samples inside it — a true dominant tone rather than the
 * muddy mean of the whole image.
 */
function dominantColor(width: number, height: number, data: Uint8Array): string | null {
  if (width <= 0 || height <= 0 || data.length < width * height * 4) return null;

  const stepX = Math.max(1, Math.floor(width / GRID));
  const stepY = Math.max(1, Math.floor(height / GRID));
  const buckets = new Map<number, { count: number; r: number; g: number; b: number }>();

  for (let y = Math.floor(stepY / 2); y < height; y += stepY) {
    for (let x = Math.floor(stepX / 2); x < width; x += stepX) {
      const i = (y * width + x) * 4;
      if (data[i + 3] < 128) continue;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
      const bucket = buckets.get(key);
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

  let best: { count: number; r: number; g: number; b: number } | null = null;
  for (const bucket of buckets.values()) {
    if (best === null || bucket.count > best.count) best = bucket;
  }
  if (best === null) return null;

  const r = Math.round(best.r / best.count);
  const g = Math.round(best.g / best.count);
  const b = Math.round(best.b / best.count);
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
}

/** JS-cache inventory for the cache inspector screen. */
export function artColorCacheStats(): { entries: number; bytes: number } {
  return { entries: cache.size, bytes: cache.size * 60 };
}

export function clearArtColorCache(): void {
  cache.clear();
}
