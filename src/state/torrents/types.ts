export type TorrentFile = {
  index: number;
  name: string;
  path: string;
  size: number;
  selected: boolean;
  done: boolean;
  /** Private copy inside Eeshara used for in-app playback. */
  exportedPath: string | null;
  /** Shared-storage copy (content:// on Android 10+, file:// on Android 9), if published. */
  publicUri: string | null;
  /** Latest shared-storage publishing error; cleared after a successful retry. */
  publishError: string | null;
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

export type TorrentUpdateEvent = { tasks?: TorrentTask[] };

export type NativeTorrentDownloaderModule = {
  startMagnet(magnet: string): Promise<TorrentTask>;
  publishMediaFile(sourceUri: string, displayName: string): Promise<string>;
  deletePublishedMedia(uri: string): Promise<boolean>;
  list(): Promise<TorrentTask[]>;
  pause(id: string): Promise<boolean>;
  resume(id: string): Promise<boolean>;
  remove(id: string, deleteFiles: boolean): Promise<boolean>;
  getFiles(id: string): Promise<TorrentFile[]>;
  setFilePriorities(id: string, indexes: number[]): Promise<boolean>;
  consumeLastDiagnostic(): Promise<string | null>;
  addListener(
    eventName: 'onTorrentUpdate',
    listener: (event: TorrentUpdateEvent) => void,
  ): { remove(): void };
};

export type TorrentSupport = 'ready' | 'needs-rebuild' | 'android-only' | 'android-version';
