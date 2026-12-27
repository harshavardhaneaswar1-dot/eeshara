import { File } from 'expo-file-system';
import {
  requireNativeModule,
  type EventSubscription,
} from 'expo-modules-core';
import { Platform } from 'react-native';

export type RecentFile = {
  /** `content://` from MediaStore, or a `file://` copy for incoming files. */
  uri: string;
  name: string;
  mimeType: string | null;
  size: number;
  /** Milliseconds since epoch. */
  modifiedAt: number;
  /** Human-readable parent folder, e.g. "Download" or "Documents/Work". */
  folder: string;
};

/** A document delivered by Android's "Open with" picker or Share sheet. */
export type IncomingFile = RecentFile & {
  source: 'open-with' | 'share';
};

/**
 * Document-focused classification. Images, audio, video and archives are
 * recognised only so the Files tab can leave them out; they are not documents.
 */
export type FileKind =
  | 'pdf'
  | 'sheet'
  | 'text'
  | 'word'
  | 'slides'
  | 'image'
  | 'audio'
  | 'video'
  | 'archive'
  | 'other';

const SHEET_EXTENSIONS = new Set(['xls', 'xlsx', 'xlsm', 'csv', 'tsv', 'ods']);
const TEXT_EXTENSIONS = new Set([
  'txt',
  'md',
  'markdown',
  'log',
  'json',
  'xml',
  'yaml',
  'yml',
  'toml',
  'ini',
  'cfg',
  'conf',
  'html',
  'htm',
  'css',
  'js',
  'jsx',
  'ts',
  'tsx',
  'py',
  'java',
  'kt',
  'kts',
  'c',
  'h',
  'cpp',
  'hpp',
  'cs',
  'go',
  'rs',
  'rb',
  'php',
  'sh',
  'bash',
  'zsh',
  'sql',
  'srt',
  'vtt',
  'tex',
]);
const WORD_EXTENSIONS = new Set([
  'doc',
  'docx',
  'docm',
  'dot',
  'dotx',
  'odt',
  'rtf',
  'pages',
  'wpd',
]);
const SLIDES_EXTENSIONS = new Set(['ppt', 'pptx', 'pptm', 'pps', 'ppsx', 'odp', 'key']);
const IMAGE_EXTENSIONS = new Set([
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'bmp',
  'heic',
  'heif',
  'avif',
  'tif',
  'tiff',
  'svg',
]);
const AUDIO_EXTENSIONS = new Set([
  'mp3',
  'm4a',
  'aac',
  'wav',
  'ogg',
  'oga',
  'opus',
  'flac',
  'amr',
  'mid',
  'midi',
  'wma',
]);
const VIDEO_EXTENSIONS = new Set([
  'mp4',
  'm4v',
  'mkv',
  'mov',
  'webm',
  'avi',
  '3gp',
  'flv',
  'wmv',
  'mpg',
  'mpeg',
]);
const ARCHIVE_EXTENSIONS = new Set(['zip', 'rar', '7z', 'tar', 'gz', 'bz2', 'xz', 'tgz', 'iso']);

/**
 * Temporary or system junk that can never be opened as a document — partial
 * browser downloads, WhatsApp cache markers, installers and binary blobs.
 * Blocked before kind classification so they never reach the Files tab.
 */
const JUNK_EXTENSIONS = new Set([
  // incomplete downloads
  'part', 'crdownload', 'download', 'partial', 'tmp', 'temp',
  // system / app markers
  'trash', 'trashinfo', 'nomedia', 'bak', 'swp', 'swo', 'cache',
  // binary blobs and installers the viewer cannot open
  'bin', 'dat', 'data', 'db', 'sqlite', 'apk',
]);

/** Kinds that never belong in the document list. */
const NON_DOCUMENT_KINDS = new Set<FileKind>(['image', 'audio', 'video', 'archive']);

type NativeRecentFilesModule = {
  isGranted(): boolean;
  openSettings(): void;
  listRecentFiles(extensions: string[], limit: number): Promise<RecentFile[]>;
  /** WhatsApp Documents folders the MediaStore feed never reaches. */
  listWhatsAppDocuments?(limit: number): Promise<RecentFile[]>;
  /** Removes a listed file from the device. Added in a later build. */
  deleteFile?(uri: string): Promise<boolean>;
  /** Consumes the pending Android intent and copies the file into app cache. */
  getIncomingFile(): Promise<(RecentFile & { source?: string }) | null>;
  addListener(
    eventName: 'onIncomingFile',
    listener: () => void
  ): EventSubscription;
};

