import * as Clipboard from 'expo-clipboard';
import { File as ExpoFile } from 'expo-file-system';
import * as IntentLauncher from 'expo-intent-launcher';
import { Image } from 'expo-image';
import { useLocalSearchParams } from 'expo-router';
import * as Sharing from 'expo-sharing';
import { SymbolView } from 'expo-symbols';
import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  ActivityIndicator,
  Keyboard,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
  type ScrollViewInstance,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as XLSX from 'xlsx';

import { DocxPreview } from '@/components/files/docx-preview';
import { fileKindLabel, visualFor } from '@/components/files/file-meta';
import { FileLoadingSkeleton } from '@/components/files/file-loading-skeleton';
import { EmptyBlock } from '@/components/home/empty-block';
import { PressableScale } from '@/components/pressable-scale';
import { ScreenHeader } from '@/components/screen-header';
import { overlay, radius, spacing, type } from '@/constants/tokens';
import { parseDocx, type DocxDocument } from '@/state/docx';
import { fileExtension, fileKind, isPreviewableKind } from '@/state/recent-files';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';

const MAX_TEXT_BYTES = 4 * 1024 * 1024;
const MAX_SHEET_BYTES = 20 * 1024 * 1024;
const MAX_DOCX_BYTES = 15 * 1024 * 1024;
const MAX_ROWS = 200;
const MAX_COLS = 24;
const CELL_WIDTH = 112;
const ROW_NUMBER_WIDTH = 40;
/** Find-in-document needs at least two characters to be useful. */
const MIN_QUERY = 2;
/** Highlighting stops here so a common word cannot create thousands of spans. */
const MAX_HIGHLIGHTS = 200;
/** Cells that only ever hold numbers are right-aligned, as in any sheet app. */
const NUMERIC_CELL = /^[-+]?(?:[$€£₹]\s?)?[\d,]+(?:\.\d+)?%?$/;

type SheetPreview = {
  name: string;
  rows: string[][];
  columns: number;
  startRow: number;
  startColumn: number;
  truncated: boolean;
};

type Status = 'loading' | 'ready' | 'error';

type TextSegment = { text: string; match: boolean };

type TextSearch = { segments: TextSegment[] | null; count: number };

type ExpoPdfModule = typeof import('@kishannareshpal/expo-pdf');

/**
 * Resolves @kishannareshpal/expo-pdf safely when the native module is linked.
 * Prevents crashing on import in Expo Go or builds made before the module was compiled.
 */
let PdfView: ExpoPdfModule['PdfView'] | null = null;
try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const mod = require('@kishannareshpal/expo-pdf') as ExpoPdfModule;
  PdfView = mod.PdfView;
} catch {
  PdfView = null;
}

function firstParam(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value[0] ?? '';
  return value ?? '';
}

function formatSize(bytes: number): string {
  if (bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function columnLabel(index: number): string {
  let label = '';
  let value = index;
  do {
    label = String.fromCharCode(65 + (value % 26)) + label;
    value = Math.floor(value / 26) - 1;
  } while (value >= 0);
  return label;
}

function cellText(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (value instanceof Date) return value.toLocaleDateString();
  return String(value);
}

function parseWorkbook(data: Uint8Array): SheetPreview[] {
  const workbook = XLSX.read(data, { type: 'array' });
  return workbook.SheetNames.map((name) => {
    const sheet = workbook.Sheets[name];
    if (!sheet || !sheet['!ref']) {
      return { name, rows: [], columns: 1, startRow: 0, startColumn: 0, truncated: false };
    }

    const full = XLSX.utils.decode_range(sheet['!ref']);
    const lastRow = Math.min(full.e.r, full.s.r + MAX_ROWS - 1);
    const lastCol = Math.min(full.e.c, full.s.c + MAX_COLS - 1);
    const columns = Math.max(1, lastCol - full.s.c + 1);
    const raw = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      raw: false,
      defval: '',
      blankrows: true,
      range: { s: full.s, e: { r: lastRow, c: lastCol } },
    });
    const rows = raw.map((row) =>
      Array.from({ length: columns }, (_, index) => cellText(row[index])),
    );

    return {
      name,
      rows,
      columns,
      startRow: full.s.r,
      startColumn: full.s.c,
      truncated: full.e.r > lastRow || full.e.c > lastCol,
    };
  });
}

