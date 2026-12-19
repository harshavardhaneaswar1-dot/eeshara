import { getNativeTorrentModule } from './native';
import type { TorrentFile, TorrentTask } from './types';

export type {
  TorrentFile,
  TorrentState,
  TorrentTask,
  TorrentSupport,
} from './types';
export { isTorrentReady, torrentSupport } from './native';
export { formatBytes, formatSpeed, isMagnetLink, torrentCategory } from './formatters';

/** Copy an app-private audio file into Android's shared Music/Eeshara collection. */
export async function publishDownloadedAudio(sourceUri: string, displayName: string): Promise<string | null> {
  const native = getNativeTorrentModule();
  if (!native) return null;
  return native.publishAudioFile(sourceUri, displayName);
}

export async function startMagnet(magnet: string): Promise<TorrentTask> {
  const native = getNativeTorrentModule();
  if (!native) throw new Error('Torrent downloader needs a new Android app build.');
  return native.startMagnet(magnet);
}

export async function listTorrents(): Promise<TorrentTask[]> {
  const native = getNativeTorrentModule();
  if (!native) return [];
  return native.list();
}

export async function pauseTorrent(id: string): Promise<void> {
  const native = getNativeTorrentModule();
  if (native) await native.pause(id);
}

export async function resumeTorrent(id: string): Promise<void> {
  const native = getNativeTorrentModule();
  if (native) await native.resume(id);
}

export async function removeTorrent(id: string, deleteFiles: boolean): Promise<void> {
  const native = getNativeTorrentModule();
  if (native) await native.remove(id, deleteFiles);
}

export async function getTorrentFiles(id: string): Promise<TorrentFile[]> {
  const native = getNativeTorrentModule();
  return native ? native.getFiles(id) : [];
}

export async function consumeLastTorrentDiagnostic(): Promise<string | null> {
  const native = getNativeTorrentModule();
  return native ? native.consumeLastDiagnostic() : null;
}

export async function setTorrentFilePriorities(id: string, indexes: number[]): Promise<void> {
  const native = getNativeTorrentModule();
  if (native) await native.setFilePriorities(id, indexes);
}

export function subscribeTorrentUpdates(
  listener: (tasks: TorrentTask[]) => void,
): { remove(): void } | null {
  const native = getNativeTorrentModule();
  if (!native) return null;
  return native.addListener('onTorrentUpdate', (event) => listener(event?.tasks ?? []));
}
