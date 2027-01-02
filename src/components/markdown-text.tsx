/**
 * Lightweight Markdown renderer for chat replies.
 *
 * AI models constantly emit headings, bold text, bullet/numbered lists,
 * pipe tables, code fences and horizontal rules. Rendering that raw makes
 * the chat look broken, so this component turns the common subset into
 * native text views — no WebView, no external markdown dependency.
 *
 * Supported: # headings, **bold**, *italic* / _italic_, `code`, ~~strike~~,
 * ==highlight==, <font face="…" color="#…">styled spans</font>, links,
 * - / * / 1. lists (with indentation), | tables |,
 * ``` fences ``` (with a ```chart JSON body drawn natively), > quotes,
 * --- dividers and LaTeX math ($inline$ / $$display$$).
 * Anything unknown falls back to plain text.
 *
 * Typography is deliberately varied — display face for h1, accent semibold
 * for h2, micro-caps labels for h3, a larger lead paragraph, true italics and
 * tinted inline highlights — so assistant replies do not read as one flat
 * block of body text.
 */
import {
  memo,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import * as Clipboard from 'expo-clipboard';
import {
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type TextStyle,
} from 'react-native';
import Animated, {
  Easing,
  FadeInDown,
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';

import {
  ChartBlock,
  MindMapBlock,
  isChartLanguage,
  isMindMapLanguage,
} from '@/components/chat/chart-block';
import { fonts, radius, spacing, type } from '@/constants/tokens';
import { type ThemeColors, useThemedStyles } from '@/theme';

type InlineToken = {
  type:
    | 'text'
    | 'bold'
    | 'italic'
    | 'boldItalic'
    | 'code'
    | 'strike'
    | 'link'
    | 'highlight'
    | 'math'
    | 'styled';
  value: string;
  /** Present on links; keeps the label separate from the destination. */
  url?: string;
  /** Present on <font> spans: any #RGB / #RRGGBB the model picked. */
  color?: string;
  /** Present on <font> spans: a bundled font face. */
  fontFamily?: string;
};

type ListItem = {
  marker: string;
  indent: number;
  text: string;
};

type Block =
  | { kind: 'paragraph'; text: string }
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'list'; items: ListItem[] }
  | { kind: 'table'; header: string[]; rows: string[][] }
  | { kind: 'code'; lang?: string; text: string }
  | { kind: 'quote'; text: string }
  | { kind: 'math'; text: string }
  | { kind: 'hr' };

const INLINE_RE =
  /(<font\b[^>]*>[\s\S]*?<\/font>|\$\$[^$\n]+\$\$|\\\[[^\]\n]*?\\\]|\\\([^)\n]*?\\\)|\$[^$\n]+?\$|\*\*\*[^*\n]+\*\*\*|\*\*[^*\n]+\*\*|__[^_\n]+__|~~[^~\n]+~~|==[^=\n]+==|`[^`\n]+`|\*[^*\n]+\*|_[^_\n]+_|<https?:\/\/[^>\s]+>|\[[^\]]+\]\([^)]+\)|\\?(?:frac|dfrac|tfrac)\s*\{[^{}]*\}\s*\{[^{}]*\}|\\?(?:bar|overline|hat|vec|tilde|dot|ddot|sqrt)\s*\{[^{}]*\})/gi;

const LIST_RE = /^(\s*)([-*+•]|\d{1,3}[.)])\s+(.*)$/;
const HEADING_RE = /^(#{1,6})\s+(.*)$/;
const HR_RE = /^\s*(-{3,}|\*{3,}|_{3,})\s*$/;
const FENCE_RE = /^\s*```\s*([\w-]*)/;
const TABLE_SEP_RE = /^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?$/;

/**
 * Greek letters, operators, arrows and set symbols a chat model realistically
 * writes. Commands outside this map lose their backslash and stay literal.
 */
const LATEX_SYMBOLS: Record<string, string> = {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', varepsilon: 'ε',
  zeta: 'ζ', eta: 'η', theta: 'θ', vartheta: 'ϑ', iota: 'ι', kappa: 'κ',
  lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', omicron: 'ο', pi: 'π', varpi: 'ϖ',
  rho: 'ρ', varrho: 'ϱ', sigma: 'σ', varsigma: 'ς', tau: 'τ', upsilon: 'υ',
  phi: 'φ', varphi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω',
  Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π',
  Sigma: 'Σ', Upsilon: 'Υ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω',
  times: '×', div: '÷', cdot: '·', pm: '±', mp: '∓', ast: '∗', star: '⋆',
  le: '≤', leq: '≤', ge: '≥', geq: '≥', ne: '≠', neq: '≠', approx: '≈',
  equiv: '≡', sim: '∼', simeq: '≃', cong: '≅', propto: '∝', ll: '≪', gg: '≫',
  infty: '∞', partial: '∂', nabla: '∇', sum: '∑', prod: '∏', coprod: '∐',
  int: '∫', iint: '∬', iiint: '∭', oint: '∮', sqrt: '√', angle: '∠',
  perp: '⊥', parallel: '∥', circ: '∘', degree: '°', prime: '′',
  to: '→', rightarrow: '→', leftarrow: '←', gets: '←', leftrightarrow: '↔',
  Rightarrow: '⇒', Leftarrow: '⇐', Leftrightarrow: '⇔', mapsto: '↦',
  in: '∈', notin: '∉', ni: '∋', subset: '⊂', subseteq: '⊆', supset: '⊃',
  supseteq: '⊇', cup: '∪', cap: '∩', setminus: '∖', emptyset: '∅', varnothing: '∅',
  forall: '∀', exists: '∃', nexists: '∄', neg: '¬', lnot: '¬', land: '∧', lor: '∨',
  therefore: '∴', because: '∵', dots: '…', ldots: '…', cdots: '⋯', vdots: '⋮', ddots: '⋱',
  hbar: 'ℏ', ell: 'ℓ', Re: 'ℜ', Im: 'ℑ', wp: '℘', aleph: 'ℵ',
  triangle: '△', square: '□', oplus: '⊕', otimes: '⊗', ominus: '⊖', bullet: '•',
  lceil: '⌈', rceil: '⌉', lfloor: '⌊', rfloor: '⌋', langle: '⟨', rangle: '⟩',
  vert: '|', Vert: '‖',
};