function SheetTable({ sheet }: { sheet: SheetPreview }) {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const { fontScale, width } = useWindowDimensions();
  const scale = Math.min(Math.max(fontScale, 1), 1.8);
  const cellWidth = Math.round(CELL_WIDTH * scale);
  const rowNumberWidth = Math.round(ROW_NUMBER_WIDTH * scale);
  const headerRef = useRef<ScrollViewInstance>(null);
  const [atEnd, setAtEnd] = useState(false);

  const tableWidth = rowNumberWidth + cellWidth * sheet.columns;
  const canScrollSideways = tableWidth > width;

  // A column is numeric when every filled cell in the sampled rows parses as a
  // number. One stray label is enough to keep the column left-aligned.
  const numericColumns = useMemo(() => {
    const numeric = Array.from({ length: sheet.columns }, () => true);
    const seen = Array.from({ length: sheet.columns }, () => false);

    for (const row of sheet.rows.slice(0, 40)) {
      for (let index = 0; index < sheet.columns; index += 1) {
        const value = row[index]?.trim() ?? '';
        if (!value) continue;
        seen[index] = true;
        if (!NUMERIC_CELL.test(value)) numeric[index] = false;
      }
    }

    return numeric.map((isNumeric, index) => isNumeric && seen[index]);
  }, [sheet]);

  const handleScroll = (x: number) => {
    // The header lives outside the row scroller so it can stay pinned while
    // scrolling vertically; mirror the horizontal offset by hand.
    headerRef.current?.scrollTo({ x, animated: false });
    const maxX = Math.max(0, tableWidth - width);
    const nextAtEnd = x >= maxX - spacing.sm;
    setAtEnd((previous) => (previous === nextAtEnd ? previous : nextAtEnd));
  };

  return (
    <View style={styles.tableHost}>
      <ScrollView
        style={styles.tableScroll}
        contentContainerStyle={styles.tableContent}
        stickyHeaderIndices={[0]}
        showsVerticalScrollIndicator={false}>
        <View style={styles.tableHead}>
          <ScrollView
            ref={headerRef}
            horizontal
            scrollEnabled={false}
            showsHorizontalScrollIndicator={false}>
            <View style={[styles.tableRow, styles.tableHeaderRow]}>
              <Text
                style={[
                  styles.cell,
                  styles.rowNumberCell,
                  styles.headerCell,
                  { width: rowNumberWidth },
                ]}
                accessibilityRole="header">
                #
              </Text>
              {Array.from({ length: sheet.columns }, (_, index) => (
                <Text
                  key={index}
                  style={[styles.cell, styles.headerCell, { width: cellWidth }]}
                  accessibilityRole="header">
                  {columnLabel(sheet.startColumn + index)}
                </Text>
              ))}
            </View>
          </ScrollView>
        </View>
        <ScrollView
          horizontal
          onScroll={(event) => handleScroll(event.nativeEvent.contentOffset.x)}
          scrollEventThrottle={16}
          showsHorizontalScrollIndicator>
          <View>
            {sheet.rows.map((row, rowIndex) => (
              <View
                key={rowIndex}
                style={[styles.tableRow, rowIndex % 2 === 1 && styles.tableRowAlt]}>
                <Text
                  style={[styles.cell, styles.rowNumberCell, { width: rowNumberWidth }]}>
                  {sheet.startRow + rowIndex + 1}
                </Text>
                {row.map((cell, columnIndex) => (
                  <Text
                    key={columnIndex}
                    numberOfLines={2}
                    style={[
                      styles.cell,
                      { width: cellWidth },
                      numericColumns[columnIndex] && styles.cellNumeric,
                    ]}>
                    {cell}
                  </Text>
                ))}
              </View>
            ))}
          </View>
        </ScrollView>
      </ScrollView>

      {canScrollSideways && !atEnd && (
        <View pointerEvents="none" style={styles.tableCue}>
          <SymbolView
            name={{ ios: 'arrow.right', android: 'arrow_forward', web: 'arrow_forward' }}
            size={12}
            tintColor={tc.accent}
          />
          <Text style={styles.tableCueText}>More columns</Text>
        </View>
      )}
    </View>
  );
}

