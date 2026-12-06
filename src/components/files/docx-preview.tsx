import { Image } from 'expo-image';
import type { ReactNode } from 'react';
import {
  FlatList,
  ScrollView,
  StyleSheet,
  Text,
  type TextStyle,
  View,
  useWindowDimensions,
} from 'react-native';

import { fonts, radius, spacing, type } from '@/constants/tokens';
import {
  type DocxBlock,
  type DocxDocument,
  type DocxImageBlock,
  type DocxParagraphBlock,
  type DocxParagraphRole,
  type DocxRun,
  type DocxTableBlock,
} from '@/state/docx';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';

const HEADING_SIZES = [0, 24, 21, 18, 16, 15, 14];
const HEADING_LINE_HEIGHTS = [0, 30, 27, 24, 22, 21, 20];
const HEADING_TOP_MARGINS = [0, 20, 16, 14, 12, 10, 8];
const MAX_IMAGE_HEIGHT = 420;
const TABLE_CELL_WIDTH = 150;
/** Printed-ink color for text sitting on a light shading fill. */
const INK = '#111827';

function headingLevel(role: DocxParagraphRole): number {
  if (!role.startsWith('heading')) return 0;
  const level = Number(role.slice('heading'.length));
  return Number.isFinite(level) ? Math.min(Math.max(level, 1), 6) : 0;
}