const SUPERSCRIPT: Record<string, string> = {
  '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶',
  '7': '⁷', '8': '⁸', '9': '⁹', '+': '⁺', '-': '⁻', '=': '⁼', '(': '⁽', ')': '⁾',
  n: 'ⁿ', i: 'ⁱ', a: 'ᵃ', b: 'ᵇ', c: 'ᶜ', d: 'ᵈ', e: 'ᵉ', f: 'ᶠ', g: 'ᵍ',
  h: 'ʰ', j: 'ʲ', k: 'ᵏ', l: 'ˡ', m: 'ᵐ', o: 'ᵒ', p: 'ᵖ', r: 'ʳ', s: 'ˢ',
  t: 'ᵗ', u: 'ᵘ', v: 'ᵛ', w: 'ʷ', x: 'ˣ', y: 'ʸ', z: 'ᶻ',
};

const SUBSCRIPT: Record<string, string> = {
  '0': '₀', '1': '₁', '2': '₂', '3': '₃', '4': '₄', '5': '₅', '6': '₆',
  '7': '₇', '8': '₈', '9': '₉', '+': '₊', '-': '₋', '=': '₌', '(': '₍', ')': '₎',
  a: 'ₐ', e: 'ₑ', h: 'ₕ', i: 'ᵢ', j: 'ⱼ', k: 'ₖ', l: 'ₗ', m: 'ₘ', n: 'ₙ',
  o: 'ₒ', p: 'ₚ', r: 'ᵣ', s: 'ₛ', t: 'ₜ', u: 'ᵤ', v: 'ᵥ', x: 'ₓ',
};

/** Font aliases the model can name inside a <font face="…"> tag. */
const FONT_FACES: Record<string, string> = {
  display: fonts.display,
  body: fonts.body,
  regular: fonts.body,
  sans: fonts.body,
  medium: fonts.bodyMedium,
  semibold: fonts.bodySemiBold,
  bold: fonts.bodyBold,
  italic: fonts.bodyItalic,
  mono: fonts.mono,
  code: fonts.mono,
};

/** Accept #RGB and #RRGGBB; anything else is ignored so replies stay safe. */
function normalizeHexColor(value: string): string | undefined {
  const trimmed = value.trim();
  return /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(trimmed) ? trimmed : undefined;
}

/**
 * Parse `<font face="…" color="#…">…</font>`. Unknown attributes are ignored;
 * a tag with no usable attribute falls back to plain text.
 */
function parseFontTag(raw: string): InlineToken | null {
  const open = /^<font\b([^>]*)>/i.exec(raw);
  if (!open) return null;
  const inner = raw.slice(open[0].length, -'</font>'.length);
  const attrs = open[1];
  const colorMatch = /\bcolor\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s"'>]+))/i.exec(attrs);
  const faceMatch = /\b(?:face|font)\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s"'>]+))/i.exec(attrs);
  const color = colorMatch
    ? normalizeHexColor(colorMatch[1] ?? colorMatch[2] ?? colorMatch[3] ?? '')
    : undefined;
  const face = faceMatch
    ? (faceMatch[1] ?? faceMatch[2] ?? faceMatch[3] ?? '').trim().toLowerCase()
    : '';
  const fontFamily = face ? FONT_FACES[face] : undefined;
  if (!color && !fontFamily) return null;
  return { type: 'styled', value: inner, color, fontFamily };
}

/** Map a run of characters to super/subscript, bailing to `^(...)` if any lack one. */
function mapScript(value: string, table: Record<string, string>, marker: string): string {
  let out = '';
  for (const char of value) {
    const mapped = table[char];
    if (mapped === undefined) {
      return `${marker}(${value})`;
    }
    out += mapped;
  }
  return out;
}

/**
 * Turn a LaTeX fragment into readable Unicode.
 *
 * Deliberately not a TeX engine: this renderer has no WebView and no math
 * dependency, so it covers what a chat model actually writes — Greek letters,
 * operators, fractions, roots, super/subscripts — and falls back to the bare
 * command name for anything it does not recognise.
 */
