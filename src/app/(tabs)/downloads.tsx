import { RouteErrorFallback } from '@/components/route-error-fallback';
import { AnimatedSheet } from '@/components/animated-sheet';
import { useToast } from '@/components/toast';
import * as Clipboard from 'expo-clipboard';
import { router } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import type { Track } from '@/api/types';
import { EmptyBlock } from '@/components/home/empty-block';
import { PressableScale } from '@/components/pressable-scale';
import { TabScreen } from '@/components/tabs/tab-screen';
import { control, layout, opacity, radius, spacing, type } from '@/constants/tokens';
import { recordError } from '@/state/diagnostics';
import { useDownloads } from '@/state/downloads';
import { usePlayerActions } from '@/state/player';
import { ensureSharedStoragePermission, needsLegacyStoragePermission } from '@/state/shared-storage';
import {
  formatBytes,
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
import {
  getStoredTorrentFiles,
  removeStoredTorrentFile,
  saveStoredTorrentFile,
  type StoredTorrentFile,
} from '@/state/torrents/stored-files';
import { useThemedColors, useThemedStyles, type ThemeColors } from '@/theme';

const AUDIO_FILE_RE = /\.(mp3|m4a|flac|wav|ogg|aac|opus|wma|aiff)$/i;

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

function toLocalFileUri(path: string): string {
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(path)) return path;
  const normalized = path.replace(/\\/g, '/');
  return `file://${normalized.startsWith('/') ? '' : '/'}${normalized}`;
}

function makeTorrentTrack(task: TorrentTask, file: TorrentFile): Track {
  const id = `torrent-${task.id}-${file.index}`;
  return {
    id,
    title: file.name.replace(/\.[^.]+$/, '') || file.name,
    artist: 'Torrent download',
    album: task.name || 'Torrent download',
    artwork: '',
    duration: 0,
    source: 'youtube',
    videoId: `local-${id}`,
  };
}

function makeStoredTorrentTrack(file: StoredTorrentFile): Track {
  const id = `torrent-${file.id}`;
  return {
    id,
    title: file.name.replace(/\.[^.]+$/, '') || file.name,
    artist: 'Torrent download',
    album: file.taskName || 'Torrent download',
    artwork: '',
    duration: 0,
    source: 'youtube',
    videoId: `local-${id}`,
  };
}

function guessMime(name: string): string {
  const ext = name.split('.').pop()?.toLowerCase() ?? '';
  const map: Record<string, string> = {
    mp4: 'video/mp4',
    mkv: 'video/x-matroska',
    webm: 'video/webm',
    mov: 'video/quicktime',
    avi: 'video/x-msvideo',
    m4v: 'video/mp4',
    mp3: 'audio/mpeg',
    m4a: 'audio/mp4',
    flac: 'audio/flac',
    wav: 'audio/wav',
    ogg: 'audio/ogg',
    aac: 'audio/aac',
    opus: 'audio/ogg',
    pdf: 'application/pdf',
    txt: 'text/plain',
    json: 'application/json',
    csv: 'text/csv',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp',
    gif: 'image/gif',
    zip: 'application/zip',
    '7z': 'application/x-7z-compressed',
    rar: 'application/vnd.rar',
    apk: 'application/vnd.android.package-archive',
    doc: 'application/msword',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xls: 'application/vnd.ms-excel',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    ppt: 'application/vnd.ms-powerpoint',
    pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  };
  return map[ext] ?? 'application/octet-stream';
}

function torrentTaskStatus(task: TorrentTask): string {
  switch (task.state) {
    case 'metadata':
      return 'Fetching…';
    case 'checking':
      return 'Checking…';
    case 'paused':
      return 'Paused';
    case 'error':
      return 'Failed';
    default: {
      if (!task.hasMetadata) return 'Starting…';
      const pct = Math.round(Math.max(0, Math.min(1, task.progress)) * 100);
      return `${pct}%`;
    }
  }
}

function torrentTaskMeta(task: TorrentTask): string {
  if (task.state === 'error') return task.error || 'Download failed';
  if (task.totalWanted > 0) {
    return `${formatBytes(task.totalDone)} / ${formatBytes(task.totalWanted)}`;
  }
  if (task.files.length > 0) {
    return `${task.files.length} ${task.files.length === 1 ? 'file' : 'files'}`;
  }
  return 'Torrent download';
}