function channel(value: number): number {
  return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

function luminance(hex: string): number {
  const value = hex.replace('#', '');
  if (value.length !== 6) return 0.5;
  const red = parseInt(value.slice(0, 2), 16) / 255;
  const green = parseInt(value.slice(2, 4), 16) / 255;
  const blue = parseInt(value.slice(4, 6), 16) / 255;
  if (![red, green, blue].every(Number.isFinite)) return 0.5;
  return 0.2126 * channel(red) + 0.7152 * channel(green) + 0.0722 * channel(blue);
}

/**
 * Word documents commonly hard-code black or white text. Against the active
 * background — the theme's, or a shading fill taken from the document —
 * near-black-on-dark and near-white-on-light fall back to a readable ink
 * while keeping intentional accent colors.
 */
function readableColor(color: string, colors: ThemeColors, bgLuminance?: number): string {
  const normalized = color.replace('#', '').toUpperCase();
  if (!/^[0-9A-F]{6}$/.test(normalized)) return colors.text;

  const textLuminance = luminance(normalized);
  const background = bgLuminance ?? luminance(colors.bg);
  if (background < 0.4 && textLuminance < 0.35) return colors.text;
  if (background >= 0.4 && textLuminance > 0.7) return INK;
  return `#${normalized}`;
}

/** Ink for plain text sitting on a shading fill, matched to the fill itself. */
function inkOnFill(fill: string, colors: ThemeColors): string {
  return luminance(fill) >= 0.4 ? INK : colors.text;
}

/**
 * Native renderer for a parsed `.docx`. Blocks are virtualised because real
 * documents (class notes, syllabi) commonly run to hundreds of paragraphs.
 */
/** RN 0.88 style types are readonly; these builders mutate a local, then hand it over as `TextStyle`. */
type WritableTextStyle = { -readonly [K in keyof TextStyle]: TextStyle[K] };

export function DocxPreview({
  doc,
  highlight,
  highlightBlocks,
  currentMatch,
  matchOffsets,
}: {
  doc: DocxDocument;
  highlight?: string;
  highlightBlocks?: Set<number>;
  currentMatch?: number;
  matchOffsets?: Map<number, number> | null;
}) {
  const colors = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const { fontScale, width } = useWindowDimensions();

  const scale = Math.min(Math.max(fontScale, 1), 1.6);
  const bodySize = 15 * scale;
  const bodyLineHeight = 24 * scale;
  const contentWidth = Math.max(200, width - spacing.lg * 2);

  const runStyle = (run: DocxRun, allowSize: boolean, bgLuminance?: number): TextStyle => {
    const style: WritableTextStyle = {};

    if (run.bold) style.fontFamily = fonts.bodyBold;
    else if (run.italic) style.fontFamily = fonts.bodyItalic;
    if (run.code && !run.bold && !run.italic) style.fontFamily = fonts.mono;

    const decorations: string[] = [];
    if (run.underline) decorations.push('underline');
    if (run.strike) decorations.push('line-through');
    if (run.link) decorations.push('underline');
    if (decorations.length > 0) {
      style.textDecorationLine = decorations.join(' ') as TextStyle['textDecorationLine'];
    }

    if (run.link) style.color = colors.accent;
    else if (run.color) style.color = readableColor(run.color, colors, bgLuminance);

    if (run.highlight) style.backgroundColor = run.highlight;

    if (allowSize && run.size) {
      const factor = Math.min(Math.max(run.size / 11, 0.8), 1.6);
      if (Math.abs(factor - 1) > 0.04) {
        style.fontSize = bodySize * factor;
        style.lineHeight = bodyLineHeight * factor;
      }
    }

    return style;
  };

  const highlightText = (text: string, keyPrefix: string, baseMatchIndex = 0): ReactNode => {
    const needle = highlight?.trim();
    if (!needle || !text) return text;
    const source = text.toLowerCase();
    const query = needle.toLowerCase();
    const parts: ReactNode[] = [];
    let cursor = 0;
    let at = source.indexOf(query);
    let index = 0;
    while (at !== -1) {
      if (at > cursor) parts.push(text.slice(cursor, at));
      const globalIndex = baseMatchIndex + index;
      parts.push(
        <Text
          key={`${keyPrefix}-${index}`}
          style={globalIndex === currentMatch ? styles.searchHitCurrent : styles.searchHit}>
          {text.slice(at, at + query.length)}
        </Text>,
      );
      cursor = at + query.length;
      index += 1;
      at = source.indexOf(query, cursor);
    }
    if (parts.length === 0) return text;
    if (cursor < text.length) parts.push(text.slice(cursor));
    return parts;
  };

  const renderRuns = (
    block: DocxParagraphBlock,
    allowSize: boolean,
    shouldHighlight: boolean,
    baseMatchIndex: number,
  ) => {
    let matchIdx = baseMatchIndex;
    return block.runs.map((run, index) => {
      const content = shouldHighlight
        ? highlightText(run.text, `run-${index}`, matchIdx)
        : run.text;
      if (shouldHighlight && highlight) {
        const needle = highlight.trim().toLowerCase();
        const src = run.text.toLowerCase();
        let at = src.indexOf(needle);
        while (at !== -1) {
          matchIdx += 1;
          at = src.indexOf(needle, at + needle.length);
        }
      }
      return (
        <Text
          key={index}
          allowFontScaling={false}
          style={runStyle(run, allowSize, block.fill ? luminance(block.fill) : undefined)}>
          {content}
        </Text>
      );
    });
  };

  const renderParagraph = (block: DocxParagraphBlock, shouldHighlight: boolean, baseMatchIndex: number) => {
    const level = headingLevel(block.role);
    const hasText = block.runs.some((run) => run.text.length > 0);

    if (!hasText && !block.marker) {
      return <View style={{ height: 10 * scale }} />;
    }

    const marginTop = block.spaceBefore ?? (level ? HEADING_TOP_MARGINS[level] * scale : 0);
    const marginBottom =
      block.spaceAfter ?? (level ? 8 * scale : block.marker ? 6 * scale : 10 * scale);

    const textStyle: WritableTextStyle = level
      ? {
          fontFamily: fonts.bodyBold,
          color: colors.text,
          fontSize: HEADING_SIZES[level] * scale,
          lineHeight: HEADING_LINE_HEIGHTS[level] * scale,
          textAlign: block.align ?? 'left',
        }
      : {
          ...type.body,
          color: colors.text,
          fontSize: bodySize,
          lineHeight: bodyLineHeight,
          textAlign: block.align ?? 'left',
        };

    if (block.role === 'quote') {
      textStyle.fontFamily = fonts.bodyItalic;
      textStyle.color = colors.textSecondary;
    }

    // A shaded paragraph reads as a filled callout box in Word; reproduce the
    // fill and keep its text readable against the document's own color.
    if (block.fill) {
      textStyle.color = inkOnFill(block.fill, colors);
    }

    if (!level && !block.marker && block.indent) {
      textStyle.marginLeft = block.indent * scale;
    }

    if (block.marker) {
      return (
        <View
          style={[
            styles.listRow,
            {
              marginTop,
              marginBottom,
              paddingLeft: Math.min((block.level ?? 0) * 18, 72) * scale,
            },
          ]}>
          <Text
            allowFontScaling={false}
            style={[
              styles.listMarker,
              {
                width: 22 * scale,
                fontSize: bodySize,
                lineHeight: bodyLineHeight,
              },
            ]}>
            {block.marker}
          </Text>
          <Text selectable allowFontScaling={false} style={[textStyle, styles.listText]}>
            {renderRuns(block, true, shouldHighlight, baseMatchIndex)}
          </Text>
        </View>
      );
    }

    const body = hasText ? (
      <Text selectable allowFontScaling={false} style={textStyle}>
        {renderRuns(block, level === 0, shouldHighlight, baseMatchIndex)}
      </Text>
    ) : null;

    const fillBox = block.fill
      ? {
          backgroundColor: `#${block.fill}`,
          borderRadius: radius.sm,
          paddingHorizontal: spacing.md,
          paddingVertical: spacing.sm,
        }
      : null;

    return (
      <View style={{ marginTop, marginBottom }}>
        {block.role === 'quote' ? (
          <View style={styles.quote}>{body}</View>
        ) : fillBox ? (
          <View style={fillBox}>{body}</View>
        ) : (
          body
        )}
      </View>
    );
  };

  const renderTable = (block: DocxTableBlock, shouldHighlight: boolean, baseMatchIndex: number) => {
    const columns = Math.max(1, ...block.rows.map((row) => row.length));
    // A one-column table is a callout box in Word - full content width, not
    // the narrow generic cell that wraps every two words.
    const cellWidth = (columns === 1 ? contentWidth : TABLE_CELL_WIDTH) * scale;
    let cellMatchIdx = baseMatchIndex;

    return (
      <View style={styles.tableSection}>
        <ScrollView horizontal showsHorizontalScrollIndicator nestedScrollEnabled>
          <View style={[styles.table, { width: columns * cellWidth }]}>
            {block.rows.map((row, rowIndex) => {
              const isHeader = block.header && rowIndex === 0;
              return (
                <View
                  key={rowIndex}
                  style={[styles.tableRow, rowIndex % 2 === 1 && styles.tableRowAlt]}>
                  {Array.from({ length: columns }, (_, columnIndex) => {
                    const cell = row[columnIndex];
                    const fill = cell?.fill;
                    const cellText = cell?.text ?? '';
                    const thisMatchIdx = cellMatchIdx;
                    if (shouldHighlight && highlight) {
                      const needle = highlight.trim().toLowerCase();
                      const src = cellText.toLowerCase();
                      let at = src.indexOf(needle);
                      while (at !== -1) {
                        cellMatchIdx += 1;
                        at = src.indexOf(needle, at + needle.length);
                      }
                    }
                    return (
                      <View
                        key={columnIndex}
                        style={[
                          styles.tableCell,
                          { width: cellWidth },
                          isHeader && styles.tableHeaderCell,
                          fill ? { backgroundColor: `#${fill}` } : null,
                        ]}>
                        <Text
                          selectable
                          allowFontScaling={false}
                          style={[
                            styles.tableCellText,
                            { fontSize: 12 * scale, lineHeight: 17 * scale },
                            isHeader && styles.tableHeaderText,
                            fill ? { color: inkOnFill(fill, colors) } : null,
                          ]}>
                          {shouldHighlight
                            ? highlightText(
                                cellText,
                                `cell-${rowIndex}-${columnIndex}`,
                                thisMatchIdx,
                              )
                            : cellText}
                        </Text>
                      </View>
                    );
                  })}
                </View>
              );
            })}
          </View>
        </ScrollView>
      </View>
    );
  };

  const renderImage = (block: DocxImageBlock) => {
    const naturalWidth = block.width > 0 ? block.width : contentWidth;
    const naturalHeight = block.height > 0 ? block.height : naturalWidth * 0.66;
    const ratio = naturalHeight > 0 ? naturalWidth / naturalHeight : 1.5;

    let imageWidth = Math.min(contentWidth, naturalWidth);
    let imageHeight = imageWidth / ratio;
    if (imageHeight > MAX_IMAGE_HEIGHT) {
      imageHeight = MAX_IMAGE_HEIGHT;
      imageWidth = imageHeight * ratio;
    }

    return (
      <View style={styles.imageSection}>
        <Image
          source={{ uri: block.uri }}
          style={{ width: imageWidth, height: imageHeight, borderRadius: radius.sm }}
          contentFit="contain"
          accessibilityLabel={block.alt ?? 'Document image'}
        />
      </View>
    );
  };

  const renderBlock = ({ item, index }: { item: DocxBlock; index: number }) => {
    const shouldHighlight = !!highlight && !!highlightBlocks?.has(index);
    const baseMatchIndex = matchOffsets?.get(index) ?? 0;
    if (item.type === 'paragraph') return renderParagraph(item, shouldHighlight, baseMatchIndex);
    if (item.type === 'table') return renderTable(item, shouldHighlight, baseMatchIndex);
    return renderImage(item);
  };

  const footer =
    doc.truncated || doc.skippedImages > 0 ? (
      <View style={styles.footer}>
        {doc.truncated ? (
          <Text allowFontScaling={false} style={styles.note}>
            Only the first part of this document is shown.
          </Text>
        ) : null}
        {doc.skippedImages > 0 ? (
          <Text allowFontScaling={false} style={styles.note}>
            {doc.skippedImages === 1
              ? '1 image could not be shown.'
              : `${doc.skippedImages} images could not be shown.`}
          </Text>
        ) : null}
      </View>
    ) : undefined;

  return (
    <FlatList
      data={doc.blocks}
      keyExtractor={(_, index) => String(index)}
      renderItem={renderBlock}
      style={styles.scroll}
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}
      initialNumToRender={20}
      maxToRenderPerBatch={16}
      windowSize={9}
      removeClippedSubviews
      ListFooterComponent={footer}
    />
  );
}