function latexToUnicode(source: string): string {
  let s = source;

  // Commands that only carry styling or wrap literal text.
  s = s.replace(
    /\\(?:text|textrm|textnormal|mathrm|mathbf|mathit|mathsf|mathtt|operatorname|mbox)\s*\{([^{}]*)\}/g,
    '$1',
  );

  // Un-backslashed or backslashed accents/bars like \bar{x}, bar{x}, \hat{y}, hat{y}, \vec{x}, \tilde{x}
  s = s.replace(/\\?(?:bar|overline)\s*\{([^{}]*)\}/g, '$1\u0304');
  s = s.replace(/\\?hat\s*\{([^{}]*)\}/g, '$1\u0302');
  s = s.replace(/\\?vec\s*\{([^{}]*)\}/g, '$1\u20D7');
  s = s.replace(/\\?tilde\s*\{([^{}]*)\}/g, '$1\u0303');
  s = s.replace(/\\?dot\s*\{([^{}]*)\}/g, '$1\u0307');
  s = s.replace(/\\?ddot\s*\{([^{}]*)\}/g, '$1\u0308');

  // Fractions and roots nest, so peel them off innermost-first.
  // Handles both \frac{}{} and model unescaped frac{}{}
  for (let guard = 0; guard < 12; guard += 1) {
    const next = s
      .replace(/\\?(?:frac|dfrac|tfrac)\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, '($1)/($2)')
      .replace(
        /\\?sqrt\s*\[([^\]]*)\]\s*\{([^{}]*)\}/g,
        (_m, index: string, body: string) => `${mapScript(index, SUPERSCRIPT, '^')}√(${body})`,
      )
      .replace(/\\?sqrt\s*\{([^{}]*)\}/g, (_m, body: string) =>
        body.includes(' ') || /[+\-*/]/.test(body) ? `√(${body})` : `√${body}`,
      );
    if (next === s) break;
    s = next;
  }

  // Sizing / delimiter hints and environment wrappers (align, cases, …).
  s = s.replace(/\\(?:left|right|middle)\s*/g, '');
  s = s.replace(/\\(?:big|Big|bigg|Bigg)[lr]?\s*/g, '');
  s = s.replace(/\\(?:begin|end)\s*\{[^{}]*\}/g, '');

  // Literal punctuation that had to be escaped.
  s = s.replace(/\\([{}%$#_])/g, '$1');
  s = s.replace(/\\[ \t]/g, ' ');

  // Explicit spacing.
  s = s.replace(/\\qquad/g, '    ');
  s = s.replace(/\\quad/g, '  ');
  s = s.replace(/\\[,;:]/g, ' ');
  s = s.replace(/\\!/g, '');

  // Superscripts and subscripts, braced form first.
  s = s.replace(/\^\{([^{}]*)\}/g, (_m, value: string) => mapScript(value, SUPERSCRIPT, '^'));
  s = s.replace(/\^(\S)/g, (_m, value: string) => mapScript(value, SUPERSCRIPT, '^'));
  s = s.replace(/_\{([^{}]*)\}/g, (_m, value: string) => mapScript(value, SUBSCRIPT, '_'));
  s = s.replace(/_(\S)/g, (_m, value: string) => mapScript(value, SUBSCRIPT, '_'));

  // Row/line breaks and alignment tabs.
  s = s.replace(/\\\\/g, '\n');
  s = s.replace(/&/g, ' ');

  // Remaining commands: known symbol, otherwise drop the backslash.
  s = s.replace(/\\([A-Za-z]+)/g, (_m, name: string) => LATEX_SYMBOLS[name] ?? name);

  return s.replace(/[ \t]{2,}/g, ' ').replace(/ ?\n ?/g, '\n').trim();
}

/** True when the text between `$…$` reads as a formula, not a price like "$5". */
function isLikelyMath(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (value !== trimmed) return false;
  return !/^[\d.,\s]+$/.test(trimmed);
}

function parseInline(text: string): InlineToken[] {
  const tokens: InlineToken[] = [];
  let lastIndex = 0;
  INLINE_RE.lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = INLINE_RE.exec(text)) !== null) {
    const index = match.index;
    if (index > lastIndex) {
      tokens.push({ type: 'text', value: text.slice(lastIndex, index) });
    }

    const raw = match[0];
    if (raw.startsWith('$$') || raw.startsWith('$')) {
      const inner = raw.startsWith('$$') ? raw.slice(2, -2) : raw.slice(1, -1);
      // A "$5" style amount is prose, not math — keep it literal.
      tokens.push(
        isLikelyMath(inner) ? { type: 'math', value: inner } : { type: 'text', value: raw },
      );
    } else if (raw.startsWith('\\(') || raw.startsWith('\\[')) {
      tokens.push({ type: 'math', value: raw.slice(2, -2) });
    } else if (/^\\?(?:frac|dfrac|tfrac|bar|overline|hat|vec|tilde|dot|ddot|sqrt)\b/i.test(raw)) {
      tokens.push({ type: 'math', value: raw });
    } else if (raw.startsWith('***') && raw.endsWith('***')) {
      tokens.push({ type: 'boldItalic', value: raw.slice(3, -3) });
    } else if (raw.startsWith('**')) {
      tokens.push({ type: 'bold', value: raw.slice(2, -2) });
    } else if (raw.startsWith('__')) {
      tokens.push({ type: 'bold', value: raw.slice(2, -2) });
    } else if (raw.startsWith('~~')) {
      tokens.push({ type: 'strike', value: raw.slice(2, -2) });
    } else if (raw.startsWith('==')) {
      tokens.push({ type: 'highlight', value: raw.slice(2, -2) });
    } else if (raw.startsWith('`')) {
      tokens.push({ type: 'code', value: raw.slice(1, -1) });
    } else if (/^<font\b/i.test(raw)) {
      tokens.push(parseFontTag(raw) ?? { type: 'text', value: raw });
    } else if (raw.startsWith('<') && raw.endsWith('>')) {
      const url = raw.slice(1, -1);
      tokens.push({ type: 'link', value: url, url });
    } else if (raw.startsWith('[')) {
      const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(raw);
      tokens.push({
        type: 'link',
        value: link ? link[1] : raw,
        url: link ? link[2].trim() : undefined,
      });
    } else if (raw.startsWith('_')) {
      // Underscores inside an identifier (file_name) are not emphasis.
      const prev = text[index - 1] ?? '';
      const next = text[index + raw.length] ?? '';
      if (/[A-Za-z0-9]/.test(prev) || /[A-Za-z0-9]/.test(next)) {
        tokens.push({ type: 'text', value: raw });
      } else {
        tokens.push({ type: 'italic', value: raw.slice(1, -1) });
      }
    } else {
      tokens.push({ type: 'italic', value: raw.slice(1, -1) });
    }

    lastIndex = index + raw.length;
  }

  if (lastIndex < text.length) {
    tokens.push({ type: 'text', value: text.slice(lastIndex) });
  }

  return tokens;
}

function isTableStart(lines: string[], index: number): boolean {
  const current = lines[index]?.trim() ?? '';
  const next = lines[index + 1]?.trim() ?? '';
  return current.startsWith('|') && TABLE_SEP_RE.test(next);
}