// The module only exists after a native rebuild. Keeping the failure local
// lets the tab explain the situation instead of crashing on import.
let nativeModule: NativeRecentFilesModule | null = null;
try {
  nativeModule = requireNativeModule<NativeRecentFilesModule>('RecentFiles');
} catch {
  nativeModule = null;
}

export type RecentFilesSupport = 'ready' | 'needs-rebuild' | 'android-only' | 'android-version';

export function recentFilesSupport(): RecentFilesSupport {
  if (Platform.OS !== 'android') return 'android-only';
  if (Number(Platform.Version) < 30) return 'android-version';
  if (!nativeModule) return 'needs-rebuild';
  return 'ready';
}

export function isFileAccessGranted(): boolean {
  if (!nativeModule) return false;
  try {
    return nativeModule.isGranted();
  } catch {
    return false;
  }
}

export function openFileAccessSettings(): void {
  if (!nativeModule) return;
  try {
    nativeModule.openSettings();
  } catch {
    // The settings activity is best-effort; the card keeps a retry button.
  }
}

/** Device root the MediaStore feed and the folder label are derived from. */
const DEVICE_ROOT = '/storage/emulated/0/';

/**
 * Best-effort storage path for a listed file. `file://` entries carry their
 * own path; MediaStore rows only expose a `content://` URI, so the path is
 * reconstructed from the folder label plus the display name.
 */
function deviceFilePathFor(file: RecentFile): string | null {
  if (file.uri.startsWith('file://')) return file.uri;
  if (!file.uri.startsWith('content://')) return null;
  const folder =
    file.folder && file.folder !== 'Internal storage'
      ? `${file.folder.replace(/\/+$/, '')}/`
      : '';
  return `${DEVICE_ROOT}${folder}${file.name}`;
}

/**
 * Permanently removes a listed file from the phone's storage.
 *
 * A newer binary deletes through the native module — MediaStore rows go via
 * ContentResolver so the index updates immediately. Without it, the file is
 * deleted through the reconstructed storage path, verified against the
 * recorded size first so a folder-label mismatch can never remove the wrong
 * file. MediaStore may keep the deleted row visible until Android rescans.
 */
export async function deleteDeviceFile(file: RecentFile): Promise<boolean> {
  const nativeDelete = nativeModule?.deleteFile;
  if (nativeDelete) {
    try {
      return await nativeDelete(file.uri);
    } catch {
      // Fall through to the filesystem path below.
    }
  }
  const path = deviceFilePathFor(file);
  if (!path) return false;
  try {
    const target = new File(path);
    if (!target.exists) return false;
    if (file.size > 0 && target.size !== file.size) return false;
    target.delete();
    return true;
  } catch {
    return false;
  }
}

async function scanWhatsAppDocuments(limit: number): Promise<RecentFile[]> {
  try {
    const scan = nativeModule?.listWhatsAppDocuments;
    if (!scan) return [];
    return await scan(limit);
  } catch {
    // An older binary without the scan keeps the plain MediaStore feed.
    return [];
  }
}

export async function listRecentFiles(limit = 1000): Promise<RecentFile[]> {
  if (!nativeModule) return [];
  const [files, whatsapp] = await Promise.all([
    nativeModule.listRecentFiles([], limit),
    scanWhatsAppDocuments(limit),
  ]);
  // Same document can arrive through both feeds — the MediaStore entry wins
  // because its content:// URI grants read access to other apps, the scanned
  // one (for WhatsApp's unindexed Private folder) is file:// only.
  const seen = new Set<string>();
  const merged: RecentFile[] = [];
  for (const file of [...files, ...whatsapp]) {
    const key = `${file.name.toLowerCase()}|${file.size}`;
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(file);
  }
  // The Files tab includes documents, images and videos. Audio, archives,
  // junk and unknown binary files stay out of the browsing list.
  return merged.filter((file) => {
    const kind = fileKind(file.name, file.mimeType);
    return isDocumentFile(file.name, file.mimeType) || kind === 'image' || kind === 'video';
  });
}

/**
 * Chat picker feed: documents AND images, since the chat can attach both.
 * Same feeds and dedupe as listRecentFiles, but the filter is widened —
 * audio and video stay out because the AI cannot read them anyway.
 */