export default function DownloadsRoute() {
  const c = useThemedColors();
  const styles = useThemedStyles(stylesFactory);
  const toast = useToast();
  const support = torrentSupport();
  const { activeTracks, downloadedTracks, progress, addLocalDownload, toggleDownload } =
    useDownloads();
  const player = usePlayerActions();
  const [magnet, setMagnet] = useState('');
  const [busy, setBusy] = useState(false);
  const [pendingTask, setPendingTask] = useState<TorrentTask | null>(null);
  const [selectedFiles, setSelectedFiles] = useState<Record<number, boolean>>({});
  const [nextBusy, setNextBusy] = useState(false);
  const [taskActionId, setTaskActionId] = useState<string | null>(null);
  const [cancelTarget, setCancelTarget] = useState<TorrentTask | null>(null);
  const [tasks, setTasks] = useState<TorrentTask[]>([]);
  const [storedFiles, setStoredFiles] = useState<StoredTorrentFile[]>([]);
  const storedSignaturesRef = useRef(new Map<string, string>());

  // Android 9 needs the legacy storage permission before torrents can copy
  // completed files into the shared Music, Movies, Pictures and Download folders.
  useEffect(() => {
    if (support !== 'ready' || !needsLegacyStoragePermission()) return;
    void ensureSharedStoragePermission();
  }, [support]);

  // Restore completed torrent files saved by earlier sessions.
  useEffect(() => {
    let cancelled = false;
    getStoredTorrentFiles()
      .then((files) => {
        if (cancelled) return;
        setStoredFiles((previous) => {
          const merged = new Map<string, StoredTorrentFile>();
          for (const file of files) merged.set(file.id, file);
          for (const file of previous) {
            const persisted = merged.get(file.id);
            merged.set(file.id, persisted ? { ...file, downloadedAt: persisted.downloadedAt } : file);
          }
          return [...merged.values()].sort((a, b) => b.downloadedAt - a.downloadedAt);
        });
      })
      .catch((error) => {
        void recordError('Torrent stored-file index', error, 'warning', 'torrent');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Keep live torrent tasks and the pending selection in sync with metadata updates.
  useEffect(() => {
    if (!isTorrentReady()) return;
    let cancelled = false;
    const apply = (list: TorrentTask[]) => {
      setTasks(list);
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

  // Export completed torrent files into the persisted index and register audio
  // with the offline music library so songs appear in the player and Library.
  useEffect(() => {
    for (const task of tasks) {
      for (const file of task.files) {
        if (!file.exportedPath) continue;
        const uri = toLocalFileUri(file.exportedPath);
        const stored: StoredTorrentFile = {
          id: `${task.id}-${file.index}`,
          taskId: task.id,
          taskName: task.name || undefined,
          name: file.name,
          uri,
          size: file.size,
          category: torrentCategory(file.name),
          downloadedAt: Date.now(),
          publicUri: file.publicUri ?? null,
        };
        const signature = [
          stored.uri,
          stored.name,
          stored.category,
          stored.taskName ?? '',
          stored.size,
          stored.publicUri ?? '',
        ].join('|');
        if (storedSignaturesRef.current.get(stored.id) !== signature) {
          storedSignaturesRef.current.set(stored.id, signature);
          void saveStoredTorrentFile(stored)
            .then(() => {
              setStoredFiles((previous) => {
                const existing = previous.find((item) => item.id === stored.id);
                const merged: StoredTorrentFile = {
                  ...stored,
                  downloadedAt: existing?.downloadedAt ?? stored.downloadedAt,
                };
                if (
                  existing &&
                  existing.uri === merged.uri &&
                  existing.size === merged.size &&
                  existing.name === merged.name &&
                  existing.category === merged.category &&
                  (existing.taskName ?? undefined) === (merged.taskName ?? undefined) &&
                  (existing.publicUri ?? null) === (merged.publicUri ?? null)
                ) {
                  return previous;
                }
                return [merged, ...previous.filter((item) => item.id !== stored.id)].sort(
                  (a, b) => b.downloadedAt - a.downloadedAt,
                );
              });
            })
            .catch((error) => {
              storedSignaturesRef.current.delete(stored.id);
              void recordError('Save torrent file index', error, 'error', 'torrent');
            });
        }
        if (AUDIO_FILE_RE.test(file.name)) {
          addLocalDownload(makeTorrentTrack(task, file), uri, file.size, file.publicUri ?? null);
        }
      }
    }
  }, [tasks, addLocalDownload]);

  // Stored audio stays playable after a restart even though native torrent
  // tasks are in-memory only.
  useEffect(() => {
    for (const file of storedFiles) {
      if (!AUDIO_FILE_RE.test(file.name)) continue;
      addLocalDownload(makeStoredTorrentTrack(file), file.uri, file.size, file.publicUri ?? null);
    }
  }, [storedFiles, addLocalDownload]);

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
      toast('Paste failed: Could not read the clipboard.', 'error');
    }
  }, []);

  const onSubmit = useCallback(async () => {
    const value = magnet.trim();
    if (!value) return;
    if (!isMagnetLink(value)) {
      toast('Invalid link: paste a magnet link that starts with magnet:?xt=urn:btih:', 'error');
      return;
    }
    setBusy(true);
    try {
      const task = await startMagnet(value);
      setMagnet('');
      setTasks((previous) => [task, ...previous.filter((item) => item.id !== task.id)]);
      setPendingTask(task);
      setSelectedFiles({});
      setNextBusy(false);
    } catch (e) {
      void recordError('Torrent add magnet', e, 'error', 'torrent');
      const msg = e instanceof Error ? e.message : 'Could not start download.';
      toast(`Could not add download: ${msg}`, 'error');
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
      toast('Select at least one file to download.', 'warning');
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
      toast(`Download: ${msg}`, 'error');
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

  const onPlayDownloaded = useCallback(
    (index: number) => {
      if (index < 0 || index >= downloadedTracks.length) return;
      player.playFromList(downloadedTracks, index);
      router.push('/player');
    },
    [downloadedTracks, player],
  );

  const onOpenStoredFile = useCallback((file: StoredTorrentFile) => {
    router.push({
      pathname: '/file-viewer',
      params: {
        uri: file.uri,
        name: file.name,
        mimeType: guessMime(file.name),
        size: String(file.size),
        modifiedAt: String(file.downloadedAt),
      },
    });
  }, []);

  const onToggleTorrentPause = useCallback(async (task: TorrentTask) => {
    setTaskActionId(task.id);
    try {
      if (task.state === 'paused') await resumeTorrent(task.id);
      else await pauseTorrent(task.id);
      const list = await listTorrents();
      setTasks(list);
      setPendingTask((previous) => {
        if (!previous) return previous;
        return list.find((item) => item.id === previous.id) ?? previous;
      });
    } catch (e) {
      void recordError('Torrent pause or resume', e, 'error', 'torrent');
      const msg = e instanceof Error ? e.message : 'Could not update download.';
      toast(`Download: ${msg}`, 'error');
    } finally {
      setTaskActionId(null);
    }
  }, []);

  const cancelTorrentTask = useCallback(
    async (task: TorrentTask, deleteFiles: boolean) => {
      setTaskActionId(task.id);
      try {
        await removeTorrent(task.id, deleteFiles);
        if (deleteFiles) {
          const storedForTask = storedFiles.filter((file) => file.taskId === task.id);
          const storedIds = new Set<string>(storedForTask.map((file) => file.id));
          const audioTracks = new Map<string, Track>();
          for (const file of task.files) {
            if (!file.exportedPath) continue;
            storedIds.add(`${task.id}-${file.index}`);
            if (!AUDIO_FILE_RE.test(file.name)) continue;
            const track = makeTorrentTrack(task, file);
            audioTracks.set(track.id, track);
          }
          for (const file of storedForTask) {
            if (!AUDIO_FILE_RE.test(file.name)) continue;
            const track = makeStoredTorrentTrack(file);
            if (!audioTracks.has(track.id)) audioTracks.set(track.id, track);
          }
          const downloadedIds = new Set(downloadedTracks.map((track) => track.id));
          for (const track of audioTracks.values()) {
            if (downloadedIds.has(track.id)) toggleDownload(track);
          }
          for (const id of storedIds) {
            storedSignaturesRef.current.delete(id);
            void removeStoredTorrentFile(id).catch((error) => {
              void recordError('Remove torrent file index', error, 'error', 'torrent');
            });
          }
          setStoredFiles((previous) => previous.filter((item) => item.taskId !== task.id));
        }
        setTasks((previous) => previous.filter((item) => item.id !== task.id));
        setPendingTask((previous) => (previous?.id === task.id ? null : previous));
      } catch (e) {
        void recordError('Torrent remove', e, 'error', 'torrent');
        const msg = e instanceof Error ? e.message : 'Could not cancel download.';
        toast(`Download: ${msg}`, 'error');
      } finally {
        setTaskActionId(null);
      }
    },
    [downloadedTracks, storedFiles, toggleDownload],
  );

  const onCancelTorrent = useCallback(
    (task: TorrentTask) => setCancelTarget(task),
    [],
  );

  const activeTorrentTasks = useMemo(
    () => tasks.filter((task) => task.state !== 'finished'),
    [tasks],
  );
  const savedViewerFiles = useMemo(
    () => storedFiles.filter((file) => !AUDIO_FILE_RE.test(file.name)),
    [storedFiles],
  );

  const hasNormalDownloads =
    downloadedTracks.length > 0 ||
    activeTracks.length > 0 ||
    activeTorrentTasks.length > 0 ||
    savedViewerFiles.length > 0;
  const downloadCount =
    downloadedTracks.length +
    activeTracks.length +
    activeTorrentTasks.length +
    savedViewerFiles.length;
  const filesReady = pendingTask ? pendingTask.files.length > 0 : false;
  const nextDisabled = nextBusy || !filesReady || selectedCount === 0;

  return (
    <TabScreen
      header={
        <View style={styles.headerWrap}>
          <Text style={styles.title} accessibilityRole="header">Downloader</Text>
        </View>
      }>
      <ScrollView
        style={styles.list}
        contentContainerStyle={styles.listContent}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled">
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Add a magnet link</Text>
          <Text style={styles.mutedText}>
            Eeshara includes a BitTorrent client. Downloads use your internet data and write
            files to this device&apos;s shared storage. Only download content you have the
            right to download; peer-to-peer traffic is visible to your network and can be
            monitored by your ISP.
          </Text>
          <TextInput
            value={magnet}
            onChangeText={setMagnet}
            accessibilityHint="Paste a magnet link for content you have permission to download."
            placeholder="magnet:?xt=urn:btih:..."
            placeholderTextColor={c.textSecondary}
            autoCapitalize="none"
            autoCorrect={false}
            style={styles.input}
            selectionColor={c.accent}
            accessibilityLabel="Magnet link"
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
                <Text style={styles.countText}>{downloadCount}</Text>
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
                      <PressableScale
                        onPress={() => toggleDownload(track)}
                        hitSlop={8}
                        style={styles.taskActionBtn}
                        accessibilityRole="button"
                        accessibilityLabel={`Cancel download ${track.title}`}>
                        <SymbolView name={{ ios: 'xmark', android: 'close', web: 'close' }} size={18} tintColor={c.textSecondary} />
                      </PressableScale>
                    </View>
                  );
                })}
                {activeTorrentTasks.map((task) => {
                  const actionBusy = taskActionId === task.id;
                  const paused = task.state === 'paused';
                  return (
                    <View key={`torrent-active-${task.id}`} style={styles.downloadRow}>
                      <View style={styles.downloadIcon}>
                        <SymbolView name={{ ios: 'arrow.down.circle', android: 'download', web: 'download' }} size={16} tintColor={c.accent} />
                      </View>
                      <View style={styles.downloadText}>
                        <Text style={styles.downloadTitle} numberOfLines={1}>{task.name || 'Torrent'}</Text>
                        <Text style={styles.downloadMeta} numberOfLines={1}>{torrentTaskMeta(task)}</Text>
                      </View>
                      <Text
                        style={[
                          styles.downloadStatus,
                          task.state === 'error' ? styles.downloadStatusError : styles.downloadStatusActive,
                        ]}
                        numberOfLines={1}>
                        {torrentTaskStatus(task)}
                      </Text>
                      <View style={styles.taskActions}>
                        {task.state !== 'error' ? (
                          <PressableScale
                            onPress={() => void onToggleTorrentPause(task)}
                            disabled={actionBusy}
                            hitSlop={6}
                            style={[styles.taskActionBtn, actionBusy && styles.btnDisabled]}
                            accessibilityRole="button"
                            accessibilityLabel={
                              paused
                                ? `Resume ${task.name || 'download'}`
                                : `Pause ${task.name || 'download'}`
                            }>
                            <SymbolView
                              name={paused
                                ? { ios: 'play.fill', android: 'play_arrow', web: 'play_arrow' }
                                : { ios: 'pause.fill', android: 'pause', web: 'pause' }}
                              size={18}
                              tintColor={c.text}
                            />
                          </PressableScale>
                        ) : null}
                        <PressableScale
                          onPress={() => onCancelTorrent(task)}
                          disabled={actionBusy}
                          hitSlop={6}
                          style={[styles.taskActionBtn, actionBusy && styles.btnDisabled]}
                          accessibilityRole="button"
                          accessibilityLabel={`Cancel ${task.name || 'download'}`}>
                          <SymbolView name={{ ios: 'xmark', android: 'close', web: 'close' }} size={18} tintColor={c.textSecondary} />
                        </PressableScale>
                      </View>
                    </View>
                  );
                })}
                {downloadedTracks.map((track, index) => (
                  <PressableScale
                    key={`done-${track.id}`}
                    onPress={() => onPlayDownloaded(index)}
                    style={styles.downloadRow}
                    accessibilityRole="button"
                    accessibilityLabel={`Play ${track.title}`}>
                    <View style={styles.downloadIcon}>
                      <SymbolView name={{ ios: 'music.note', android: 'music_note', web: 'music_note' }} size={16} tintColor={c.accent} />
                    </View>
                    <View style={styles.downloadText}>
                      <Text style={styles.downloadTitle} numberOfLines={1}>{track.title}</Text>
                      <Text style={styles.downloadMeta} numberOfLines={1}>{track.artist}</Text>
                    </View>
                    <SymbolView
                      name={{ ios: 'play.circle.fill', android: 'play_circle', web: 'play_circle' }}
                      size={22}
                      tintColor={c.accent}
                    />
                  </PressableScale>
                ))}
                {savedViewerFiles.map((file) => {
                  const isVideo = torrentCategory(file.name) === 'videos';
                  return (
                    <PressableScale
                      key={`saved-${file.id}`}
                      onPress={() => onOpenStoredFile(file)}
                      style={styles.downloadRow}
                      accessibilityRole="button"
                      accessibilityLabel={`Open ${file.name}`}>
                      <View style={styles.downloadIcon}>
                        <SymbolView
                          name={isVideo
                            ? { ios: 'video.fill', android: 'movie', web: 'movie' }
                            : { ios: 'doc.fill', android: 'description', web: 'description' }}
                          size={16}
                          tintColor={c.accent}
                        />
                      </View>
                      <View style={styles.downloadText}>
                        <Text style={styles.downloadTitle} numberOfLines={1}>{file.name}</Text>
                        <Text style={styles.downloadMeta} numberOfLines={1}>
                          {categoryLabel(file.name)} · {formatBytes(file.size)}
                        </Text>
                      </View>
                      <SymbolView
                        name={isVideo
                          ? { ios: 'play.circle.fill', android: 'play_circle', web: 'play_circle' }
                          : { ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }}
                        size={isVideo ? 22 : 18}
                        tintColor={isVideo ? c.accent : c.textSecondary}
                      />
                    </PressableScale>
                  );
                })}
              </View>
            )}
          </>
        )}
      </ScrollView>
      <AnimatedSheet visible={cancelTarget !== null} onClose={() => setCancelTarget(null)}>
        <View style={styles.cancelDialog}>
          <Text style={styles.cancelDialogTitle} accessibilityRole="header">Cancel download?</Text>
          <Text style={styles.cancelDialogBody}>Do you want to stop “{cancelTarget?.name || 'this download'}”?</Text>
          <PressableScale onPress={() => setCancelTarget(null)} style={styles.cancelDialogButton} accessibilityRole="button">
            <Text style={styles.cancelDialogButtonText}>Keep downloading</Text>
          </PressableScale>
          <PressableScale onPress={() => { const target = cancelTarget; setCancelTarget(null); if (target) void cancelTorrentTask(target, false); }} style={styles.cancelDialogButton} accessibilityRole="button">
            <Text style={styles.cancelDialogButtonText}>Cancel download</Text>
          </PressableScale>
          <PressableScale onPress={() => { const target = cancelTarget; setCancelTarget(null); if (target) void cancelTorrentTask(target, true); }} style={[styles.cancelDialogButton, styles.cancelDialogDanger]} accessibilityRole="button">
            <Text style={styles.cancelDialogDangerText}>Delete files too</Text>
          </PressableScale>
        </View>
      </AnimatedSheet>
    </TabScreen>
  );
}

