import * as Clipboard from 'expo-clipboard';
import { SymbolView } from 'expo-symbols';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { EmptyBlock } from '@/components/home/empty-block';
import { PressableScale } from '@/components/pressable-scale';
import { TabScreen } from '@/components/tabs/tab-screen';
import { control, layout, opacity, radius, spacing, type } from '@/constants/tokens';
import { recordError } from '@/state/diagnostics';
import { useDownloads } from '@/state/downloads';
import { ensureSharedStoragePermission, needsLegacyStoragePermission } from '@/state/shared-storage';
import {
  formatBytes,
  getTorrentFiles,
  isMagnetLink,
  isTorrentReady,
  listTorrents,
  resumeTorrent,
  setTorrentFilePriorities,
  startMagnet,
  subscribeTorrentUpdates,
  torrentCategory,
  torrentSupport,
  type TorrentTask,
} from '@/state/torrents';
import { useThemedColors, useThemedStyles, type ThemeColors } from '@/theme';

function categoryLabel(name: string): string {
  switch (torrentCategory(name)) {
    case 'videos':
      return 'Video';
    case 'songs':
      return 'Audio';
    case 'images':
      return 'Image';
    default:
      return 'File';
  }
}

export default function DownloadsRoute() {
  const c = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const support = torrentSupport();
  const { activeTracks, downloadedTracks, progress } = useDownloads();
  const [magnet, setMagnet] = useState('');
  const [busy, setBusy] = useState(false);
  const [pendingTask, setPendingTask] = useState<TorrentTask | null>(null);
  const [selectedFiles, setSelectedFiles] = useState<Record<number, boolean>>({});
  const [nextBusy, setNextBusy] = useState(false);

  // Android 9 needs the legacy storage permission before torrents can copy
  // completed files into the shared Music, Movies, Pictures and Download folders.
  useEffect(() => {
    if (support !== 'ready' || !needsLegacyStoragePermission()) return;
    void ensureSharedStoragePermission();
  }, [support]);

  // Keep the pending selection in sync with torrent metadata and file updates.
  useEffect(() => {
    if (!isTorrentReady()) return;
    let cancelled = false;
    const apply = (list: TorrentTask[]) => {
      setPendingTask((previous) => {
        if (!previous) return previous;
        return list.find((task) => task.id === previous.id) ?? previous;
      });
    };
    listTorrents()
      .then((list) => {
        if (!cancelled) apply(list);
      })
      .catch((error) => {
        void recordError('Torrent list load', error, 'warning', 'torrent');
      });
    const subscription = subscribeTorrentUpdates((list) => apply(list));
    return () => {
      cancelled = true;
      subscription?.remove();
    };
  }, []);

  const pendingTaskId = pendingTask?.id;
  const pendingHasMetadata = pendingTask?.hasMetadata ?? false;
  const pendingFilesCount = pendingTask?.files.length ?? 0;

  // Some snapshots carry metadata before their file list; fetch it once available.
  useEffect(() => {
    if (!pendingTaskId || !pendingHasMetadata || pendingFilesCount > 0) return;
    let cancelled = false;
    getTorrentFiles(pendingTaskId)
      .then((files) => {
        if (cancelled || files.length === 0) return;
        setPendingTask((previous) =>
          previous && previous.id === pendingTaskId
            ? { ...previous, files, hasMetadata: true, filesCount: files.length }
            : previous,
        );
      })
      .catch((error) => {
        void recordError('Torrent file metadata', error, 'error', 'torrent');
      });
    return () => {
      cancelled = true;
    };
  }, [pendingTaskId, pendingHasMetadata, pendingFilesCount]);

  const selectedCount = useMemo(() => {
    if (!pendingTask) return 0;
    return pendingTask.files.filter((file) => selectedFiles[file.index] ?? file.selected).length;
  }, [pendingTask, selectedFiles]);

  const onPaste = useCallback(async () => {
    try {
      const text = (await Clipboard.getStringAsync()).trim();
      if (text) setMagnet(text);
    } catch (error) {
      void recordError('Torrent paste magnet link', error, 'warning', 'torrent');
      Alert.alert('Paste failed', 'Could not read the clipboard.');
    }
  }, []);

  const onSubmit = useCallback(async () => {
    const value = magnet.trim();
    if (!value) return;
    if (!isMagnetLink(value)) {
      Alert.alert('Invalid link', 'Paste a magnet link that starts with magnet:?xt=urn:btih:');
      return;
    }
    setBusy(true);
    try {
      const task = await startMagnet(value);
      setMagnet('');
      setPendingTask(task);
      setSelectedFiles({});
      setNextBusy(false);
    } catch (e) {
      void recordError('Torrent add magnet', e, 'error', 'torrent');
      const msg = e instanceof Error ? e.message : 'Could not start download.';
      Alert.alert('Could not add download', msg);
    } finally {
      setBusy(false);
    }
  }, [magnet]);

  const onNext = useCallback(async () => {
    if (!pendingTask) return;
    const indexes = pendingTask.files
      .filter((file) => selectedFiles[file.index] ?? file.selected)
      .map((file) => file.index);
    if (indexes.length === 0) {
      Alert.alert('No files selected', 'Select at least one file to download.');
      return;
    }
    setNextBusy(true);
    try {
      await setTorrentFilePriorities(pendingTask.id, indexes);
      if (pendingTask.state === 'paused' || pendingTask.state === 'metadata') {
        await resumeTorrent(pendingTask.id);
      }
      setPendingTask(null);
      setSelectedFiles({});
    } catch (e) {
      void recordError('Torrent file selection', e, 'error', 'torrent');
      const msg = e instanceof Error ? e.message : 'Could not update file selection.';
      Alert.alert('Download', msg);
    } finally {
      setNextBusy(false);
    }
  }, [pendingTask, selectedFiles]);

  const toggleFile = useCallback(
    (index: number, fallback: boolean) => {
      setSelectedFiles((previous) => ({
        ...previous,
        [index]: !(previous[index] ?? fallback),
      }));
    },
    [],
  );

  const hasNormalDownloads = downloadedTracks.length > 0 || activeTracks.length > 0;
  const filesReady = pendingTask ? pendingTask.files.length > 0 : false;
  const nextDisabled = nextBusy || !filesReady || selectedCount === 0;

  return (
    <TabScreen
      showMiniPlayer={false}
      header={
        <View style={styles.headerWrap}>
          <Text style={styles.title} accessibilityRole="header">Downloads</Text>
        </View>
      }>
      <ScrollView
        style={styles.list}
        contentContainerStyle={styles.listContent}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled">
        <View style={styles.card}>
          <TextInput
            value={magnet}
            onChangeText={setMagnet}
            placeholder="magnet:?xt=urn:btih:..."
            placeholderTextColor={c.textSecondary}
            autoCapitalize="none"
            autoCorrect={false}
            style={styles.input}
            selectionColor={c.accent}
            multiline
          />
          <View style={styles.inputActions}>
            <PressableScale
              onPress={() => void onPaste()}
              style={[styles.secondaryBtn, styles.inputBtn]}
              accessibilityRole="button"
              accessibilityLabel="Paste magnet link">
              <SymbolView name={{ ios: 'doc.on.clipboard', android: 'content_paste', web: 'content_paste' }} size={16} tintColor={c.text} />
              <Text style={styles.secondaryBtnText}>Paste</Text>
            </PressableScale>
            <PressableScale
              onPress={() => void onSubmit()}
              disabled={busy || !isTorrentReady()}
              style={[styles.primaryBtn, styles.inputBtn, (busy || !isTorrentReady()) && styles.btnDisabled]}
              accessibilityRole="button"
              accessibilityLabel="OK">
              {busy ? <ActivityIndicator size="small" color={c.onAccent} /> : (
                <SymbolView name={{ ios: 'arrow.down.circle.fill', android: 'download', web: 'download' }} size={16} tintColor={c.onAccent} />
              )}
              <Text style={styles.primaryBtnText}>{busy ? 'Adding…' : 'OK'}</Text>
            </PressableScale>
          </View>
        </View>

        {pendingTask ? (
          <View style={styles.card}>
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle}>Select videos</Text>
              {filesReady ? (
                <Text style={styles.countText}>{selectedCount}/{pendingTask.files.length}</Text>
              ) : null}
            </View>
            {pendingTask.name ? (
              <Text style={styles.taskName} numberOfLines={2}>{pendingTask.name}</Text>
            ) : null}
            {!filesReady ? (
              pendingTask.state === 'error' ? (
                <Text style={styles.errorText}>{pendingTask.error || 'Could not load files.'}</Text>
              ) : (
                <View style={styles.loadingRow}>
                  <ActivityIndicator size="small" color={c.accent} />
                  <Text style={styles.mutedText}>
                    {pendingTask.hasMetadata ? 'Loading files…' : 'Fetching file list…'}
                  </Text>
                </View>
              )
            ) : (
              <View style={styles.fileList}>
                {pendingTask.files.map((file) => {
                  const on = selectedFiles[file.index] ?? file.selected;
                  return (
                    <PressableScale
                      key={`${pendingTask.id}-${file.index}`}
                      onPress={() => toggleFile(file.index, file.selected)}
                      style={[styles.fileRow, on && styles.fileRowOn]}
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked: on }}
                      accessibilityLabel={`${file.name}, ${formatBytes(file.size)}`}>
                      <View style={[styles.checkbox, on && styles.checkboxOn]}>
                        {on ? <SymbolView name={{ ios: 'checkmark', android: 'check', web: 'check' }} size={12} tintColor={c.onAccent} /> : null}
                      </View>
                      <View style={styles.fileTextWrap}>
                        <Text style={[styles.fileName, !on && styles.fileNameOff]} numberOfLines={1}>{file.name}</Text>
                        <Text style={styles.fileMeta}>{formatBytes(file.size)} · {categoryLabel(file.name)}</Text>
                      </View>
                    </PressableScale>
                  );
                })}
              </View>
            )}
            <PressableScale
              onPress={() => void onNext()}
              disabled={nextDisabled}
              style={[styles.primaryBtn, nextDisabled && styles.btnDisabled]}
              accessibilityRole="button"
              accessibilityLabel="Next">
              {nextBusy ? <ActivityIndicator size="small" color={c.onAccent} /> : null}
              <Text style={styles.primaryBtnText}>{nextBusy ? 'Starting…' : 'Next'}</Text>
            </PressableScale>
          </View>
        ) : (
          <>
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle}>Downloads</Text>
              {hasNormalDownloads ? (
                <Text style={styles.countText}>{downloadedTracks.length + activeTracks.length}</Text>
              ) : null}
            </View>
            {!hasNormalDownloads ? (
              <EmptyBlock
                icon={{ ios: 'arrow.down.circle', android: 'download', web: 'download' }}
                title="No downloads yet"
                body="Paste a magnet link above to start a download."
                style={styles.emptyCard}
              />
            ) : (
              <View style={styles.card}>
                {activeTracks.map((track) => {
                  const pct = progress(track.id);
                  return (
                    <View key={`active-${track.id}`} style={styles.downloadRow}>
                      <View style={styles.downloadIcon}>
                        <SymbolView name={{ ios: 'music.note', android: 'music_note', web: 'music_note' }} size={16} tintColor={c.accent} />
                      </View>
                      <View style={styles.downloadText}>
                        <Text style={styles.downloadTitle} numberOfLines={1}>{track.title}</Text>
                        <Text style={styles.downloadMeta} numberOfLines={1}>{track.artist}</Text>
                      </View>
                      <Text style={[styles.downloadStatus, styles.downloadStatusActive]}>
                        {pct >= 0 ? `${Math.round(pct * 100)}%` : 'Downloading'}
                      </Text>
                    </View>
                  );
                })}
                {downloadedTracks.map((track) => (
                  <View key={`done-${track.id}`} style={styles.downloadRow}>
                    <View style={styles.downloadIcon}>
                      <SymbolView name={{ ios: 'music.note', android: 'music_note', web: 'music_note' }} size={16} tintColor={c.accent} />
                    </View>
                    <View style={styles.downloadText}>
                      <Text style={styles.downloadTitle} numberOfLines={1}>{track.title}</Text>
                      <Text style={styles.downloadMeta} numberOfLines={1}>{track.artist}</Text>
                    </View>
                    <Text style={[styles.downloadStatus, styles.downloadStatusDone]}>Downloaded</Text>
                  </View>
                ))}
              </View>
            )}
          </>
        )}
      </ScrollView>
    </TabScreen>
  );
}