export async function listChatAttachableFiles(limit = 1000): Promise<RecentFile[]> {
  if (!nativeModule) return [];
  const [files, whatsapp] = await Promise.all([
    nativeModule.listRecentFiles([], limit),
    scanWhatsAppDocuments(limit),
  ]);
  const seen = new Set<string>();
  const merged: RecentFile[] = [];
  for (const file of [...files, ...whatsapp]) {
    const key = `${file.name.toLowerCase()}|${file.size}`;
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(file);
  }
  return merged.filter(
    (file) =>
      isDocumentFile(file.name, file.mimeType) ||
      fileKind(file.name, file.mimeType) === 'image',
  );
}

export function fileExtension(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot >= 0 ? name.slice(dot + 1).toLowerCase() : '';
}

/**
 * Classifies a file by extension first, then by MIME type. The extension is
 * authoritative because MediaStore often reports `application/octet-stream`
 * for documents it still knows how to preview.
 */
export function fileKind(name: string, mimeType?: string | null): FileKind {
  const extension = fileExtension(name);
  if (extension === 'pdf') return 'pdf';
  if (SHEET_EXTENSIONS.has(extension)) return 'sheet';
  if (WORD_EXTENSIONS.has(extension)) return 'word';
  if (SLIDES_EXTENSIONS.has(extension)) return 'slides';
  if (IMAGE_EXTENSIONS.has(extension)) return 'image';
  if (AUDIO_EXTENSIONS.has(extension)) return 'audio';
  if (VIDEO_EXTENSIONS.has(extension)) return 'video';
  if (ARCHIVE_EXTENSIONS.has(extension)) return 'archive';
  if (TEXT_EXTENSIONS.has(extension)) return 'text';

  const mime = mimeType?.toLowerCase() ?? '';
  if (mime === 'application/pdf') return 'pdf';
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('audio/')) return 'audio';
  if (mime.startsWith('video/')) return 'video';
  if (
    mime.includes('spreadsheet') ||
    mime.includes('excel') ||
    mime.includes('csv') ||
    mime.includes('opendocument.spreadsheet')
  ) {
    return 'sheet';
  }
  if (mime.includes('presentation') || mime.includes('powerpoint')) return 'slides';
  if (
    mime.includes('wordprocessing') ||
    mime.includes('msword') ||
    mime.includes('opendocument.text') ||
    mime === 'application/rtf'
  ) {
    return 'word';
  }
  if (
    mime.includes('zip') ||
    mime.includes('compressed') ||
    mime.includes('archive') ||
    mime.includes('x-tar')
  ) {
    return 'archive';
  }
  if (
    mime.startsWith('text/') ||
    mime === 'application/json' ||
    mime === 'application/xml' ||
    mime === 'application/javascript' ||
    mime === 'application/x-yaml'
  ) {
    return 'text';
  }
  return 'other';
}

/** True for every kind the Files tab lists. */
export function isDocumentKind(kind: FileKind): boolean {
  return !NON_DOCUMENT_KINDS.has(kind);
}

export function isDocumentFile(name: string, mimeType?: string | null): boolean {
  // Junk first: a `.part` or `.trash` file is never a document, whatever the
  // MediaStore row claims its MIME type is.
  if (JUNK_EXTENSIONS.has(fileExtension(name))) return false;
  // Extension-less entries are cache/system artifacts — WhatsApp's `.trash`
  // and `.Shared` folders dump UUID-named files here. The native WhatsApp
  // scan already drops them; the MediaStore feed needs the same rule.
  if (!fileExtension(name)) return false;
  return isDocumentKind(fileKind(name, mimeType));
}

/** Kinds Eeshara can render in the built-in viewer. */
export function isPreviewableKind(kind: FileKind): boolean {
  return kind === 'pdf' || kind === 'sheet' || kind === 'text' || kind === 'image';
}

/**
 * Reads and consumes the intent that launched Eeshara or arrived while it was
 * open. The native side copies the shared `content://` file into cache so the
 * viewer can keep reading it after the temporary grant expires.
 *
 * Returns null when there is no pending file. PDF is the only type registered
 * in the Android manifest, so anything else is rejected here as well.
 */
export async function consumeIncomingFile(): Promise<IncomingFile | null> {
  if (!nativeModule) return null;
  try {
    const file = await nativeModule.getIncomingFile();
    if (!file || fileKind(file.name, file.mimeType) !== 'pdf') return null;
    return {
      ...file,
      folder: file.folder || 'Incoming',
      source: file.source === 'share' ? 'share' : 'open-with',
    };
  } catch {
    return null;
  }
}

/** Subscribes to intents received while the app is already running. */
export function subscribeToIncomingFiles(listener: () => void): EventSubscription | null {
  if (!nativeModule) return null;
  return nativeModule.addListener('onIncomingFile', listener);
}
