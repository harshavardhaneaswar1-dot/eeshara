/**
 * In-app file picker sheet, built on the phone's own file scan (RecentFiles).
 *
 * Replaces the system document picker as the primary way to hand files to the
 * app: MIUI's "Recent" view hides ordinary Download-folder files, so browsing
 * there is a dead end on half the phones this app runs on. This sheet lists
 * what the device scan sees — WhatsApp, Downloads, everywhere — with search
 * and type chips, and keeps the system picker as an escape hatch for folders
 * the scan does not reach (Drive, freshly copied files).
 *
 * Chat attachments and the Library's playlist CSV import both mount it.
 */

import type { DocumentPickerAsset } from 'expo-document-picker';
import { File } from 'expo-file-system';
import { SymbolView } from 'expo-symbols';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { AnimatedSheet } from '@/components/animated-sheet';
import { PressableScale } from '@/components/pressable-scale';
import {
  fileToChatAsset,
  isSupportedUpload,
  recentFileToAsset,
} from '@/api/chat-attachments';
import {
  fileExtension,
  fileKind,
  isFileAccessGranted,
  listChatAttachableFiles,
  openFileAccessSettings,
  recentFilesSupport,
  type RecentFile,
} from '@/state/recent-files';
import { fonts, radius, spacing, type } from '@/constants/tokens';
import { type ThemeColors, useThemedColors, useThemedStyles } from '@/theme';

/** SAF folder URI the system-picker fallback opens in — Downloads. */
const PICKER_START_URI =
  'content://com.android.externalstorage.documents/document/primary:Download';

type PickKindFilter = 'all' | 'pdf' | 'doc' | 'sheet' | 'text' | 'image';

const KIND_LABEL: Record<PickKindFilter, string> = {
  all: 'All',
  pdf: 'PDF',
  doc: 'Docs',
  sheet: 'Sheets',
  text: 'Text',
  image: 'Images',
};
const KINDS = Object.keys(KIND_LABEL) as PickKindFilter[];

function matchesKind(file: RecentFile, filter: PickKindFilter): boolean {
  const kind = fileKind(file.name, file.mimeType);
  if (filter === 'all') return true;
  if (filter === 'doc') return kind === 'word' || kind === 'slides';
  return kind === filter;
}

/** Short badge text for a file row, e.g. "PDF" or "DOC". */
function badgeText(name: string): string {
  const ext = fileExtension(name);
  if (ext === 'pdf') return 'PDF';
  if (['doc', 'docx', 'odt', 'rtf'].includes(ext)) return 'DOC';
  if (['ppt', 'pptx', 'odp'].includes(ext)) return 'SLIDE';
  if (['xls', 'xlsx', 'csv', 'ods'].includes(ext)) return 'XLS';
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'heic', 'heif', 'bmp'].includes(ext)) return 'IMG';
  if (ext !== '') return ext.slice(0, 4).toUpperCase();
  return 'FILE';
}