const stylesFactory = (c: ThemeColors) => StyleSheet.create({
  cancelDialog: { gap: spacing.sm },
  cancelDialogTitle: { ...type.heading, color: c.text },
  cancelDialogBody: { ...type.bodySm, color: c.textSecondary, marginBottom: spacing.xs },
  cancelDialogButton: { minHeight: control.touch, borderRadius: radius.md2, borderWidth: 1, borderColor: c.hairlineSoft, backgroundColor: c.surface1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.md },
  cancelDialogButtonText: { ...type.bodyMedium, color: c.text },
  cancelDialogDanger: { backgroundColor: c.danger, borderColor: c.danger },
  cancelDialogDangerText: { ...type.bodyMedium, color: c.onAccent },
  headerWrap: {
    gap: spacing.xs,
  },
  title: {
    ...type.display,
    color: c.text,
  },
  label: {
    ...type.bodySm,
    color: c.textSecondary,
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
  downloadStatusError: {
    color: c.danger,
  },
  taskActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xxs,
  },
  taskActionBtn: {
    width: 30,
    height: 30,
    borderRadius: radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
});


export function ErrorBoundary({ error, retry }: { error: Error; retry: () => void }) {
  return <RouteErrorFallback error={error} retry={retry} screen="downloads" />;
}
