import { XMLParser } from 'fast-xml-parser';
import { unzipSync } from 'fflate';

/**
 * Reads a Word `.docx` entirely on the device.
 *
 * A `.docx` is a ZIP of XML parts: the body lives in `word/document.xml`,
 * paragraph/run formatting in `word/styles.xml`, list definitions in
 * `word/numbering.xml`, and images in `word/media/*` linked through
 * `word/_rels/document.xml.rels`. Only those parts are read - nothing is
 * uploaded and no network request is made.
 *
 * Fidelity is deliberately bounded: headings, paragraphs, inline formatting,
 * lists, tables, paragraph and table-cell shading fills and inline raster
 * images render; tracked insertions stay, tracked deletions disappear, and
 * text boxes, floating objects, charts, page layout and EMF/WMF/TIFF/SVG
 * images are not reproduced. That is the trade for opening a WhatsApp `.docx`
 * without leaving the app.
 */

const MAX_BLOCKS = 2500;
const MAX_TABLE_ROWS = 120;
const MAX_TABLE_COLUMNS = 20;
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const MAX_TOTAL_IMAGE_BYTES = 12 * 1024 * 1024;
const MAX_PLAIN_TEXT = 250_000;
const EMU_PER_PIXEL = 9525;
const BULLETS = ['•', '◦', '▪', '‣'];

const HIGHLIGHTS: Record<string, string> = {
  yellow: '#FEF08A',
  green: '#BBF7D0',
  cyan: '#A5F3FC',
  magenta: '#F5D0FE',
  blue: '#BFDBFE',
  red: '#FECACA',
  darkblue: '#C7D2FE',
  darkcyan: '#A5F3FC',
  darkgreen: '#BBF7D0',
  darkmagenta: '#F5D0FE',
  darkred: '#FECACA',
  darkyellow: '#FDE68A',
  lightgray: '#E5E7EB',
  darkgray: '#D1D5DB',
  black: '#CBD5E1',
};

const IMAGE_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
};

const BASE64_ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

const ROMAN_NUMERALS: [number, string][] = [
  [1000, 'M'],
  [900, 'CM'],
  [500, 'D'],
  [400, 'CD'],
  [100, 'C'],
  [90, 'XC'],
  [50, 'L'],
  [40, 'XL'],
  [10, 'X'],
  [9, 'IX'],
  [5, 'V'],
  [4, 'IV'],
  [1, 'I'],
];

export type DocxRun = {
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  code?: boolean;
  /** Six-digit hex without the leading `#`. */
  color?: string;
  /** Six-digit hex background for highlighted text. */
  highlight?: string;
  /** Run font size in points. */
  size?: number;
  link?: string;
};

export type DocxParagraphRole =
  | 'body'
  | 'quote'
  | 'heading1'
  | 'heading2'
  | 'heading3'
  | 'heading4'
  | 'heading5'
  | 'heading6';

export type DocxParagraphBlock = {
  type: 'paragraph';
  runs: DocxRun[];
  role: DocxParagraphRole;
  align?: 'left' | 'center' | 'right' | 'justify';
  marker?: string;
  level?: number;
  indent?: number;
  spaceBefore?: number;
  spaceAfter?: number;
  /** Six-digit hex paragraph shading fill, when the document sets one. */
  fill?: string;
};

export type DocxTableCell = {
  text: string;
  /** Six-digit hex shading fill from the cell's `w:shd`, when set. */
  fill?: string;
};

export type DocxTableBlock = {
  type: 'table';
  rows: DocxTableCell[][];
  header: boolean;
};

export type DocxImageBlock = {
  type: 'image';
  uri: string;
  width: number;
  height: number;
  alt?: string;
};

export type DocxBlock = DocxParagraphBlock | DocxTableBlock | DocxImageBlock;

export type DocxDocument = {
  blocks: DocxBlock[];
  plainText: string;
  wordCount: number;
  truncated: boolean;
  skippedImages: number;
};

type XmlNode = Record<string, unknown>;

type RunStyle = {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  code?: boolean;
  color?: string;
  highlight?: string;
  size?: number;
  link?: string;
};

type ParagraphStyle = {
  align?: 'left' | 'center' | 'right' | 'justify';
  numId?: number;
  level?: number;
  indent?: number;
  outline?: number;
  spaceBefore?: number;
  spaceAfter?: number;
  /** Six-digit hex shading fill from `w:pPr/w:shd`, when set. */
  fill?: string;
};

type StyleDefinition = {
  id: string;
  name?: string;
  basedOn?: string;
  run: RunStyle;
  para: ParagraphStyle;
};

type ResolvedParagraphStyle = {
  run: RunStyle;
  para: ParagraphStyle;
  heading: number;
  quote: boolean;
};