function formatBytesSize(bytes: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export type FilePickSheetProps = {
  visible: boolean;
  onClose: () => void;
  /** Allow selecting more than one file at once. */
  multiple?: boolean;
  /** Label for the confirm button. */
  confirmLabel?: string;
  /**
   * Receives the confirmed picks as plain assets — both from the scan and
   * from the system-picker fallback. Unusable types are the caller's call:
   * rows here are already marked with a "can't attach" note.
   */
  onConfirm: (files: DocumentPickerAsset[]) => void;
};

export function FilePickSheet({
  visible,
  onClose,
  multiple = false,
  confirmLabel = 'Attach',
  onConfirm,
}: FilePickSheetProps) {
  const styles = useThemedStyles(stylesFactory);
  const tc = useThemedColors();
  const [files, setFiles] = useState<RecentFile[]>([]);
  // True until the first scan resolves, so an empty phone shows "Scanning…"
  // instead of a wrong "No files match." Later opens refresh in the
  // background — the cached list shows instantly with no spinner.
  const [scanning, setScanning] = useState(true);
  const [needsPermission, setNeedsPermission] = useState(false);
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<PickKindFilter>('all');
  const [picked, setPicked] = useState<Set<string>>(new Set());

  // The scan runs while the sheet slides in; every open re-scans so files
  // copied to the phone moments ago appear without leaving the tab.
  useEffect(() => {
    if (!visible) return;
    let stale = false;
    void (async () => {
      await Promise.resolve();
      if (stale) return;
      setScanning(true);
      setNeedsPermission(false);
      const support = recentFilesSupport();
      const granted = support === 'ready' ? isFileAccessGranted() : false;
      if (stale) return;
      if (!granted) {
        setFiles([]);
        setNeedsPermission(true);
        setScanning(false);
        return;
      }
      try {
        const scanned = await listChatAttachableFiles(300);
        if (stale) return;
        scanned.sort((a, b) => b.modifiedAt - a.modifiedAt);
        setFiles(scanned);
      } catch {
        if (stale) return;
        setFiles([]);
      } finally {
        if (!stale) setScanning(false);
      }
    })();
    return () => {
      stale = true;
    };
  }, [visible]);

  // Drag-dismiss or backdrop tap: drop any unconfirmed selection so the next
  // open starts clean. Confirm clears its own picks.
  const handleClose = useCallback(() => {
    setPicked(new Set());
    onClose();
  }, [onClose]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return files.filter(
      (file) =>
        matchesKind(file, kind) && (needle === '' || file.name.toLowerCase().includes(needle)),
    );
  }, [files, query, kind]);

  const toggle = useCallback(
    (file: RecentFile) => {
      if (!isSupportedUpload(recentFileToAsset(file))) return;
      setPicked((previous) => {
        const next = new Set(previous);
        if (next.has(file.uri)) {
          next.delete(file.uri);
        } else if (multiple) {
          next.add(file.uri);
        } else {
          next.clear();
          next.add(file.uri);
        }
        return next;
      });
    },
    [multiple],
  );

  const confirm = useCallback(() => {
    const chosen = files
      .filter((file) => picked.has(file.uri))
      .map(recentFileToAsset);
    setPicked(new Set());
    onConfirm(chosen);
  }, [files, onConfirm, picked]);

  const browseSystemPicker = useCallback(async () => {
    handleClose();
    try {
      // The overloads want literal true/false, hence the branch.
      const result = multiple
        ? await File.pickFileAsync({
            initialUri: PICKER_START_URI,
            mimeTypes: '*/*',
            multipleFiles: true,
          })
        : await File.pickFileAsync({ initialUri: PICKER_START_URI, mimeTypes: '*/*' });
      if (result.canceled) return;
      const assets = (Array.isArray(result.result) ? result.result : [result.result]).map(
        fileToChatAsset,
      );
      onConfirm(assets);
    } catch {
      // Cancelled or unavailable — the caller sees nothing, which is correct.
    }
  }, [handleClose, multiple, onConfirm]);

  const count = picked.size;
  const renderRow = useCallback(
    (file: RecentFile) => {
      const supported = isSupportedUpload(recentFileToAsset(file));
      const isPicked = picked.has(file.uri);
      const sizeLabel = formatBytesSize(file.size);
      return (
        <PressableScale
          key={file.uri}
          onPress={() => toggle(file)}
          disabled={!supported}
          haptic={false}
          style={[styles.row, isPicked && styles.rowOn]}
          accessibilityRole="button"
          accessibilityLabel={`${file.name} in ${file.folder || 'phone storage'}`}
          accessibilityHint={
            supported ? 'Tap to select this file' : 'Not supported by the chat'
          }
          accessibilityState={{ selected: isPicked, disabled: !supported }}>
          <View style={styles.badge}>
            <Text style={styles.badgeText}>{badgeText(file.name)}</Text>
          </View>
          <View style={styles.rowMain}>
            <Text numberOfLines={1} style={styles.rowName}>
              {file.name}
            </Text>
            <Text numberOfLines={1} style={styles.rowMeta}>
              {(file.folder || 'Phone') + (sizeLabel ? ` · ${sizeLabel}` : '')}
              {supported ? '' : ' · can\'t attach'}
            </Text>
          </View>
          {isPicked && (
            <SymbolView
              name={{
                ios: 'checkmark.circle.fill',
                android: 'check_circle',
                web: 'check_circle',
              }}
              size={20}
              tintColor={tc.accent}
            />
          )}
        </PressableScale>
      );
    },
    [picked, styles, tc.accent, toggle],
  );

  return (
    <AnimatedSheet visible={visible} onClose={handleClose} maxHeight="80%">
      <View style={styles.head}>
        <Text style={styles.title} accessibilityRole="header">
          {multiple ? 'Pick files' : 'Pick a file'}
        </Text>
        <Text style={styles.caption}>
          {scanning
            ? 'Scanning your phone…'
            : `${filtered.length} ${filtered.length === 1 ? 'file' : 'files'} on your phone`}
        </Text>
      </View>
      <TextInput
        style={styles.search}
        value={query}
        onChangeText={setQuery}
        placeholder="Search files…"
        placeholderTextColor={tc.textSecondary}
        autoCorrect={false}
        autoCapitalize="none"
        accessibilityLabel="Search files"
      />
      <View style={styles.chips}>
        {KINDS.map((item) => (
          <PressableScale
            key={item}
            onPress={() => setKind(item)}
            style={[styles.chip, kind === item && styles.chipOn]}
            accessibilityRole="button"
            accessibilityLabel={`Show ${KIND_LABEL[item].toLowerCase()} files`}>
            <Text style={[styles.chipText, kind === item && styles.chipTextOn]}>
              {KIND_LABEL[item]}
            </Text>
          </PressableScale>
        ))}
      </View>
      <ScrollView
        style={styles.list}
        contentContainerStyle={styles.listContent}
        nestedScrollEnabled
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}>
        {scanning && files.length === 0 && <Text style={styles.empty}>Scanning your files…</Text>}
        {!scanning && needsPermission && (
          <View style={styles.permissionWrap}>
            <Text style={styles.empty}>
              {recentFilesSupport() === 'needs-rebuild'
                ? 'File scan needs a development build. Use “Browse other folders…” to pick files now.'
                : 'Allow file access to scan documents and images on your phone.'}
            </Text>
            {recentFilesSupport() !== 'needs-rebuild' && (
              <PressableScale onPress={openFileAccessSettings} style={styles.permissionBtn} accessibilityRole="button" accessibilityLabel="Open file access settings">
                <Text style={styles.permissionBtnText}>Open settings</Text>
              </PressableScale>
            )}
          </View>
        )}
        {!scanning && !needsPermission && filtered.length === 0 && <Text style={styles.empty}>No files match.</Text>}
        {!needsPermission && filtered.length > 0 && filtered.map(renderRow)}
      </ScrollView>
      <View style={styles.footer}>
        <PressableScale
          onPress={() => void browseSystemPicker()}
          style={styles.browse}
          accessibilityRole="button"
          accessibilityLabel="Browse other folders with the system picker">
          <Text style={styles.browseText}>Browse other folders…</Text>
        </PressableScale>
        <PressableScale
          onPress={confirm}
          disabled={count === 0}
          haptic={false}
          style={[styles.confirm, count === 0 && styles.confirmOff]}
          accessibilityRole="button"
          accessibilityLabel={`${confirmLabel} ${count} selected files`}
          accessibilityState={{ disabled: count === 0 }}>
          <Text style={styles.confirmText}>{count > 0 ? `${confirmLabel} ${count}` : confirmLabel}</Text>
        </PressableScale>
      </View>
    </AnimatedSheet>
  );
}

