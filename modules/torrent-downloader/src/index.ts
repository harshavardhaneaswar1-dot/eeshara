import { requireNativeModule } from 'expo-modules-core';

export type TorrentNativeFile = {
  index: number;
  name: string;
  path: string;
  size: number;
  selected: boolean;
  done: boolean;
  exportedPath: string | null;
  publicUri: string | null;
  publishError: string | null;
};

export type TorrentNativeTask = {
  id: string;
  magnet: string;
  name: string;
  savePath: string;
  addedAt: number;
  state: 'metadata' | 'downloading' | 'checking' | 'paused' | 'finished' | 'error';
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
  files: TorrentNativeFile[];
};

export type TorrentNativeApi = {
  startMagnet(magnet: string): Promise<TorrentNativeTask>;
  publishMediaFile(sourceUri: string, displayName: string): Promise<string>;
  deletePublishedMedia(uri: string): Promise<boolean>;
  list(): Promise<TorrentNativeTask[]>;
  pause(id: string): Promise<boolean>;
  resume(id: string): Promise<boolean>;
  remove(id: string, deleteFiles: boolean): Promise<boolean>;
  getFiles(id: string): Promise<TorrentNativeFile[]>;
  setFilePriorities(id: string, indexes: number[]): Promise<boolean>;
  addListener(
    eventName: 'onTorrentUpdate',
    listener: (event: { tasks?: TorrentNativeTask[] }) => void,
  ): { remove(): void };
};

/** Typed JavaScript entry point for the local Android Expo module. */
export default requireNativeModule<TorrentNativeApi>('TorrentDownloader');