type NumberingLevel = {
  format: string;
  text: string;
  start: number;
};

type NumberingDefinition = {
  abstractId: string;
  overrides: Map<number, number>;
};

type Numbering = {
  abstracts: Map<string, NumberingLevel[]>;
  numbers: Map<string, NumberingDefinition>;
};

type Relationship = {
  target: string;
  external: boolean;
};

type DocxContext = {
  zip: Record<string, Uint8Array>;
  zipPaths: Map<string, string>;
  styles: Map<string, StyleDefinition>;
  defaultParagraphStyle: ResolvedParagraphStyle;
  paragraphStyleCache: Map<string, ResolvedParagraphStyle>;
  relationships: Map<string, Relationship>;
  numbering: Numbering;
  counters: Map<string, number>;
  imageCache: Map<string, string | null>;
  imageBytes: number;
  skippedImages: number;
  truncated: boolean;
};

const TEXT_NODE = '#text';
const EMPTY_ATTRIBUTES: Record<string, string> = {};
const EMPTY_STYLE: ResolvedParagraphStyle = {
  run: {},
  para: {},
  heading: 0,
  quote: false,
};

function tagOf(node: XmlNode): string {
  for (const key of Object.keys(node)) {
    if (key !== ':@') return key;
  }
  return '';
}

function childrenOf(node: XmlNode | undefined): XmlNode[] {
  if (!node) return [];
  const tag = tagOf(node);
  if (!tag || tag === TEXT_NODE) return [];
  const value = node[tag];
  return Array.isArray(value) ? (value as XmlNode[]) : [];
}

function attributesOf(node: XmlNode | undefined): Record<string, string> {
  if (!node) return EMPTY_ATTRIBUTES;
  const raw = node[':@'];
  if (!raw || typeof raw !== 'object') return EMPTY_ATTRIBUTES;
  return raw as Record<string, string>;
}

function attrOf(node: XmlNode | undefined, name: string): string | undefined {
  const value = attributesOf(node)[`@_${name}`];
  return typeof value === 'string' ? value : undefined;
}

