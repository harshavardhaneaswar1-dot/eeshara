import * as Clipboard from 'expo-clipboard';
import { SymbolView } from 'expo-symbols';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { EmptyBlock } from '@/components/home/empty-block';
import { PressableScale } from '@/components/pressable-scale';
import { TabScreen } from '@/components/tabs/tab-screen';
import { control, layout, radius, spacing, type } from '@/constants/tokens';
import { useThemedColors, useThemedStyles, type ThemeColors } from '@/theme';
import {
  consumeLastTorrentDiagnostic,
  formatBytes,
  formatSpeed,
  getTorrentFiles,
  isMagnetLink,
  isTorrentReady,
  listTorrents,
  pauseTorrent,
  removeTorrent,
  resumeTorrent,
  setTorrentFilePriorities,
  startMagnet,
  subscribeTorrentUpdates,
  torrentCategory,
  torrentSupport,
  type TorrentFile,
  type TorrentTask,
} from '@/state/torrents';
import { router } from 'expo-router';
import { recordDiagnostic, recordError } from '@/state/diagnostics';
import { useDownloads } from '@/state/downloads';
import type { Track } from '@/api/types';
import { getStoredTorrentFiles, removeStoredTorrentFile, saveStoredTorrentFile, type StoredTorrentFile } from '@/state/torrents/stored-files';

function statusLabel(task: TorrentTask): string {
  switch (task.state) {
    case 'metadata':
      return 'Fetching metadata…';
    case 'checking':
      return 'Checking files…';
    case 'paused':
      return 'Paused';
    case 'finished':
      return 'Completed';
    case 'error':
      return task.error || 'Error';
    case 'downloading':
    default:
      return task.hasMetadata ? 'Downloading' : 'Starting…';
  }
}

function statusColor(task: TorrentTask, c: ThemeColors): string {
  switch (task.state) {
    case 'finished':
      return c.success;
    case 'error':
      return c.danger;
    case 'paused':
      return c.textSecondary;
    case 'metadata':
    case 'checking':
      return c.amber;
    default:
      return c.accent;
  }
}

function toLocalFileUri(path: string): string {
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(path)) return path;
  const normalized = path.replace(/\\/g, '/');
  return `file://${normalized.startsWith('/') ? '' : '/'}${normalized}`;
}

function isAudioTorrentFile(name: string): boolean {
  return /\.(mp3|m4a|flac|wav|ogg|aac|opus|wma|aiff)$/i.test(name);
}

function makeTorrentTrack(task: TorrentTask, file: TorrentFile): Track {
  const id = `torrent-${task.id}-${file.index}`;
  return {
    id,
    title: file.name.replace(/\.[^.]+$/, '') || file.name,
    artist: 'Torrent download',
    album: task.name,
    artwork: '',
    duration: 0,
    source: 'youtube',
    videoId: `local-${id}`,
  };
}

function openExportedFile(file: TorrentFile) {
  if (!file.exportedPath) return;
  const mime = guessMime(file.name);
  router.push({
    pathname: '/file-viewer',
    params: {
      uri: toLocalFileUri(file.exportedPath),
      name: file.name,
      mimeType: mime,
      size: String(file.size),
      modifiedAt: String(Date.now()),
    },
  });
}

function guessMime(name: string): string {
  const ext = name.split('.').pop()?.toLowerCase() ?? '';
  const map: Record<string, string> = {
    mp4: 'video/mp4', mkv: 'video/x-matroska', webm: 'video/webm', mov: 'video/quicktime', avi: 'video/x-msvideo', m4v: 'video/mp4',
    mp3: 'audio/mpeg', m4a: 'audio/mp4', flac: 'audio/flac', wav: 'audio/wav', ogg: 'audio/ogg', aac: 'audio/aac', opus: 'audio/ogg',
    pdf: 'application/pdf', txt: 'text/plain', json: 'application/json', csv: 'text/csv',
    jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif',
    zip: 'application/zip', '7z': 'application/x-7z-compressed', rar: 'application/vnd.rar',
    apk: 'application/vnd.android.package-archive',
    doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    ppt: 'application/vnd.ms-powerpoint', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  };
  return map[ext] ?? 'application/octet-stream';
}