function isBlockStart(lines: string[], index: number): boolean {
  const line = lines[index];
  const trimmed = line.trim();
  if (!trimmed) {
    return true;
  }
  return (
    FENCE_RE.test(line) ||
    HEADING_RE.test(trimmed) ||
    HR_RE.test(line) ||
    LIST_RE.test(line) ||
    trimmed.startsWith('$$') ||
    trimmed.startsWith('\\[') ||
    trimmed.startsWith('>') ||
    isTableStart(lines, index)
  );
}

function parseBlocks(source: string): Block[] {
  const lines = source.replace(/\r\n/g, '\n').split('\n');
  const blocks: Block[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    if (FENCE_RE.test(line)) {
      const lang = FENCE_RE.exec(line)?.[1]?.toLowerCase() || undefined;
      i += 1;
      const code: string[] = [];
      while (i < lines.length && !FENCE_RE.test(lines[i])) {
        code.push(lines[i]);
        i += 1;
      }
      i += 1; // closing fence (or end of text)
      blocks.push({ kind: 'code', lang, text: code.join('\n') });
      continue;
    }

    if (trimmed.startsWith('$$') || trimmed.startsWith('\\[')) {
      const open = trimmed.startsWith('$$') ? '$$' : '\\[';
      const close = open === '$$' ? '$$' : '\\]';
      const body: string[] = [];
      const rest = trimmed.slice(open.length);
      const sameLine = rest.indexOf(close);
      if (sameLine !== -1) {
        body.push(rest.slice(0, sameLine));
      } else {
        body.push(rest);
        i += 1;
        while (i < lines.length) {
          const closeAt = lines[i].indexOf(close);
          if (closeAt !== -1) {
            body.push(lines[i].slice(0, closeAt));
            break;
          }
          body.push(lines[i]);
          i += 1;
        }
      }
      i += 1;
      blocks.push({ kind: 'math', text: body.join('\n').trim() });
      continue;
    }

    const heading = HEADING_RE.exec(trimmed);
    if (heading) {
      blocks.push({
        kind: 'heading',
        level: heading[1].length,
        text: heading[2],
      });
      i += 1;
      continue;
    }

    if (HR_RE.test(line)) {
      blocks.push({ kind: 'hr' });
      i += 1;
      continue;
    }

    if (isTableStart(lines, i)) {
      const parseRow = (row: string) =>
        row
          .trim()
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split('|')
          .map((cell) => cell.trim());

      const header = parseRow(lines[i]);
      i += 2; // header + separator
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        rows.push(parseRow(lines[i]));
        i += 1;
      }
      blocks.push({ kind: 'table', header, rows });
      continue;
    }

    if (LIST_RE.test(line)) {
      const items: ListItem[] = [];
      while (i < lines.length) {
        const match = LIST_RE.exec(lines[i]);
        if (!match) {
          break;
        }
        const spaces = match[1].replace(/\t/g, '  ').length;
        const isBullet = /^[-*+•]$/.test(match[2]);
        items.push({
          marker: isBullet ? '•' : match[2],
          indent: Math.min(2, Math.floor(spaces / 2)),
          text: match[3],
        });
        i += 1;
      }
      blocks.push({ kind: 'list', items });
      continue;
    }

    if (trimmed.startsWith('>')) {
      const quote: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quote.push(lines[i].trim().replace(/^>\s?/, ''));
        i += 1;
      }
      blocks.push({ kind: 'quote', text: quote.join(' ') });
      continue;
    }

    const paragraph: string[] = [];
    while (i < lines.length) {
      const current = lines[i];
      if (!current.trim()) {
        break;
      }
      if (paragraph.length > 0 && isBlockStart(lines, i)) {
        break;
      }
      paragraph.push(current.trim());
      i += 1;
    }
    if (paragraph.length > 0) {
      blocks.push({ kind: 'paragraph', text: paragraph.join(' ') });
    }
  }

  return blocks;
}

// ---------------------------------------------------------------------------
// Typewriter reveal
//
// Replies arrive whole, so the "typing" is a client-side reveal. Text-bearing
// blocks reveal letter by letter through their parsed inline tokens (so the
// formatting never flashes raw markers), while rich blocks (code, charts,
// tables, mind maps) bloom in at their place in the reply.
// ---------------------------------------------------------------------------

const REVEAL_CHAR_MS = 42;
const REVEAL_HEADING_MS = 48;
const REVEAL_BLOCK_PAUSE_MS = 140;
const REVEAL_ITEM_PAUSE_MS = 150;
const REVEAL_RICH_UNITS = 14;
const REVEAL_MAX_MS = 10000;
const REVEAL_TICK_MS = 32;

type BlockRevealPlan = {
  start: number;
  cost: number;
  itemCosts?: number[];
};

type RevealPlan = {
  blocks: BlockRevealPlan[];
  total: number;
  stepTimes: number[];
};

function punctuationPause(char: string): number {
  if (char === '.' || char === '!' || char === '?' || char === '…') return 280;
  if (char === ',' || char === ';' || char === ':') return 120;
  if (char === '—' || char === '–') return 80;
  return 0;
}

/** Push one delay (ms, before global scaling) per UTF-16 unit of plain text. */
function pushRevealText(delays: number[], plain: string, baseMs: number) {
  for (let index = 0; index < plain.length; index += 1) {
    delays.push(baseMs + punctuationPause(plain[index] ?? ''));
  }
}

function tokenDisplayText(token: InlineToken): string {
  if (token.type === 'math') return latexToUnicode(token.value);
  if (token.type === 'styled') return inlinePlainText(token.value);
  return token.value;
}

/** The visible characters of an inline string, without markdown syntax. */
function inlinePlainText(text: string): string {
  return parseInline(text).map(tokenDisplayText).join('');
}

