import AsyncStorage from '@react-native-async-storage/async-storage';
import { File } from 'expo-file-system';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

import { resolveStreamUrl } from '@/api/stream';
import type { Track } from '@/api/types';
import {
  DOWNLOADS_KEY,
  downloadFileForTrack,
  downloadsDir,
  loadDownloadIndex,
  type DownloadEntry,
} from '@/state/download-index';
import { registerReset } from '@/state/reset';
import { recordError } from '@/state/diagnostics';
import { publishDownloadedAudio } from '@/state/torrents';

export type DownloadStatus = 'none' | 'downloading' | 'done' | 'error';

/** Sensible cap: 100 offline tracks (each ~3–10 MB → tens of MB on disk). */
const MAX_DOWNLOADS = 100;

type DownloadsContextValue = {
  status: (id: string) => DownloadStatus;
  /**
   * Fraction complete from 0 to 1, or -1 when the server did not report a
   * content length (the native download then has no percentage to show).
   */
  progress: (id: string) => number;
  toggleDownload: (track: Track) => void;
  /** Downloads several tracks with limited concurrency. Resolves when all settle. */
  downloadMany: (
    tracks: readonly Track[],
    concurrency?: number,
  ) => Promise<{ started: number; done: number; failed: number }>;
  /** Tracks with an in-flight download, in the order they were started. */
  activeTracks: Track[];
  downloadedTracks: Track[];
  /** Local file URI for a downloaded track, or null. Extra for playback UI. */
  localUri: (id: string) => string | null;
  /** Register a completed file already stored in the app's private directory. */
  addLocalDownload: (track: Track, localUri: string, size?: number | null) => void;
};

const DownloadsContext = createContext<DownloadsContextValue | null>(null);

type DownloadsActionsValue = {
  /** Start, cancel or remove the download for one track. */
  toggleDownload: (track: Track) => void;
  /** Batch-download with a worker pool, for "download all" surfaces. */
  downloadMany: (
    tracks: readonly Track[],
    concurrency?: number,
  ) => Promise<{ started: number; done: number; failed: number }>;
};

/**
 * Stable action-only subscription. Surfaces that add music to the library
 * (chat tools) need the callbacks but must not re-render on progress ticks.
 */
const DownloadsActionsContext = createContext<DownloadsActionsValue | null>(null);

type DownloadsShelfValue = {
  downloadedTracks: Track[];
  activeTracks: Track[];
};

/**
 * Narrow subscription for surfaces that only need the track lists (Home's
 * Downloads shelf). `useDownloads()` changes identity on every progress tick,
 * which would re-render every card on Home while bytes are moving.
 */
const DownloadsShelfContext = createContext<DownloadsShelfValue | null>(null);

function deleteFileForTrack(trackId: string): void {
  try {
    const file = downloadFileForTrack(trackId);
    if (file.exists) file.delete();
  } catch {
    // file deletion is best-effort
  }
}