export default function DownloadsRoute() {
  const c = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const support = torrentSupport();
  const { addLocalDownload, toggleDownload } = useDownloads();
  const [magnet, setMagnet] = useState('');
  const [busy, setBusy] = useState(false);
  const [tasks, setTasks] = useState<TorrentTask[]>([]);
  const [storedFiles, setStoredFiles] = useState<StoredTorrentFile[]>([]);
  const storedFileIdsRef = useRef(new Set<string>());
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [fileDraft, setFileDraft] = useState<Record<number, boolean>>({});

  const selectTask = useCallback((taskId: string | null) => {
    setSelectedTaskId(taskId);
    setFileDraft({});
  }, []);

  const refresh = useCallback(async () => {
    if (!isTorrentReady()) return;
    try {
      const list = await listTorrents();
      setTasks(list);
    } catch (error) {
      void recordError('Torrent list refresh', error, 'error', 'torrent');
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    getStoredTorrentFiles()
      .then((files) => {
        if (cancelled) return;
        storedFileIdsRef.current = new Set([...storedFileIdsRef.current, ...files.map((file) => file.id)]);
        setStoredFiles((previous) => {
          const merged = new Map<string, StoredTorrentFile>();
          for (const file of files) merged.set(file.id, file);
          for (const file of previous) merged.set(file.id, file);
          return [...merged.values()].sort((a, b) => b.downloadedAt - a.downloadedAt);
        });
      })
      .catch((error) => { void recordError('Torrent stored-file index', error, 'warning', 'torrent'); });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!isTorrentReady()) return;
    let cancelled = false;
    listTorrents()
      .then((list) => {
        if (!cancelled) setTasks(list);
      })
      .catch((error) => { void recordError('Torrent list load', error, 'error', 'torrent'); });
    const sub = subscribeTorrentUpdates((next) => setTasks(next));
    consumeLastTorrentDiagnostic()
      .then(async (diagnostic) => {
        if (diagnostic) {
          await recordDiagnostic({
            level: 'warning',
            source: 'Torrent native checkpoint',
            message: 'A previous torrent operation saved a diagnostic checkpoint.',
            details: diagnostic,
          });
        }
      })
      .catch((error) => { void recordError('Torrent diagnostics checkpoint', error, 'warning', 'torrent'); });
    return () => {
      cancelled = true;
      sub?.remove();
    };
  }, []);

  // Completed audio files stay private and become ordinary offline tracks in Library → Downloads.
  useEffect(() => {
    for (const task of tasks) {
      for (const file of task.files) {
        if (!file.exportedPath) continue;
        const uri = toLocalFileUri(file.exportedPath);
        const stored: StoredTorrentFile = {
          id: `${task.id}-${file.index}`,
          taskId: task.id,
          name: file.name,
          uri,
          size: file.size,
          category: torrentCategory(file.name),
          downloadedAt: Date.now(),
        };
        if (!storedFileIdsRef.current.has(stored.id)) {
          storedFileIdsRef.current.add(stored.id);
          void saveStoredTorrentFile(stored)
            .then(() => setStoredFiles((previous) => [stored, ...previous.filter((item) => item.id !== stored.id)]))
            .catch((error) => {
              storedFileIdsRef.current.delete(stored.id);
              void recordError('Save torrent file index', error, 'error', 'torrent');
            });
        }
        if (isAudioTorrentFile(file.name)) addLocalDownload(makeTorrentTrack(task, file), uri, file.size);
      }
    }
  }, [tasks, addLocalDownload]);

  const selectedTask = useMemo(
    () => tasks.find((t) => t.id === selectedTaskId) ?? null,
    [tasks, selectedTaskId],
  );

  const effectiveDraft = useMemo(() => {
    const next: Record<number, boolean> = {};
    if (selectedTask) {
      for (const f of selectedTask.files) next[f.index] = fileDraft[f.index] ?? f.selected;
    }
    return next;
  }, [fileDraft, selectedTask]);

  const selectedHasMetadata = selectedTask?.hasMetadata ?? false;
  const selectedFilesCount = selectedTask?.files.length ?? 0;
  const loadingFiles = selectedHasMetadata && selectedFilesCount === 0;

  useEffect(() => {
    if (!selectedTaskId || !selectedHasMetadata || selectedFilesCount > 0) return;
    let cancelled = false;
    const taskId = selectedTaskId;
    getTorrentFiles(taskId)
      .then((files) => {
        if (cancelled) return;
        setTasks((prev) =>
          prev.map((t) =>
            t.id === taskId ? { ...t, files, hasMetadata: files.length > 0, filesCount: files.length } : t,
          ),
        );
      })
      .catch((error) => { void recordError('Torrent file metadata', error, 'error', 'torrent'); });
    return () => {
      cancelled = true;
    };
  }, [selectedTaskId, selectedHasMetadata, selectedFilesCount]);

  const onPaste = useCallback(async () => {
    try {
      const text = (await Clipboard.getStringAsync()).trim();
      if (text) setMagnet(text);
    } catch (error) {
      void recordError('Torrent paste magnet link', error, 'warning', 'torrent');
      Alert.alert('Paste failed', 'Could not read the clipboard.');
    }
  }, []);

  const onAdd = useCallback(async () => {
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
      selectTask(task.id);
      await refresh();
    } catch (e) {
      void recordError('Torrent add magnet', e, 'error', 'torrent');
      const msg = e instanceof Error ? e.message : 'Could not start download.';
      Alert.alert('Could not add download', msg);
    } finally {
      setBusy(false);
    }
  }, [magnet, refresh, selectTask]);

  const onTogglePause = useCallback(async (task: TorrentTask) => {
    try {
      if (task.state === 'paused') await resumeTorrent(task.id);
      else await pauseTorrent(task.id);
      await refresh();
    } catch (e) {
      void recordError('Torrent pause or resume', e, 'error', 'torrent');
      const msg = e instanceof Error ? e.message : 'Action failed.';
      Alert.alert('Download', msg);
    }
  }, [refresh]);

  const onRemove = useCallback((task: TorrentTask) => {
    Alert.alert('Remove download', `Remove "${task.name}"?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: async () => {
          try {
            await removeTorrent(task.id, false);
            if (selectedTaskId === task.id) selectTask(null);
            await refresh();
          } catch (error) {
            void recordError('Torrent remove', error, 'error', 'torrent');
          }
        },
      },
      {
        text: 'Remove + delete files',
        style: 'destructive',
        onPress: async () => {
          try {
            await removeTorrent(task.id, true);
            for (const file of task.files) {
              if (!file.exportedPath) continue;
              if (isAudioTorrentFile(file.name)) toggleDownload(makeTorrentTrack(task, file));
              const storedId = `${task.id}-${file.index}`;
              storedFileIdsRef.current.delete(storedId);
              void removeStoredTorrentFile(storedId).catch((error) => {
                void recordError('Remove torrent file index', error, 'error', 'torrent');
              });
              setStoredFiles((previous) => previous.filter((item) => item.id !== storedId));
            }
            if (selectedTaskId === task.id) selectTask(null);
            await refresh();
          } catch (error) {
            void recordError('Torrent remove and delete', error, 'error', 'torrent');
          }
        },
      },
    ]);
  }, [refresh, selectTask, selectedTaskId, toggleDownload]);

  const onApplySelection = useCallback(async () => {
    if (!selectedTask) return;
    const indexes = Object.entries(effectiveDraft)
      .filter(([, on]) => on)
      .map(([k]) => Number(k));
    if (indexes.length === 0) {
      Alert.alert('No files selected', 'Select at least one file to download.');
      return;
    }
    try {
      await setTorrentFilePriorities(selectedTask.id, indexes);
      if (selectedTask.state === 'paused') await resumeTorrent(selectedTask.id);
      await refresh();
    } catch (e) {
      void recordError('Torrent file selection', e, 'error', 'torrent');
      const msg = e instanceof Error ? e.message : 'Could not update file selection.';
      Alert.alert('Download', msg);
    }
  }, [effectiveDraft, refresh, selectedTask]);

  const toggleFile = useCallback((index: number) => {
    setFileDraft((prev) => ({ ...prev, [index]: !effectiveDraft[index] }));
  }, [effectiveDraft]);

  const selectAllFiles = useCallback((value: boolean) => {
    if (!selectedTask) return;
    const next: Record<number, boolean> = {};
    for (const f of selectedTask.files) next[f.index] = value;
    setFileDraft(next);
  }, [selectedTask]);

  const selectedSize = useMemo(() => {
    if (!selectedTask) return 0;
    return selectedTask.files.reduce((sum, f) => sum + (effectiveDraft[f.index] ? f.size : 0), 0);
  }, [effectiveDraft, selectedTask]);

  const activeCount = tasks.filter((t) => t.state === 'downloading' || t.state === 'metadata' || t.state === 'checking').length;

  const renderTask = ({ item }: { item: TorrentTask }) => {
    const pct = Math.round(Math.max(0, Math.min(1, item.progress)) * 100);
    const done = item.state === 'finished';
    const errored = item.state === 'error';
    const paused = item.state === 'paused';
    const showBar = !done && !errored;
    return (
      <PressableScale
        onPress={() => selectTask(item.id)}
        style={[styles.taskCard, selectedTaskId === item.id && styles.taskCardSelected]}
        accessibilityRole="button"
        accessibilityLabel={`Download ${item.name}`}>
        <View style={styles.taskTop}>
          <View style={styles.taskTitleWrap}>
            <Text style={styles.taskName} numberOfLines={1}>{item.name || 'Torrent'}</Text>
            <Text style={[styles.taskStatus, { color: statusColor(item, c) }]} numberOfLines={1}>
              {statusLabel(item)}{!done && !errored && item.hasMetadata ? ` · ${pct}%` : ''}
            </Text>
          </View>
          <View style={styles.taskActions}>
            {!done && !errored ? (
              <PressableScale
                onPress={() => void onTogglePause(item)}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel={paused ? 'Resume download' : 'Pause download'}
                style={styles.iconAction}>
                <SymbolView
                  name={{ ios: paused ? 'play.fill' : 'pause.fill', android: paused ? 'play_arrow' : 'pause', web: paused ? 'play_arrow' : 'pause' }}
                  size={18}
                  tintColor={c.text}
                />
              </PressableScale>
            ) : null}
            <PressableScale
              onPress={() => onRemove(item)}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Remove download"
              style={styles.iconAction}>
              <SymbolView name={{ ios: 'xmark', android: 'close', web: 'close' }} size={18} tintColor={c.textSecondary} />
            </PressableScale>
          </View>
        </View>

        {showBar ? (
          <View style={styles.progressTrack}>
            <View style={[styles.progressFill, { width: `${pct}%`, backgroundColor: statusColor(item, c) }]} />
          </View>
        ) : null}

        <View style={styles.metaRow}>
          <Text style={styles.metaText}>
            {item.totalWanted > 0 ? `${formatBytes(item.totalDone)} / ${formatBytes(item.totalWanted)}` : formatBytes(item.totalDone)}
          </Text>
          {item.state === 'downloading' ? (
            <Text style={styles.metaText}>{formatSpeed(item.downloadRate)} · {item.peers} peers</Text>
          ) : item.hasMetadata ? (
            <Text style={styles.metaText}>{item.filesCount} files</Text>
          ) : null}
        </View>

        {done && item.files.some((f) => f.exportedPath) ? (
          <View style={styles.doneFiles}>
            {item.files.filter((f) => f.exportedPath).slice(0, 3).map((f) => (
              <PressableScale
                key={`${item.id}-${f.index}`}
                onPress={() => openExportedFile(f)}
                style={styles.openFilePill}
                accessibilityRole="button"
                accessibilityLabel={`Open ${f.name}`}>
                <SymbolView
                  name={{ ios: 'doc.fill', android: 'description', web: 'description' }}
                  size={13}
                  tintColor={c.accent}
                />
                <Text style={styles.openFileText} numberOfLines={1}>{f.name}</Text>
              </PressableScale>
            ))}
            {item.files.filter((f) => f.exportedPath).length > 3 ? (
              <Text style={styles.metaText}>+{item.files.filter((f) => f.exportedPath).length - 3} more</Text>
            ) : null}
          </View>
        ) : null}
      </PressableScale>
    );
  };

  const supportMessage = useMemo(() => {
    switch (support) {
      case 'android-only':
        return 'Torrent downloads are available on Android.';
      case 'android-version':
        return 'Torrent downloads need Android 9 or newer (API 28).';
      case 'needs-rebuild':
        return 'Torrent downloads need a new app build that includes the downloader module.';
      default:
        return null;
    }
  }, [support]);

  return (
    <TabScreen
      contentStyle={styles.screenContent}
      header={
        <View style={styles.headerWrap}>
          <View style={styles.headerTop}>
            <View style={styles.headerTitleWrap}>
              <Text style={styles.title} accessibilityRole="header">Downloads</Text>
              <Text style={styles.subtitle}>Your files, moving at your pace.</Text>
            </View>
            <View style={[
              styles.engineBadge,
              {
                borderColor: support === 'ready' ? c.accentLine : c.hairline,
                backgroundColor: support === 'ready' ? c.accentFaint : c.surface2,
              },
            ]}>
              <SymbolView
                name={{ ios: support === 'ready' ? 'checkmark.circle.fill' : 'exclamationmark.circle', android: support === 'ready' ? 'check_circle' : 'info', web: support === 'ready' ? 'check_circle' : 'info' }}
                size={14}
                tintColor={support === 'ready' ? c.accent : c.textSecondary}
              />
              <Text style={[styles.engineBadgeText, { color: support === 'ready' ? c.accent : c.textSecondary }]}>
                {support === 'ready' ? 'ENGINE READY' : 'ENGINE SETUP'}
              </Text>
            </View>
          </View>
          <View style={styles.headerStats}>
            <View style={styles.headerStat}>
              <Text style={styles.headerStatValue}>{tasks.length}</Text>
              <Text style={styles.headerStatLabel}>TOTAL</Text>
            </View>
            <View style={styles.headerStatDivider} />
            <View style={styles.headerStat}>
              <Text style={styles.headerStatValue}>{activeCount}</Text>
              <Text style={styles.headerStatLabel}>ACTIVE</Text>
            </View>
            <View style={styles.headerStatDivider} />
            <View style={styles.headerStat}>
              <Text style={styles.headerStatValue}>{tasks.filter((task) => task.state === 'finished').length}</Text>
              <Text style={styles.headerStatLabel}>COMPLETED</Text>
            </View>
          </View>
        </View>
      }>
      <View style={styles.split}>
        <View style={styles.topPane}>
          <View style={styles.inputCard}>
            <Text style={styles.sectionLabel}>Magnet link</Text>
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
                style={styles.secondaryBtn}
                accessibilityRole="button"
                accessibilityLabel="Paste magnet link">
                <SymbolView name={{ ios: 'doc.on.clipboard', android: 'content_paste', web: 'content_paste' }} size={16} tintColor={c.text} />
                <Text style={styles.secondaryBtnText}>Paste</Text>
              </PressableScale>
              <PressableScale
                onPress={() => void onAdd()}
                disabled={busy || !isTorrentReady()}
                style={[styles.primaryBtn, (busy || !isTorrentReady()) && styles.btnDisabled]}
                accessibilityRole="button"
                accessibilityLabel="Add magnet link">
                {busy ? <ActivityIndicator size="small" color={c.bg} /> : (
                  <SymbolView name={{ ios: 'arrow.down.circle.fill', android: 'download', web: 'download' }} size={16} tintColor={c.bg} />
                )}
                <Text style={styles.primaryBtnText}>{busy ? 'Adding…' : 'Add'}</Text>
              </PressableScale>
            </View>
            <Text style={styles.saveHint}>
              Completed files stay inside Eeshara&apos;s private storage. Audio is added to Library → Downloads automatically.
            </Text>
            {supportMessage ? <Text style={styles.supportText}>{supportMessage}</Text> : null}
          </View>

          <View style={styles.configCard}>
            <View style={styles.configHeader}>
              <Text style={styles.sectionLabel}>File selection</Text>
              {selectedTask?.hasMetadata ? (
                <View style={styles.configHeaderActions}>
                  <PressableScale onPress={() => selectAllFiles(true)} accessibilityRole="button" accessibilityLabel="Select all files">
                    <Text style={styles.linkText}>All</Text>
                  </PressableScale>
                  <PressableScale onPress={() => selectAllFiles(false)} accessibilityRole="button" accessibilityLabel="Select no files">
                    <Text style={styles.linkText}>None</Text>
                  </PressableScale>
                </View>
              ) : null}
            </View>

            {!selectedTask ? (
              <Text style={styles.mutedBody}>Add a magnet link, or tap a download below to select its files.</Text>
            ) : !selectedTask.hasMetadata ? (
              <View style={styles.metaLoading}>
                <ActivityIndicator size="small" color={c.accent} />
                <Text style={styles.mutedBody}>Metadata received. Choose the files you want, then apply selection to start.</Text>
              </View>
            ) : (
              <>
                <Text style={styles.configName} numberOfLines={2}>{selectedTask.name}</Text>
                <ScrollView style={styles.fileList} contentContainerStyle={styles.fileListContent} showsVerticalScrollIndicator={false}>
                  {selectedTask.files.length === 0 && loadingFiles ? (
                    <ActivityIndicator size="small" color={c.accent} />
                  ) : selectedTask.files.map((file) => {
                    const on = !!effectiveDraft[file.index];
                    const cat = torrentCategory(file.name);
                    return (
                      <PressableScale
                        key={`${selectedTask.id}-${file.index}`}
                        onPress={() => toggleFile(file.index)}
                        style={styles.fileRow}
                        accessibilityRole="checkbox"
                        accessibilityState={{ checked: on }}
                        accessibilityLabel={`${file.name}, ${formatBytes(file.size)}`}>
                        <View style={[styles.checkbox, on && styles.checkboxOn]}>
                          {on ? <SymbolView name={{ ios: 'checkmark', android: 'check', web: 'check' }} size={12} tintColor={c.bg} /> : null}
                        </View>
                        <View style={styles.fileTextWrap}>
                          <Text style={[styles.fileName, !on && styles.fileNameOff]} numberOfLines={1}>{file.name}</Text>
                          <Text style={styles.fileMeta}>{formatBytes(file.size)} · {cat}</Text>
                        </View>
                        {file.done || file.exportedPath ? (
                          <Text style={styles.fileDone}>Done</Text>
                        ) : null}
                      </PressableScale>
                    );
                  })}
                </ScrollView>
                <View style={styles.configFooter}>
                  <Text style={styles.metaText}>Selected: {formatBytes(selectedSize)}</Text>
                  <PressableScale
                    onPress={() => void onApplySelection()}
                    style={styles.applyBtn}
                    accessibilityRole="button"
                    accessibilityLabel="Apply file selection">
                    <Text style={styles.applyBtnText}>Apply selection</Text>
                  </PressableScale>
                </View>
              </>
            )}
          </View>
        </View>

        <View style={styles.bottomPane}>
          <View style={styles.listHeader}>
            <Text style={styles.sectionLabel}>All downloads</Text>
            <Text style={styles.countText}>{tasks.length}{activeCount > 0 ? ` · ${activeCount} active` : ''}</Text>
          </View>
          <FlatList
            data={tasks}
            keyExtractor={(item) => item.id}
            renderItem={renderTask}
            style={styles.list}
            contentContainerStyle={styles.listContent}
            showsVerticalScrollIndicator={false}
            ListEmptyComponent={
              <View style={styles.emptyWrap}>
                <EmptyBlock
                  icon={{ ios: 'arrow.down.circle', android: 'download', web: 'download' }}
                  title="No downloads yet"
                  body="Paste a magnet link above. Only download content you have the right to access."
                />
              </View>
            }
            ListFooterComponent={storedFiles.length > 0 ? (
              <View style={styles.savedFilesWrap}>
                <Text style={styles.savedFilesTitle}>Saved inside Eeshara · {storedFiles.length}</Text>
                {storedFiles.slice(0, 30).map((file) => (
                  <PressableScale
                    key={file.id}
                    onPress={() => router.push({
                      pathname: '/file-viewer',
                      params: {
                        uri: file.uri,
                        name: file.name,
                        mimeType: guessMime(file.name),
                        size: String(file.size),
                        modifiedAt: String(file.downloadedAt),
                      },
                    })}
                    style={styles.savedFileRow}
                    accessibilityRole="button"
                    accessibilityLabel={`Open saved file ${file.name}`}>
                    <SymbolView name={{ ios: 'doc.fill', android: 'description', web: 'description' }} size={15} tintColor={c.accent} />
                    <View style={styles.savedFileText}>
                      <Text numberOfLines={1} style={styles.savedFileName}>{file.name}</Text>
                      <Text style={styles.savedFileMeta}>{file.category} · {formatBytes(file.size)}</Text>
                    </View>
                  </PressableScale>
                ))}
                {storedFiles.length > 30 ? <Text style={styles.metaText}>Showing the latest 30 saved files.</Text> : null}
              </View>
            ) : undefined}
          />
        </View>
      </View>
    </TabScreen>
  );
}

const stylesFactory = (c: ThemeColors) => StyleSheet.create({
  screenContent: {
    paddingHorizontal: 0,
  },
  headerWrap: {
    gap: spacing.sm,
    paddingBottom: spacing.xs,
  },
  headerTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  headerTitleWrap: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  engineBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: spacing.sm,
    paddingVertical: 6,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  engineBadgeText: {
    ...type.caption,
    fontWeight: '700',
    letterSpacing: 0.35,
  },
  headerStats: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.lg,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    borderRadius: radius.lg,
    backgroundColor: c.surface1,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
  },
  headerStat: {
    flex: 1,
    gap: 1,
  },
  headerStatValue: {
    ...type.bodyMedium,
    color: c.text,
    fontVariant: ['tabular-nums'],
  },
  headerStatLabel: {
    ...type.caption,
    color: c.textSecondary,
    letterSpacing: 0.6,
  },
  headerStatDivider: {
    width: 1,
    height: 26,
    backgroundColor: c.hairlineSoft,
  },
  title: {
    ...type.display,
    color: c.text,
  },
  subtitle: {
    ...type.bodySm,
    color: c.textSecondary,
  },
  split: {
    flex: 1,
    gap: 0,
  },
  topPane: {
    flex: 1,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.sm,
    gap: spacing.sm,
    minHeight: 0,
  },
  bottomPane: {
    flex: 1,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    paddingBottom: spacing.xs,
    borderTopWidth: 1,
    borderTopColor: c.hairlineSoft,
    minHeight: 0,
  },
  inputCard: {
    backgroundColor: c.surface1,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
    borderRadius: radius.xl,
    padding: spacing.md,
    gap: spacing.sm,
  },
  sectionLabel: {
    ...type.label,
    color: c.textSecondary,
    textTransform: 'uppercase',
    letterSpacing: 0.8,
  },
  input: {
    minHeight: 56,
    maxHeight: 84,
    borderRadius: radius.lg,
    backgroundColor: c.surface2,
    borderWidth: 1,
    borderColor: c.hairline,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    color: c.text,
    ...type.body,
  },
  inputActions: {
    flexDirection: 'row',
    gap: spacing.sm,
    alignItems: 'center',
  },
  secondaryBtn: {
    minHeight: control.md,
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    backgroundColor: c.surface2,
    borderWidth: 1,
    borderColor: c.hairline,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  secondaryBtnText: {
    ...type.label,
    color: c.text,
  },
  primaryBtn: {
    minHeight: control.md,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.pill,
    backgroundColor: c.accent,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    marginLeft: 'auto',
  },
  primaryBtnText: {
    ...type.label,
    color: c.bg,
  },
  btnDisabled: {
    opacity: 0.5,
  },
  saveHint: {
    ...type.caption,
    color: c.textSecondary,
  },
  saveHintStrong: {
    color: c.textSecondary,
  },
  supportText: {
    ...type.bodySm,
    color: c.amber,
  },
  configCard: {
    flex: 1,
    minHeight: 0,
    backgroundColor: c.surface1,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
    borderRadius: radius.xl,
    padding: spacing.md,
    gap: spacing.sm,
  },
  configHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  configHeaderActions: {
    flexDirection: 'row',
    gap: spacing.md,
  },
  linkText: {
    ...type.label,
    color: c.accent,
  },
  configName: {
    ...type.bodyMedium,
    color: c.text,
  },
  mutedBody: {
    ...type.bodySm,
    color: c.textSecondary,
  },
  metaLoading: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.sm,
  },
  fileList: {
    flex: 1,
    minHeight: 0,
  },
  fileListContent: {
    gap: spacing.xs,
    paddingVertical: 2,
  },
  fileRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: 6,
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
    marginTop: 1,
  },
  fileDone: {
    ...type.caption,
    color: c.success,
  },
  configFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    paddingTop: spacing.xs,
    borderTopWidth: 1,
    borderTopColor: c.hairlineSoft,
  },
  metaText: {
    ...type.caption,
    color: c.textSecondary,
  },
  applyBtn: {
    minHeight: 36,
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    backgroundColor: c.accentSoft,
    borderWidth: 1,
    borderColor: c.accentLine,
    alignItems: 'center',
    justifyContent: 'center',
  },
  applyBtnText: {
    ...type.label,
    color: c.accent,
  },
  listHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    marginBottom: spacing.sm,
  },
  countText: {
    ...type.caption,
    color: c.textSecondary,
  },
  list: {
    flex: 1,
    minHeight: 0,
  },
  savedFilesWrap: {
    marginTop: spacing.lg,
    padding: spacing.md,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: c.hairline,
    backgroundColor: c.surface1,
    gap: spacing.sm,
  },
  savedFilesTitle: { ...type.bodySemiBold, color: c.text },
  savedFileRow: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.xs,
  },
  savedFileText: { flex: 1, minWidth: 0, gap: 2 },
  savedFileName: { ...type.bodySm, color: c.text },
  savedFileMeta: { ...type.caption, color: c.textSecondary },
  listContent: {
    gap: spacing.sm,
    paddingBottom: layout.miniPlayer + spacing.xl,
  },
  taskCard: {
    backgroundColor: c.surface1,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
    borderRadius: radius.lg,
    padding: spacing.md,
    gap: spacing.sm,
  },
  taskCardSelected: {
    borderColor: c.accentLine,
    backgroundColor: c.surface2,
  },
  taskTop: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
  },
  taskTitleWrap: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  taskName: {
    ...type.bodyMedium,
    color: c.text,
  },
  taskStatus: {
    ...type.caption,
    color: c.textSecondary,
  },
  taskActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  iconAction: {
    width: 32,
    height: 32,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.surface2,
  },
  progressTrack: {
    height: 6,
    borderRadius: radius.pill,
    backgroundColor: c.glassWeak,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: radius.pill,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  doneFiles: {
    gap: 6,
    paddingTop: 2,
  },
  openFilePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 6,
    paddingHorizontal: spacing.sm,
    backgroundColor: c.accentFaint,
    borderRadius: radius.md,
    alignSelf: 'flex-start',
    maxWidth: '100%',
  },
  openFileText: {
    ...type.caption,
    color: c.accent,
    flexShrink: 1,
  },
  emptyWrap: {
    paddingVertical: spacing.lg,
  },
});
