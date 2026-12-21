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
import { memo, useMemo, useState } from 'react';
import { Linking, ScrollView, StyleSheet, Text, View } from 'react-native';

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

function Inline({ text }: { text: string }) {
  const styles = useThemedStyles(stylesFactory);
  return (
    <>
      {parseInline(text).map((token, index) => {
        switch (token.type) {
          case 'bold':
            return (
              <Text key={index} style={styles.bold}>
                {token.value}
              </Text>
            );
          case 'boldItalic':
            return (
              <Text key={index} style={styles.boldItalic}>
                {token.value}
              </Text>
            );
          case 'italic':
            return (
              <Text key={index} style={styles.italic}>
                {token.value}
              </Text>
            );
          case 'strike':
            return (
              <Text key={index} style={styles.strike}>
                {token.value}
              </Text>
            );
          case 'code':
            return (
              <Text key={index} style={styles.inlineCode}>
                {token.value}
              </Text>
            );
          case 'highlight':
            return (
              <Text key={index} style={styles.highlight}>
                {token.value}
              </Text>
            );
          case 'styled': {
            // Nested Text inherits the surrounding size/line-height; only the
            // face and colour the model asked for are overridden.
            const style = {
              ...(token.fontFamily ? { fontFamily: token.fontFamily } : null),
              ...(token.color ? { color: token.color } : null),
            };
            return (
              <Text key={index} style={style}>
                <Inline text={token.value} />
              </Text>
            );
          }
          case 'math':
            return (
              <Text key={index} style={styles.mathInline}>
                {latexToUnicode(token.value)}
              </Text>
            );
          case 'link':
            return (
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
                {token.value}
              </Text>
            );
          default:
            return <Text key={index}>{token.value}</Text>;
        }
      })}
    </>
  );
}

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

function MarkdownTextImpl({ text }: { text: string }) {
  const styles = useThemedStyles(stylesFactory);
  const blocks = useMemo(() => parseBlocks(text), [text]);
  // A short lead sentence set slightly larger gives longer answers an
  // editorial shape instead of one flat column of 16px text.
  const leadFirst = blocks.length >= 3 && blocks[0]?.kind === 'paragraph';

  return (
    <View style={styles.root}>
      {blocks.map((block, index) => {
        switch (block.kind) {
          case 'heading': {
            const sizeStyle =
              block.level <= 1 ? styles.h1 : block.level === 2 ? styles.h2 : styles.h3;
            return (
              <Text key={index} selectable accessibilityRole="header" style={[styles.heading, sizeStyle]}>
                <Inline text={block.text} />
              </Text>
            );
          }
          case 'list':
            return (
              <View key={index} style={styles.list}>
                {block.items.map((item, itemIndex) => (
                  <View
                    key={itemIndex}
                    style={[styles.listItem, { paddingLeft: item.indent * 16 }]}>
                    <Text style={styles.listMarker}>{item.marker}</Text>
                    <Text selectable style={styles.listText}>
                      <Inline text={item.text} />
                    </Text>
                  </View>
                ))}
              </View>
            );
          case 'table':
            return <MarkdownTable key={index} header={block.header} rows={block.rows} />;
          case 'code': {
            const codeFallback = (
              <View style={styles.codeBlock}>
                <Text selectable style={styles.codeText}>
                  {block.text}
                </Text>
              </View>
            );
            if (isMindMapLanguage(block.lang)) {
              return <MindMapBlock key={index} source={block.text} fallback={codeFallback} />;
            }
            if (isChartLanguage(block.lang)) {
              // A mind map wrapped in a ```chart fence fails the chart parse,
              // so fall back to the mind-map renderer before raw code.
              return (
                <ChartBlock
                  key={index}
                  source={block.text}
                  fallback={<MindMapBlock source={block.text} fallback={codeFallback} />}
                />
              );
            }
            return (
              <View key={index} style={styles.codeBlock}>
                {block.lang ? <Text style={styles.codeLang}>{block.lang}</Text> : null}
                <Text selectable style={styles.codeText}>
                  {block.text}
                </Text>
              </View>
            );
          }
          case 'quote':
            return (
              <View key={index} style={styles.quote}>
                <Text selectable style={styles.quoteText}>
                  <Inline text={block.text} />
                </Text>
              </View>
            );
          case 'math':
            return (
              <View key={index} style={styles.mathBlock}>
                <Text selectable style={styles.mathBlockText}>
                  {latexToUnicode(block.text)}
                </Text>
              </View>
            );
          case 'hr':
            return <View key={index} style={styles.hr} />;
          case 'paragraph':
            return (
              <Text
                key={index}
                selectable
                style={[styles.paragraph, leadFirst && index === 0 && styles.paragraphLead]}>
                <Inline text={block.text} />
              </Text>
            );
          default:
            return null;
        }
      })}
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
  codeLang: {
    ...type.overline,
    color: c.textSecondary,
    textTransform: 'uppercase',
    marginBottom: spacing.xs2,
  },
  codeText: {
    ...type.code,
    color: c.text,
  },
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