function buildRevealPlan(blocks: Block[]): RevealPlan {
  const delays: number[] = [];
  const plans: BlockRevealPlan[] = [];
  let cursor = 0;

  for (const block of blocks) {
    const start = cursor;

    if (block.kind === 'paragraph' || block.kind === 'heading' || block.kind === 'quote') {
      const plain = inlinePlainText(block.text);
      if (plain.length === 0) {
        delays.push(REVEAL_CHAR_MS);
        plans.push({ start, cost: 1 });
        cursor += 1;
        continue;
      }
      const base = block.kind === 'heading' ? REVEAL_HEADING_MS : REVEAL_CHAR_MS;
      pushRevealText(delays, plain, base);
      delays[delays.length - 1] = (delays[delays.length - 1] ?? 0) + REVEAL_BLOCK_PAUSE_MS;
      plans.push({ start, cost: plain.length });
      cursor += plain.length;
      continue;
    }

    if (block.kind === 'list') {
      const delayStart = delays.length;
      const itemCosts: number[] = [];
      for (const item of block.items) {
        const plain = inlinePlainText(item.text);
        if (plain.length === 0) {
          delays.push(REVEAL_CHAR_MS);
          itemCosts.push(1);
          continue;
        }
        pushRevealText(delays, plain, REVEAL_CHAR_MS);
        delays[delays.length - 1] = (delays[delays.length - 1] ?? 0) + REVEAL_ITEM_PAUSE_MS;
        itemCosts.push(plain.length);
      }
      if (delays.length > delayStart) {
        delays[delays.length - 1] = (delays[delays.length - 1] ?? 0) + REVEAL_BLOCK_PAUSE_MS;
      }
      const cost = itemCosts.reduce((sum, value) => sum + value, 0);
      plans.push({ start, cost, itemCosts });
      cursor += cost;
      continue;
    }

    if (block.kind === 'math') {
      const plain = latexToUnicode(block.text);
      if (plain.length === 0) {
        delays.push(REVEAL_CHAR_MS);
        plans.push({ start, cost: 1 });
        cursor += 1;
        continue;
      }
      pushRevealText(delays, plain, REVEAL_CHAR_MS + 4);
      delays[delays.length - 1] = (delays[delays.length - 1] ?? 0) + REVEAL_BLOCK_PAUSE_MS;
      plans.push({ start, cost: plain.length });
      cursor += plain.length;
      continue;
    }

    const cost = block.kind === 'hr' ? 4 : REVEAL_RICH_UNITS;
    for (let unit = 0; unit < cost; unit += 1) {
      delays.push(REVEAL_CHAR_MS);
    }
    plans.push({ start, cost });
    cursor += cost;
  }

  const rawTotal = delays.reduce((sum, delay) => sum + delay, 0);
  const scale = rawTotal > REVEAL_MAX_MS ? REVEAL_MAX_MS / rawTotal : 1;
  let elapsed = 0;
  const stepTimes = delays.map((delay) => {
    elapsed += delay * scale;
    return elapsed;
  });

  return { blocks: plans, total: cursor, stepTimes };
}

function RevealCaret({ style }: { style: StyleProp<TextStyle> }) {
  const opacity = useSharedValue(1);

  useEffect(() => {
    opacity.value = withRepeat(
      withTiming(0.25, { duration: 520, easing: Easing.inOut(Easing.quad) }),
      -1,
      true,
    );
    return () => {
      cancelAnimation(opacity);
      opacity.value = 1;
    };
  }, [opacity]);

  const animatedStyle = useAnimatedStyle(() => ({ opacity: opacity.value }));
  return <Animated.Text style={[style, animatedStyle]}>▍</Animated.Text>;
}

type InlineStyles = ReturnType<typeof stylesFactory>;

function renderInlineTokens(
  tokens: InlineToken[],
  budget: number | undefined,
  styles: InlineStyles,
): ReactNode[] {
  const nodes: ReactNode[] = [];
  let remaining = budget;

  for (let index = 0; index < tokens.length; index += 1) {
    if (remaining !== undefined && remaining <= 0) break;
    const token = tokens[index];

    if (token.type === 'styled') {
      const innerPlain = inlinePlainText(token.value);
      const innerBudget =
        remaining === undefined ? undefined : Math.min(remaining, innerPlain.length);
      if (remaining !== undefined) remaining -= innerBudget ?? 0;
      if (innerBudget === 0) continue;
      const style = {
        ...(token.fontFamily ? { fontFamily: token.fontFamily } : null),
        ...(token.color ? { color: token.color } : null),
      };
      nodes.push(
        <Text key={index} style={style}>
          {renderInlineTokens(parseInline(token.value), innerBudget, styles)}
        </Text>,
      );
      continue;
    }

    const full = token.type === 'math' ? latexToUnicode(token.value) : token.value;
    let value = full;
    if (remaining !== undefined) {
      value = full.slice(0, remaining);
      remaining -= value.length;
    }
    if (!value) continue;

    switch (token.type) {
      case 'bold':
        nodes.push(
          <Text key={index} style={styles.bold}>
            {value}
          </Text>,
        );
        break;
      case 'boldItalic':
        nodes.push(
          <Text key={index} style={styles.boldItalic}>
            {value}
          </Text>,
        );
        break;
      case 'italic':
        nodes.push(
          <Text key={index} style={styles.italic}>
            {value}
          </Text>,
        );
        break;
      case 'strike':
        nodes.push(
          <Text key={index} style={styles.strike}>
            {value}
          </Text>,
        );
        break;
      case 'code':
        nodes.push(
          <Text key={index} style={styles.inlineCode}>
            {value}
          </Text>,
        );
        break;
      case 'highlight':
        nodes.push(
          <Text key={index} style={styles.highlight}>
            {value}
          </Text>,
        );
        break;
      case 'math':
        nodes.push(
          <Text key={index} style={styles.mathInline}>
            {value}
          </Text>,
        );
        break;
      case 'link':
        nodes.push(
          <Text
            key={index}
            style={styles.link}
            onPress={() => {
              if (!token.url) return;
              void Linking.openURL(token.url).catch(() => {
                // A malformed or unsupported URL should not crash the log.
              });
            }}
            accessibilityRole="link"
            accessibilityLabel={token.url ?? token.value}>
            {value}
          </Text>,
        );
        break;
      default:
        nodes.push(<Text key={index}>{value}</Text>);
        break;
    }
  }

  return nodes;
}