const stylesFactory = (c: ThemeColors) =>
  StyleSheet.create({
    head: {
      gap: 2,
      marginBottom: spacing.sm,
    },
    title: {
      ...type.title,
      color: c.text,
    },
    caption: {
      ...type.bodySm,
      color: c.textSecondary,
    },
    search: {
      minHeight: 44,
      paddingHorizontal: spacing.md,
      borderRadius: radius.md,
      borderWidth: 1,
      borderColor: c.hairlineSoft,
      backgroundColor: c.surface,
      color: c.text,
      fontSize: 16,
      fontFamily: fonts.body,
      marginBottom: spacing.sm,
    },
    chips: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: spacing.xs,
      marginBottom: spacing.sm,
    },
    chip: {
      paddingHorizontal: spacing.sm,
      paddingVertical: 6,
      borderRadius: radius.pill,
      borderWidth: 1,
      borderColor: c.hairlineSoft,
      backgroundColor: c.surface,
    },
    chipOn: {
      borderColor: c.accent,
      backgroundColor: c.accentFaint,
    },
    chipText: {
      ...type.bodySm,
      color: c.textSecondary,
    },
    chipTextOn: {
      ...type.bodySm,
      color: c.accent,
    },
    list: {
      flexGrow: 0,
      maxHeight: 420,
    },
    listContent: {
      gap: spacing.xs,
      paddingBottom: spacing.sm,
    },
    empty: {
      ...type.bodySm,
      color: c.textSecondary,
      textAlign: 'center',
      paddingVertical: spacing.xl,
    },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      padding: spacing.sm,
      borderRadius: radius.md,
      borderWidth: 1,
      borderColor: c.hairlineSoft,
      backgroundColor: c.surface,
    },
    rowOn: {
      borderColor: c.accent,
      backgroundColor: c.accentFaint,
    },
    badge: {
      width: 40,
      height: 40,
      borderRadius: radius.md,
      backgroundColor: c.glassStrong,
      borderWidth: 1,
      borderColor: c.hairlineSoft,
      alignItems: 'center',
      justifyContent: 'center',
    },
    badgeText: {
      ...type.micro,
      color: c.textSecondary,
    },
    rowMain: {
      flex: 1,
      gap: 2,
    },
    rowName: {
      ...type.bodyMedium,
      color: c.text,
    },
    rowMeta: {
      ...type.bodySm,
      color: c.textSecondary,
    },
    footer: {
      flexDirection: 'row',
      gap: spacing.sm,
      paddingTop: spacing.sm,
    },
    browse: {
      flex: 1,
      minHeight: 48,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: spacing.md,
      borderRadius: radius.md,
      borderWidth: 1,
      borderColor: c.hairlineSoft,
    },
    browseText: {
      ...type.bodyMedium,
      color: c.textSecondary,
    },
    confirm: {
      flex: 1,
      minHeight: 48,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: spacing.md,
      borderRadius: radius.md,
      backgroundColor: c.accent,
    },
    confirmOff: {
      opacity: 0.45,
    },
    confirmText: {
      ...type.bodyMedium,
      color: c.accentInk,
    },
    permissionWrap: {
      gap: spacing.sm,
      paddingVertical: spacing.lg,
      alignItems: 'center',
    },
    permissionBtn: {
      minHeight: 44,
      paddingHorizontal: spacing.md,
      borderRadius: radius.md,
      backgroundColor: c.accent,
      alignItems: 'center',
      justifyContent: 'center',
    },
    permissionBtnText: {
      ...type.bodyMedium,
      color: c.accentInk,
    },
  });
