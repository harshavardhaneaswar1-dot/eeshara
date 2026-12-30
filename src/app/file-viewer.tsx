import { RouteErrorFallback } from '@/components/route-error-fallback';
import { Image } from 'expo-image';
import * as IntentLauncher from 'expo-intent-launcher';
import * as Linking from 'expo-linking';
import { Stack, useRoute } from 'expo-router';
import * as Sharing from 'expo-sharing';
import { SymbolView } from 'expo-symbols';
import { File as FSFile } from 'expo-file-system';
import mammoth from 'mammoth';
import Papa from 'papaparse';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Alert,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as XLSX from 'xlsx';

import { PressableScale } from '@/components/pressable-scale';
import { FileLoadingSkeleton } from '@/components/files/file-loading-skeleton';
import PdfView from '@/components/files/pdf-view';
import { VideoPreview } from '@/components/files/video-preview';
import { Button } from '@/components/ui';
import { radius, spacing, type } from '@/constants/tokens';
import { fileKind, fileExtension } from '@/state/recent-files';
import { recordError } from '@/state/diagnostics';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';
import {
  indexDocumentText,
  isDocumentIndexed,
  removeIndexedDocument,
} from '@/intelligence/rag/document-store';
import { indexPdfDocument, MAX_PDF_BYTES } from '@/intelligence/rag/pdf-document';

type SearchMatch = { index: number; length: number };
type SheetData = { name: string; rows: string[][] };

function getParam(value: string | string[] | undefined): string {
  return Array.isArray(value) ? (value[0] ?? '') : (value ?? '');
}

function extOf(name: string) { return fileExtension(name).toLowerCase(); }

function isTextLike(name: string, mimeType: string): boolean {
  const kind = fileKind(name, mimeType);
  if (kind === 'text') return true;
  const ext = extOf(name);
  return ['json','xml','csv','tsv','log','md','txt','js','ts','tsx','jsx','py','java','kt','c','cpp','h','css','html','yml','yaml','sh','rb','go','rs','sql','ini','conf','toml'].includes(ext);
}

function isCsvLike(name: string, mimeType: string): boolean {
  const ext = extOf(name);
  return ext === 'csv' || ext === 'tsv' || mimeType.includes('csv') || mimeType.includes('tab-separated');
}

function isXlsxLike(name: string): boolean {
  return ['xls','xlsx','xlsm','ods'].includes(extOf(name));
}

function isDocxLike(name: string): boolean {
  return ['docx'].includes(extOf(name));
}

function isPdfLike(name: string, mimeType: string): boolean {
  return extOf(name) === 'pdf' || mimeType.includes('pdf') || fileKind(name, mimeType) === 'pdf';
}

function mimeTypeForName(name: string): string {
  const map: Record<string, string> = {
    mp4: 'video/mp4', m4v: 'video/mp4', mkv: 'video/x-matroska', webm: 'video/webm', mov: 'video/quicktime',
    avi: 'video/x-msvideo', flv: 'video/x-flv', ts: 'video/mp2t', '3gp': 'video/3gpp', wmv: 'video/x-ms-wmv',
    mp3: 'audio/mpeg', m4a: 'audio/mp4', flac: 'audio/flac', wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg',
    aac: 'audio/aac', opus: 'audio/ogg', wma: 'audio/x-ms-wma', aiff: 'audio/aiff',
    pdf: 'application/pdf', txt: 'text/plain', json: 'application/json', csv: 'text/csv',
    jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif',
    zip: 'application/zip', '7z': 'application/x-7z-compressed', rar: 'application/vnd.rar',
    apk: 'application/vnd.android.package-archive',
  };
  return map[extOf(name)] ?? '';
}

function findMatches(text: string, query: string): SearchMatch[] {
  if (!query.trim()) return [];
  const hay = text.toLowerCase();
  const needle = query.toLowerCase();
  const out: SearchMatch[] = [];
  let at = 0;
  while (at < hay.length) {
    const idx = hay.indexOf(needle, at);
    if (idx === -1) break;
    out.push({ index: idx, length: needle.length });
    at = idx + Math.max(1, needle.length);
    if (out.length >= 500) break;
  }
  return out;
}