const Inline = memo(function Inline({
  text,
  budget,
  caret = false,
}: {
  text: string;
  /** When set, render only the first `budget` visible characters. */
  budget?: number;
  caret?: boolean;
}) {
  const styles = useThemedStyles(stylesFactory);
  const tokens = useMemo(() => parseInline(text), [text]);
  return (
    <>
      {renderInlineTokens(tokens, budget, styles)}
      {caret ? <RevealCaret style={styles.caret} /> : null}
    </>
  );
});

/** Minimum width a table column gets before the table starts scrolling. */
const TABLE_COLUMN_MIN_WIDTH = 80;
/** Longest a single column grows before its text wraps instead. */
const TABLE_COLUMN_MAX_WIDTH = 260;
/** Rough average glyph width at the table's 13px font size. */
const TABLE_CHAR_WIDTH = 7;

/**
 * Wide tables scroll sideways inside their own frame. Squeezing every column
 * into the chat width made cells wrap into tall towers, so each column asks
 * for enough width for its content and the table scrolls when that overflows.
 */
function MarkdownTable({ header, rows }: { header: string[]; rows: string[][] }) {
  const styles = useThemedStyles(stylesFactory);
  const [viewportWidth, setViewportWidth] = useState(0);

  // Size each column from its longest cell, then share any leftover width
  // proportionally so tables that already fit still fill the row evenly.
  const columnWidths = useMemo(() => {
    const lengths = header.map((cell, cellIndex) =>
      Math.max(
        4,
        Math.min(
          36,
          Math.max(
            cell.length,
            ...rows.map((row) => (row[cellIndex] ?? '').length),
          ),
        ),
      ),
    );
    const desired = lengths.map((length) =>
      Math.min(
        TABLE_COLUMN_MAX_WIDTH,
        Math.max(TABLE_COLUMN_MIN_WIDTH, length * TABLE_CHAR_WIDTH + 20),
      ),
    );
    const desiredTotal = desired.reduce((sum, width) => sum + width, 0);
    const slack = Math.max(0, viewportWidth - desiredTotal);
    const totalLength = lengths.reduce((sum, length) => sum + length, 0) || 1;
    return desired.map(
      (columnWidth, cellIndex) => columnWidth + (lengths[cellIndex] / totalLength) * slack,
    );
  }, [header, rows, viewportWidth]);

  const contentWidth = columnWidths.reduce((sum, width) => sum + width, 0);
  const canScroll = viewportWidth > 0 && contentWidth > viewportWidth + 1;

  return (
    <ScrollView
      horizontal
      nestedScrollEnabled
      scrollEnabled={canScroll}
      showsHorizontalScrollIndicator={canScroll}
      style={styles.tableScroll}
      onLayout={(event) => {
        const next = event.nativeEvent.layout.width;
        if (next > 0 && Math.abs(next - viewportWidth) > 1) setViewportWidth(next);
      }}>
      <View style={[styles.table, { width: contentWidth }]}>
        <View style={[styles.tableRow, styles.tableHeaderRow]}>
          {header.map((cell, cellIndex) => (
            <Text
              key={cellIndex}
              selectable
              style={[
                styles.tableCell,
                styles.tableHeaderCell,
                { width: columnWidths[cellIndex] },
              ]}>
              <Inline text={cell} />
            </Text>
          ))}
        </View>
        {rows.map((row, rowIndex) => (
          <View
            key={rowIndex}
            style={[styles.tableRow, rowIndex % 2 === 1 && styles.tableRowAlt]}>
            {header.map((_, cellIndex) => (
              <Text
                key={cellIndex}
                selectable
                style={[styles.tableCell, { width: columnWidths[cellIndex] }]}>
                <Inline text={row[cellIndex] ?? ''} />
              </Text>
            ))}
          </View>
        ))}
      </View>
    </ScrollView>
  );
}