export function DownloadsProvider({ children }: { children: ReactNode }) {
  const [entries, setEntries] = useState<DownloadEntry[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [activeIds, setActiveIds] = useState<Record<string, boolean>>({});
  const [activeTrackMap, setActiveTrackMap] = useState<Record<string, Track>>({});
  const [progressMap, setProgressMap] = useState<Record<string, number>>({});
  const [errorIds, setErrorIds] = useState<Record<string, boolean>>({});
  const controllers = useRef(new Map<string, AbortController>());
  const lastEmitted = useRef<Record<string, number>>({});
  const entriesRef = useRef<DownloadEntry[]>([]);
  useEffect(() => {
    entriesRef.current = entries;
  }, [entries]);

  // Hydrate the index, dropping rows whose files are gone so a track whose
  // audio was deleted (OS purge, reset) never reports a phantom `done`.
  useEffect(() => {
    let cancelled = false;
    loadDownloadIndex()
      .then((items) => {
        if (cancelled) return;
        const verified = items.filter((entry) => {
          try {
            return new File(entry.localUri).exists;
          } catch {
            return false;
          }
        });
        if (!cancelled) {
          // Preserve any local torrent imports or fast downloads that completed while the index was hydrating.
          const merged = [
            ...entriesRef.current,
            ...verified.filter((entry) => !entriesRef.current.some((current) => current.track.id === entry.track.id)),
          ];
          entriesRef.current = merged;
          setEntries(merged);
          setLoaded(true);
        }
      })
      .catch((error) => {
        void recordError('Download index hydration', error, 'warning', 'storage');
        if (!cancelled) setLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Persist after hydration so the initial load never clobbers stored data.
  useEffect(() => {
    if (!loaded) return;
    AsyncStorage.setItem(DOWNLOADS_KEY, JSON.stringify(entries)).catch((error) => {
      void recordError('Download index persistence', error, 'warning', 'storage');
    });
  }, [entries, loaded]);

  // Abort in-flight downloads on unmount (fast refresh / tree teardown).
  useEffect(() => {
    const pending = controllers.current;
    return () => {
      for (const controller of pending.values()) {
        try {
          controller.abort();
        } catch {
          // abort is best-effort
        }
      }
      pending.clear();
    };
  }, []);

  // "Reset app" deletes the downloads directory on disk. This provider is
  // mounted in the root layout and outlives the navigation that follows, so the
  // index rows have to leave memory too — otherwise the next `toggleDownload`
  // re-persists the pre-reset index over the wipe. In-flight transfers are
  // aborted first: their `finally` would otherwise re-add an entry for a file
  // that reset just deleted.
  useEffect(
    () =>
      registerReset(() => {
        for (const controller of controllers.current.values()) {
          try {
            controller.abort();
          } catch {
            // abort is best-effort
          }
        }
        controllers.current.clear();
        lastEmitted.current = {};
        entriesRef.current = [];
        setEntries([]);
        setActiveIds({});
        setActiveTrackMap({});
        setProgressMap({});
        setErrorIds({});
      }),
    [],
  );

  const removeDownload = useCallback((trackId: string) => {
    const existing = entriesRef.current.find((entry) => entry.track.id === trackId);
    if (existing) {
      try {
        const file = new File(existing.localUri);
        if (file.exists) file.delete();
      } catch {
        // File cleanup is best-effort; the index row is still removed.
      }
    }
    deleteFileForTrack(trackId);
    // Sync the ref source of truth immediately: the effect mirror lags a
    // render, so a rapid remove→re-download would otherwise see stale rows.
    const nextEntries = entriesRef.current.filter((entry) => entry.track.id !== trackId);
    entriesRef.current = nextEntries;
    setEntries(nextEntries);
    setErrorIds((prev) => {
      if (!prev[trackId]) return prev;
      const next = { ...prev };
      delete next[trackId];
      return next;
    });
  }, []);

  /**
   * Starts one download and resolves when it settles: true when stored,
   * false when it failed, was cancelled, or was already covered by another
   * entry/in-flight task at call time.
   */
  const runDownload = useCallback((track: Track): Promise<boolean> => {
    const id = track.id;
    if (controllers.current.has(id)) return Promise.resolve(false);
    if (entriesRef.current.some((entry) => entry.track.id === id)) return Promise.resolve(false);

    const controller = new AbortController();
    controllers.current.set(id, controller);
    lastEmitted.current[id] = 0;
    setActiveIds((prev) => ({ ...prev, [id]: true }));
    setActiveTrackMap((prev) => ({ ...prev, [id]: track }));
    setProgressMap((prev) => ({ ...prev, [id]: 0 }));
    setErrorIds((prev) => {
      if (!prev[id]) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });

    return (async (): Promise<boolean> => {
      try {
        const { url } = await resolveStreamUrl(track);
        if (controller.signal.aborted) return false;

        const dir = downloadsDir();
        try {
          if (!dir.exists) dir.create();
        } catch {
          throw new Error('Could not access offline storage.');
        }

        const dest = downloadFileForTrack(id);
        try {
          if (dest.exists) dest.delete();
        } catch {
          // stale partials are best-effort
        }

        const file = await File.downloadFileAsync(url, dest, {
          idempotent: true,
          signal: controller.signal,
          onProgress: ({ bytesWritten, totalBytes }) => {
            // Native reports -1 when the response carries no Content-Length.
            // Keep that as -1 so the UI can show an indeterminate state
            // instead of a bar frozen at 0%.
            const fraction =
              totalBytes > 0 ? Math.min(Math.max(bytesWritten / totalBytes, 0), 1) : -1;
            const rounded = fraction < 0 ? -1 : Math.round(fraction * 100) / 100;
            if (lastEmitted.current[id] !== rounded) {
              lastEmitted.current[id] = rounded;
              setProgressMap((prev) => ({ ...prev, [id]: rounded }));
            }
          },
        });
        if (controller.signal.aborted) return false;

        try {
          await publishDownloadedAudio(file.uri, `${track.artist} - ${track.title}.m4a`);
        } catch (error) {
          // Keep the private offline copy playable even if shared publishing fails.
          void recordError('Publish downloaded music', error, 'warning', 'storage');
        }

        const size = typeof file.size === 'number' && file.size > 0 ? file.size : null;
        const entry: DownloadEntry = {
          track,
          localUri: file.uri,
          downloadedAt: Date.now(),
          size,
        };
        const previous = entriesRef.current.filter((item) => item.track.id !== id);
        const next = [entry, ...previous].slice(0, MAX_DOWNLOADS);
        const evicted = previous.slice(Math.max(MAX_DOWNLOADS - 1, 0));
        for (const item of evicted) deleteFileForTrack(item.track.id);
        entriesRef.current = next;
        setEntries(next);
        return true;
      } catch (error) {
        if (controller.signal.aborted) {
          deleteFileForTrack(id);
          return false;
        }
        void recordError('Music download', error, 'error', 'download');
        deleteFileForTrack(id);
        setErrorIds((prev) => ({ ...prev, [id]: true }));
        return false;
      } finally {
        controllers.current.delete(id);
        delete lastEmitted.current[id];
        setActiveIds((prev) => {
          if (!prev[id]) return prev;
          const next = { ...prev };
          delete next[id];
          return next;
        });
        setActiveTrackMap((prev) => {
          if (!(id in prev)) return prev;
          const next = { ...prev };
          delete next[id];
          return next;
        });
        setProgressMap((prev) => {
          if (!(id in prev)) return prev;
          const next = { ...prev };
          delete next[id];
          return next;
        });
      }
    })();
  }, []);

  const toggleDownload = useCallback(
    (track: Track) => {
      const id = track.id;
      // Cancel an in-flight download.
      const controller = controllers.current.get(id);
      if (controller) {
        try {
          controller.abort();
        } catch {
          // abort is best-effort
        }
        // Drop the controller synchronously: until its finally runs the map
        // still holds it, so a cancel→restart would read as a second cancel
        // instead of a fresh start. Clear the UI state optimistically too —
        // the aborted task's finally only removes what is still there.
        controllers.current.delete(id);
        delete lastEmitted.current[id];
        setActiveIds((prev) => {
          if (!prev[id]) return prev;
          const next = { ...prev };
          delete next[id];
          return next;
        });
        setActiveTrackMap((prev) => {
          if (!(id in prev)) return prev;
          const next = { ...prev };
          delete next[id];
          return next;
        });
        setProgressMap((prev) => {
          if (!(id in prev)) return prev;
          const next = { ...prev };
          delete next[id];
          return next;
        });
        return;
      }
      if (entriesRef.current.some((entry) => entry.track.id === id)) {
        removeDownload(id);
        return;
      }
      runDownload(track);
    },
    [removeDownload, runDownload],
  );

  /**
   * Batch download with a small worker pool — firing every track at once
   * would open hundreds of sockets and starve both the network and the UI.
   * Already-downloaded and in-flight tracks are filtered up front, and the
   * MAX_DOWNLOADS cap bounds how many can even start. Resolves with counts
   * once every started download has settled.
   */
  const downloadMany = useCallback(
    async (tracks: readonly Track[], concurrency = 3) => {
      const pending = tracks.filter(
        (track) =>
          !controllers.current.has(track.id) &&
          !entriesRef.current.some((entry) => entry.track.id === track.id),
      );
      const budget = Math.max(MAX_DOWNLOADS - entriesRef.current.length, 0);
      const queue = pending.slice(0, budget);
      let cursor = 0;
      let done = 0;
      let failed = 0;
      const worker = async () => {
        while (cursor < queue.length) {
          const track = queue[cursor];
          cursor += 1;
          if (await runDownload(track)) done += 1;
          else failed += 1;
        }
      };
      await Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, worker));
      return { started: queue.length, done, failed };
    },
    [runDownload],
  );

  const addLocalDownload = useCallback((track: Track, localUri: string, size: number | null = null) => {
    const existing = entriesRef.current.find((entry) => entry.track.id === track.id);
    if (existing) {
      if (existing.localUri === localUri && existing.size === size) return;
      const updated = { ...existing, track, localUri, size };
      const next = [updated, ...entriesRef.current.filter((entry) => entry.track.id !== track.id)];
      entriesRef.current = next;
      setEntries(next);
      return;
    }
    const next = [{ track, localUri, downloadedAt: Date.now(), size }, ...entriesRef.current].slice(0, MAX_DOWNLOADS);
    const retained = new Set(next.map((entry) => entry.track.id));
    for (const entry of entriesRef.current) {
      if (retained.has(entry.track.id)) continue;
      try {
        const file = new File(entry.localUri);
        if (file.exists) file.delete();
      } catch {
        // Eviction cleanup is best-effort.
      }
    }
    entriesRef.current = next;
    setEntries(next);
  }, []);

  const status = useCallback(
    (id: string): DownloadStatus => {
      if (entries.some((entry) => entry.track.id === id)) return 'done';
      if (activeIds[id]) return 'downloading';
      if (errorIds[id]) return 'error';
      return 'none';
    },
    [entries, activeIds, errorIds],
  );

  const progress = useCallback(
    (id: string): number => {
      if (entries.some((entry) => entry.track.id === id)) return 1;
      return progressMap[id] ?? 0;
    },
    [entries, progressMap],
  );

  const localUri = useCallback(
    (id: string): string | null =>
      entries.find((entry) => entry.track.id === id)?.localUri ?? null,
    [entries],
  );

  const downloadedTracks = useMemo(() => entries.map((entry) => entry.track), [entries]);
  // `setEntries` and the `finally` cleanup are separate state updates; filter
  // here so a just-finished track can never render as both active and stored.
  const activeTracks = useMemo(() => {
    const done = new Set(downloadedTracks.map((track) => track.id));
    return Object.values(activeTrackMap).filter((track) => !done.has(track.id));
  }, [activeTrackMap, downloadedTracks]);

  const value: DownloadsContextValue = {
    status,
    progress,
    toggleDownload,
    downloadMany,
    activeTracks,
    downloadedTracks,
    localUri,
    addLocalDownload,
  };
  const shelfValue = useMemo<DownloadsShelfValue>(
    () => ({ downloadedTracks, activeTracks }),
    [downloadedTracks, activeTracks],
  );
  const actionsValue = useMemo<DownloadsActionsValue>(
    () => ({ toggleDownload, downloadMany }),
    [toggleDownload, downloadMany],
  );
  return (
    <DownloadsShelfContext.Provider value={shelfValue}>
      <DownloadsActionsContext.Provider value={actionsValue}>
        <DownloadsContext.Provider value={value}>{children}</DownloadsContext.Provider>
      </DownloadsActionsContext.Provider>
    </DownloadsShelfContext.Provider>
  );
}

export function useDownloads(): DownloadsContextValue {
  const context = useContext(DownloadsContext);
  if (!context) {
    throw new Error('useDownloads must be used within DownloadsProvider');
  }
  return context;
}

export function useDownloadsShelf(): DownloadsShelfValue {
  const context = useContext(DownloadsShelfContext);
  if (!context) {
    throw new Error('useDownloadsShelf must be used within DownloadsProvider');
  }
  return context;
}

export function useDownloadsActions(): DownloadsActionsValue {
  const context = useContext(DownloadsActionsContext);
  if (!context) {
    throw new Error('useDownloadsActions must be used within DownloadsProvider');
  }
  return context;
}