export default function FileViewerScreen() {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const params = useLocalSearchParams<{
    uri?: string;
    name?: string;
    mimeType?: string;
    size?: string;
    modifiedAt?: string;
  }>();
  const uri = firstParam(params.uri);
  const name = firstParam(params.name) || 'Document';
  const mimeType = firstParam(params.mimeType);
  const size = Number(firstParam(params.size)) || 0;
  const modifiedAt = Number(firstParam(params.modifiedAt)) || 0;
  const kind = fileKind(name, mimeType);
  const extension = fileExtension(name).toUpperCase();
  const isDocx = kind === 'word' && extension === 'DOCX';
  const canPreview = isPreviewableKind(kind) || isDocx;

  const [status, setStatus] = useState<Status>(
    uri ? (canPreview && kind !== 'image' ? 'loading' : 'ready') : 'error',
  );
  const [errorMessage, setErrorMessage] = useState(uri ? '' : 'The file link is missing.');
  const [text, setText] = useState('');
  const [sheets, setSheets] = useState<SheetPreview[]>([]);
  const [activeSheet, setActiveSheet] = useState(0);
  const [doc, setDoc] = useState<DocxDocument | null>(null);
  const [retryToken, setRetryToken] = useState(0);

  // PDF controls
  const [currentPage, setCurrentPage] = useState(1);
  const [totalPages, setTotalPages] = useState(0);
  const [isHorizontal, setIsHorizontal] = useState(false);
  const [isInverted, setIsInverted] = useState(false);
  const [password, setPassword] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [isPasswordModalVisible, setIsPasswordModalVisible] = useState(false);
  const [passwordError, setPasswordError] = useState('');
  const [copied, setCopied] = useState(false);

  // Find in document (text files only)
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  const announcedStatus = useRef<Status | null>(null);

  useEffect(() => {
    // PDF, Word, sheets and text have an in-app reader. Everything else is
    // handed to the system viewer instead of being decoded as text.
    if (!uri || !canPreview || kind === 'pdf') return;

    let cancelled = false;

    const read = async () => {
      try {
        const file = new ExpoFile(uri);
        if (kind === 'text') {
          if (size > MAX_TEXT_BYTES) {
            throw new Error('This text file is too large to preview (limit 4 MB).');
          }
          const content = await file.text();
          if (!cancelled) {
            setText(content);
            setStatus('ready');
          }
        } else if (isDocx) {
          if (size > MAX_DOCX_BYTES) {
            throw new Error('This document is too large to preview (limit 15 MB).');
          }
          const bytes = await file.bytes();
          const parsed = parseDocx(bytes);
          if (!cancelled) {
            setDoc(parsed);
            setStatus('ready');
          }
        } else {
          if (size > MAX_SHEET_BYTES) {
            throw new Error('This spreadsheet is too large to preview (limit 20 MB).');
          }
          const bytes = await file.bytes();
          const parsed = parseWorkbook(bytes);
          if (!cancelled) {
            setSheets(parsed);
            setActiveSheet(0);
            setStatus('ready');
          }
        }
      } catch (cause) {
        if (!cancelled) {
          setErrorMessage(
            cause instanceof Error ? cause.message : 'The file could not be read.',
          );
          setStatus('error');
        }
      }
    };

    void read();
    return () => {
      cancelled = true;
    };
  }, [canPreview, uri, kind, isDocx, size, retryToken]);

  // The skeleton and error card are silent to a screen reader on their own.
  // Announce each state transition once so opening a file is never a black box.
  useEffect(() => {
    if (!uri || announcedStatus.current === status) return;
    announcedStatus.current = status;

    if (status === 'loading') {
      AccessibilityInfo.announceForAccessibility(`Opening ${name}`);
    } else if (status === 'ready') {
      AccessibilityInfo.announceForAccessibility(`${name} opened`);
    } else {
      AccessibilityInfo.announceForAccessibility(`Could not open ${name}. ${errorMessage}`);
    }
  }, [errorMessage, name, status, uri]);

  const textStats = useMemo(() => {
    const trimmed = text.trim();
    return {
      words: trimmed ? trimmed.split(/\s+/).length : 0,
      lines: text ? text.split(/\r\n|\r|\n/).length : 0,
      hasContent: trimmed.length > 0,
    };
  }, [text]);

  const docHasContent = useMemo(
    () =>
      !!doc &&
      (doc.plainText.trim().length > 0 ||
        doc.blocks.some((block) => block.type === 'image')),
    [doc],
  );

  const textSearch = useMemo<TextSearch>(() => {
    const needle = searchOpen ? deferredQuery.trim().toLowerCase() : '';
    if (needle.length < MIN_QUERY || !text) return { segments: null, count: 0 };

    const haystack = text.toLowerCase();
    const segments: TextSegment[] = [];
    let count = 0;
    let cursor = 0;
    let matchAt = haystack.indexOf(needle);

    while (matchAt !== -1) {
      count += 1;
      if (count <= MAX_HIGHLIGHTS) {
        if (matchAt > cursor) {
          segments.push({ text: text.slice(cursor, matchAt), match: false });
        }
        segments.push({ text: text.slice(matchAt, matchAt + needle.length), match: true });
        cursor = matchAt + needle.length;
      }
      matchAt = haystack.indexOf(needle, matchAt + needle.length);
    }

    if (segments.length > 0) {
      segments.push({ text: text.slice(cursor), match: false });
    }

    return { segments: segments.length > 0 ? segments : null, count };
  }, [deferredQuery, searchOpen, text]);

  const subtitle = useMemo(() => {
    const typeLabel = fileKindLabel(name, mimeType);
    const parts: string[] = [typeLabel];

    if (kind === 'pdf' && totalPages > 0) {
      parts.push(`${totalPages} ${totalPages === 1 ? 'page' : 'pages'}`);
    }
    if (kind === 'sheet' && sheets.length > 1) {
      parts.push(`${sheets.length} sheets`);
    }
    if (kind === 'text' && textStats.words > 0) {
      parts.push(`${textStats.words.toLocaleString()} words`);
    }
    if (isDocx && doc && doc.wordCount > 0) {
      parts.push(`${doc.wordCount.toLocaleString()} words`);
    }
    parts.push(formatSize(size));

    return parts.filter(Boolean).join(' · ');
  }, [doc, isDocx, kind, mimeType, name, sheets.length, size, textStats.words, totalPages]);

  const reload = () => {
    setErrorMessage('');
    setStatus('loading');
    setRetryToken((token) => token + 1);
  };

  const closeFind = () => {
    setSearchOpen(false);
    setQuery('');
    Keyboard.dismiss();
  };

  const toggleFind = () => {
    if (searchOpen) closeFind();
    else setSearchOpen(true);
  };

  const handleShare = async () => {
    if (!uri) return;
    try {
      const available = await Sharing.isAvailableAsync();
      if (available) {
        await Sharing.shareAsync(uri, { dialogTitle: name, mimeType: mimeType || undefined });
      }
    } catch {
      // User cancelled or share dismissed
    }
  };

  /**
   * Hands the file to whatever app owns its type. Android's ACTION_VIEW with
   * a read grant is the only way to open formats Eeshara cannot render; when
   * no handler exists we fall back to the share sheet.
   */
  const handleOpenExternal = async () => {
    if (!uri) return;
    if (Platform.OS === 'android') {
      try {
        await IntentLauncher.startActivityAsync('android.intent.action.VIEW', {
          data: uri,
          type: mimeType || '*/*',
          // FLAG_GRANT_READ_URI_PERMISSION lets the target read a content:// URI.
          flags: 1,
        });
        return;
      } catch {
        // No installed app claims this type — offer the share sheet instead.
      }
    }
    await handleShare();
  };

  // Tap-to-open: a file type Eeshara cannot render is handed straight to the
  // installed app that owns it — the reader fallback screen only surfaces if
  // both the intent and the share sheet fail.
  const autoOpenRef = useRef(false);
  useEffect(() => {
    if (autoOpenRef.current || !uri || canPreview) return;
    autoOpenRef.current = true;
    void handleOpenExternal();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uri, canPreview]);

  const copyToClipboard = async (content: string) => {
    if (!content) return;
    await Clipboard.setStringAsync(content);
    setCopied(true);
    AccessibilityInfo.announceForAccessibility('Text copied to clipboard');
    setTimeout(() => setCopied(false), 2000);
  };

  const handleCopyText = () => copyToClipboard(text);

  const handleUnlockPassword = () => {
    setPassword(passwordInput);
    setPasswordError('');
    setIsPasswordModalVisible(false);
    reload();
  };

  const active = sheets[activeSheet];
  const PdfRenderer = PdfView;
  const visual = visualFor(kind, tc);

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
      <ScreenHeader
        title={name}
        subtitle={modifiedAt ? `${subtitle} · ${new Date(modifiedAt).toLocaleDateString()}` : subtitle}
        right={
          uri ? (
            <>
              {kind === 'text' && status === 'ready' && textStats.hasContent ? (
                <PressableScale
                  onPress={toggleFind}
                  hitSlop={10}
                  style={styles.headerActionButton}
                  accessibilityRole="button"
                  accessibilityLabel={searchOpen ? 'Close find in document' : 'Find in document'}
                  accessibilityState={{ expanded: searchOpen }}>
                  <SymbolView
                    name={{ ios: 'magnifyingglass', android: 'search', web: 'search' }}
                    size={20}
                    tintColor={searchOpen ? tc.accent : tc.text}
                  />
                </PressableScale>
              ) : null}
              <PressableScale
                onPress={handleShare}
                hitSlop={10}
                style={styles.headerActionButton}
                accessibilityRole="button"
                accessibilityLabel="Share or open document">
                <SymbolView
                  name={{ ios: 'square.and.arrow.up', android: 'share', web: 'share' }}
                  size={20}
                  tintColor={tc.accent}
                />
              </PressableScale>
            </>
          ) : undefined
        }
      />

      {status === 'loading' && (kind === 'text' || kind === 'sheet' || isDocx) && (
        <FileLoadingSkeleton kind={kind === 'sheet' ? 'sheet' : 'text'} />
      )}

      {status === 'error' && (
        <View style={styles.center}>
          <EmptyBlock
            tone="danger"
            icon={{ ios: 'exclamationmark.triangle', android: 'warning', web: 'warning' }}
            title="Could not open this file"
            body={errorMessage}
            actionLabel={uri ? 'Try again' : undefined}
            onAction={uri ? reload : undefined}
          />
          {uri && (
            <PressableScale
              onPress={handleOpenExternal}
              style={styles.externalButton}
              accessibilityRole="button"
              accessibilityLabel="Open in another app">
              <SymbolView
                name={{ ios: 'arrow.up.right.square', android: 'open_in_new', web: 'open_in_new' }}
                size={16}
                tintColor={tc.accent}
              />
              <Text style={styles.externalButtonText}>Open in another app</Text>
            </PressableScale>
          )}
        </View>
      )}

      {kind === 'pdf' && uri && !PdfRenderer && (
        <View style={styles.center}>
          <EmptyBlock
            icon={{ ios: 'doc.richtext', android: 'picture_as_pdf', web: 'picture_as_pdf' }}
            title="PDF needs the full build"
            body="In-app PDF pages come from the native build. You can also view this document in your system viewer."
            actionLabel="Open in another app"
            onAction={handleOpenExternal}
          />
        </View>
      )}

      {kind === 'pdf' && uri && PdfRenderer && status !== 'error' && (
        <View style={styles.pdfBody}>
          <PdfRenderer
            key={`pdf-${retryToken}-${password}`}
            uri={uri}
            password={password || undefined}
            style={styles.pdf}
            doubleTapToZoom
            pageGap={10}
            fitMode="width"
            pagingEnabled={isHorizontal}
            horizontal={isHorizontal}
            pageColorInverted={isInverted}
            onLoadComplete={({ pageCount }: { pageCount: number }) => {
              setTotalPages(pageCount);
              setCurrentPage(1);
              setStatus('ready');
            }}
            onPageChanged={({ pageIndex, pageCount }: { pageIndex: number; pageCount: number }) => {
              setCurrentPage(pageIndex + 1);
              if (pageCount > 0) setTotalPages(pageCount);
            }}
            onError={(error: { code: string; message: string }) => {
              if (error.code === 'password_required' || error.code === 'password_incorrect') {
                setPasswordError(
                  error.code === 'password_incorrect'
                    ? 'Incorrect password. Try again.'
                    : 'This PDF is password protected.',
                );
                setIsPasswordModalVisible(true);
              } else {
                setErrorMessage(error.message || 'Could not load PDF document.');
                setStatus('error');
              }
            }}
          />

          {status === 'loading' && (
            <View style={styles.pdfOverlay} pointerEvents="none">
              <ActivityIndicator color={tc.accent} />
              <Text style={styles.loadingLabel}>Rendering PDF…</Text>
            </View>
          )}

          {/* Floating Controls HUD for PDF */}
          {status === 'ready' && (
            <View style={styles.pdfFloatingHud}>
              <View style={styles.pdfHudRow}>
                {totalPages > 0 && (
                  <View
                    style={styles.pageBadge}
                    accessible
                    accessibilityLabel={`Page ${currentPage} of ${totalPages}`}>
                    <Text style={styles.pageBadgeText}>
                      {currentPage} / {totalPages}
                    </Text>
                  </View>
                )}

                <View style={styles.hudActions}>
                  <PressableScale
                    onPress={() => setIsHorizontal((prev) => !prev)}
                    hitSlop={5}
                    style={[styles.hudButton, isHorizontal && styles.hudButtonActive]}
                    accessibilityRole="button"
                    accessibilityLabel={
                      isHorizontal ? 'Switch to vertical scroll' : 'Switch to horizontal swipe'
                    }>
                    <SymbolView
                      name={{
                        ios: isHorizontal ? 'book.pages' : 'scroll',
                        android: isHorizontal ? 'view_carousel' : 'swap_vert',
                        web: isHorizontal ? 'view_carousel' : 'swap_vert',
                      }}
                      size={18}
                      tintColor={isHorizontal ? tc.accent : tc.text}
                    />
                  </PressableScale>

                  <PressableScale
                    onPress={() => setIsInverted((prev) => !prev)}
                    hitSlop={5}
                    style={[styles.hudButton, isInverted && styles.hudButtonActive]}
                    accessibilityRole="button"
                    accessibilityLabel="Toggle dark mode colors">
                    <SymbolView
                      name={{
                        ios: 'circle.lefthalf.filled',
                        android: 'contrast',
                        web: 'contrast',
                      }}
                      size={18}
                      tintColor={isInverted ? tc.accent : tc.text}
                    />
                  </PressableScale>
                </View>
              </View>

              {totalPages > 0 && (
                <View
                  style={styles.pdfProgressTrack}
                  accessibilityRole="progressbar"
                  accessibilityLabel="Reading progress"
                  accessibilityValue={{ min: 1, max: totalPages, now: currentPage }}>
                  <View
                    style={[
                      styles.pdfProgressFill,
                      {
                        width: `${Math.round((currentPage / totalPages) * 100)}%` as `${number}%`,
                      },
                    ]}
                  />
                </View>
              )}
            </View>
          )}
        </View>
      )}

      {status === 'ready' && kind === 'text' && (
        textStats.hasContent ? (
          <View style={styles.textContainer}>
            {searchOpen && (
              <View style={styles.findBar}>
                <SymbolView
                  name={{ ios: 'magnifyingglass', android: 'search', web: 'search' }}
                  size={16}
                  tintColor={tc.textSecondary}
                />
                <TextInput
                  autoFocus
                  value={query}
                  onChangeText={setQuery}
                  placeholder="Find in document"
                  placeholderTextColor={tc.textSecondary}
                  style={styles.findInput}
                  accessibilityLabel="Find in document"
                  autoCorrect={false}
                  autoCapitalize="none"
                  returnKeyType="search"
                />
                {query.trim().length >= MIN_QUERY && (
                  <Text style={styles.findCount} accessibilityLiveRegion="polite">
                    {textSearch.count === 0
                      ? 'No matches'
                      : `${textSearch.count.toLocaleString()} ${
                          textSearch.count === 1 ? 'match' : 'matches'
                        }`}
                  </Text>
                )}
                <PressableScale
                  onPress={closeFind}
                  hitSlop={6}
                  style={styles.findClose}
                  accessibilityRole="button"
                  accessibilityLabel="Close find in document">
                  <SymbolView
                    name={{ ios: 'xmark.circle.fill', android: 'close', web: 'close' }}
                    size={18}
                    tintColor={tc.textSecondary}
                  />
                </PressableScale>
              </View>
            )}

            <ScrollView
              style={styles.textScroll}
              contentContainerStyle={styles.textContent}
              showsVerticalScrollIndicator={false}>
              <Text selectable style={styles.text}>
                {textSearch.segments
                  ? textSearch.segments.map((segment, index) =>
                      segment.match ? (
                        <Text key={index} style={styles.searchHit}>
                          {segment.text}
                        </Text>
                      ) : (
                        segment.text
                      ),
                    )
                  : text}
              </Text>
            </ScrollView>

            <View style={styles.textFooter}>
              <Text numberOfLines={1} style={styles.textStats}>
                {textStats.words.toLocaleString()} words · {textStats.lines.toLocaleString()} lines
              </Text>
              <PressableScale
                onPress={handleCopyText}
                style={styles.copyButton}
                accessibilityRole="button"
                accessibilityLabel={`Copy all text, ${textStats.words.toLocaleString()} words`}>
                <SymbolView
                  name={{
                    ios: copied ? 'checkmark' : 'doc.on.doc',
                    android: copied ? 'check' : 'content_copy',
                    web: copied ? 'check' : 'content_copy',
                  }}
                  size={16}
                  tintColor={copied ? tc.success : tc.text}
                />
                <Text
                  style={[styles.copyButtonText, copied && styles.copyButtonTextSuccess]}
                  accessibilityLiveRegion="polite">
                  {copied ? 'Copied' : 'Copy all'}
                </Text>
              </PressableScale>
            </View>
          </View>
        ) : (
          <View style={styles.center}>
            <EmptyBlock
              icon={{ ios: 'doc.text', android: 'description', web: 'description' }}
              title="This file is empty"
              body="There is nothing to read here. Reload it after saving content, or share the file as-is."
              actionLabel="Reload"
              onAction={reload}
            />
          </View>
        )
      )}

      {status === 'ready' && isDocx && doc && (
        docHasContent ? (
          <View style={styles.textContainer}>
            <DocxPreview doc={doc} />
            <View style={styles.textFooter}>
              <Text numberOfLines={1} style={styles.textStats}>
                {doc.wordCount.toLocaleString()} words
                {doc.blocks.length > 0
                  ? ` · ${doc.blocks.length.toLocaleString()} elements`
                  : ''}
              </Text>
              <PressableScale
                onPress={() => void copyToClipboard(doc.plainText)}
                style={styles.copyButton}
                accessibilityRole="button"
                accessibilityLabel={`Copy all text, ${doc.wordCount.toLocaleString()} words`}>
                <SymbolView
                  name={{
                    ios: copied ? 'checkmark' : 'doc.on.doc',
                    android: copied ? 'check' : 'content_copy',
                    web: copied ? 'check' : 'content_copy',
                  }}
                  size={16}
                  tintColor={copied ? tc.success : tc.text}
                />
                <Text
                  style={[styles.copyButtonText, copied && styles.copyButtonTextSuccess]}
                  accessibilityLiveRegion="polite">
                  {copied ? 'Copied' : 'Copy all'}
                </Text>
              </PressableScale>
            </View>
          </View>
        ) : (
          <View style={styles.center}>
            <EmptyBlock
              icon={{ ios: 'doc.text', android: 'description', web: 'description' }}
              title="This document is empty"
              body="There is nothing to read here. Reload it after saving content, or share the file as-is."
              actionLabel="Reload"
              onAction={reload}
            />
          </View>
        )
      )}

      {status === 'ready' && kind === 'sheet' && active && (
        <View style={styles.sheetBody}>
          {sheets.length > 1 && (
            <ScrollView
              style={styles.sheetTabsScroll}
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.sheetTabs}>
              {sheets.map((sheet, index) => {
                const selected = index === activeSheet;
                return (
                  <PressableScale
                    key={`${sheet.name}-${index}`}
                    onPress={() => setActiveSheet(index)}
                    style={[styles.sheetTab, selected && styles.sheetTabActive]}
                    accessibilityRole="tab"
                    accessibilityState={{ selected }}
                    accessibilityLabel={`Sheet ${sheet.name}`}>
                    <Text
                      numberOfLines={1}
                      style={[styles.sheetTabLabel, selected && styles.sheetTabLabelActive]}>
                      {sheet.name}
                    </Text>
                  </PressableScale>
                );
              })}
            </ScrollView>
          )}

          <View style={styles.sheetTableHost}>
            <SheetTable sheet={active} />
            {active.truncated && (
              <Text style={styles.truncated}>
                Previewing the first {MAX_ROWS} rows and {MAX_COLS} columns.
              </Text>
            )}
          </View>
        </View>
      )}

      {status === 'ready' && kind === 'image' && uri && (
        <View style={styles.imageHost}>
          <Image
            source={{ uri }}
            style={styles.image}
            contentFit="contain"
            accessibilityLabel={name}
          />
        </View>
      )}

      {status === 'ready' && !canPreview && uri && (
        <View style={styles.center}>
          <View style={[styles.previewIcon, { backgroundColor: visual.background }]}>
            <SymbolView name={visual.icon} size={34} tintColor={visual.tint} />
          </View>
          <Text style={styles.previewTitle} accessibilityRole="header">
            {fileKindLabel(name, mimeType)}
          </Text>
          <Text style={styles.previewBody}>
            Eeshara opens PDFs, .docx documents, spreadsheets, text and images in the app.{' '}
            {extension ? `${extension} files` : 'This file type'} open in another app.
          </Text>
          <View style={styles.previewActions}>
            <PressableScale
              onPress={handleOpenExternal}
              style={styles.primaryButton}
              accessibilityRole="button"
              accessibilityLabel="Open in another app">
              <SymbolView
                name={{ ios: 'arrow.up.right.square', android: 'open_in_new', web: 'open_in_new' }}
                size={16}
                tintColor={tc.accentInk}
              />
              <Text style={styles.primaryButtonText}>Open in another app</Text>
            </PressableScale>
            <PressableScale
              onPress={handleShare}
              style={styles.externalButton}
              accessibilityRole="button"
              accessibilityLabel="Share file">
              <SymbolView
                name={{ ios: 'square.and.arrow.up', android: 'share', web: 'share' }}
                size={16}
                tintColor={tc.text}
              />
              <Text style={styles.externalButtonText}>Share file</Text>
            </PressableScale>
          </View>
        </View>
      )}

      {/* Password Prompt Modal */}
      <Modal
        visible={isPasswordModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setIsPasswordModalVisible(false)}>
        <View style={styles.modalBackdrop}>
          <View
            style={styles.modalCard}
            accessibilityViewIsModal
            importantForAccessibility="yes"
            accessibilityLabel="Password required">
            <View style={styles.modalIcon}>
              <SymbolView
                name={{ ios: 'lock.fill', android: 'lock', web: 'lock' }}
                size={24}
                tintColor={tc.accent}
              />
            </View>
            <Text style={styles.modalTitle} accessibilityRole="header">
              Password Required
            </Text>
            <Text style={styles.modalSubtitle}>
              This document is protected. Enter the password to unlock it.
            </Text>

            <TextInput
              secureTextEntry
              autoFocus
              placeholder="Enter password"
              placeholderTextColor={tc.textSecondary}
              value={passwordInput}
              onChangeText={setPasswordInput}
              onSubmitEditing={handleUnlockPassword}
              style={styles.modalInput}
              accessibilityLabel="Document password"
              returnKeyType="go"
            />

            {passwordError ? (
              <Text style={styles.modalError} accessibilityLiveRegion="assertive">
                {passwordError}
              </Text>
            ) : null}

            <View style={styles.modalActions}>
              <PressableScale
                onPress={() => {
                  Keyboard.dismiss();
                  setIsPasswordModalVisible(false);
                }}
                style={styles.modalCancelButton}
                accessibilityRole="button"
                accessibilityLabel="Cancel and close password prompt">
                <Text style={styles.modalCancelText}>Cancel</Text>
              </PressableScale>
              <PressableScale
                onPress={handleUnlockPassword}
                style={styles.modalSubmitButton}
                accessibilityRole="button"
                accessibilityLabel="Unlock document">
                <Text style={styles.modalSubmitText}>Unlock</Text>
              </PressableScale>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const stylesFactory = (c: ThemeColors) => StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: c.bg,
  },
  headerActionButton: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.lg,
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.md,
    padding: spacing.xl,
  },
  loadingLabel: {
    ...type.bodySm,
    color: c.textSecondary,
    textAlign: 'center',
  },
  externalButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderRadius: radius.pill,
    backgroundColor: c.surfaceRaised,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
    marginTop: spacing.sm,
  },
  externalButtonText: {
    ...type.bodySm,
    color: c.text,
  },
  previewIcon: {
    width: 72,
    height: 72,
    borderRadius: radius.lg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  previewTitle: {
    ...type.heading,
    color: c.text,
    textAlign: 'center',
  },
  previewBody: {
    ...type.bodySm,
    color: c.textSecondary,
    textAlign: 'center',
    maxWidth: 320,
  },
  previewActions: {
    alignSelf: 'stretch',
    gap: spacing.sm,
    marginTop: spacing.sm,
  },
  primaryButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    minHeight: 48,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.pill,
    backgroundColor: c.accent,
  },
  primaryButtonText: {
    ...type.button,
    color: c.accentInk,
  },
  pdfBody: {
    flex: 1,
    backgroundColor: c.bg,
  },
  pdf: {
    flex: 1,
  },
  pdfOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.md,
    backgroundColor: overlay.sheet,
  },
  pdfFloatingHud: {
    position: 'absolute',
    bottom: spacing.lg,
    alignSelf: 'center',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: radius.lg,
    backgroundColor: c.surfaceRaised,
    borderWidth: 1,
    borderColor: c.hairline,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.35,
    shadowRadius: 10,
    elevation: 8,
  },
  pdfHudRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  pdfProgressTrack: {
    alignSelf: 'stretch',
    height: 3,
    borderRadius: radius.pill,
    backgroundColor: c.glassWeak,
    overflow: 'hidden',
  },
  pdfProgressFill: {
    height: '100%',
    borderRadius: radius.pill,
    backgroundColor: c.accent,
  },
  pageBadge: {
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
    borderRadius: radius.pill,
    backgroundColor: c.glassWeak,
  },
  pageBadgeText: {
    ...type.label,
    color: c.text,
  },
  hudActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  hudButton: {
    width: 34,
    height: 34,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.surface,
  },
  hudButtonActive: {
    backgroundColor: c.accentFaint,
    borderWidth: 1,
    borderColor: c.accentBorder,
  },
  textContainer: {
    flex: 1,
  },
  findBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: c.hairlineSoft,
    backgroundColor: c.surface,
  },
  findInput: {
    flex: 1,
    minHeight: 32,
    padding: 0,
    color: c.text,
    ...type.body,
  },
  findCount: {
    ...type.micro,
    color: c.textSecondary,
  },
  findClose: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.pill,
  },
  searchHit: {
    backgroundColor: c.accentFaint,
    color: c.accent,
  },
  textStats: {
    ...type.bodySm,
    color: c.textSecondary,
    flex: 1,
  },
  textScroll: {
    flex: 1,
  },
  textContent: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    paddingBottom: spacing.xxl,
  },
  text: {
    ...type.body,
    color: c.text,
    lineHeight: 22,
  },
  textFooter: {
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: c.hairlineSoft,
    flexDirection: 'row',
    justifyContent: 'flex-end',
    backgroundColor: c.surface,
  },
  copyButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
    borderRadius: radius.pill,
    backgroundColor: c.surfaceRaised,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
  },
  copyButtonText: {
    ...type.label,
    color: c.text,
  },
  copyButtonTextSuccess: {
    color: c.success,
  },
  sheetBody: {
    flex: 1,
  },
  sheetTabsScroll: {
    height: 52,
    // ScrollView defaults to flexGrow: 1. Without this the tab strip claims
    // half the screen and pushes the grid to the bottom.
    flexGrow: 0,
    flexShrink: 0,
  },
  sheetTabs: {
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
  },
  sheetTab: {
    maxWidth: 180,
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
    borderRadius: radius.pill,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
  },
  sheetTabActive: {
    backgroundColor: c.accentFaint,
    borderColor: c.accentBorder,
  },
  sheetTabLabel: {
    ...type.bodySm,
    color: c.textSecondary,
  },
  sheetTabLabelActive: {
    color: c.accent,
  },
  sheetTableHost: {
    flex: 1,
  },
  imageHost: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.bg,
  },
  image: {
    width: '100%',
    height: '100%',
  },
  tableRow: {
    flexDirection: 'row',
  },
  tableHost: {
    flex: 1,
    position: 'relative',
  },
  tableScroll: {
    flex: 1,
  },
  tableContent: {
    paddingBottom: spacing.xxl,
  },
  tableHead: {
    backgroundColor: c.surfaceRaised,
  },
  cellNumeric: {
    textAlign: 'right',
  },
  tableCue: {
    position: 'absolute',
    right: spacing.md,
    bottom: spacing.lg,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
    borderRadius: radius.pill,
    backgroundColor: c.surfaceRaised,
    borderWidth: 1,
    borderColor: c.accentLine,
  },
  tableCueText: {
    ...type.micro,
    color: c.accent,
  },
  tableHeaderRow: {
    backgroundColor: c.surfaceRaised,
  },
  tableRowAlt: {
    backgroundColor: c.glassWeak,
  },
  cell: {
    width: CELL_WIDTH,
    paddingHorizontal: spacing.sm,
    paddingVertical: 7,
    ...type.bodySm,
    color: c.text,
    borderRightWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: c.hairlineSoft,
  },
  rowNumberCell: {
    width: ROW_NUMBER_WIDTH,
    color: c.textSecondary,
    textAlign: 'center',
    paddingHorizontal: 0,
  },
  headerCell: {
    ...type.label,
    color: c.textSecondary,
    textAlign: 'center',
  },
  truncated: {
    ...type.bodySm,
    color: c.textSecondary,
    textAlign: 'center',
    paddingTop: spacing.md,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: overlay.sheet,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.xl,
  },
  modalCard: {
    width: '100%',
    maxWidth: 360,
    padding: spacing.xl,
    borderRadius: radius.xl,
    backgroundColor: c.surfaceRaised,
    borderWidth: 1,
    borderColor: c.hairline,
    alignItems: 'center',
    gap: spacing.sm,
  },
  modalIcon: {
    width: 48,
    height: 48,
    borderRadius: radius.pill,
    backgroundColor: c.accentFaint,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.xs,
  },
  modalTitle: {
    ...type.heading,
    color: c.text,
  },
  modalSubtitle: {
    ...type.bodySm,
    color: c.textSecondary,
    textAlign: 'center',
    marginBottom: spacing.sm,
  },
  modalInput: {
    width: '100%',
    height: 46,
    borderRadius: radius.md,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
    paddingHorizontal: spacing.md,
    color: c.text,
    ...type.body,
  },
  modalError: {
    ...type.bodySm,
    color: c.danger,
    textAlign: 'center',
  },
  modalActions: {
    flexDirection: 'row',
    gap: spacing.sm,
    width: '100%',
    marginTop: spacing.md,
  },
  modalCancelButton: {
    flex: 1,
    height: 44,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.surface,
  },
  modalCancelText: {
    ...type.label,
    color: c.textSecondary,
  },
  modalSubmitButton: {
    flex: 1,
    height: 44,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.accent,
  },
  modalSubmitText: {
    ...type.label,
    color: c.onAccent,
  },
});