function MarkdownTextImpl({
  text,
  reveal = false,
  onRevealDone,
}: {
  text: string;
  /** Reveal a fresh assistant reply progressively, letter by letter. */
  reveal?: boolean;
  /** Called once when the reveal finishes. */
  onRevealDone?: () => void;
}) {
  const styles = useThemedStyles(stylesFactory);
  const reduceMotion = useReducedMotion();
  const blocks = useMemo(() => parseBlocks(text), [text]);
  const plan = useMemo(() => buildRevealPlan(blocks), [blocks]);
  const animate = reveal && !reduceMotion && plan.total > 0;
  const [visibleChars, setVisibleChars] = useState(0);
  const onRevealDoneRef = useRef(onRevealDone);
  const finishedRef = useRef(false);

  useEffect(() => {
    onRevealDoneRef.current = onRevealDone;
  }, [onRevealDone]);

  useEffect(() => {
    if (!animate) return;
    finishedRef.current = false;
    let shown = 0;
    const startedAt = Date.now();
    const timer = setInterval(() => {
      const elapsed = Date.now() - startedAt;
      let next = shown;
      while (next < plan.total && plan.stepTimes[next] <= elapsed) {
        next += 1;
      }
      if (next >= plan.total) {
        clearInterval(timer);
        setVisibleChars(plan.total);
        if (!finishedRef.current) {
          finishedRef.current = true;
          onRevealDoneRef.current?.();
        }
        return;
      }
      if (next !== shown) {
        shown = next;
        setVisibleChars(next);
      }
    }, REVEAL_TICK_MS);
    return () => clearInterval(timer);
  }, [animate, plan]);

  // With no animation (history, reduced motion, finished reveal) everything is
  // visible at once; `shown` mirrors the character budget otherwise.
  const shown = animate ? visibleChars : plan.total;
  const entering =
    reveal && !reduceMotion
      ? FadeInDown.duration(340).easing(Easing.out(Easing.cubic))
      : undefined;
  // A short lead sentence set slightly larger gives longer answers an
  // editorial shape instead of one flat column of 16px text.
  const leadFirst = blocks.length >= 3 && blocks[0]?.kind === 'paragraph';

  const rendered: ReactNode[] = [];
  for (let index = 0; index < blocks.length; index += 1) {
    const block = blocks[index];
    const blockPlan = plan.blocks[index];
    if (!block || !blockPlan || shown <= blockPlan.start) break;

    const local = Math.min(blockPlan.cost, shown - blockPlan.start);
    const partial = local < blockPlan.cost;
    const budget = partial ? local : undefined;

    switch (block.kind) {
      case 'heading': {
        const sizeStyle =
          block.level <= 1 ? styles.h1 : block.level === 2 ? styles.h2 : styles.h3;
        rendered.push(
          <Text
            key={index}
            selectable
            accessibilityRole="header"
            style={[styles.heading, sizeStyle]}>
            <Inline text={block.text} budget={budget} caret={partial} />
          </Text>,
        );
        break;
      }
      case 'list': {
        const itemCosts = blockPlan.itemCosts ?? [];
        let remaining = local;
        const items: ReactNode[] = [];
        for (let itemIndex = 0; itemIndex < block.items.length; itemIndex += 1) {
          if (remaining <= 0) break;
          const item = block.items[itemIndex];
          if (!item) continue;
          const itemCost = itemCosts[itemIndex] ?? 1;
          const itemBudget = Math.min(itemCost, remaining);
          remaining -= itemBudget;
          const itemPartial = itemBudget < itemCost;
          items.push(
            <View
              key={itemIndex}
              style={[styles.listItem, { paddingLeft: item.indent * 16 }]}>
              <Text style={styles.listMarker}>{item.marker}</Text>
              <Text selectable style={styles.listText}>
                <Inline
                  text={item.text}
                  budget={itemPartial ? itemBudget : undefined}
                  caret={itemPartial}
                />
              </Text>
            </View>,
          );
        }
        rendered.push(
          <View key={index} style={styles.list}>
            {items}
          </View>,
        );
        break;
      }
      case 'table':
        rendered.push(
          <Animated.View key={index} entering={entering}>
            <MarkdownTable header={block.header} rows={block.rows} />
          </Animated.View>,
        );
        break;
      case 'code': {
        const codeFallback = (
          <View style={styles.codeBlock}>
            <Text selectable style={styles.codeText}>
              {block.text}
            </Text>
          </View>
        );
        let content: ReactNode;
        if (isMindMapLanguage(block.lang)) {
          content = <MindMapBlock source={block.text} fallback={codeFallback} />;
        } else if (isChartLanguage(block.lang)) {
          // A mind map wrapped in a ```chart fence fails the chart parse,
          // so fall back to the mind-map renderer before raw code.
          content = (
            <ChartBlock
              source={block.text}
              fallback={<MindMapBlock source={block.text} fallback={codeFallback} />}
            />
          );
        } else {
          content = <CodeBlock text={block.text} lang={block.lang} />;
        }
        rendered.push(
          <Animated.View key={index} entering={entering}>
            {content}
          </Animated.View>,
        );
        break;
      }
      case 'quote':
        rendered.push(
          <View key={index} style={styles.quote}>
            <Text selectable style={styles.quoteText}>
              <Inline text={block.text} budget={budget} caret={partial} />
            </Text>
          </View>,
        );
        break;
      case 'math': {
        const fullMath = latexToUnicode(block.text);
        rendered.push(
          <View key={index} style={styles.mathBlock}>
            <Text selectable style={styles.mathBlockText}>
              {partial ? fullMath.slice(0, local) : fullMath}
              {partial ? <RevealCaret style={styles.caret} /> : null}
            </Text>
          </View>,
        );
        break;
      }
      case 'hr':
        rendered.push(
          <Animated.View key={index} entering={entering}>
            <View style={styles.hr} />
          </Animated.View>,
        );
        break;
      case 'paragraph':
        rendered.push(
          <Text
            key={index}
            selectable
            style={[styles.paragraph, leadFirst && index === 0 && styles.paragraphLead]}>
            <Inline text={block.text} budget={budget} caret={partial} />
          </Text>,
        );
        break;
    }
  }

  return <View style={styles.root}>{rendered}</View>;
}

const CODE_TOKEN_RE =
  /(\/\/[^\n]*|#(?![0-9a-fA-F]{3,8}\b)[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\b(?:const|let|var|function|return|if|else|for|while|import|from|export|class|def|async|await|true|false|null|undefined|None|True|False|type|interface|new|try|catch|throw|in|of|not|and|or)\b|\b\d+(?:\.\d+)?\b)/g;

/** Code fence with a language label, Copy button, and lightweight highlighting. */
function CodeBlock({ text, lang }: { text: string; lang?: string | null }) {
  const styles = useThemedStyles(stylesFactory);
  const [copied, setCopied] = useState(false);
  const resetRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (resetRef.current) clearTimeout(resetRef.current);
    },
    [],
  );
  const copy = () => {
    void Clipboard.setStringAsync(text)
      .then(() => {
        setCopied(true);
        if (resetRef.current) clearTimeout(resetRef.current);
        resetRef.current = setTimeout(() => setCopied(false), 1600);
      })
      .catch(() => undefined);
  };

  const spans: ReactNode[] = [];
  let last = 0;
  let match: RegExpExecArray | null;
  const tokenRe = new RegExp(CODE_TOKEN_RE.source, CODE_TOKEN_RE.flags);
  while ((match = tokenRe.exec(text)) !== null) {
    if (match.index > last) spans.push(text.slice(last, match.index));
    const token = match[0];
    const tokenStyle = token.startsWith('//') || token.startsWith('#') || token.startsWith('/*')
      ? styles.codeComment
      : token.startsWith('"') || token.startsWith("'") || token.startsWith('`')
        ? styles.codeString
        : /^\d/.test(token)
          ? styles.codeNumber
          : styles.codeKeyword;
    spans.push(
      <Text key={`${match.index}-${token.length}`} style={tokenStyle}>
        {token}
      </Text>,
    );
    last = match.index + token.length;
  }
  if (last < text.length) spans.push(text.slice(last));

  return (
    <View style={styles.codeBlock}>
      <View style={styles.codeHeader}>
        <Text style={styles.codeLang}>{(lang || 'code').toUpperCase()}</Text>
        <Pressable
          onPress={copy}
          hitSlop={8}
          style={styles.codeCopyBtn}
          accessibilityRole="button"
          accessibilityLabel={copied ? 'Code copied' : 'Copy code'}>
          <Text style={[styles.codeCopyText, copied && styles.codeCopyTextDone]}>
            {copied ? 'Copied' : 'Copy'}
          </Text>
        </Pressable>
      </View>
      <Text selectable style={styles.codeText}>
        {spans}
      </Text>
    </View>
  );
}

