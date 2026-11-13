import CryptoJS from 'crypto-js';
import type { DocumentPickerAsset } from 'expo-document-picker';
import { File } from 'expo-file-system';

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

export async function prepareChatAttachment(
  asset: DocumentPickerAsset,
): Promise<ChatAttachment> {
  const mime = (asset.mimeType ?? '').toLowerCase();
  const file = new File(asset.uri);
  const size = typeof asset.size === 'number' ? asset.size : undefined;

  if (isTextMime(mime)) {
    const text = await file.text();
    return {
      uri: asset.uri,
      name: asset.name,
      mimeType: mime,
      size,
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
    return {
      uri: asset.uri,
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