function HighlightedText({ text, query, current }: { text: string; query: string; current: number }) {
  const styles = useThemedStyles(stylesFactory);
  const matches = useMemo(() => findMatches(text, query), [text, query]);
  if (matches.length === 0 || !query.trim()) return <Text selectable style={styles.text}>{text}</Text>;
  const parts: ReactNode[] = [];
  let cursor = 0;
  matches.forEach((m, i) => {
    if (m.index > cursor) parts.push(<Text key={`t-${cursor}`} style={styles.text}>{text.slice(cursor, m.index)}</Text>);
    parts.push(<Text key={`m-${i}`} style={[styles.text, i === current ? styles.matchCurrent : styles.match]}>{text.slice(m.index, m.index + m.length)}</Text>);
    cursor = m.index + m.length;
  });
  if (cursor < text.length) parts.push(<Text key={`t-${cursor}`} style={styles.text}>{text.slice(cursor)}</Text>);
  return <Text selectable style={styles.text}>{parts}</Text>;
}

function parseCsv(text: string, name: string): string[][] {
  const delimiter = extOf(name) === 'tsv' ? '\t' : undefined;
  const result = Papa.parse<string[]>(text, { delimiter, skipEmptyLines: true });
  return (result.data as string[][]).slice(0, 1000).map((r) => r.map((c) => String(c ?? '')));
}

async function readFileBase64(uri: string): Promise<string> {
  const file = new FSFile(uri);
  // expo-file-system File API: base64() exists in newer SDKs; fallback to text read as base64 may not work.
  const anyFile = file as any;
  if (typeof anyFile.base64 === 'function') return await anyFile.base64();
  if (typeof anyFile.arrayBuffer === 'function') {
    const buf: ArrayBuffer = await anyFile.arrayBuffer();
    const bytes = new Uint8Array(buf);
    let binary = '';
    for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
    return btoa(binary);
  }
  // last resort: read as text - won't work for binary, but avoid crash
  return '';
}

const PDF_TOO_LARGE_MESSAGE = `This PDF is larger than ${Math.round(MAX_PDF_BYTES / (1024 * 1024))} MB. Add to AI works with smaller PDFs.`;

async function readFileBytes(uri: string): Promise<Uint8Array> {
  const file = new FSFile(uri);
  // Check the reported size before pulling a large file into memory.
  if (typeof file.size === 'number' && file.size > MAX_PDF_BYTES) {
    throw new Error(PDF_TOO_LARGE_MESSAGE);
  }
  const buffer = await file.arrayBuffer();
  if (buffer.byteLength > MAX_PDF_BYTES) {
    throw new Error(PDF_TOO_LARGE_MESSAGE);
  }
  return new Uint8Array(buffer);
}

function parseXlsx(base64: string): { sheets: SheetData[]; truncated: boolean } {
  const wb = XLSX.read(base64, { type: 'base64' });
  let truncated = wb.SheetNames.length > 20;
  const sheets = wb.SheetNames.slice(0, 20).map((name) => {
    const ws = wb.Sheets[name];
    const rows = XLSX.utils.sheet_to_json<string[]>(ws, { header: 1, defval: '' }) as string[][];
    if (rows.length > 500) truncated = true;
    return {
      name,
      rows: rows.slice(0, 500).map((r) => {
        if ((r as any[]).length > 40) truncated = true;
        return (r as any[]).slice(0, 40).map((c) => String(c ?? ''));
      }),
    };
  });
  return { sheets, truncated };
}

function sheetToText(sheets: SheetData[]): string {
  return sheets.map((s) => `# ${s.name}\n` + s.rows.map((r) => r.join('\t')).join('\n')).join('\n\n');
}