const stylesFactory = (c: ThemeColors) => StyleSheet.create({
  headerWrap: {
    gap: spacing.xs,
  },
  title: {
    ...type.display,
    color: c.text,
  },
  list: {
    flex: 1,
    minHeight: 0,
  },
  listContent: {
    flexGrow: 1,
    paddingTop: spacing.xs,
    paddingBottom: layout.miniPlayer + spacing.xl,
    gap: spacing.md,
  },
  emptyCard: {
    flex: 1,
    justifyContent: 'center',
  },
  card: {
    backgroundColor: c.surface1,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
    borderRadius: radius.lg,
    padding: spacing.lg,
    gap: spacing.md,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  sectionTitle: {
    ...type.sectionTitle,
    color: c.text,
  },
  countText: {
    ...type.caption,
    color: c.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  input: {
    minHeight: 56,
    maxHeight: 96,
    borderRadius: radius.md2,
    backgroundColor: c.surface2,
    borderWidth: 1,
    borderColor: c.hairline,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    color: c.text,
    ...type.body,
    textAlignVertical: 'top',
  },
  inputActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  inputBtn: {
    flex: 1,
  },
  secondaryBtn: {
    minHeight: control.touch,
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    backgroundColor: c.glassWeak,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs2,
  },
  secondaryBtnText: {
    ...type.button,
    color: c.text,
  },
  primaryBtn: {
    minHeight: control.touch,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.pill,
    backgroundColor: c.accent,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs2,
  },
  primaryBtnText: {
    ...type.button,
    color: c.onAccent,
  },
  btnDisabled: {
    opacity: opacity.disabled,
  },
  taskName: {
    ...type.bodyMedium,
    color: c.text,
  },
  mutedText: {
    ...type.bodySm,
    color: c.textSecondary,
    flex: 1,
  },
  errorText: {
    ...type.bodySm,
    color: c.danger,
  },
  loadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.xs,
  },
  fileList: {
    gap: spacing.xxs,
  },
  fileRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.xs2,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.sm,
  },
  fileRowOn: {
    backgroundColor: c.accentFaint,
  },
  checkbox: {
    width: 20,
    height: 20,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: c.textSecondary,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'transparent',
  },
  checkboxOn: {
    backgroundColor: c.accent,
    borderColor: c.accent,
  },
  fileTextWrap: {
    flex: 1,
    minWidth: 0,
    gap: 1,
  },
  fileName: {
    ...type.bodySm,
    color: c.text,
  },
  fileNameOff: {
    color: c.textSecondary,
  },
  fileMeta: {
    ...type.caption,
    color: c.textSecondary,
  },
  downloadRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.xs2,
  },
  downloadIcon: {
    width: 34,
    height: 34,
    borderRadius: radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.accentFaint,
    borderWidth: 1,
    borderColor: c.accentLine,
  },
  downloadText: {
    flex: 1,
    minWidth: 0,
    gap: 1,
  },
  downloadTitle: {
    ...type.bodySemiBold,
    color: c.text,
  },
  downloadMeta: {
    ...type.caption,
    color: c.textSecondary,
  },
  downloadStatus: {
    ...type.caption,
    textAlign: 'right',
  },
  downloadStatusActive: {
    color: c.amber,
    fontVariant: ['tabular-nums'],
  },
  downloadStatusDone: {
    color: c.success,
  },
});
