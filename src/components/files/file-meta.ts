import { router } from 'expo-router';
import type { AndroidSymbol, SFSymbol } from 'expo-symbols';

import { colors } from '@/constants/tokens';
import { fileExtension, fileKind, type FileKind, type RecentFile } from '@/state/recent-files';

export type FileVisual = {
  icon: { ios: SFSymbol; android: AndroidSymbol; web: AndroidSymbol };
  tint: string;
  background: string;
};

export function visualFor(kind: FileKind): FileVisual {
  switch (kind) {
    case 'pdf':
      return {
        icon: { ios: 'doc.richtext', android: 'picture_as_pdf', web: 'picture_as_pdf' },
        tint: colors.ytRed,
        background: colors.ytSoft,
      };
    case 'sheet':
      return {
        icon: { ios: 'tablecells', android: 'table_chart', web: 'table_chart' },
        tint: colors.success,
        background: colors.successSoft,
      };
    default:
      return {
        icon: { ios: 'doc.text', android: 'description', web: 'description' },
        tint: colors.accent,
        background: colors.accentFaint,
      };
  }
}

/** Human label for the file type, e.g. "PDF document" or "CSV spreadsheet". */
export function fileKindLabel(name: string): string {
  const extension = fileExtension(name).toUpperCase();
  const kind = fileKind(name);
  if (kind === 'pdf') return 'PDF document';
  if (kind === 'sheet') return extension ? `${extension} spreadsheet` : 'Spreadsheet';
  return extension ? `${extension} text file` : 'Text file';
}

export function formatSize(bytes: number): string {
  if (bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function formatWhen(ms: number): string {
  if (!ms) return 'Unknown date';
  const date = new Date(ms);
  const now = new Date();
  const sameDay = date.toDateString() === now.toDateString();
  if (sameDay) {
    return date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  }
  return date.toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    year: date.getFullYear() === now.getFullYear() ? undefined : 'numeric',
  });
}

/** Full timestamp for the file details card. */
export function formatFullDate(ms: number): string {
  if (!ms) return 'Unknown date';
  return new Date(ms).toLocaleString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function openRecentFile(file: RecentFile): void {
  router.push({
    pathname: '/file-viewer',
    params: {
      uri: file.uri,
      name: file.name,
      size: String(file.size),
      modifiedAt: String(file.modifiedAt),
    },
  });
}
