import { requireNativeModule } from 'expo-modules-core';
import { Platform } from 'react-native';

export type RecentFile = {
  /** MediaStore `content://` URI, readable by expo-file-system and the PDF view. */
  uri: string;
  name: string;
  mimeType: string | null;
  size: number;
  /** Milliseconds since epoch. */
  modifiedAt: number;
  /** Human-readable parent folder, e.g. "Download" or "Documents/Work". */
  folder: string;
};

export type FileKind = 'pdf' | 'sheet' | 'text';

const SUPPORTED_EXTENSIONS = ['pdf', 'xls', 'xlsx', 'csv', 'txt'] as const;
const SUPPORTED_SET = new Set<string>(SUPPORTED_EXTENSIONS);

type NativeRecentFilesModule = {
  isGranted(): boolean;
  openSettings(): void;
  listRecentFiles(extensions: string[], limit: number): Promise<RecentFile[]>;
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

export async function listRecentFiles(limit = 150): Promise<RecentFile[]> {
  if (!nativeModule) return [];
  const files = await nativeModule.listRecentFiles([...SUPPORTED_EXTENSIONS], limit);
  // Defence in depth: the native query already filters, but never let an
  // unsupported file reach the list if the provider ignored a selection.
  return files.filter((file) => isSupportedFileName(file.name));
}

export function fileExtension(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot >= 0 ? name.slice(dot + 1).toLowerCase() : '';
}

export function isSupportedFileName(name: string): boolean {
  return SUPPORTED_SET.has(fileExtension(name));
}

export function fileKind(name: string): FileKind {
  const extension = fileExtension(name);
  if (extension === 'pdf') return 'pdf';
  if (extension === 'xls' || extension === 'xlsx' || extension === 'csv') return 'sheet';
  return 'text';
}
