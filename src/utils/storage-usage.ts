import AsyncStorage from '@react-native-async-storage/async-storage';
import { Directory, File, Paths } from 'expo-file-system';
import { Image } from 'expo-image';
import { Platform } from 'react-native';

import { downloadFileForTrack } from '@/state/download-index';

/**
 * Disk usage helpers for the Storage screen.
 *
 * Only the app's own cache and downloaded audio are touched here. Documents
 * (saved playlists, exports, backups) are deliberately never measured or
 * deleted — they are user data, not reclaimable space.
 */

const LAST_CLEARED_KEY = 'storage.lastClearedAt';

/** Same key `utils/artwork-cache.ts` uses for its launch cleanup stamp. */
const ARTWORK_CLEARED_KEY = 'artwork.diskClearedAt';

const MAX_WALK_DEPTH = 24;

export type StorageMeasurement = {
  bytes: number;
  /** Number of files seen, not directories. */
  files: number;
  /** True when some entries could not be read; the numbers are a floor. */
  partial: boolean;
  /** The platform or path does not support measuring. */
  unavailable: boolean;
};

export type DownloadUsage = {
  bytes: number;
  count: number;
  /** Index rows whose audio file is no longer on disk. */
  missing: number;
  unavailable: boolean;
};

export type CacheClearResult = {
  freedBytes: number;
  remainingFiles: number;
  /** Directory entries whose delete threw. */
  failed: number;
  unavailable: boolean;
};

const EMPTY_MEASUREMENT: StorageMeasurement = {
  bytes: 0,
  files: 0,
  partial: false,
  unavailable: false,
};

const UNAVAILABLE_MEASUREMENT: StorageMeasurement = {
  bytes: 0,
  files: 0,
  partial: false,
  unavailable: true,
};

/** Human-readable size without jargon. Always returns something sensible. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;

  const kb = bytes / 1024;
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb).toString()} KB`;

  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(1)} MB`;

  return `${(mb / 1024).toFixed(2)} GB`;
}

function measureDirectory(
  directory: Directory,
  depth = 0,
  seen: StorageMeasurement = { ...EMPTY_MEASUREMENT },
): StorageMeasurement {
  if (depth > MAX_WALK_DEPTH) {
    seen.partial = true;
    return seen;
  }

  let entries: (File | Directory)[];
  try {
    entries = directory.list();
  } catch {
    seen.partial = true;
    return seen;
  }

  for (const entry of entries) {
    try {
      if (entry instanceof Directory) {
        measureDirectory(entry, depth + 1, seen);
      } else {
        // `File.size` is 0 when the file vanished or cannot be read. Counting
        // it still gives an honest count even if the byte total is a floor.
        seen.bytes += entry.size;
        seen.files += 1;
      }
    } catch {
      seen.partial = true;
    }
  }

  return seen;
}

/** Measures the expo-file-system cache directory recursively. */
export function measureCacheDirectory(): StorageMeasurement {
  if (Platform.OS === 'web') return { ...UNAVAILABLE_MEASUREMENT };

  try {
    const cache = new Directory(Paths.cache);
    if (!cache.exists) return { ...EMPTY_MEASUREMENT };
    return measureDirectory(cache);
  } catch {
    return { ...UNAVAILABLE_MEASUREMENT };
  }
}

/**
 * Deletes the contents of the cache directory but keeps the directory itself —
 * other libraries expect `Paths.cache` to exist. The document directory, where
 * downloads and user data live, is never touched.
 */
export function clearCacheDirectory(): CacheClearResult {
  if (Platform.OS === 'web') {
    return { freedBytes: 0, remainingFiles: 0, failed: 0, unavailable: true };
  }

  try {
    const cache = new Directory(Paths.cache);
    if (!cache.exists) {
      return { freedBytes: 0, remainingFiles: 0, failed: 0, unavailable: false };
    }

    const before = measureDirectory(cache);
    let failed = 0;
    let children: (File | Directory)[] = [];
    try {
      children = cache.list();
    } catch {
      return {
        freedBytes: 0,
        remainingFiles: before.files,
        failed: 1,
        unavailable: false,
      };
    }

    for (const entry of children) {
      try {
        entry.delete();
      } catch {
        failed += 1;
      }
    }

    const after = measureDirectory(cache);
    return {
      freedBytes: Math.max(before.bytes - after.bytes, 0),
      remainingFiles: after.files,
      failed,
      unavailable: false,
    };
  } catch {
    return { freedBytes: 0, remainingFiles: 0, failed: 1, unavailable: false };
  }
}

/**
 * Clears expo-image's disk and memory caches. Its disk cache has no size API,
 * so the Storage screen labels the size as unavailable rather than guessing.
 */
export async function clearArtworkCache(): Promise<boolean> {
  if (Platform.OS === 'web') return false;

  try {
    const diskCleared = await Image.clearDiskCache();
    // Memory is cheap to clear and should not make a failed disk clear look
    // like a total failure, so its result is intentionally best-effort.
    await Image.clearMemoryCache().catch(() => false);

    if (diskCleared) {
      // Keep the launch cleanup in artwork-cache.ts from wiping fresh images
      // immediately after a user-requested clear.
      await AsyncStorage.setItem(ARTWORK_CLEARED_KEY, String(Date.now())).catch(() => {});
    }

    return diskCleared;
  } catch {
    return false;
  }
}

/** Measures the audio files backing the downloads index, not the index rows. */
export function measureDownloads(tracks: readonly { id: string }[]): DownloadUsage {
  if (Platform.OS === 'web') {
    return { bytes: 0, count: 0, missing: 0, unavailable: true };
  }

  let bytes = 0;
  let missing = 0;

  for (const track of tracks) {
    try {
      const file = downloadFileForTrack(track.id);
      if (file.exists) {
        bytes += file.size;
      } else {
        missing += 1;
      }
    } catch {
      missing += 1;
    }
  }

  return { bytes, count: tracks.length, missing, unavailable: false };
}

export async function loadLastClearedAt(): Promise<number | null> {
  try {
    const raw = await AsyncStorage.getItem(LAST_CLEARED_KEY);
    if (!raw) return null;
    const value = Number(raw);
    return Number.isFinite(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
}

/** Stamps the current time and returns it, so the caller can update in place. */
export function markStorageCleared(): number {
  const now = Date.now();
  void AsyncStorage.setItem(LAST_CLEARED_KEY, String(now)).catch(() => {});
  return now;
}

const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

/** Consumer copy for the summary card. */
export function formatLastCleared(timestamp: number, now = Date.now()): string {
  const then = new Date(timestamp);
  const today = new Date(now);
  const sameDay =
    then.getFullYear() === today.getFullYear() &&
    then.getMonth() === today.getMonth() &&
    then.getDate() === today.getDate();

  if (sameDay) {
    return `Last cleared today at ${pad(then.getHours())}:${pad(then.getMinutes())}`;
  }

  return `Last cleared on ${then.getDate()} ${MONTHS[then.getMonth()]}`;
}
