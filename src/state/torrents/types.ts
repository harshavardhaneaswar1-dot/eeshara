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

export type TorrentUpdateEvent = { tasks?: TorrentTask[] };

export type NativeTorrentDownloaderModule = {
  startMagnet(magnet: string): Promise<TorrentTask>;
  publishMediaFile(sourceUri: string, displayName: string): Promise<string>;
  publishAudioFile(sourceUri: string, displayName: string): Promise<string>;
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
