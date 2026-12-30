import CryptoJS from 'crypto-js';
import type { DocumentPickerAsset } from 'expo-document-picker';
import { Directory, File, Paths } from 'expo-file-system';

import { fileExtension, type RecentFile } from '../state/recent-files';
import type { ChatAttachment } from './chat-ai';

/**
 * Gemini accepts inline data for images and PDFs, and plain text for text-like
 * files. Everything is read once, before the provider loop, so a tool round
 * never re-reads a multi-megabyte file.
 */
const MAX_BINARY_BYTES = 8 * 1024 * 1024;
const MAX_TEXT_CHARS = 120_000;

function base64(buffer: ArrayBuffer): string {
  return CryptoJS.enc.Base64.stringify(CryptoJS.lib.WordArray.create(new Uint8Array(buffer)));
}

function isTextMime(mime: string): boolean {
  return (
    mime.startsWith('text/') ||
    mime === 'application/json' ||
    mime === 'application/xml' ||
    mime === 'application/javascript'
  );
}

/** Mime types the chat can actually send: text-like files, images and PDFs. */
export function isAttachableMime(mime: string): boolean {
  return isTextMime(mime) || mime.startsWith('image/') || mime === 'application/pdf';
}

/** Extensions accepted as a fallback when a picker reports no usable mime. */
const UPLOAD_EXTENSIONS = new Set([
  'txt',
  'md',
  'csv',
  'log',
  'json',
  'xml',
  'js',
  'jsx',
  'ts',
  'tsx',
  'yml',
  'yaml',
  'html',
  'css',
  'pdf',
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'heic',
  'heif',
  'bmp',
  'avif',
  'tif',
  'tiff',
  'svg',
]);

/**
 * Mime types for extension-derived picks. SAF content URIs and MediaStore
 * rows often carry no usable mime, so it comes from the extension — and
 * these values are exactly what prepareChatAttachment accepts on send.
 */
export const MIME_BY_EXT: Record<string, string> = {
  txt: 'text/plain',
  md: 'text/plain',
  csv: 'text/csv',
  log: 'text/plain',
  json: 'application/json',
  xml: 'application/xml',
  js: 'application/javascript',
  jsx: 'text/plain',
  ts: 'text/plain',
  tsx: 'text/plain',
  yml: 'text/plain',
  yaml: 'text/plain',
  html: 'text/html',
  css: 'text/css',
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  heic: 'image/heic',
  heif: 'image/heif',
  bmp: 'image/bmp',
  avif: 'image/avif',
  tif: 'image/tiff',
  tiff: 'image/tiff',
  svg: 'image/svg+xml',
};

/**
 * Files the chat can actually send: text-like files, images and PDFs —
 * mirroring the rules prepareChatAttachment enforces below. Pickers and
 * scans often report an empty or octet-stream mime, so the extension gets
 * a final say.
 */
export function isSupportedUpload(asset: DocumentPickerAsset): boolean {
  const mime = (asset.mimeType ?? '').toLowerCase();
  if (isAttachableMime(mime)) return true;
  const name = asset.name ?? '';
  const ext = fileExtension(name);
  return ext !== '' && UPLOAD_EXTENSIONS.has(ext);
}

/**
 * The mime a scanned file should travel with. MediaStore often reports a
 * blank or octet-stream mime for documents it knows how to preview, and the
 * extension map knows better.
 */
function chatAssetMime(file: RecentFile): string | undefined {
  const raw = (file.mimeType ?? '').toLowerCase();
  if (raw && raw !== 'application/octet-stream') return raw;
  const ext = fileExtension(file.name);
  return ext !== '' ? MIME_BY_EXT[ext] : undefined;
}

/** Scanned file → the asset shape the chat pipeline consumes. */
export function recentFileToAsset(file: RecentFile): DocumentPickerAsset {
  return {
    uri: file.uri,
    name: file.name,
    mimeType: chatAssetMime(file),
    size: file.size,
    lastModified: file.modifiedAt,
  };
}

/**
 * Converts a picker-returned File into the asset shape the chat pipeline
 * consumes (tray chips, send preparation).
 */
export function fileToChatAsset(file: File): DocumentPickerAsset {
  const raw = decodeURIComponent(file.uri).split('?')[0];
  const uriName = raw.slice(raw.lastIndexOf('/') + 1) || '';
  const fileAny = file as any;
  const name = (typeof fileAny.name === 'string' && fileAny.name) || uriName || 'file';
  const ext = fileExtension(name);
  const rawMime =
    (typeof fileAny.type === 'string' && fileAny.type) ||
    (typeof fileAny.mimeType === 'string' && fileAny.mimeType) ||
    '';
  const mime = rawMime && rawMime !== 'application/octet-stream' ? rawMime.toLowerCase() : ext !== '' ? MIME_BY_EXT[ext] : undefined;
  return {
    uri: file.uri,
    name,
    mimeType: mime,
    size: typeof file.size === 'number' ? file.size : undefined,
    // SAF picks carry no timestamp; nothing downstream reads this.
    lastModified: 0,
  };
}

function resolveMime(asset: DocumentPickerAsset): string {
  const raw = (asset.mimeType ?? '').toLowerCase();
  if (raw && raw !== 'application/octet-stream') return raw;
  const ext = fileExtension(asset.name ?? '');
  return ext !== '' ? (MIME_BY_EXT[ext] ?? '') : '';
}

const ATTACHMENT_DIR_NAME = 'chat-attachments';

async function persistChatAttachment(
  asset: DocumentPickerAsset,
  buffer: ArrayBuffer,
): Promise<string> {
  try {
    const dir = new Directory(Paths.document, ATTACHMENT_DIR_NAME);
    if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
    const safeName = (asset.name || 'attachment')
      .replace(/[^a-zA-Z0-9._-]+/g, '_')
      .slice(-80);
    const target = new File(
      dir,
      `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}-${safeName}`,
    );
    target.write(new Uint8Array(buffer));
    return target.uri;
  } catch {
    // Never persist a temporary picker URI as if it were a durable chat attachment.
    throw new Error(`${asset.name || 'This attachment'} could not be saved for chat history. Try choosing the file again.`);
  }
}

export async function prepareChatAttachment(
  asset: DocumentPickerAsset,
): Promise<ChatAttachment> {
  const mime = resolveMime(asset);
  const file = new File(asset.uri);
  const size = typeof asset.size === 'number' ? asset.size : undefined;

  if (isTextMime(mime)) {
    const buffer = await file.arrayBuffer();
    const persistentUri = await persistChatAttachment(asset, buffer);
    const text = new TextDecoder().decode(buffer);
    return {
      uri: persistentUri,
      name: asset.name,
      mimeType: mime,
      size: size ?? buffer.byteLength,
      text: text.slice(0, MAX_TEXT_CHARS),
    };
  }

  if (mime.startsWith('image/') || mime === 'application/pdf') {
    if (size !== undefined && size > MAX_BINARY_BYTES) {
      throw new Error(`${asset.name} is larger than 8 MB.`);
    }
    const buffer = await file.arrayBuffer();
    if (buffer.byteLength > MAX_BINARY_BYTES) {
      throw new Error(`${asset.name} is larger than 8 MB.`);
    }
    // Copy into app storage so saved chat bubbles keep working after the
    // picker/cache is cleared or a temporary SAF grant expires.
    const persistentUri = await persistChatAttachment(asset, buffer);
    return {
      uri: persistentUri,
      name: asset.name,
      mimeType: mime,
      size,
      base64: base64(buffer),
    };
  }

  throw new Error(
    `${asset.name} is not a supported attachment. Use an image, PDF, or text file.`,
  );
}
