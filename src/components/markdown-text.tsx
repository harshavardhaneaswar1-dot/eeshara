/**
 * Lightweight Markdown renderer for chat replies.
 *
 * AI models constantly emit headings, bold text, bullet/numbered lists,
 * pipe tables, code fences and horizontal rules. Rendering that raw makes
 * the chat look broken, so this component turns the common subset into
 * native text views — no WebView, no external markdown dependency.
 *
 * Supported: # headings, **bold**, *italic*, `code`, ~~strike~~, links,
 * - / * / 1. lists (with indentation), | tables |, ``` fences ```, > quotes
 * and --- dividers. Anything unknown falls back to plain text.
 */
import { useMemo } from 'react';
import { Linking, Platform, StyleSheet, Text, View } from 'react-native';

import { colors, fonts, radius } from '@/constants/tokens';

const MONO_FONT =
  Platform.select({ ios: 'Menlo', android: 'monospace', default: 'monospace' }) ?? 'monospace';

type InlineToken = {
  type: 'text' | 'bold' | 'italic' | 'boldItalic' | 'code' | 'strike' | 'link';
  value: string;
  /** Present on links; keeps the label separate from the destination. */
  url?: string;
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
  | { kind: 'code'; text: string }
  | { kind: 'quote'; text: string }
  | { kind: 'hr' };

const INLINE_RE =
  /(\*\*\*[^*]+\*\*\*|\*\*[^*]+\*\*|~~[^~]+~~|`[^`]+`|\*[^*\n]+\*|<https?:\/\/[^>\s]+>|\[[^\]]+\]\([^)]+\))/g;

const LIST_RE = /^(\s*)([-*+•]|\d{1,3}[.)])\s+(.*)$/;
const HEADING_RE = /^(#{1,6})\s+(.*)$/;
const HR_RE = /^\s*(-{3,}|\*{3,}|_{3,})\s*$/;
const FENCE_RE = /^\s*```/;
const TABLE_SEP_RE = /^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?$/;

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
    if (raw.startsWith('***') && raw.endsWith('***')) {
      tokens.push({ type: 'boldItalic', value: raw.slice(3, -3) });
    } else if (raw.startsWith('**')) {
      tokens.push({ type: 'bold', value: raw.slice(2, -2) });
    } else if (raw.startsWith('~~')) {
      tokens.push({ type: 'strike', value: raw.slice(2, -2) });
    } else if (raw.startsWith('`')) {
      tokens.push({ type: 'code', value: raw.slice(1, -1) });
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
      i += 1;
      const code: string[] = [];
      while (i < lines.length && !FENCE_RE.test(lines[i])) {
        code.push(lines[i]);
        i += 1;
      }
      i += 1; // closing fence (or end of text)
      blocks.push({ kind: 'code', text: code.join('\n') });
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

export function MarkdownText({ text }: { text: string }) {
  const blocks = useMemo(() => parseBlocks(text), [text]);

  return (
    <View style={styles.root}>
      {blocks.map((block, index) => {
        switch (block.kind) {
          case 'heading': {
            const sizeStyle =
              block.level <= 1 ? styles.h1 : block.level === 2 ? styles.h2 : styles.h3;
            return (
              <Text key={index} selectable style={[styles.heading, sizeStyle]}>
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
          case 'table': {
            // Size columns by their longest content instead of equal widths —
            // otherwise a "#" column eats as much space as "Notes".
            const weights = block.header.map((cell, cellIndex) =>
              Math.max(
                4,
                Math.min(
                  48,
                  Math.max(
                    cell.length,
                    ...block.rows.map((row) => (row[cellIndex] ?? '').length),
                  ),
                ),
              ),
            );
            return (
              <View key={index} style={styles.table}>
                <View style={[styles.tableRow, styles.tableHeaderRow]}>
                  {block.header.map((cell, cellIndex) => (
                    <Text
                      key={cellIndex}
                      selectable
                      style={[styles.tableCell, styles.tableHeaderCell, { flex: weights[cellIndex] }]}>
                      <Inline text={cell} />
                    </Text>
                  ))}
                </View>
                {block.rows.map((row, rowIndex) => (
                  <View
                    key={rowIndex}
                    style={[styles.tableRow, rowIndex % 2 === 1 && styles.tableRowAlt]}>
                    {block.header.map((_, cellIndex) => (
                      <Text
                        key={cellIndex}
                        selectable
                        style={[styles.tableCell, { flex: weights[cellIndex] }]}>
                        <Inline text={row[cellIndex] ?? ''} />
                      </Text>
                    ))}
                  </View>
                ))}
              </View>
            );
          }
          case 'code':
            return (
              <View key={index} style={styles.codeBlock}>
                <Text selectable style={styles.codeText}>
                  {block.text}
                </Text>
              </View>
            );
          case 'quote':
            return (
              <View key={index} style={styles.quote}>
                <Text selectable style={styles.quoteText}>
                  <Inline text={block.text} />
                </Text>
              </View>
            );
          case 'hr':
            return <View key={index} style={styles.hr} />;
          case 'paragraph':
            return (
              <Text key={index} selectable style={styles.paragraph}>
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

const styles = StyleSheet.create({
  root: {
    gap: 10,
  },
  paragraph: {
    fontFamily: fonts.body,
    fontSize: 16,
    lineHeight: 26,
    color: colors.text,
  },
  heading: {
    color: colors.text,
    fontFamily: fonts.bodySemiBold,
  },
  h1: {
    fontSize: 20,
    lineHeight: 28,
  },
  h2: {
    fontSize: 18,
    lineHeight: 26,
  },
  h3: {
    fontSize: 16,
    lineHeight: 24,
  },
  bold: {
    fontFamily: fonts.bodySemiBold,
  },
  boldItalic: {
    fontFamily: fonts.bodySemiBold,
    fontStyle: 'italic',
  },
  italic: {
    fontStyle: 'italic',
  },
  strike: {
    textDecorationLine: 'line-through',
  },
  inlineCode: {
    fontFamily: MONO_FONT,
    fontSize: 14,
    color: colors.accent,
  },
  link: {
    color: colors.accent,
    textDecorationLine: 'underline',
  },
  list: {
    gap: 6,
  },
  listItem: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  listMarker: {
    minWidth: 22,
    fontFamily: fonts.bodySemiBold,
    fontSize: 16,
    lineHeight: 26,
    color: colors.textSecondary,
  },
  listText: {
    flex: 1,
    fontFamily: fonts.body,
    fontSize: 16,
    lineHeight: 26,
    color: colors.text,
  },
  table: {
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.hairlineSoft,
    borderRadius: radius.sm,
    overflow: 'hidden',
  },
  tableRow: {
    flexDirection: 'row',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.hairlineSoft,
  },
  tableHeaderRow: {
    borderTopWidth: 0,
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
  },
  tableRowAlt: {
    backgroundColor: 'rgba(255, 255, 255, 0.02)',
  },
  tableCell: {
    paddingHorizontal: 8,
    paddingVertical: 7,
    fontFamily: fonts.body,
    fontSize: 13,
    lineHeight: 19,
    color: colors.text,
  },
  tableHeaderCell: {
    fontFamily: fonts.bodySemiBold,
    color: colors.textSecondary,
  },
  codeBlock: {
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    borderRadius: radius.sm,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  codeText: {
    fontFamily: MONO_FONT,
    fontSize: 13,
    lineHeight: 20,
    color: colors.textSecondary,
  },
  quote: {
    borderLeftWidth: 2,
    borderLeftColor: colors.accentBorder,
    paddingLeft: 12,
  },
  quoteText: {
    fontFamily: fonts.body,
    fontSize: 16,
    lineHeight: 26,
    color: colors.textSecondary,
    fontStyle: 'italic',
  },
  hr: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: colors.hairlineSoft,
  },
});
