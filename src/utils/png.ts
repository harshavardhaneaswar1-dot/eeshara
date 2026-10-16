import { unzlibSync } from 'fflate';

export type RgbaImage = {
  width: number;
  height: number;
  data: Uint8Array;
};

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const MAX_PIXELS = 16_777_216;

const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

export function isPng(bytes: Uint8Array): boolean {
  if (bytes.length < PNG_SIGNATURE.length) return false;
  for (let i = 0; i < PNG_SIGNATURE.length; i += 1) {
    if (bytes[i] !== PNG_SIGNATURE[i]) return false;
  }
  return true;
}

/**
 * Minimal PNG decoder (8-bit, non-interlaced) — pngjs cannot bundle under
 * Metro because both of its entries require node builtins (stream/zlib/util),
 * so only the IDAT decompression is outsourced (fflate) and the container
 * parsing lives here. Anything exotic (16-bit, Adam7, broken data) returns
 * null and the caller falls back to its default gradient.
 */
export function decodePng(bytes: Uint8Array): RgbaImage | null {
  try {
    if (!isPng(bytes)) return null;

    let width = 0;
    let height = 0;
    let bitDepth = 0;
    let colorType = 0;
    let interlace = 0;
    let palette: Uint8Array | null = null;
    let transparency: Uint8Array | null = null;
    const idatParts: Uint8Array[] = [];
    let idatBytes = 0;

    let offset = PNG_SIGNATURE.length;
    while (offset + 12 <= bytes.length) {
      const length = readUint32(bytes, offset);
      const type = readType(bytes, offset + 4);
      const dataStart = offset + 8;
      if (length > bytes.length - dataStart - 4) return null;

      if (type === 'IHDR') {
        if (length < 13) return null;
        width = readUint32(bytes, dataStart);
        height = readUint32(bytes, dataStart + 4);
        bitDepth = bytes[dataStart + 8];
        colorType = bytes[dataStart + 9];
        interlace = bytes[dataStart + 12];
      } else if (type === 'PLTE') {
        palette = bytes.subarray(dataStart, dataStart + length);
      } else if (type === 'tRNS') {
        transparency = bytes.subarray(dataStart, dataStart + length);
      } else if (type === 'IDAT') {
        idatParts.push(bytes.subarray(dataStart, dataStart + length));
        idatBytes += length;
      } else if (type === 'IEND') {
        break;
      }
      offset = dataStart + length + 4;
    }

    if (width <= 0 || height <= 0 || width * height > MAX_PIXELS) return null;
    if (bitDepth !== 8 || interlace !== 0) return null;
    if (!(colorType in CHANNELS)) return null;
    if (colorType === 3 && (!palette || palette.length === 0 || palette.length % 3 !== 0)) return null;
    if (idatParts.length === 0) return null;

    const channels = CHANNELS[colorType];
    const stride = width * channels;
    const expected = (stride + 1) * height;

    const raw = unzlibSync(joinParts(idatParts, idatBytes));
    if (raw.length < expected) return null;
    if (!unfilter(raw, stride, height, channels)) return null;

    return { width, height, data: toRgba(raw, width, height, colorType, stride, palette, transparency) };
  } catch {
    return null;
  }
}

function joinParts(parts: Uint8Array[], total: number): Uint8Array {
  if (parts.length === 1) return parts[0];
  const joined = new Uint8Array(total);
  let cursor = 0;
  for (const part of parts) {
    joined.set(part, cursor);
    cursor += part.length;
  }
  return joined;
}

function unfilter(raw: Uint8Array, stride: number, height: number, bpp: number): boolean {
  let pos = 0;
  let prevStart = -1;
  for (let y = 0; y < height; y += 1) {
    const start = pos + 1;
    switch (raw[pos]) {
      case 0:
        break;
      case 1:
        for (let i = bpp; i < stride; i += 1) raw[start + i] = (raw[start + i] + raw[start + i - bpp]) & 0xff;
        break;
      case 2:
        if (prevStart >= 0) {
          for (let i = 0; i < stride; i += 1) raw[start + i] = (raw[start + i] + raw[prevStart + i]) & 0xff;
        }
        break;
      case 3:
        for (let i = 0; i < stride; i += 1) {
          const left = i >= bpp ? raw[start + i - bpp] : 0;
          const up = prevStart >= 0 ? raw[prevStart + i] : 0;
          raw[start + i] = (raw[start + i] + ((left + up) >> 1)) & 0xff;
        }
        break;
      case 4:
        for (let i = 0; i < stride; i += 1) {
          const left = i >= bpp ? raw[start + i - bpp] : 0;
          const up = prevStart >= 0 ? raw[prevStart + i] : 0;
          const upLeft = prevStart >= 0 && i >= bpp ? raw[prevStart + i - bpp] : 0;
          raw[start + i] = (raw[start + i] + paeth(left, up, upLeft)) & 0xff;
        }
        break;
      default:
        return false;
    }
    prevStart = start;
    pos = start + stride;
  }
  return true;
}

function paeth(left: number, up: number, upLeft: number): number {
  const p = left + up - upLeft;
  const pa = Math.abs(p - left);
  const pb = Math.abs(p - up);
  const pc = Math.abs(p - upLeft);
  if (pa <= pb && pa <= pc) return left;
  if (pb <= pc) return up;
  return upLeft;
}

function toRgba(
  raw: Uint8Array,
  width: number,
  height: number,
  colorType: number,
  stride: number,
  palette: Uint8Array | null,
  transparency: Uint8Array | null,
): Uint8Array {
  const out = new Uint8Array(width * height * 4);
  let src = 0;
  let dst = 0;
  for (let y = 0; y < height; y += 1) {
    src += 1;
    for (let x = 0; x < width; x += 1) {
      const p = src + x * CHANNELS[colorType];
      switch (colorType) {
        case 0: {
          const v = raw[p];
          out[dst] = v;
          out[dst + 1] = v;
          out[dst + 2] = v;
          out[dst + 3] = 255;
          break;
        }
        case 2:
          out[dst] = raw[p];
          out[dst + 1] = raw[p + 1];
          out[dst + 2] = raw[p + 2];
          out[dst + 3] = 255;
          break;
        case 3: {
          const index = raw[p];
          const entry = index * 3;
          const hasEntry = palette !== null && entry + 2 < palette.length;
          out[dst] = hasEntry ? palette[entry] : 0;
          out[dst + 1] = hasEntry ? palette[entry + 1] : 0;
          out[dst + 2] = hasEntry ? palette[entry + 2] : 0;
          out[dst + 3] = transparency !== null && index < transparency.length ? transparency[index] : 255;
          break;
        }
        case 4:
          out[dst] = raw[p];
          out[dst + 1] = raw[p];
          out[dst + 2] = raw[p];
          out[dst + 3] = raw[p + 1];
          break;
        default:
          out[dst] = raw[p];
          out[dst + 1] = raw[p + 1];
          out[dst + 2] = raw[p + 2];
          out[dst + 3] = raw[p + 3];
          break;
      }
      dst += 4;
    }
    src += stride;
  }
  return out;
}

function readUint32(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0
  );
}

function readType(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3]);
}
