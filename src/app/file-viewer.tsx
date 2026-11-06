import * as Clipboard from 'expo-clipboard';
import { File as ExpoFile } from 'expo-file-system';
import { useLocalSearchParams } from 'expo-router';
import * as Sharing from 'expo-sharing';
import { SymbolView } from 'expo-symbols';
import { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as XLSX from 'xlsx';

import { sampleFileContent } from '@/components/files/sample-files';
import { EmptyBlock } from '@/components/home/empty-block';
import { PressableScale } from '@/components/pressable-scale';
import { ScreenHeader } from '@/components/screen-header';
import { colors, overlay, radius, spacing, type } from '@/constants/tokens';
import { fileKind } from '@/state/recent-files';

const MAX_TEXT_BYTES = 4 * 1024 * 1024;
const MAX_SHEET_BYTES = 20 * 1024 * 1024;
const MAX_ROWS = 200;
const MAX_COLS = 24;
const CELL_WIDTH = 112;
const ROW_NUMBER_WIDTH = 40;

type SheetPreview = {
  name: string;
  rows: string[][];
  columns: number;
  startRow: number;
  startColumn: number;
  truncated: boolean;
};

type Status = 'loading' | 'ready' | 'error';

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

function parseWorkbook(bytes: Uint8Array): SheetPreview[] {
  const workbook = XLSX.read(bytes, { type: 'array' });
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
  const { fontScale } = useWindowDimensions();
  const scale = Math.min(Math.max(fontScale, 1), 1.8);
  const cellWidth = Math.round(CELL_WIDTH * scale);
  const rowNumberWidth = Math.round(ROW_NUMBER_WIDTH * scale);

  return (
    <ScrollView horizontal showsHorizontalScrollIndicator>
      <View>
        <View style={[styles.tableRow, styles.tableHeaderRow]}>
          <Text
            style={[
              styles.cell,
              styles.rowNumberCell,
              styles.headerCell,
              { width: rowNumberWidth },
            ]}>
            #
          </Text>
          {Array.from({ length: sheet.columns }, (_, index) => (
            <Text key={index} style={[styles.cell, styles.headerCell, { width: cellWidth }]}>
              {columnLabel(sheet.startColumn + index)}
            </Text>
          ))}
        </View>
        {sheet.rows.map((row, rowIndex) => (
          <View key={rowIndex} style={[styles.tableRow, rowIndex % 2 === 1 && styles.tableRowAlt]}>
            <Text style={[styles.cell, styles.rowNumberCell, { width: rowNumberWidth }]}>
              {sheet.startRow + rowIndex + 1}
            </Text>
            {row.map((cell, columnIndex) => (
              <Text
                key={columnIndex}
                numberOfLines={2}
                style={[styles.cell, { width: cellWidth }]}>
                {cell}
              </Text>
            ))}
          </View>
        ))}
      </View>
    </ScrollView>
  );
}

export default function FileViewerScreen() {
  const params = useLocalSearchParams<{
    uri?: string;
    name?: string;
    size?: string;
    modifiedAt?: string;
  }>();
  const uri = firstParam(params.uri);
  const name = firstParam(params.name) || 'Document';
  const size = Number(firstParam(params.size)) || 0;
  const modifiedAt = Number(firstParam(params.modifiedAt)) || 0;
  const kind = fileKind(name);

  const [status, setStatus] = useState<Status>(uri ? 'loading' : 'error');
  const [errorMessage, setErrorMessage] = useState(uri ? '' : 'The file link is missing.');
  const [text, setText] = useState('');
  const [sheets, setSheets] = useState<SheetPreview[]>([]);
  const [activeSheet, setActiveSheet] = useState(0);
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

  useEffect(() => {
    if (!uri || kind === 'pdf') return;

    let cancelled = false;

    const read = async () => {
      try {
        const sample = kind === 'text' ? sampleFileContent(uri) : null;
        if (sample !== null) {
          if (!cancelled) {
            setText(sample);
            setStatus('ready');
          }
          return;
        }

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
  }, [uri, kind, size, retryToken]);

  const subtitle = useMemo(() => {
    if (kind === 'pdf') {
      const pageInfo = totalPages > 0 ? `${totalPages} pages` : 'PDF';
      return [pageInfo, formatSize(size)].filter(Boolean).join(' · ');
    }
    if (kind === 'sheet') {
      const sheetLabel = sheets.length > 1 ? `${sheets.length} sheets` : 'Spreadsheet';
      return [sheetLabel, formatSize(size)].filter(Boolean).join(' · ');
    }
    return ['Text', formatSize(size)].filter(Boolean).join(' · ');
  }, [kind, sheets.length, size, totalPages]);

  const handleShare = async () => {
    if (!uri) return;
    try {
      const available = await Sharing.isAvailableAsync();
      if (available) {
        await Sharing.shareAsync(uri, { dialogTitle: name });
      }
    } catch {
      // User cancelled or share dismissed
    }
  };

  const handleCopyText = async () => {
    if (!text) return;
    await Clipboard.setStringAsync(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleUnlockPassword = () => {
    setPassword(passwordInput);
    setPasswordError('');
    setIsPasswordModalVisible(false);
    setStatus('loading');
    setRetryToken((t) => t + 1);
  };

  const active = sheets[activeSheet];
  const PdfRenderer = PdfView;

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
      <ScreenHeader
        title={name}
        subtitle={modifiedAt ? `${subtitle} · ${new Date(modifiedAt).toLocaleDateString()}` : subtitle}
        right={
          uri ? (
            <PressableScale
              onPress={handleShare}
              hitSlop={10}
              style={styles.headerActionButton}
              accessibilityRole="button"
              accessibilityLabel="Share or open document">
              <SymbolView
                name={{ ios: 'square.and.arrow.up', android: 'share', web: 'share' }}
                size={20}
                tintColor={colors.accent}
              />
            </PressableScale>
          ) : undefined
        }
      />

      {status === 'loading' && kind !== 'pdf' && (
        <View style={styles.center}>
          <ActivityIndicator color={colors.accent} />
          <Text style={styles.loadingLabel}>Opening file…</Text>
        </View>
      )}

      {status === 'error' && (
        <View style={styles.center}>
          <EmptyBlock
            tone="danger"
            icon={{ ios: 'exclamationmark.triangle', android: 'warning', web: 'warning' }}
            title="Could not open this file"
            body={errorMessage}
            actionLabel={uri ? 'Try again' : undefined}
            onAction={
              uri
                ? () => {
                    setErrorMessage('');
                    setStatus('loading');
                    setRetryToken((token) => token + 1);
                  }
                : undefined
            }
          />
          {uri && (
            <PressableScale
              onPress={handleShare}
              style={styles.externalButton}
              accessibilityRole="button"
              accessibilityLabel="Open with external app">
              <SymbolView
                name={{ ios: 'arrow.up.right.square', android: 'open_in_new', web: 'open_in_new' }}
                size={16}
                tintColor={colors.accent}
              />
              <Text style={styles.externalButtonText}>Open in external app</Text>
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
            actionLabel="Open in system viewer"
            onAction={handleShare}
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
              <ActivityIndicator color={colors.accent} />
              <Text style={styles.loadingLabel}>Rendering PDF…</Text>
            </View>
          )}

          {/* Floating Controls HUD for PDF */}
          {status === 'ready' && (
            <View style={styles.pdfFloatingHud}>
              {totalPages > 0 && (
                <View style={styles.pageBadge}>
                  <Text style={styles.pageBadgeText}>
                    {currentPage} / {totalPages}
                  </Text>
                </View>
              )}

              <View style={styles.hudActions}>
                <PressableScale
                  onPress={() => setIsHorizontal((prev) => !prev)}
                  style={[styles.hudButton, isHorizontal && styles.hudButtonActive]}
                  accessibilityRole="button"
                  accessibilityLabel={isHorizontal ? 'Switch to vertical scroll' : 'Switch to horizontal swipe'}>
                  <SymbolView
                    name={{
                      ios: isHorizontal ? 'book.pages' : 'scroll',
                      android: isHorizontal ? 'view_carousel' : 'swap_vert',
                      web: isHorizontal ? 'view_carousel' : 'swap_vert',
                    }}
                    size={18}
                    tintColor={isHorizontal ? colors.accent : colors.text}
                  />
                </PressableScale>

                <PressableScale
                  onPress={() => setIsInverted((prev) => !prev)}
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
                    tintColor={isInverted ? colors.accent : colors.text}
                  />
                </PressableScale>
              </View>
            </View>
          )}
        </View>
      )}

      {status === 'ready' && kind === 'text' && (
        <View style={styles.textContainer}>
          <ScrollView
            style={styles.textScroll}
            contentContainerStyle={styles.textContent}
            showsVerticalScrollIndicator={false}>
            <Text selectable style={styles.text}>
              {text || 'This file is empty.'}
            </Text>
          </ScrollView>

          {text ? (
            <View style={styles.textFooter}>
              <PressableScale
                onPress={handleCopyText}
                style={styles.copyButton}
                accessibilityRole="button"
                accessibilityLabel="Copy text to clipboard">
                <SymbolView
                  name={{
                    ios: copied ? 'checkmark' : 'doc.on.doc',
                    android: copied ? 'check' : 'content_copy',
                    web: copied ? 'check' : 'content_copy',
                  }}
                  size={16}
                  tintColor={copied ? colors.success : colors.text}
                />
                <Text style={[styles.copyButtonText, copied && styles.copyButtonTextSuccess]}>
                  {copied ? 'Copied' : 'Copy all'}
                </Text>
              </PressableScale>
            </View>
          ) : null}
        </View>
      )}

      {status === 'ready' && kind === 'sheet' && active && (
        <View style={styles.sheetBody}>
          {sheets.length > 1 && (
            <ScrollView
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

          <ScrollView
            style={styles.sheetScroll}
            contentContainerStyle={styles.sheetContent}
            showsVerticalScrollIndicator={false}>
            <SheetTable sheet={active} />
            {active.truncated && (
              <Text style={styles.truncated}>
                Previewing the first {MAX_ROWS} rows and {MAX_COLS} columns.
              </Text>
            )}
          </ScrollView>
        </View>
      )}

      {/* Password Prompt Modal */}
      <Modal
        visible={isPasswordModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setIsPasswordModalVisible(false)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={styles.modalIcon}>
              <SymbolView
                name={{ ios: 'lock.fill', android: 'lock', web: 'lock' }}
                size={24}
                tintColor={colors.accent}
              />
            </View>
            <Text style={styles.modalTitle}>Password Required</Text>
            <Text style={styles.modalSubtitle}>
              This document is protected. Enter the password to unlock it.
            </Text>

            <TextInput
              secureTextEntry
              autoFocus
              placeholder="Enter password"
              placeholderTextColor={colors.textSecondary}
              value={passwordInput}
              onChangeText={setPasswordInput}
              onSubmitEditing={handleUnlockPassword}
              style={styles.modalInput}
            />

            {passwordError ? <Text style={styles.modalError}>{passwordError}</Text> : null}

            <View style={styles.modalActions}>
              <PressableScale
                onPress={() => setIsPasswordModalVisible(false)}
                style={styles.modalCancelButton}>
                <Text style={styles.modalCancelText}>Cancel</Text>
              </PressableScale>
              <PressableScale
                onPress={handleUnlockPassword}
                style={styles.modalSubmitButton}>
                <Text style={styles.modalSubmitText}>Unlock</Text>
              </PressableScale>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.bg,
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
    color: colors.textSecondary,
    textAlign: 'center',
  },
  externalButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.hairlineSoft,
    marginTop: spacing.sm,
  },
  externalButtonText: {
    ...type.bodySm,
    color: colors.text,
  },
  pdfBody: {
    flex: 1,
    backgroundColor: colors.bg,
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
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.hairline,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.35,
    shadowRadius: 10,
    elevation: 8,
  },
  pageBadge: {
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
    borderRadius: radius.pill,
    backgroundColor: colors.glassWeak,
  },
  pageBadgeText: {
    ...type.label,
    color: colors.text,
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
    backgroundColor: colors.surface,
  },
  hudButtonActive: {
    backgroundColor: colors.accentFaint,
    borderWidth: 1,
    borderColor: colors.accentBorder,
  },
  textContainer: {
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
    color: colors.text,
    lineHeight: 22,
  },
  textFooter: {
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: colors.hairlineSoft,
    flexDirection: 'row',
    justifyContent: 'flex-end',
    backgroundColor: colors.surface,
  },
  copyButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.hairlineSoft,
  },
  copyButtonText: {
    ...type.label,
    color: colors.text,
  },
  copyButtonTextSuccess: {
    color: colors.success,
  },
  sheetBody: {
    flex: 1,
  },
  sheetTabs: {
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
  },
  sheetTab: {
    maxWidth: 180,
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.hairlineSoft,
  },
  sheetTabActive: {
    backgroundColor: colors.accentFaint,
    borderColor: colors.accentBorder,
  },
  sheetTabLabel: {
    ...type.bodySm,
    color: colors.textSecondary,
  },
  sheetTabLabelActive: {
    color: colors.accent,
  },
  sheetScroll: {
    flex: 1,
  },
  sheetContent: {
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.xxl,
  },
  tableRow: {
    flexDirection: 'row',
  },
  tableHeaderRow: {
    backgroundColor: colors.surfaceRaised,
  },
  tableRowAlt: {
    backgroundColor: colors.glassWeak,
  },
  cell: {
    width: CELL_WIDTH,
    paddingHorizontal: spacing.sm,
    paddingVertical: 7,
    ...type.bodySm,
    color: colors.text,
    borderRightWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: colors.hairlineSoft,
  },
  rowNumberCell: {
    width: ROW_NUMBER_WIDTH,
    color: colors.textSecondary,
    textAlign: 'center',
    paddingHorizontal: 0,
  },
  headerCell: {
    ...type.label,
    color: colors.textSecondary,
    textAlign: 'center',
  },
  truncated: {
    ...type.bodySm,
    color: colors.textSecondary,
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
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.hairline,
    alignItems: 'center',
    gap: spacing.sm,
  },
  modalIcon: {
    width: 48,
    height: 48,
    borderRadius: radius.pill,
    backgroundColor: colors.accentFaint,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.xs,
  },
  modalTitle: {
    ...type.heading,
    color: colors.text,
  },
  modalSubtitle: {
    ...type.bodySm,
    color: colors.textSecondary,
    textAlign: 'center',
    marginBottom: spacing.sm,
  },
  modalInput: {
    width: '100%',
    height: 46,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.hairlineSoft,
    paddingHorizontal: spacing.md,
    color: colors.text,
    ...type.body,
  },
  modalError: {
    ...type.bodySm,
    color: colors.danger,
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
    backgroundColor: colors.surface,
  },
  modalCancelText: {
    ...type.label,
    color: colors.textSecondary,
  },
  modalSubmitButton: {
    flex: 1,
    height: 44,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.accent,
  },
  modalSubmitText: {
    ...type.label,
    color: colors.onAccent,
  },
});
