import { Platform } from 'react-native';
import { requireNativeModule } from 'expo-modules-core';
import type { EventSubscription } from 'expo-modules-core';

export type TorrentFile = {
  index: number;
  name: string;
  path: string;
  size: number;
  selected: boolean;
  done: boolean;
  exportedPath: string | null;
};

export type TorrentState =
  | 'metadata'
  | 'downloading'
  | 'checking'
  | 'paused'
  | 'finished'
  | 'error';

export type TorrentTask = {
  id: string;
  magnet: string;
  name: string;
  savePath: string;
  addedAt: number;
  state: TorrentState;
  progress: number;
  downloadRate: number;
  peers: number;
  totalDone: number;
  totalWanted: number;
  error: string | null;
  infoHash: string | null;
  hasMetadata: boolean;
  filesCount: number;
  completedFilesCount: number;
  files: TorrentFile[];
};

type TorrentUpdateEvent = { tasks?: TorrentTask[] };

type NativeTorrentDownloaderModule = {
  startMagnet(magnet: string): Promise<TorrentTask>;
  list(): Promise<TorrentTask[]>;
  pause(id: string): Promise<boolean>;
  resume(id: string): Promise<boolean>;
  remove(id: string, deleteFiles: boolean): Promise<boolean>;
  getFiles(id: string): Promise<TorrentFile[]>;
  setFilePriorities(id: string, indexes: number[]): Promise<boolean>;
  addListener(eventName: 'onTorrentUpdate', listener: (event: TorrentUpdateEvent) => void): EventSubscription;
};

let nativeModule: NativeTorrentDownloaderModule | null = null;
try {
  nativeModule = requireNativeModule<NativeTorrentDownloaderModule>('TorrentDownloader');
} catch {
  nativeModule = null;
}

export type TorrentSupport = 'ready' | 'needs-rebuild' | 'android-only' | 'android-version';

export function torrentSupport(): TorrentSupport {
  if (Platform.OS !== 'android') return 'android-only';
  // API 30+ (Android 11) guarantees the public Download folder is reachable
  // through MediaStore; older versions need the legacy storage path.
  if (Number(Platform.Version) < 30) return 'android-version';
  if (!nativeModule) return 'needs-rebuild';
  return 'ready';
}

export function isTorrentReady(): boolean {
  return torrentSupport() === 'ready';
}

export async function startMagnet(magnet: string): Promise<TorrentTask> {
  if (!nativeModule) throw new Error('Torrent downloader needs a new app build.');
  return nativeModule.startMagnet(magnet);
}

export async function listTorrents(): Promise<TorrentTask[]> {
  if (!nativeModule) return [];
  try {
    return await nativeModule.list();
  } catch {
    return [];
  }
}

export async function pauseTorrent(id: string): Promise<void> {
  if (!nativeModule) return;
  await nativeModule.pause(id);
}

export async function resumeTorrent(id: string): Promise<void> {
  if (!nativeModule) return;
  await nativeModule.resume(id);
}

export async function removeTorrent(id: string, deleteFiles: boolean): Promise<void> {
  if (!nativeModule) return;
  await nativeModule.remove(id, deleteFiles);
}

export async function getTorrentFiles(id: string): Promise<TorrentFile[]> {
  if (!nativeModule) return [];
  try {
    return await nativeModule.getFiles(id);
  } catch {
    return [];
  }
}

export async function setTorrentFilePriorities(id: string, indexes: number[]): Promise<void> {
  if (!nativeModule) return;
  await nativeModule.setFilePriorities(id, indexes);
}

export function subscribeTorrentUpdates(listener: (tasks: TorrentTask[]) => void): EventSubscription | null {
  if (!nativeModule) return null;
  try {
    return nativeModule.addListener('onTorrentUpdate', (event) => {
      listener(event?.tasks ?? []);
    });
  } catch {
    return null;
  }
}

export function isMagnetLink(value: string): boolean {
  return value.trim().toLowerCase().startsWith('magnet:?xt=urn:btih:');
}

export function torrentCategory(name: string): 'videos' | 'songs' | 'files' {
  const ext = name.split('.').pop()?.toLowerCase() ?? '';
  if (['mp4', 'mkv', 'avi', 'mov', 'webm', 'm4v', 'flv', 'ts', '3gp', 'wmv'].includes(ext)) return 'videos';
  if (['mp3', 'm4a', 'flac', 'wav', 'ogg', 'aac', 'opus', 'wma', 'aiff'].includes(ext)) return 'songs';
  return 'files';
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i += 1;
  }
  const digits = value >= 100 || i === 0 ? 0 : value >= 10 ? 1 : 2;
  return `${value.toFixed(digits)} ${units[i]}`;
}

export function formatSpeed(bytesPerSecond: number): string {
  if (!Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) return '0 B/s';
  return `${formatBytes(bytesPerSecond)}/s`;
}