export default function FileViewerScreen() {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  // `useLocalSearchParams` runs params through `decodeURIComponent` a second
  // time (expo-router already decodes query values once), which corrupts URIs
  // containing percent-escaped paths (e.g. Expo Go's `%40user%2Fapp` cache
  // dir). Reading the navigation route keeps the properly decoded value.
  const route = useRoute();
  const params = (route.params ?? {}) as { uri?: string; name?: string; mimeType?: string };
  const uri = getParam(params.uri);
  const name = getParam(params.name) || 'File';
  const mimeType = getParam(params.mimeType);
  const mimeHint = mimeType || mimeTypeForName(name);

  const kind = useMemo(() => fileKind(name, mimeType), [name, mimeType]);
  const textLike = useMemo(() => isTextLike(name, mimeType), [name, mimeType]);
  const csvLike = useMemo(() => isCsvLike(name, mimeType), [name, mimeType]);
  const xlsxLike = useMemo(() => isXlsxLike(name), [name]);
  const docxLike = useMemo(() => isDocxLike(name), [name]);
  const pdfLike = useMemo(() => isPdfLike(name, mimeType), [name, mimeType]);

  const [loading, setLoading] = useState(false);
  const [text, setText] = useState<string | null>(null);
  const [sheets, setSheets] = useState<SheetData[]>([]);
  const [sheetIndex, setSheetIndex] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [currentMatch, setCurrentMatch] = useState(0);
  const [landscape, setLandscape] = useState(false);
  const [indexedDocumentState, setIndexedDocumentState] = useState<{
    uri: string;
    indexed: boolean;
  }>({ uri: '', indexed: false });
  const indexedInAi = indexedDocumentState.uri === uri && indexedDocumentState.indexed;
  const [indexingInAi, setIndexingInAi] = useState(false);
  const [indexingLabel, setIndexingLabel] = useState<string | null>(null);
  const [sheetTruncated, setSheetTruncated] = useState(false);
  const indexAbortRef = useRef<AbortController | null>(null);

  useEffect(() => () => indexAbortRef.current?.abort(), []);

  useEffect(() => {
    let cancelled = false;
    if (uri) {
      void isDocumentIndexed(uri).then((indexed) => {
        if (!cancelled) setIndexedDocumentState({ uri, indexed });
      });
    }
    return () => { cancelled = true; };
  }, [uri]);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      if (!uri) return;
      if (!(textLike || csvLike || xlsxLike || docxLike)) return;
      setLoading(true); setError(null);
      try {
        if (xlsxLike) {
          const base64 = await readFileBase64(uri);
          const parsed = parseXlsx(base64);
          if (!cancelled) {
            setSheets(parsed.sheets);
            setSheetTruncated(parsed.truncated);
            setText(sheetToText(parsed.sheets));
          }
        } else if (docxLike) {
          const base64 = await readFileBase64(uri);
          const arrayBuffer = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)).buffer;
          const result = await mammoth.extractRawText({ arrayBuffer });
          if (!cancelled) setText((result.value || '').slice(0, 300000));
        } else {
          const file = new FSFile(uri);
          const content = await file.text();
          if (!cancelled) setText(content.slice(0, 300000));
        }
      } catch (e) {
        void recordError('File viewer read', e, 'error', 'file');
        if (!cancelled) setError(e instanceof Error ? e.message : 'Could not read file.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => { cancelled = true; };
  }, [uri, textLike, csvLike, xlsxLike, docxLike]);

  const searchText = useMemo(() => {
    if (csvLike && text) return text;
    if (xlsxLike) return sheetToText(sheets);
    return text ?? '';
  }, [csvLike, xlsxLike, sheets, text]);

  const matches = useMemo(() => findMatches(searchText, query), [searchText, query]);
  const matchKey = `${query}\0${searchText}`;
  const [prevMatchKey, setPrevMatchKey] = useState(matchKey);
  if (matchKey !== prevMatchKey) {
    setPrevMatchKey(matchKey);
    setCurrentMatch(0);
  }
  const safeCurrentMatch = matches.length === 0 ? 0 : Math.min(currentMatch, matches.length - 1);
  const nextMatch = () => { if (matches.length) setCurrentMatch((safeCurrentMatch + 1) % matches.length); };
  const prevMatch = () => { if (matches.length) setCurrentMatch((safeCurrentMatch - 1 + matches.length) % matches.length); };

  const csvRows = useMemo(() => {
    if (!csvLike || !text) return [] as string[][];
    return parseCsv(text, name);
  }, [csvLike, text, name]);

  const openExternal = async () => {
    if (!uri) return;
    try {
      if (Platform.OS === 'android' && uri.startsWith('content://')) {
        // MediaStore URIs need an explicit grant so the receiving app can read them.
        await IntentLauncher.startActivityAsync('android.intent.action.VIEW', {
          data: uri,
          type: mimeHint || '*/*',
          flags: 1,
        });
        return;
      }
      if (Platform.OS === 'android' && uri.startsWith('file://')) {
        // file:// URIs can't leave the app through Linking on Android 7+; share
        // through expo-sharing's FileProvider so media players can open them.
        if (await Sharing.isAvailableAsync()) {
          await Sharing.shareAsync(uri, { mimeType: mimeHint || undefined, dialogTitle: name });
          return;
        }
      }
      await Linking.openURL(uri);
    } catch (error) {
      void recordError('File viewer external open', error, 'warning', 'file');
      Alert.alert('Could not open file', 'No app on this device can open this file.');
    }
  };

  const showSearch = !!searchText && (textLike || csvLike || xlsxLike || docxLike);
  const canIndexInAi =
    !!uri &&
    (pdfLike || (!!searchText.trim() && (textLike || csvLike || xlsxLike || docxLike)));

  const stopAiIndex = () => {
    indexAbortRef.current?.abort();
  };

  const toggleAiIndex = () => {
    if (!uri || indexingInAi) return;
    const action = async () => {
      const controller = new AbortController();
      indexAbortRef.current = controller;
      const notices: string[] = [];
      const onNotice = (message: string) => {
        if (!notices.includes(message)) notices.push(message);
      };
      if (xlsxLike && sheetTruncated) {
        onNotice('Only the first 20 sheets, 500 rows and 40 columns per sheet were read.');
      }
      setIndexingInAi(true);
      setIndexingLabel(null);
      try {
        if (indexedInAi) {
          await removeIndexedDocument(uri);
          setIndexedDocumentState({ uri, indexed: false });
          Alert.alert('Removed from AI knowledge', 'This file will no longer be used as a document source.');
        } else if (pdfLike) {
          setIndexingLabel('Preparing PDF…');
          const bytes = await readFileBytes(uri);
          if (controller.signal.aborted) throw new Error('PDF reading was cancelled.');
          setIndexingLabel('Reading PDF…');
          const result = await indexPdfDocument({
            name,
            sourceUri: uri,
            bytes,
            signal: controller.signal,
            onNotice,
            onProgress: (progress) => {
              if (progress.stage === 'extract') {
                setIndexingLabel(
                  progress.total > 1
                    ? `Reading ${progress.done}/${progress.total}…`
                    : 'Reading PDF…',
                );
              } else {
                setIndexingLabel('Embedding…');
              }
            },
          });
          setIndexedDocumentState({ uri, indexed: true });
          Alert.alert(
            'Added to AI knowledge',
            `Eeshara indexed ${result.chunkCount} text sections from ${result.pageCount} PDF page${result.pageCount === 1 ? '' : 's'}.${notices.length ? `\n\n${notices.join('\n')}` : ''}`,
          );
        } else {
          const count = await indexDocumentText({
            name,
            sourceUri: uri,
            text: searchText,
            signal: controller.signal,
            onNotice,
          });
          setIndexedDocumentState({ uri, indexed: true });
          Alert.alert(
            'Added to AI knowledge',
            `Eeshara indexed ${count} text sections from this file.${notices.length ? `\n\n${notices.join('\n')}` : ''}`,
          );
        }
      } catch (error) {
        if (controller.signal.aborted) {
          Alert.alert('Reading stopped', 'The file was not added to AI knowledge.');
        } else {
          Alert.alert(
            'Could not update AI knowledge',
            error instanceof Error ? error.message : 'Please try again.',
          );
        }
      } finally {
        if (indexAbortRef.current === controller) indexAbortRef.current = null;
        setIndexingInAi(false);
        setIndexingLabel(null);
      }
    };
    const addMessage = pdfLike
      ? 'Eeshara will send this PDF to Gemini to read its pages (including scanned text), then store searchable text and embeddings on this device. This needs internet and a Gemini API key.'
      : 'Eeshara will store extracted text from this document locally so the assistant can search it in future chats.';
    Alert.alert(
      indexedInAi ? 'Remove from AI knowledge?' : 'Add to AI knowledge?',
      indexedInAi
        ? 'Eeshara will stop retrieving information from this document. The original file will not be deleted.'
        : addMessage,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: indexedInAi ? 'Remove' : 'Add', onPress: () => void action() },
      ],
    );
  };

  return (
    <SafeAreaView style={styles.screen} edges={landscape ? ['left', 'right'] : ['top', 'bottom']}>
      <Stack.Screen options={{ headerShown: false }} />
      {!landscape ? (
        <View style={styles.header}>
          <View style={styles.headerText}>
            <Text numberOfLines={1} style={styles.title}>{name}</Text>
            <Text numberOfLines={1} style={styles.subtitle}>
              {indexingInAi && indexingLabel ? indexingLabel : extOf(name).toUpperCase() || kind}
            </Text>
          </View>
          {canIndexInAi ? (
            <Button
              label={indexingInAi ? 'Stop' : indexedInAi ? 'In AI' : 'Add to AI'}
              variant={indexingInAi || indexedInAi ? 'secondary' : 'primary'}
              onPress={indexingInAi ? stopAiIndex : toggleAiIndex}
            />
          ) : null}
          {showSearch ? (
            <PressableScale onPress={() => setSearchOpen((v) => !v)} style={styles.iconBtn} accessibilityRole="button" accessibilityLabel="Search in file">
              <SymbolView name={{ ios: 'magnifyingglass', android: 'search', web: 'search' }} size={20} tintColor={tc.text} />
            </PressableScale>
          ) : null}
        </View>
      ) : null}

      {searchOpen && showSearch ? (
        <View style={styles.searchBar}>
          <TextInput value={query} onChangeText={setQuery} placeholder="Find in file..." placeholderTextColor={tc.textSecondary} style={styles.searchInput} autoCapitalize="none" autoCorrect={false} />
          <Text style={styles.matchCount}>{matches.length ? `${safeCurrentMatch + 1}/${matches.length}` : '0/0'}</Text>
          <PressableScale onPress={prevMatch} style={styles.navBtn} accessibilityRole="button" accessibilityLabel="Previous match"><SymbolView name={{ ios: 'chevron.up', android: 'keyboard_arrow_up', web: 'keyboard_arrow_up' }} size={16} tintColor={tc.text} /></PressableScale>
          <PressableScale onPress={nextMatch} style={styles.navBtn} accessibilityRole="button" accessibilityLabel="Next match"><SymbolView name={{ ios: 'chevron.down', android: 'keyboard_arrow_down', web: 'keyboard_arrow_down' }} size={16} tintColor={tc.text} /></PressableScale>
        </View>
      ) : null}

      {pdfLike && uri ? (
        PdfView ? (
          <PdfPreview key={uri} uri={uri} onOpenExternal={openExternal} />
        ) : (
          <View style={styles.center}>
            <Text style={styles.fallbackTitle}>PDF preview isn&apos;t available</Text>
            <Text style={styles.fallbackBody}>This PDF can&apos;t be previewed in this build. Open it in another app on your phone, or update Eeshara if you expect in-app preview.</Text>
            <Button label="Open externally" onPress={() => void openExternal()} style={styles.button} />
          </View>
        )
      ) : kind === 'image' && uri ? (
        <View style={styles.imageWrap}><Image source={{ uri }} style={styles.image} contentFit="contain" /></View>
      ) : kind === 'video' && uri ? (
        <VideoPreview
          key={uri}
          uri={uri}
          onOpenExternal={openExternal}
          onLandscapeChange={setLandscape}
        />
      ) : xlsxLike ? (
        <View style={styles.body}>
          {loading ? <FileLoadingSkeleton kind="sheet" />
          : error ? <View style={styles.center}><Text style={styles.errorText}>{error}</Text></View>
          : (
            <>
              {sheets.length > 1 ? (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.sheetTabs} contentContainerStyle={styles.sheetTabsContent}>
                  {sheets.map((s, i) => (
                    <PressableScale key={s.name + i} onPress={() => setSheetIndex(i)} style={[styles.sheetTab, i === sheetIndex && styles.sheetTabActive]} accessibilityRole="tab" accessibilityState={{ selected: i === sheetIndex }} accessibilityLabel={s.name}>
                      <Text style={[styles.sheetTabText, i === sheetIndex && styles.sheetTabTextActive]}>{s.name}</Text>
                    </PressableScale>
                  ))}
                </ScrollView>
              ) : null}
              <ScrollView horizontal>
                <View style={styles.tableWrap}>
                  <ScrollView contentContainerStyle={styles.tableContent} nestedScrollEnabled>
                    {(sheets[sheetIndex]?.rows ?? []).map((row, rIdx) => (
                      <View key={rIdx} style={[styles.tableRow, rIdx === 0 && styles.tableHeaderRow]}>
                        {row.map((cell, cIdx) => (
                          <View key={cIdx} style={styles.tableCell}><Text numberOfLines={3} style={[styles.tableCellText, rIdx === 0 && styles.tableHeaderText]}>{cell}</Text></View>
                        ))}
                      </View>
                    ))}
                  </ScrollView>
                </View>
              </ScrollView>
            </>
          )}
        </View>
      ) : csvLike ? (
        <View style={styles.body}>
          {loading ? <FileLoadingSkeleton kind="sheet" />
          : error ? <View style={styles.center}><Text style={styles.errorText}>{error}</Text></View>
          : (
            <ScrollView horizontal>
              <View style={styles.tableWrap}>
                <ScrollView contentContainerStyle={styles.tableContent} nestedScrollEnabled>
                  {csvRows.map((row, rIdx) => (
                    <View key={rIdx} style={[styles.tableRow, rIdx === 0 && styles.tableHeaderRow]}>
                      {row.map((cell, cIdx) => (
                        <View key={cIdx} style={styles.tableCell}><Text numberOfLines={3} style={[styles.tableCellText, rIdx === 0 && styles.tableHeaderText]}>{cell}</Text></View>
                      ))}
                    </View>
                  ))}
                </ScrollView>
              </View>
            </ScrollView>
          )}
        </View>
      ) : textLike || docxLike ? (
        <View style={styles.body}>
          {loading ? <FileLoadingSkeleton kind="text" />
          : error ? <View style={styles.center}><Text style={styles.errorText}>{error}</Text></View>
          : <ScrollView contentContainerStyle={styles.textContent}><HighlightedText text={text ?? ''} query={query} current={safeCurrentMatch} /></ScrollView>}
        </View>
      ) : (
        <View style={styles.center}>
          <SymbolView name={{ ios: 'doc', android: 'description', web: 'description' }} size={28} tintColor={tc.textSecondary} />
          <Text style={styles.fallbackTitle}>
            {kind === 'audio' || kind === 'video' ? 'No in-app player for this format' : 'Viewer not available yet'}
          </Text>
          <Text style={styles.fallbackBody}>
            {kind === 'audio' || kind === 'video'
              ? 'Open this file in another app on your device to play it.'
              : 'This format is not in the current custom viewer set. PPTX and other formats can be opened externally.'}
          </Text>
          <Button label="Open externally" onPress={() => void openExternal()} style={styles.button} />
        </View>
      )}
    </SafeAreaView>
  );
}