function numberAttr(node: XmlNode | undefined, name: string): number | undefined {
  const value = attrOf(node, name);
  if (value === undefined) return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function textOf(node: XmlNode | undefined): string {
  if (!node) return '';
  if (tagOf(node) === TEXT_NODE) {
    const value = node[TEXT_NODE];
    return typeof value === 'string' ? value : '';
  }
  let text = '';
  for (const child of childrenOf(node)) text += textOf(child);
  return text;
}

function firstChild(node: XmlNode | undefined, tag: string): XmlNode | undefined {
  return childrenOf(node).find((child) => tagOf(child) === tag);
}

function findTag(nodes: XmlNode[], tag: string): XmlNode | undefined {
  for (const node of nodes) {
    if (tagOf(node) === tag) return node;
    const found = findTag(childrenOf(node), tag);
    if (found) return found;
  }
  return undefined;
}

function findDescendant(node: XmlNode | undefined, tag: string): XmlNode | undefined {
  if (!node) return undefined;
  for (const child of childrenOf(node)) {
    if (tagOf(child) === tag) return child;
    const found = findDescendant(child, tag);
    if (found) return found;
  }
  return undefined;
}

function isOff(value: string | undefined): boolean {
  if (value === undefined) return false;
  const normalized = value.toLowerCase();
  return (
    normalized === '0' ||
    normalized === 'false' ||
    normalized === 'off' ||
    normalized === 'none'
  );
}

function mergeRunStyles(base: RunStyle, override: RunStyle): RunStyle {
  return { ...base, ...override };
}

function parseRunStyle(rPr: XmlNode | undefined): RunStyle {
  const style: RunStyle = {};
  if (!rPr) return style;

  const bold = firstChild(rPr, 'w:b');
  if (bold) style.bold = !isOff(attrOf(bold, 'w:val'));

  const italic = firstChild(rPr, 'w:i');
  if (italic) style.italic = !isOff(attrOf(italic, 'w:val'));

  const underline = firstChild(rPr, 'w:u');
  if (underline) style.underline = !isOff(attrOf(underline, 'w:val'));

  const strike = firstChild(rPr, 'w:strike');
  if (strike) style.strike = !isOff(attrOf(strike, 'w:val'));

  const doubleStrike = firstChild(rPr, 'w:dstrike');
  if (doubleStrike) style.strike = !isOff(attrOf(doubleStrike, 'w:val'));

  const color = attrOf(firstChild(rPr, 'w:color'), 'w:val')?.replace(/^#/, '');
  if (color) {
    const hex = color.length === 8 ? color.slice(-6) : color;
    if (/^[0-9a-f]{6}$/i.test(hex)) style.color = hex.toUpperCase();
  }

  const highlightValue = attrOf(firstChild(rPr, 'w:highlight'), 'w:val')?.toLowerCase();
  const highlight = highlightValue ? HIGHLIGHTS[highlightValue] : undefined;
  if (highlight) style.highlight = highlight;

  const size = numberAttr(firstChild(rPr, 'w:sz'), 'w:val');
  if (size && size > 0) style.size = size / 2;

  const fonts = firstChild(rPr, 'w:rFonts');
  const fontName = attrOf(fonts, 'w:ascii') ?? attrOf(fonts, 'w:hAnsi');
  if (fontName && /mono|courier|consolas|menlo/i.test(fontName)) style.code = true;

  return style;
}

function parseParagraphStyle(pPr: XmlNode | undefined): ParagraphStyle {
  const style: ParagraphStyle = {};
  if (!pPr) return style;

  const align = attrOf(firstChild(pPr, 'w:jc'), 'w:val');
  if (align === 'center') style.align = 'center';
  else if (align === 'right' || align === 'end') style.align = 'right';
  else if (align === 'both' || align === 'distribute') style.align = 'justify';
  else if (align === 'left' || align === 'start') style.align = 'left';

  const numPr = firstChild(pPr, 'w:numPr');
  if (numPr) {
    const numId = numberAttr(firstChild(numPr, 'w:numId'), 'w:val');
    if (numId !== undefined && numId > 0) style.numId = numId;
    const level = numberAttr(firstChild(numPr, 'w:ilvl'), 'w:val');
    if (level !== undefined) style.level = Math.max(0, Math.min(level, 8));
  }

  const ind = firstChild(pPr, 'w:ind');
  const left = numberAttr(ind, 'w:left') ?? numberAttr(ind, 'w:start');
  if (left !== undefined && left > 0) style.indent = Math.min(96, Math.round(left / 15));

  const outline = numberAttr(firstChild(pPr, 'w:outlineLvl'), 'w:val');
  if (outline !== undefined) style.outline = outline;

  const spacing = firstChild(pPr, 'w:spacing');
  const before = numberAttr(spacing, 'w:before');
  const after = numberAttr(spacing, 'w:after');
  if (before !== undefined && before > 0) {
    style.spaceBefore = Math.min(32, Math.round(before / 15));
  }
  if (after !== undefined && after > 0) {
    style.spaceAfter = Math.min(32, Math.round(after / 15));
  }

  // Paragraph shading ("Aim" boxes, callouts). Only a real hex fill counts —
  // `auto` and theme fills resolve to no visible background.
  const shadingFill = attrOf(firstChild(pPr, 'w:shd'), 'w:fill');
  if (shadingFill && /^[0-9A-Fa-f]{6}$/.test(shadingFill)) {
    style.fill = shadingFill.toUpperCase();
  }

  return style;
}

function headingFromStyleId(id: string): number {
  const match = /^heading\s*([1-9])$/.exec(id.trim().toLowerCase());
  return match ? Math.min(Number(match[1]), 6) : 0;
}

function headingFromName(name: string | undefined): number {
  if (!name) return 0;
  const normalized = name.trim().toLowerCase();
  if (normalized === 'title') return 1;
  const match = /^heading\s*([1-9])$/.exec(normalized);
  return match ? Math.min(Number(match[1]), 6) : 0;
}

function resolveParagraphStyle(
  id: string | undefined,
  ctx: DocxContext,
  depth = 0,
): ResolvedParagraphStyle {
  if (!id) return EMPTY_STYLE;
  const cached = ctx.paragraphStyleCache.get(id);
  if (cached) return cached;

  const definition = ctx.styles.get(id);
  if (!definition || depth > 8) return EMPTY_STYLE;

  const base = resolveParagraphStyle(definition.basedOn, ctx, depth + 1);
  const name = definition.name;
  const resolved: ResolvedParagraphStyle = {
    run: mergeRunStyles(base.run, definition.run),
    para: { ...base.para, ...definition.para },
    heading:
      headingFromStyleId(definition.id) || headingFromName(name) || base.heading,
    quote: /quote/i.test(name ?? '') || base.quote,
  };
  ctx.paragraphStyleCache.set(id, resolved);
  return resolved;
}

function resolveRunStyle(id: string | undefined, ctx: DocxContext, depth = 0): RunStyle {
  if (!id || depth > 8) return {};
  const definition = ctx.styles.get(id);
  if (!definition) return {};
  const base = resolveRunStyle(definition.basedOn, ctx, depth + 1);
  return mergeRunStyles(base, definition.run);
}

function parseStyles(nodes: XmlNode[], ctx: DocxContext): void {
  const root = findTag(nodes, 'w:styles');
  if (!root) return;

  const docDefaults = firstChild(root, 'w:docDefaults');
  const defaultRun = parseRunStyle(
    firstChild(firstChild(docDefaults, 'w:rPrDefault'), 'w:rPr'),
  );
  const defaultPara = parseParagraphStyle(
    firstChild(firstChild(docDefaults, 'w:pPrDefault'), 'w:pPr'),
  );

  let defaultStyleId: string | undefined;

  for (const node of childrenOf(root)) {
    if (tagOf(node) !== 'w:style') continue;
    const id = attrOf(node, 'w:styleId');
    if (!id) continue;
    ctx.styles.set(id, {
      id,
      name: attrOf(firstChild(node, 'w:name'), 'w:val'),
      basedOn: attrOf(firstChild(node, 'w:basedOn'), 'w:val'),
      run: parseRunStyle(firstChild(node, 'w:rPr')),
      para: parseParagraphStyle(firstChild(node, 'w:pPr')),
    });
    if (
      !defaultStyleId &&
      attrOf(node, 'w:type') === 'paragraph' &&
      attrOf(node, 'w:default') === '1'
    ) {
      defaultStyleId = id;
    }
  }

  ctx.defaultParagraphStyle = {
    run: defaultRun,
    para: defaultPara,
    heading: 0,
    quote: false,
  };

  if (defaultStyleId) {
    const resolved = resolveParagraphStyle(defaultStyleId, ctx);
    ctx.defaultParagraphStyle = {
      run: mergeRunStyles(defaultRun, resolved.run),
      para: { ...defaultPara, ...resolved.para },
      heading: resolved.heading,
      quote: resolved.quote,
    };
  }
}

function parseNumbering(nodes: XmlNode[]): Numbering {
  const numbering: Numbering = { abstracts: new Map(), numbers: new Map() };
  const root = findTag(nodes, 'w:numbering');
  if (!root) return numbering;

  for (const node of childrenOf(root)) {
    const tag = tagOf(node);
    if (tag === 'w:abstractNum') {
      const id = attrOf(node, 'w:abstractNumId');
      if (!id) continue;
      const levels: NumberingLevel[] = [];
      for (const lvl of childrenOf(node)) {
        if (tagOf(lvl) !== 'w:lvl') continue;
        const level = numberAttr(lvl, 'w:ilvl') ?? levels.length;
        levels[level] = {
          format: attrOf(firstChild(lvl, 'w:numFmt'), 'w:val') ?? 'decimal',
          text: attrOf(firstChild(lvl, 'w:lvlText'), 'w:val') ?? '',
          start: numberAttr(firstChild(lvl, 'w:start'), 'w:val') ?? 1,
        };
      }
      numbering.abstracts.set(id, levels);
    } else if (tag === 'w:num') {
      const id = attrOf(node, 'w:numId');
      const abstractId = attrOf(firstChild(node, 'w:abstractNumId'), 'w:val');
      if (!id || !abstractId) continue;

      const overrides = new Map<number, number>();
      for (const override of childrenOf(node)) {
        if (tagOf(override) !== 'w:lvlOverride') continue;
        const level = numberAttr(override, 'w:ilvl');
        const start = numberAttr(firstChild(override, 'w:startOverride'), 'w:val');
        if (level !== undefined && start !== undefined) overrides.set(level, start);
      }
      numbering.numbers.set(id, { abstractId, overrides });
    }
  }

  return numbering;
}

function parseRelationships(nodes: XmlNode[]): Map<string, Relationship> {
  const relationships = new Map<string, Relationship>();
  const root = findTag(nodes, 'Relationships');
  if (!root) return relationships;

  for (const node of childrenOf(root)) {
    if (tagOf(node) !== 'Relationship') continue;
    const id = attrOf(node, 'Id');
    const target = attrOf(node, 'Target');
    if (!id || !target) continue;
    relationships.set(id, {
      target,
      external: attrOf(node, 'TargetMode') === 'External',
    });
  }

  return relationships;
}

function alphaValue(value: number, upper: boolean): string {
  let result = '';
  let remaining = Math.max(1, Math.floor(value));
  while (remaining > 0) {
    const index = (remaining - 1) % 26;
    result = String.fromCharCode(65 + index) + result;
    remaining = Math.floor((remaining - 1) / 26);
  }
  return upper ? result : result.toLowerCase();
}

function romanValue(value: number): string {
  let remaining = Math.max(1, Math.min(3999, Math.floor(value)));
  let result = '';
  for (const [amount, numeral] of ROMAN_NUMERALS) {
    while (remaining >= amount) {
      result += numeral;
      remaining -= amount;
    }
  }
  return result;
}

function formatListValue(value: number, format: string): string {
  switch (format.toLowerCase()) {
    case 'decimalzero':
      return String(value).padStart(2, '0');
    case 'lowerletter':
      return alphaValue(value, false);
    case 'upperletter':
      return alphaValue(value, true);
    case 'lowerroman':
      return romanValue(value).toLowerCase();
    case 'upperroman':
      return romanValue(value);
    default:
      return String(value);
  }
}

function listMarker(numId: number, level: number, ctx: DocxContext): string {
  const number = ctx.numbering.numbers.get(String(numId));
  if (!number) return BULLETS[Math.min(level, BULLETS.length - 1)];

  const levels = ctx.numbering.abstracts.get(number.abstractId);
  const definition = levels?.[level];
  if (!definition) return BULLETS[Math.min(level, BULLETS.length - 1)];

  const format = definition.format.toLowerCase();
  if (format === 'bullet') return BULLETS[Math.min(level, BULLETS.length - 1)];
  if (format === 'none') return '';

  const key = `${numId}:${level}`;
  const start = number.overrides.get(level) ?? definition.start ?? 1;
  const existing = ctx.counters.get(key);
  const value = existing === undefined ? start : existing + 1;
  ctx.counters.set(key, value);

  // A new item at an outer level starts a fresh count for every deeper level.
  for (const counterKey of Array.from(ctx.counters.keys())) {
    const separator = counterKey.lastIndexOf(':');
    const id = counterKey.slice(0, separator);
    const counterLevel = Number(counterKey.slice(separator + 1));
    if (id === String(numId) && counterLevel > level) {
      ctx.counters.delete(counterKey);
    }
  }

  const template = definition.text || `%${level + 1}.`;
  return template.replace(/%(\d)/g, (_, digit: string) => {
    const counterLevel = Number(digit) - 1;
    if (counterLevel === level) return formatListValue(value, format);
    const levelDefinition = levels?.[counterLevel];
    const counterValue =
      ctx.counters.get(`${numId}:${counterLevel}`) ?? levelDefinition?.start ?? 1;
    return formatListValue(counterValue, levelDefinition?.format ?? 'decimal');
  });
}

function resolvePartPath(target: string): string {
  const trimmed = target.replace(/^\/+/, '');
  const raw = trimmed.startsWith('word/') ? trimmed : `word/${trimmed}`;
  const parts: string[] = [];
  for (const part of raw.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') parts.pop();
    else parts.push(part);
  }
  return parts.join('/');
}

function findZipPath(path: string, ctx: DocxContext): string | undefined {
  const direct = ctx.zipPaths.get(path.toLowerCase());
  if (direct) return direct;

  // A few producers refer to media from the archive root instead of `word/`.
  const baseName = path.slice(path.lastIndexOf('/') + 1).toLowerCase();
  for (const [lower, actual] of ctx.zipPaths) {
    if (lower.endsWith(`/${baseName}`)) return actual;
  }
  return undefined;
}

function toBase64(bytes: Uint8Array): string {
  const chunks: string[] = [];
  const length = bytes.length;
  let chunk = '';

  for (let index = 0; index < length; index += 3) {
    const first = bytes[index];
    const second = index + 1 < length ? bytes[index + 1] : 0;
    const third = index + 2 < length ? bytes[index + 2] : 0;

    chunk += BASE64_ALPHABET[first >> 2];
    chunk += BASE64_ALPHABET[((first & 0x03) << 4) | (second >> 4)];
    chunk +=
      index + 1 < length
        ? BASE64_ALPHABET[((second & 0x0f) << 2) | (third >> 6)]
        : '=';
    chunk += index + 2 < length ? BASE64_ALPHABET[third & 0x3f] : '=';

    if (chunk.length >= 8192) {
      chunks.push(chunk);
      chunk = '';
    }
  }

  if (chunk) chunks.push(chunk);
  return chunks.join('');
}

function loadImage(path: string, ctx: DocxContext): string | null {
  const cached = ctx.imageCache.get(path);
  if (cached !== undefined) return cached;

  const actualPath = findZipPath(path, ctx);
  const extension = actualPath?.slice(actualPath.lastIndexOf('.') + 1).toLowerCase();
  const mime = extension ? IMAGE_MIME[extension] : undefined;
  const bytes = actualPath ? ctx.zip[actualPath] : undefined;

  if (
    !actualPath ||
    !mime ||
    !bytes ||
    bytes.length === 0 ||
    bytes.length > MAX_IMAGE_BYTES ||
    ctx.imageBytes + bytes.length > MAX_TOTAL_IMAGE_BYTES
  ) {
    ctx.imageCache.set(path, null);
    ctx.skippedImages += 1;
    return null;
  }

  ctx.imageBytes += bytes.length;
  const uri = `data:${mime};base64,${toBase64(bytes)}`;
  ctx.imageCache.set(path, uri);
  return uri;
}

function imageRelationship(
  relId: string | undefined,
  ctx: DocxContext,
): Relationship | undefined {
  const relationship = relId ? ctx.relationships.get(relId) : undefined;
  return relationship && !relationship.external ? relationship : undefined;
}

function extractDrawing(node: XmlNode, ctx: DocxContext): DocxImageBlock | null {
  const blip = findDescendant(node, 'a:blip');
  const relationship = imageRelationship(blip ? attrOf(blip, 'r:embed') : undefined, ctx);
  if (!relationship) return null;

  const uri = loadImage(resolvePartPath(relationship.target), ctx);
  if (!uri) return null;

  const extent = findDescendant(node, 'wp:extent');
  const cx = numberAttr(extent, 'cx') ?? 0;
  const cy = numberAttr(extent, 'cy') ?? 0;
  const docPr = findDescendant(node, 'wp:docPr');
  const alt = attrOf(docPr, 'descr') ?? attrOf(docPr, 'title');

  return {
    type: 'image',
    uri,
    width: cx > 0 ? cx / EMU_PER_PIXEL : 240,
    height: cy > 0 ? cy / EMU_PER_PIXEL : 180,
    alt: alt || undefined,
  };
}

function extractVmlImage(node: XmlNode, ctx: DocxContext): DocxImageBlock | null {
  const imageData = findDescendant(node, 'v:imagedata');
  const relationship = imageRelationship(
    imageData ? attrOf(imageData, 'r:id') : undefined,
    ctx,
  );
  if (!relationship) return null;

  const uri = loadImage(resolvePartPath(relationship.target), ctx);
  if (!uri) return null;

  const shape = findDescendant(node, 'v:shape');
  const style = attrOf(shape, 'style') ?? '';
  const widthMatch = /width\s*:\s*([\d.]+)pt/i.exec(style);
  const heightMatch = /height\s*:\s*([\d.]+)pt/i.exec(style);

  return {
    type: 'image',
    uri,
    width: widthMatch ? Number(widthMatch[1]) * (96 / 72) : 240,
    height: heightMatch ? Number(heightMatch[1]) * (96 / 72) : 180,
  };
}

function appendRunText(runs: DocxRun[], text: string, style: RunStyle): void {
  if (!text) return;
  const previous = runs[runs.length - 1];
  if (previous && sameRunStyle(previous, style)) {
    previous.text += text;
    return;
  }
  runs.push({ ...style, text });
}

function sameRunStyle(a: DocxRun, b: RunStyle): boolean {
  return (
    a.bold === b.bold &&
    a.italic === b.italic &&
    a.underline === b.underline &&
    a.strike === b.strike &&
    a.code === b.code &&
    a.color === b.color &&
    a.highlight === b.highlight &&
    a.size === b.size &&
    a.link === b.link
  );
}

function collectRunText(
  node: XmlNode,
  style: RunStyle,
  ctx: DocxContext,
  runs: DocxRun[],
  images: DocxImageBlock[],
): void {
  for (const child of childrenOf(node)) {
    const tag = tagOf(child);
    if (tag === 'w:t') {
      appendRunText(runs, textOf(child), style);
    } else if (tag === 'w:tab') {
      appendRunText(runs, '\t', style);
    } else if (tag === 'w:br' || tag === 'w:cr') {
      appendRunText(runs, '\n', style);
    } else if (tag === 'w:noBreakHyphen') {
      appendRunText(runs, '-', style);
    } else if (tag === 'w:drawing') {
      const image = extractDrawing(child, ctx);
      if (image) images.push(image);
    } else if (tag === 'w:pict') {
      const image = extractVmlImage(child, ctx);
      if (image) images.push(image);
    } else if (tag === 'mc:AlternateContent') {
      const choice = firstChild(child, 'mc:Choice');
      if (choice) collectRunText(choice, style, ctx, runs, images);
    }
  }
}

function appendRun(
  node: XmlNode,
  baseStyle: RunStyle,
  link: string | undefined,
  ctx: DocxContext,
  runs: DocxRun[],
  images: DocxImageBlock[],
): void {
  const rPr = firstChild(node, 'w:rPr');
  const characterStyle = resolveRunStyle(
    attrOf(firstChild(rPr, 'w:rStyle'), 'w:val'),
    ctx,
  );
  const style = mergeRunStyles(
    mergeRunStyles(baseStyle, characterStyle),
    parseRunStyle(rPr),
  );
  if (link) style.link = link;
  collectRunText(node, style, ctx, runs, images);
}

function collectParagraphRuns(
  node: XmlNode,
  baseStyle: RunStyle,
  link: string | undefined,
  ctx: DocxContext,
  runs: DocxRun[],
  images: DocxImageBlock[],
): void {
  for (const child of childrenOf(node)) {
    const tag = tagOf(child);
    if (tag === 'w:r') {
      appendRun(child, baseStyle, link, ctx, runs, images);
    } else if (tag === 'w:hyperlink') {
      const relationship = ctx.relationships.get(attrOf(child, 'r:id') ?? '');
      collectParagraphRuns(
        child,
        baseStyle,
        relationship?.external ? relationship.target : link,
        ctx,
        runs,
        images,
      );
    } else if (
      tag === 'w:ins' ||
      tag === 'w:smartTag' ||
      tag === 'w:fldSimple' ||
      tag === 'w:dir'
    ) {
      collectParagraphRuns(child, baseStyle, link, ctx, runs, images);
    } else if (tag === 'w:sdt') {
      const content = firstChild(child, 'w:sdtContent');
      if (content) {
        collectParagraphRuns(content, baseStyle, link, ctx, runs, images);
      }
    }
  }
}

function parseParagraphNode(
  node: XmlNode,
  ctx: DocxContext,
): { block: DocxParagraphBlock; images: DocxImageBlock[] } {
  const pPr = firstChild(node, 'w:pPr');
  const styleId = attrOf(firstChild(pPr, 'w:pStyle'), 'w:val');
  const style = styleId ? resolveParagraphStyle(styleId, ctx) : ctx.defaultParagraphStyle;
  const paragraph: ParagraphStyle = {
    ...ctx.defaultParagraphStyle.para,
    ...style.para,
    ...parseParagraphStyle(pPr),
  };

  const baseRun = mergeRunStyles(ctx.defaultParagraphStyle.run, style.run);
  const runs: DocxRun[] = [];
  const images: DocxImageBlock[] = [];
  collectParagraphRuns(node, baseRun, undefined, ctx, runs, images);

  let heading = style.heading;
  if (!heading && paragraph.outline !== undefined && paragraph.outline < 6) {
    heading = paragraph.outline + 1;
  }

  const role: DocxParagraphRole =
    heading > 0
      ? (`heading${Math.min(heading, 6)}` as DocxParagraphRole)
      : style.quote
        ? 'quote'
        : 'body';

  const block: DocxParagraphBlock = {
    type: 'paragraph',
    runs,
    role,
    align: paragraph.align,
    level: paragraph.level,
    indent: paragraph.indent,
    spaceBefore: paragraph.spaceBefore,
    spaceAfter: paragraph.spaceAfter,
    fill: paragraph.fill,
  };

  if (paragraph.numId !== undefined && paragraph.numId > 0) {
    block.marker = listMarker(paragraph.numId, paragraph.level ?? 0, ctx);
  }

  return { block, images };
}

function flattenText(node: XmlNode): string {
  const tag = tagOf(node);
  if (tag === TEXT_NODE || tag === 'w:t') return textOf(node);
  if (tag === 'w:tab') return '\t';
  if (tag === 'w:br' || tag === 'w:cr') return '\n';
  if (tag === 'w:delText' || tag === 'w:instrText' || tag === 'w:del') return '';

  let text = '';
  for (const child of childrenOf(node)) text += flattenText(child);
  return text;
}

function cellPlainText(cell: XmlNode): string {
  const lines: string[] = [];
  for (const child of childrenOf(cell)) {
    if (tagOf(child) !== 'w:p') continue;
    const line = flattenText(child)
      .replace(/\s+\n/g, '\n')
      .replace(/[ \t]+\n/g, '\n')
      .trim();
    if (line) lines.push(line);
  }
  return lines.join('\n');
}

function parseTableNode(node: XmlNode, ctx: DocxContext): DocxTableBlock | null {
  const rows: DocxTableCell[][] = [];
  let header = false;

  for (const rowNode of childrenOf(node)) {
    if (tagOf(rowNode) !== 'w:tr') continue;

    const rowProperties = firstChild(rowNode, 'w:trPr');
    if (rowProperties && firstChild(rowProperties, 'w:tblHeader')) header = true;

    const cells: DocxTableCell[] = [];
    for (const cellNode of childrenOf(rowNode)) {
      if (tagOf(cellNode) !== 'w:tc') continue;
      const cellProperties = firstChild(cellNode, 'w:tcPr');
      const span = Math.max(
        1,
        Math.min(
          MAX_TABLE_COLUMNS,
          numberAttr(firstChild(cellProperties, 'w:gridSpan'), 'w:val') ?? 1,
        ),
      );
      const cell: DocxTableCell = { text: cellPlainText(cellNode) };
      const cellFill = attrOf(firstChild(cellProperties, 'w:shd'), 'w:fill');
      if (cellFill && /^[0-9A-Fa-f]{6}$/.test(cellFill)) {
        cell.fill = cellFill.toUpperCase();
      }
      cells.push(cell);
      for (let index = 1; index < span; index += 1) cells.push({ text: '' });
      if (cells.length >= MAX_TABLE_COLUMNS) break;
    }

    if (cells.length > 0) rows.push(cells);
    if (rows.length >= MAX_TABLE_ROWS) {
      ctx.truncated = true;
      break;
    }
  }

  return rows.length > 0 ? { type: 'table', rows, header } : null;
}

function collectBlocks(nodes: XmlNode[], ctx: DocxContext, blocks: DocxBlock[]): void {
  for (const node of nodes) {
    if (blocks.length >= MAX_BLOCKS) {
      ctx.truncated = true;
      return;
    }

    const tag = tagOf(node);
    if (tag === 'w:p') {
      const paragraph = parseParagraphNode(node, ctx);
      blocks.push(paragraph.block);
      blocks.push(...paragraph.images);
    } else if (tag === 'w:tbl') {
      const table = parseTableNode(node, ctx);
      if (table) blocks.push(table);
    } else if (tag === 'w:sdt') {
      const content = firstChild(node, 'w:sdtContent');
      if (content) collectBlocks(childrenOf(content), ctx, blocks);
    } else if (tag === 'w:customXml' || tag === 'w:smartTag' || tag === 'w:ins') {
      collectBlocks(childrenOf(node), ctx, blocks);
    }
  }
}

function buildPlainText(blocks: DocxBlock[]): string {
  const lines: string[] = [];
  let length = 0;

  for (const block of blocks) {
    let line = '';
    if (block.type === 'paragraph') {
      const text = block.runs.map((run) => run.text).join('');
      line = block.marker ? `${block.marker} ${text}` : text;
    } else if (block.type === 'table') {
      line = block.rows.map((row) => row.map((cell) => cell.text).join(' | ')).join('\n');
    }

    const addition = line.length + 1;
    if (length + addition > MAX_PLAIN_TEXT) break;
    lines.push(line);
    length += addition;
  }

  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

function countWords(text: string): number {
  const trimmed = text.trim();
  return trimmed ? trimmed.split(/\s+/).length : 0;
}

function parseXml(parser: XMLParser, data: Uint8Array | undefined): XmlNode[] {
  if (!data) return [];
  try {
    const parsed = parser.parse(data);
    return Array.isArray(parsed) ? (parsed as XmlNode[]) : [];
  } catch {
    return [];
  }
}

export function parseDocx(data: Uint8Array): DocxDocument {
  let zip: Record<string, Uint8Array>;
  try {
    zip = unzipSync(data);
  } catch {
    throw new Error('This file is not a readable Word document.');
  }

  if (!zip['word/document.xml']) {
    throw new Error('This .docx file has no readable document body.');
  }

  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
    textNodeName: TEXT_NODE,
    preserveOrder: true,
    trimValues: false,
    parseTagValue: false,
    parseAttributeValue: false,
    processEntities: true,
    ignoreDeclaration: true,
    ignorePiTags: true,
  });

  const documentNodes = parseXml(parser, zip['word/document.xml']);
  const body = findTag(documentNodes, 'w:body');
  if (!body) {
    throw new Error('This .docx file has no readable document body.');
  }

  const zipPaths = new Map<string, string>();
  for (const path of Object.keys(zip)) zipPaths.set(path.toLowerCase(), path);

  const ctx: DocxContext = {
    zip,
    zipPaths,
    styles: new Map(),
    defaultParagraphStyle: EMPTY_STYLE,
    paragraphStyleCache: new Map(),
    relationships: new Map(),
    numbering: { abstracts: new Map(), numbers: new Map() },
    counters: new Map(),
    imageCache: new Map(),
    imageBytes: 0,
    skippedImages: 0,
    truncated: false,
  };

  parseStyles(parseXml(parser, zip['word/styles.xml']), ctx);
  ctx.numbering = parseNumbering(parseXml(parser, zip['word/numbering.xml']));
  ctx.relationships = parseRelationships(
    parseXml(parser, zip['word/_rels/document.xml.rels']),
  );

  const blocks: DocxBlock[] = [];
  collectBlocks(childrenOf(body), ctx, blocks);

  const plainText = buildPlainText(blocks);
  return {
    blocks,
    plainText,
    wordCount: countWords(plainText),
    truncated: ctx.truncated,
    skippedImages: ctx.skippedImages,
  };
}
