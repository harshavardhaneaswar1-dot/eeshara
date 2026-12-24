import AsyncStorage from '@react-native-async-storage/async-storage';
import { File } from 'expo-file-system';
import { recordError } from '@/state/diagnostics';

const STORAGE_KEY = '@music/torrent-stored-files-v1';
const MAX_STORED_FILES = 300;
let writeQueue: Promise<void> = Promise.resolve();

export type StoredTorrentFile = {
  id: string;
  taskId: string;
  /** Torrent name, used as the album label on restored audio rows. */
  taskName?: string;
  name: string;
  uri: string;
  size: number;
  category: string;
  downloadedAt: number;
  /** Shared-storage copy (content:// on Android 10+, file:// on Android 9), if published. */
  publicUri?: string | null;
};

function isStoredTorrentFile(value: unknown): value is StoredTorrentFile {
  if (!value || typeof value !== 'object') return false;
  const file = value as Record<string, unknown>;
  return (
    typeof file.id === 'string' &&
    typeof file.taskId === 'string' &&
    typeof file.name === 'string' &&
    typeof file.uri === 'string' &&
    typeof file.size === 'number' &&
    typeof file.category === 'string' &&
    typeof file.downloadedAt === 'number' &&
    (file.taskName === undefined || typeof file.taskName === 'string') &&
    (file.publicUri === undefined || file.publicUri === null || typeof file.publicUri === 'string')
  );
}

export async function getStoredTorrentFiles(): Promise<StoredTorrentFile[]> {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const entries = parsed.filter(isStoredTorrentFile);
    const existing = entries.filter((entry) => {
      try { return new File(entry.uri).exists; } catch { return false; }
    });
    if (existing.length !== entries.length) {
      await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(existing));
    }
    return existing.sort((a, b) => b.downloadedAt - a.downloadedAt);
  } catch (error) {
    void recordError('Torrent stored-file index read', error, 'warning', 'storage');
    return [];
  }
}

export async function saveStoredTorrentFile(file: StoredTorrentFile): Promise<void> {
  const operation = writeQueue.then(async () => {
    const current = await getStoredTorrentFiles();
    const existing = current.find((entry) => entry.id === file.id);
    const nextFile: StoredTorrentFile = {
      ...file,
      downloadedAt: existing?.downloadedAt ?? file.downloadedAt,
      taskName: file.taskName ?? existing?.taskName,
      publicUri: file.publicUri !== undefined ? file.publicUri : existing?.publicUri ?? null,
    };
    if (
      existing &&
      existing.uri === nextFile.uri &&
      existing.size === nextFile.size &&
      existing.name === nextFile.name &&
      existing.category === nextFile.category &&
      (existing.taskName ?? null) === (nextFile.taskName ?? null) &&
      (existing.publicUri ?? null) === (nextFile.publicUri ?? null)
    ) {
      return;
    }
    const next = [nextFile, ...current.filter((entry) => entry.id !== file.id)].slice(0, MAX_STORED_FILES);
    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  });
  writeQueue = operation.catch(() => {});
  await operation;
}

export async function removeStoredTorrentFile(id: string): Promise<void> {
  const operation = writeQueue.then(async () => {
    const current = await getStoredTorrentFiles();
    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(current.filter((entry) => entry.id !== id)));
  });
  writeQueue = operation.catch(() => {});
  await operation;
}