const stylesFactory = (c: ThemeColors) => StyleSheet.create({
  scroll: {
    flex: 1,
  },
  content: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    paddingBottom: spacing.xxl,
  },
  listRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  listMarker: {
    color: c.textSecondary,
    textAlign: 'right',
    paddingRight: spacing.xs,
  },
  listText: {
    flex: 1,
  },
  quote: {
    borderLeftWidth: 3,
    borderLeftColor: c.accentBorder,
    paddingLeft: spacing.md,
  },
  tableSection: {
    marginVertical: spacing.md,
  },
  table: {
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.hairlineSoft,
    borderRadius: radius.sm,
    overflow: 'hidden',
  },
  tableRow: {
    flexDirection: 'row',
  },
  tableRowAlt: {
    backgroundColor: c.glassWeak,
  },
  tableCell: {
    paddingHorizontal: spacing.sm,
    paddingVertical: 6,
    borderRightWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: c.hairlineSoft,
  },
  tableHeaderCell: {
    backgroundColor: c.surface2,
  },
  tableCellText: {
    color: c.text,
  },
  tableHeaderText: {
    fontFamily: fonts.bodySemiBold,
    color: c.text,
  },
  searchHit: {
    backgroundColor: c.accentFaint,
    color: c.accent,
  },
  searchHitCurrent: {
    backgroundColor: c.accent,
    color: c.onAccent,
  },
  imageSection: {
    alignItems: 'center',
    marginVertical: spacing.md,
  },
  footer: {
    gap: spacing.xs,
    paddingTop: spacing.lg,
  },
  note: {
    ...type.bodySm,
    color: c.textSecondary,
    textAlign: 'center',
  },
});
