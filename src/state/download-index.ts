import AsyncStorage from '@react-native-async-storage/async-storage';
import { Directory, File, Paths } from 'expo-file-system';
import { Platform } from 'react-native';

import type { Track } from '@/api/types';

/** AsyncStorage key for the persisted download index (track meta + local uri). */
export const DOWNLOADS_KEY = '@music/downloads-v1';

const DOWNLOADS_DIR_NAME = 'downloads';

export type DownloadEntry = {
  track: Track;
  localUri: string;
  downloadedAt: number;
  size: number | null;
  /** Shared-storage copy (content:// on Android 10+, file:// on Android 9), if published. */
  publicUri?: string | null;
  /** Latest shared-storage publishing error; cleared after a successful retry. */
  publishError?: string | null;
  /**
   * `music` downloads are copied to shared Music by DownloadsProvider.
   * `torrent` files are published by the torrent module and link to that copy.
   * Older entries omit this field and are classified by their folder path.
   */
  origin?: 'music' | 'torrent';
};

export function safeDownloadFilename(trackId: string): string {
  const safe = trackId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80);
  return `${safe || 'track'}.m4a`;
}

export function downloadsDir(): Directory {
  return new Directory(Paths.document, DOWNLOADS_DIR_NAME);
}

export function downloadFileForTrack(trackId: string): File {
  return new File(downloadsDir(), safeDownloadFilename(trackId));
}

function isTrack(value: unknown): value is Track {
  if (!value || typeof value !== 'object') return false;
  const t = value as Record<string, unknown>;
  return (
    typeof t.id === 'string' &&
    typeof t.title === 'string' &&
    typeof t.artist === 'string' &&
    (t.source === 'jiosaavn' || t.source === 'youtube')
  );
}

function isEntry(value: unknown): value is DownloadEntry {
  if (!value || typeof value !== 'object') return false;
  const e = value as Record<string, unknown>;
  return (
    isTrack(e.track) &&
    typeof e.localUri === 'string' &&
    typeof e.downloadedAt === 'number' &&
    (e.publicUri === undefined || e.publicUri === null || typeof e.publicUri === 'string') &&
    (e.publishError === undefined || e.publishError === null || typeof e.publishError === 'string') &&
    (e.origin === undefined || e.origin === 'music' || e.origin === 'torrent')
  );
}

export async function loadDownloadIndex(): Promise<DownloadEntry[]> {
  try {
    const raw = await AsyncStorage.getItem(DOWNLOADS_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isEntry);
  } catch {
    return [];
  }
}

/**
 * Local file URI for a downloaded track, or null when it is not downloaded
 * (or the file is gone). Read by the stream resolution path so playback
 * prefers the offline copy without depending on the React provider tree.
 * Always null on web, where local audio files cannot back expo-audio.
 */
export async function findDownloadedUri(trackId: string): Promise<string | null> {
  if (Platform.OS === 'web') return null;
  // Deterministic path first: the index persists asynchronously, so a file
  // that just finished may not be listed yet but is already playable.
  try {
    const direct = downloadFileForTrack(trackId);
    if (direct.exists) return direct.uri;
  } catch {
    // path check is best-effort — fall through to the index
  }
  try {
    const entries = await loadDownloadIndex();
    const hit = entries.find((entry) => entry.track.id === trackId);
    if (!hit) return null;
    const file = new File(hit.localUri);
    return file.exists ? file.uri : null;
  } catch {
    return null;
  }
}