/**
 * Memoized because chat re-renders on every keystroke in the composer and on
 * every streaming chunk. Without this, each already-answered message re-parses
 * its Markdown and rebuilds its whole block tree.
 */
export const MarkdownText = memo(MarkdownTextImpl);

const stylesFactory = (c: ThemeColors) => StyleSheet.create({
  root: {
    gap: spacing.md,
  },
  paragraph: {
    ...type.bodyLg,
    color: c.text,
  },
  /** First paragraph of a multi-block reply, set like a magazine deck. */
  paragraphLead: {
    ...type.bodyLg,
    fontFamily: fonts.bodyMedium,
    fontSize: 17,
    lineHeight: 26,
  },
  heading: {
    color: c.text,
  },
  h1: {
    ...type.display,
    letterSpacing: 0.2,
  },
  h2: {
    ...type.title,
    color: c.accent,
  },
  /** Section label: tiny, bold, spaced — a completely different texture. */
  h3: {
    ...type.overline,
    lineHeight: 18,
    color: c.textSecondary,
  },
  bold: {
    fontFamily: fonts.bodySemiBold,
  },
  boldItalic: {
    fontFamily: fonts.bodyItalic,
  },
  italic: {
    fontFamily: fonts.bodyItalic,
  },
  strike: {
    textDecorationLine: 'line-through',
  },
  highlight: {
    fontFamily: fonts.bodyMedium,
    color: c.accent,
    backgroundColor: c.accentSoft,
  },
  inlineCode: {
    ...type.code,
    fontSize: 14,
    color: c.accent,
    backgroundColor: c.accentSoft,
    borderRadius: radius.xs,
  },
  link: {
    color: c.accent,
    textDecorationLine: 'underline',
  },
  caret: {
    color: c.accent,
    fontFamily: fonts.bodyMedium,
  },
  /** Inline formula: italic reads as math without pulling in a math font. */
  mathInline: {
    fontFamily: fonts.bodyItalic,
    color: c.text,
  },
  /** Display formula: centred on its own tinted row, like the code block. */
  mathBlock: {
    alignItems: 'center',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    backgroundColor: c.glassWeak,
    borderRadius: radius.sm,
  },
  mathBlockText: {
    fontFamily: fonts.body,
    fontSize: 17,
    lineHeight: 26,
    color: c.text,
    textAlign: 'center',
  },
  list: {
    gap: spacing.xs2,
  },
  listItem: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  listMarker: {
    ...type.bodyLg,
    minWidth: 22,
    fontFamily: fonts.bodySemiBold,
    color: c.accent,
  },
  listText: {
    ...type.bodyLg,
    flex: 1,
    color: c.text,
  },
  tableScroll: {
    width: '100%',
  },
  table: {
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.hairlineSoft,
    borderRadius: radius.sm,
    overflow: 'hidden',
  },
  tableRow: {
    flexDirection: 'row',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: c.hairlineSoft,
  },
  tableHeaderRow: {
    borderTopWidth: 0,
    backgroundColor: c.glass,
  },
  tableRowAlt: {
    backgroundColor: c.glassWeak,
  },
  tableCell: {
    ...type.metadata,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs2,
    color: c.text,
  },
  tableHeaderCell: {
    fontFamily: fonts.bodySemiBold,
    color: c.textSecondary,
  },
  codeBlock: {
    backgroundColor: c.surface3,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.hairline,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  codeHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: spacing.xs2,
    gap: spacing.sm,
  },
  codeLang: {
    ...type.overline,
    color: c.textSecondary,
    textTransform: 'uppercase',
  },
  codeCopyBtn: {
    paddingHorizontal: spacing.sm,
    paddingVertical: 3,
    borderRadius: radius.pill,
    backgroundColor: c.glassWeak,
    borderWidth: 1,
    borderColor: c.hairline,
  },
  codeCopyText: { ...type.caption, color: c.textSecondary },
  codeCopyTextDone: { color: c.accent },
  codeText: {
    ...type.code,
    color: c.text,
  },
  codeKeyword: { color: c.accent },
  codeString: { color: c.text },
  codeNumber: { color: c.accent },
  codeComment: { color: c.textSecondary, fontStyle: 'italic' },
  quote: {
    borderLeftWidth: 2,
    borderLeftColor: c.accentBorder,
    backgroundColor: c.glassWeak,
    paddingLeft: spacing.md,
    paddingRight: spacing.sm,
    paddingVertical: spacing.xs2,
    borderTopRightRadius: radius.sm,
    borderBottomRightRadius: radius.sm,
  },
  quoteText: {
    fontFamily: fonts.bodyItalic,
    fontSize: 17,
    lineHeight: 26,
    color: c.textSecondary,
  },
  hr: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: c.hairlineSoft,
  },
});