function PdfPreview({
  uri,
  onOpenExternal,
}: {
  uri: string;
  onOpenExternal: () => Promise<void>;
}) {
  const tc = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [message, setMessage] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  if (status === 'error') {
    return (
      <View style={styles.center}>
        <View style={styles.pdfErrorIcon}>
          <SymbolView
            name={{ ios: 'exclamationmark.triangle.fill', android: 'warning', web: 'warning' }}
            size={26}
            tintColor={tc.warning}
          />
        </View>
        <Text style={styles.fallbackTitle}>Couldn&apos;t open this PDF</Text>
        <Text style={styles.fallbackBody}>
          {message ??
            'The file may be corrupted or password-protected. You can still open it in another app.'}
        </Text>
        <View style={styles.pdfActions}>
          <Button
            label="Try again"
            onPress={() => {
              setMessage(null);
              setStatus('loading');
              setAttempt((value) => value + 1);
            }}
          />
          <Button
            label="Open externally"
            variant="secondary"
            onPress={() => void onOpenExternal()}
          />
        </View>
      </View>
    );
  }

  return (
    <View style={styles.body}>
      <PdfView
        key={attempt}
        source={{ uri, cache: true }}
        style={styles.pdf}
        trustAllCerts={false}
        onLoadComplete={() => setStatus('ready')}
        onError={(e: any) => {
          void recordError('PDF preview', e, 'error', 'file');
          setMessage(e?.message ?? 'Could not open PDF.');
          setStatus('error');
        }}
      />
      {status === 'loading' ? (
        <View style={styles.pdfLoading}>
          <FileLoadingSkeleton kind="pdf" />
        </View>
      ) : null}
    </View>
  );
}

