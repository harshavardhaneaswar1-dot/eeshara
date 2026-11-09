import { router } from 'expo-router';
import type { AndroidSymbol, SFSymbol } from 'expo-symbols';

import type { ThemeColors } from '@/theme';
import { fileExtension, fileKind, type FileKind, type RecentFile } from '@/state/recent-files';

export type FileVisual = {
  icon: { ios: SFSymbol; android: AndroidSymbol; web: AndroidSymbol };
  tint: string;
  background: string;
};

/**
 * Icon/tint/background for a file kind. Status roles (YT red, success, amber,
 * warning) are constant across themes; the generic cases follow the active
 * accent, so callers pass the palette from `useThemedColors()`.
 */
export function visualFor(kind: FileKind, c: ThemeColors): FileVisual {
  switch (kind) {
    case 'pdf':
      return {
        icon: { ios: 'doc.richtext', android: 'picture_as_pdf', web: 'picture_as_pdf' },
        tint: c.ytRed,
        background: c.ytSoft,
      };
    case 'sheet':
      return {
        icon: { ios: 'tablecells', android: 'table_chart', web: 'table_chart' },
        tint: c.success,
        background: c.successSoft,
      };
    case 'word':
      return {
        icon: { ios: 'doc.fill', android: 'description', web: 'description' },
        tint: c.accent,
        background: c.accentFaint,
      };
    case 'slides':
      return {
        icon: { ios: 'rectangle.stack.fill', android: 'slideshow', web: 'slideshow' },
        tint: c.amber,
        background: c.amberSoft,
      };
    case 'image':
      return {
        icon: { ios: 'photo.fill', android: 'image', web: 'image' },
        tint: c.accent,
        background: c.accentFaint,
      };
    case 'audio':
      return {
        icon: { ios: 'music.note', android: 'music_note', web: 'music_note' },
        tint: c.amber,
        background: c.amberSoft,
      };
    case 'video':
      return {
        icon: { ios: 'play.rectangle.fill', android: 'movie', web: 'movie' },
        tint: c.ytRed,
        background: c.ytSoft,
      };
    case 'archive':
      return {
        icon: { ios: 'archivebox.fill', android: 'folder_zip', web: 'folder_zip' },
        tint: c.warning,
        background: c.warningSoft,
      };
    case 'other':
      return {
        icon: { ios: 'doc.fill', android: 'description', web: 'description' },
        tint: c.textSecondary,
        background: c.glassWeak,
      };
    default:
      return {
        icon: { ios: 'doc.text', android: 'description', web: 'description' },
        tint: c.accent,
        background: c.accentFaint,
      };
  }
}

/** Human label for the file type, e.g. "PDF document" or "DOCX document". */
export function fileKindLabel(name: string, mimeType?: string | null): string {
  const extension = fileExtension(name).toUpperCase();
  const kind = fileKind(name, mimeType);
  switch (kind) {
    case 'pdf':
      return 'PDF document';
    case 'sheet':
      return extension ? `${extension} spreadsheet` : 'Spreadsheet';
    case 'word':
      return extension ? `${extension} document` : 'Word document';
    case 'slides':
      return extension ? `${extension} presentation` : 'Presentation';
    case 'image':
      return extension ? `${extension} image` : 'Image';
    case 'audio':
      return extension ? `${extension} audio` : 'Audio';
    case 'video':
      return extension ? `${extension} video` : 'Video';
    case 'archive':
      return extension ? `${extension} archive` : 'Archive';
    case 'text':
      return extension ? `${extension} text file` : 'Text file';
    default:
      return extension ? `${extension} file` : 'File';
  }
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
      mimeType: file.mimeType ?? '',
      size: String(file.size),
      modifiedAt: String(file.modifiedAt),
    },
  });
}
