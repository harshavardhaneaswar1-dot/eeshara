import { File as ExpoFile } from 'expo-file-system';
import { useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TurboModuleRegistry,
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

type BetterPdfModule = typeof import('react-native-better-pdf');

/**
 * PDF rendering is a Nitro module: importing it without the native code throws.
 * Expo Router evaluates every route module when it builds the route table, so a
 * top-level import used to take the whole app down in Expo Go (and any build
 * made before the library was added). Resolve it only when the TurboModule is
 * actually present, and keep this screen usable without it.
 */
let PdfView: BetterPdfModule['PdfView'] | null = null;
try {
  if (TurboModuleRegistry.get('NitroModules')) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    PdfView = (require('react-native-better-pdf') as BetterPdfModule).PdfView;
  }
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

/**
 * Parses only the visible corner of each sheet. SheetJS still reads the whole
 * workbook, but the JS-side table never allocates more than 200 × 24 cells.
 */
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
  // Cells are fixed-width by design (a spreadsheet is a grid), but they still
  // need to grow with Dynamic Type or two lines clip at large text sizes.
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

  useEffect(() => {
    if (!uri || kind === 'pdf') return;

    let cancelled = false;

    const read = async () => {
      try {
        // TEMP fixtures live in the JS bundle: read them before touching the
        // filesystem so Android's per-path read permission never applies.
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
    if (kind === 'pdf') return ['PDF', formatSize(size)].filter(Boolean).join(' · ');
    if (kind === 'sheet') {
      const sheetLabel = sheets.length > 1 ? `${sheets.length} sheets` : 'Spreadsheet';
      return [sheetLabel, formatSize(size)].filter(Boolean).join(' · ');
    }
    return ['Text', formatSize(size)].filter(Boolean).join(' · ');
  }, [kind, sheets.length, size]);

  const active = sheets[activeSheet];
  const PdfRenderer = PdfView;

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
      <ScreenHeader
        title={name}
        subtitle={modifiedAt ? `${subtitle} · ${new Date(modifiedAt).toLocaleDateString()}` : subtitle}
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
        </View>
      )}

      {kind === 'pdf' && uri && !PdfRenderer && (
        <View style={styles.center}>
          <EmptyBlock
            icon={{ ios: 'doc.richtext', android: 'picture_as_pdf', web: 'picture_as_pdf' }}
            title="PDF needs the full build"
            body="In-app PDF pages come from the native build. Excel, CSV and text files already open here."
          />
        </View>
      )}

      {kind === 'pdf' && uri && PdfRenderer && status !== 'error' && (
        <View style={styles.pdfBody}>
          <PdfRenderer
            key={`pdf-${retryToken}`}
            source={{ uri }}
            style={styles.pdf}
            colorScheme="dark"
            onLoad={() => setStatus('ready')}
            onError={(error) => {
              setErrorMessage(error.message);
              setStatus('error');
            }}
          />
          {status === 'loading' && (
            <View style={styles.pdfOverlay} pointerEvents="none">
              <ActivityIndicator color={colors.accent} />
              <Text style={styles.loadingLabel}>Opening PDF…</Text>
            </View>
          )}
        </View>
      )}

      {status === 'ready' && kind === 'text' && (
        <ScrollView
          style={styles.textScroll}
          contentContainerStyle={styles.textContent}
          showsVerticalScrollIndicator={false}>
          <Text selectable style={styles.text}>
            {text || 'This file is empty.'}
          </Text>
        </ScrollView>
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
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.bg,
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
});