const stylesFactory = (c: ThemeColors) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: c.bg },
    header: { paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.hairlineSoft, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
    headerText: { flex: 1 },
    title: { ...type.heading, color: c.text },
    subtitle: { ...type.bodySm, color: c.textSecondary, marginTop: 2 },
    iconBtn: { width: 44, height: 44, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center', backgroundColor: c.surface1 },
    searchBar: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, paddingHorizontal: spacing.md, paddingVertical: spacing.xs, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.hairlineSoft },
    searchInput: { flex: 1, height: 44, ...type.body, borderRadius: radius.md2, backgroundColor: c.surface1, borderWidth: 1, borderColor: c.hairlineSoft, paddingHorizontal: spacing.sm, color: c.text },
    matchCount: { ...type.bodySm, color: c.textSecondary, minWidth: 42, textAlign: 'center' },
    navBtn: { width: 44, height: 44, borderRadius: radius.sm, backgroundColor: c.surface1, alignItems: 'center', justifyContent: 'center' },
    body: { flex: 1 },
    center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.sm, padding: spacing.xl },
    textContent: { padding: spacing.md, paddingBottom: spacing.xxl },
    text: { ...type.body, lineHeight: 22, color: c.text },
    match: { backgroundColor: c.accentFaint, color: c.text },
    matchCurrent: { backgroundColor: c.accent, color: c.onAccent },
    imageWrap: { flex: 1, padding: spacing.md },
    image: { flex: 1, width: '100%', borderRadius: radius.lg, backgroundColor: c.surface1 },
    errorText: { ...type.body, color: c.danger, textAlign: 'center' },
    fallbackTitle: { ...type.heading, color: c.text, textAlign: 'center' },
    fallbackBody: { ...type.bodySm, color: c.textSecondary, textAlign: 'center' },
    button: { marginTop: spacing.sm, alignSelf: 'center' },
    pdfActions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: spacing.sm, marginTop: spacing.sm },
    pdfErrorIcon: { width: 56, height: 56, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center', backgroundColor: c.warningSoft, borderWidth: 1, borderColor: c.warningBorder },
    pdfLoading: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: c.bg },
    tableWrap: { minWidth: '100%' },
    tableContent: { padding: spacing.sm },
    tableRow: { flexDirection: 'row', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.hairlineSoft },
    tableHeaderRow: { backgroundColor: c.surface2 },
    tableCell: { width: 140, paddingHorizontal: spacing.sm, paddingVertical: spacing.xs, borderRightWidth: StyleSheet.hairlineWidth, borderRightColor: c.hairlineSoft },
    tableCellText: { ...type.bodySm, color: c.text },
    tableHeaderText: { ...type.bodyMedium, color: c.text },
    sheetTabs: { maxHeight: 52, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.hairlineSoft },
    sheetTabsContent: { paddingHorizontal: spacing.sm, gap: spacing.xs, alignItems: 'center' },
    sheetTab: { minHeight: 40, justifyContent: 'center', paddingHorizontal: spacing.md, paddingVertical: spacing.xs2, borderRadius: radius.pill, backgroundColor: c.surface1 },
    sheetTabActive: { backgroundColor: c.accentFaint },
    sheetTabText: { ...type.bodySm, color: c.textSecondary },
    sheetTabTextActive: { color: c.accent },
    pdf: { flex: 1, width: '100%' },
  });


export function ErrorBoundary({ error, retry }: { error: Error; retry: () => void }) {
  return <RouteErrorFallback error={error} retry={retry} screen="file viewer" />;
}
