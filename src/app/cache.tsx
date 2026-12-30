import { RouteErrorFallback } from '@/components/route-error-fallback';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { JS_CACHES } from '@/api/cache-inventory';
import { PressableScale } from '@/components/pressable-scale';
import { RamTag } from '@/components/ram-tag';
import { ScreenHeader } from '@/components/screen-header';
import { StorageCategory } from '@/components/storage/storage-category';
import { useToast } from '@/components/toast';
import { Button } from '@/components/ui';
import { control, radius, spacing, type } from '@/constants/tokens';
import { useMiniPlayerInset } from '@/hooks/use-mini-player-inset';
import { downloadFileForTrack } from '@/state/download-index';
import { useDownloadsActions, useDownloadsShelf } from '@/state/downloads';
import { type ThemeColors, useThemedStyles } from '@/theme';
import { confirm } from '@/utils/confirm';
import { haptics } from '@/utils/haptics';
import {
  clearArtworkCache,
  clearCacheDirectory,
  formatBytes,
  formatLastCleared,
  loadLastClearedAt,
  markStorageCleared,
  measureCacheDirectory,
  measureDownloads,
  type StorageMeasurement,
} from '@/utils/storage-usage';

/** Plain-language names for the in-memory caches shown in Settings. */
const CACHE_COPY: Record<string, { label: string; detail: string }> = {
  feeds: {
    label: 'Home feed',
    detail: 'Trending, charts and playlists',
  },
  previews: {
    label: 'Playlist previews',
    detail: 'Artwork and track previews for your playlists',
  },
  streams: {
    label: 'Playback links',
    detail: 'Links that help songs start quickly',
  },
  ytstats: {
    label: 'Song popularity',
    detail: 'Likes and play counts shown on songs',
  },
  suggest: {
    label: 'Search suggestions',
    detail: 'Suggestions based on what you have searched for',
  },
  artcolor: {
    label: 'Artwork colors',
    detail: 'Colors matched to album art',
  },
  moodmeta: {
    label: 'Mood covers',
    detail: 'Artwork for mood playlists',
  },
  lyrics: {
    label: 'Lyrics',
    detail: 'Lyrics you have opened',
  },
  'movie-songs': {
    label: 'Movie soundtracks',
    detail: 'Song lists for movie soundtracks',
  },
};

type BusyAction = 'downloads' | 'artwork' | 'cache' | 'all' | null;

/**
 * Storage settings: real on-device sizes for downloads, artwork and temporary
 * files, plus the controls to reclaim them. Measurement is kept local to this
 * screen so clearing updates the numbers in place instead of remounting.
 */
export default function CacheScreen() {
  const styles = useThemedStyles(stylesFactory);
  const toast = useToast();
  const bottomInset = useMiniPlayerInset();
  const { downloadedTracks } = useDownloadsShelf();
  const { toggleDownload } = useDownloadsActions();

  const [cacheUsage, setCacheUsage] = useState<StorageMeasurement | null>(null);
  const [lastCleared, setLastCleared] = useState<number | null>(null);
  const [busy, setBusy] = useState<BusyAction>(null);
  const [, setTick] = useState(0);
  const refresh = useCallback(() => setTick((value) => value + 1), []);

  // The file walk runs after the first paint so the screen never opens on a
  // blank frame while a large cache is being counted.
  useEffect(() => {
    const timer = setTimeout(() => {
      setCacheUsage(measureCacheDirectory());
    }, 0);
    let cancelled = false;
    loadLastClearedAt().then((value) => {
      if (!cancelled) setLastCleared(value);
    });
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, []);

  const downloadUsage = useMemo(
    () => measureDownloads(downloadedTracks),
    [downloadedTracks],
  );

  // Chrome-only memory readout. Native has no equivalent, so the row stays hidden.
  const heap =
    typeof performance !== 'undefined' &&
    (performance as unknown as { memory?: { usedJSHeapSize?: number } }).memory
      ?.usedJSHeapSize;

  const measuring = cacheUsage === null;
  const storageUnavailable =
    Platform.OS === 'web' &&
    (cacheUsage?.unavailable ?? true) &&
    downloadUsage.unavailable;
  const totalBytes = downloadUsage.bytes + (cacheUsage?.bytes ?? 0);
  const summaryValue = measuring
    ? '—'
    : storageUnavailable
      ? 'Unavailable'
      : formatBytes(totalBytes);
  const summaryHint = storageUnavailable
    ? 'Storage details are only available in the phone app. Reloadable data below can still be cleared.'
    : "Downloads and temporary files. Saved artwork isn't included because this device doesn't report its size.";

  const stampCleared = useCallback(() => {
    setLastCleared(markStorageCleared());
  }, []);

  const clearSavedData = async (label: string, clear: () => void) => {
    const ok = await confirm({
      title: `Clear ${label.toLowerCase()}?`,
      message:
        'This saved data reloads the next time you need it. Downloads, playlists and favorites stay.',
      confirmLabel: 'Clear',
      destructive: true,
    });
    if (!ok) return;
    clear();
    haptics.light();
    toast(`${label} cleared`);
    refresh();
  };

  const removeAllDownloads = async () => {
    const tracks = downloadedTracks;
    if (tracks.length === 0) return;

    const ok = await confirm({
      title: 'Remove all downloads?',
      message: `This removes ${tracks.length} ${
        tracks.length === 1 ? 'downloaded song' : 'downloaded songs'
      } from this device. They stay in your library and can be downloaded again. Your playlists and favorites are not affected.`,
      confirmLabel: 'Remove all',
      destructive: true,
    });
    if (!ok) return;

    setBusy('downloads');
    try {
      // The downloads store owns the index, so remove through its action for
      // every track. Deleting files directly here would leave stale metadata.
      for (const track of tracks) toggleDownload(track);

      // If the OS refused a delete, sweep once more and report it instead of
      // silently leaving orphaned audio behind.
      let leftover = 0;
      for (const track of tracks) {
        try {
          const file = downloadFileForTrack(track.id);
          if (file.exists) {
            file.delete();
            if (file.exists) leftover += 1;
          }
        } catch {
          leftover += 1;
        }
      }

      if (leftover > 0) {
        haptics.warning();
        toast(
          `${leftover} ${leftover === 1 ? 'file is' : 'files are'} still on this device`,
          'warning',
        );
      } else {
        haptics.medium();
        toast(
          tracks.length === 1 ? 'Download removed' : `${tracks.length} downloads removed`,
        );
      }
      stampCleared();
    } catch {
      haptics.error();
      toast('Could not remove downloads', 'error');
    } finally {
      setBusy(null);
    }
  };

  const clearArtwork = async () => {
    const ok = await confirm({
      title: 'Clear saved artwork?',
      message:
        'Cached album and playlist art will be removed. Screens will load it again when you open them. Your downloads, playlists and favorites stay.',
      confirmLabel: 'Clear',
      destructive: true,
    });
    if (!ok) return;

    setBusy('artwork');
    try {
      const cleared = await clearArtworkCache();
      if (!cleared) {
        haptics.warning();
        toast("Couldn't clear saved artwork", 'warning');
        return;
      }

      // Artwork may live inside the cache directory, so the temp-file figure
      // has to be re-measured after a successful image clear.
      setCacheUsage(measureCacheDirectory());
      stampCleared();
      haptics.light();
      toast('Saved artwork cleared');
    } catch {
      haptics.error();
      toast("Couldn't clear saved artwork", 'error');
    } finally {
      setBusy(null);
    }
  };

  const clearTemporaryFiles = async () => {
    if (cacheUsage?.files === 0) return;

    const ok = await confirm({
      title: 'Clear temporary files?',
      message:
        'Temporary files and cached previews will be removed. They reload when you need them, and your downloads, playlists and favorites stay.',
      confirmLabel: 'Clear',
      destructive: true,
    });
    if (!ok) return;

    setBusy('cache');
    try {
      const result = clearCacheDirectory();
      setCacheUsage(measureCacheDirectory());
      stampCleared();

      if (result.unavailable) {
        haptics.warning();
        toast('Temporary files are not available on this device', 'warning');
      } else if (result.failed > 0 || result.remainingFiles > 0) {
        haptics.warning();
        toast(
          `${formatBytes(result.freedBytes)} cleared · some files could not be removed`,
          'warning',
        );
      } else {
        haptics.medium();
        toast(
          result.freedBytes > 0
            ? `${formatBytes(result.freedBytes)} cleared`
            : 'Temporary files cleared',
        );
      }
    } catch {
      haptics.error();
      toast('Could not clear temporary files', 'error');
      setCacheUsage(measureCacheDirectory());
    } finally {
      setBusy(null);
    }
  };

  const clearEverythingTemporary = async () => {
    const ok = await confirm({
      title: 'Clear temporary files?',
      message:
        'Temporary files, saved artwork and reloadable data will be removed. Your downloads, playlists, favorites and files stay.',
      confirmLabel: 'Clear',
      destructive: true,
    });
    if (!ok) return;

    setBusy('all');
    try {
      const result = clearCacheDirectory();
      const artworkCleared = await clearArtworkCache();
      for (const item of JS_CACHES) item.clear();
      setCacheUsage(measureCacheDirectory());
      refresh();
      stampCleared();

      const nativePartial =
        Platform.OS !== 'web' &&
        (result.failed > 0 || result.remainingFiles > 0 || !artworkCleared);
      if (nativePartial) {
        haptics.warning();
        toast('Temporary files cleared · some data could not be removed', 'warning');
      } else if (Platform.OS === 'web') {
        haptics.light();
        toast('Reloadable data cleared');
      } else {
        haptics.success();
        toast('Temporary files cleared');
      }
    } catch {
      haptics.error();
      toast('Could not clear temporary files', 'error');
      setCacheUsage(measureCacheDirectory());
    } finally {
      setBusy(null);
    }
  };

  const savedDataCount = JS_CACHES.reduce((sum, item) => sum + item.entries(), 0);
  const clearAllDisabled =
    busy !== null ||
    (Platform.OS === 'web' && savedDataCount === 0 && (cacheUsage?.files ?? 0) === 0);

  const downloadValue = downloadUsage.unavailable
    ? '—'
    : formatBytes(downloadUsage.bytes);
  const downloadMeta = downloadUsage.unavailable
    ? 'Not available in the browser'
    : downloadUsage.count === 0
      ? 'No songs saved'
      : `${downloadUsage.count} ${downloadUsage.count === 1 ? 'song' : 'songs'}`;
  const downloadNote =
    downloadUsage.missing > 0
      ? `${downloadUsage.missing} ${
          downloadUsage.missing === 1 ? 'saved file is' : 'saved files are'
        } missing from this device. Remove all to clean up the list.`
      : null;

  const cacheValue =
    cacheUsage === null || cacheUsage.unavailable ? '—' : formatBytes(cacheUsage.bytes);
  const cacheMeta =
    cacheUsage === null
      ? 'Measuring…'
      : cacheUsage.unavailable
        ? Platform.OS === 'web'
          ? 'Not available in the browser'
          : 'Could not read this folder'
        : cacheUsage.files === 0
          ? 'Empty'
          : `${cacheUsage.files} ${cacheUsage.files === 1 ? 'file' : 'files'}`;
  const cacheNote = cacheUsage?.partial
    ? 'Some files could not be read, so this size is a minimum.'
    : null;

  const summaryA11y = measuring
    ? 'Storage used is being measured.'
    : storageUnavailable
      ? 'Storage details are only available in the phone app.'
      : `Storage used ${summaryValue}. Downloads and temporary files. Saved artwork is not included.`;

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
      <ScreenHeader
        title="Storage"
        subtitle="What this app keeps on your device"
        backLabel="Back"
      />
      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: spacing.xxl + bottomInset }]}
        showsVerticalScrollIndicator={false}>
        <View style={styles.summary} accessible accessibilityLabel={summaryA11y}>
          <Text style={styles.summaryLabel}>On this device</Text>
          <Text style={styles.summaryValue}>{summaryValue}</Text>
          <Text style={styles.summaryHint}>{summaryHint}</Text>
          {lastCleared !== null ? (
            <Text style={styles.summaryFootnote}>{formatLastCleared(lastCleared)}</Text>
          ) : null}
        </View>

        <StorageCategory
          icon={{ ios: 'arrow.down.circle.fill', android: 'download', web: 'download' }}
          title="Downloaded music"
          detail="Songs saved here for offline listening"
          value={downloadValue}
          meta={downloadMeta}
          actionLabel="Remove all"
          variant="danger"
          onAction={() => {
            void removeAllDownloads();
          }}
          actionDisabled={busy !== null || downloadUsage.count === 0 || downloadUsage.unavailable}
          actionLoading={busy === 'downloads' || busy === 'all'}
          note={downloadNote}
        />

        <StorageCategory
          icon={{ ios: 'photo.fill', android: 'image', web: 'image' }}
          title="Saved artwork"
          detail="Album art and covers kept so screens open quickly"
          value="Size unavailable"
          meta={
            Platform.OS === 'web'
              ? 'Not available in the browser'
              : 'Not reported by this device'
          }
          actionLabel="Clear"
          onAction={() => {
            void clearArtwork();
          }}
          actionDisabled={busy !== null || Platform.OS === 'web'}
          actionLoading={busy === 'artwork' || busy === 'all'}
        />

        <StorageCategory
          icon={{ ios: 'folder.fill', android: 'folder', web: 'folder' }}
          title="Temporary files"
          detail="Previews and other files that rebuild when needed"
          value={cacheValue}
          meta={cacheMeta}
          actionLabel="Clear"
          onAction={() => {
            void clearTemporaryFiles();
          }}
          actionDisabled={
            busy !== null ||
            cacheUsage === null ||
            cacheUsage.unavailable ||
            cacheUsage.files === 0
          }
          actionLoading={busy === 'cache' || busy === 'all'}
          note={cacheNote}
        />

        <Text style={styles.sectionTitle} accessibilityRole="header">
          Reloadable data
        </Text>
        <Text style={styles.sectionHint}>
          Cached lists and links. They reload on their own and are not counted in the total
          above.
        </Text>
        {JS_CACHES.map((item) => {
          const copy = CACHE_COPY[item.key] ?? item;
          const entries = item.entries();
          const disabled = entries === 0 || busy !== null;
          return (
            <View key={item.key} style={styles.row}>
              <View style={styles.rowText}>
                <Text style={styles.rowTitle}>{copy.label}</Text>
                <Text style={styles.rowSub}>{copy.detail}</Text>
                <Text style={styles.rowStats}>
                  {entries === 0
                    ? 'Empty'
                    : `${entries} ${entries === 1 ? 'item' : 'items'} · ${formatBytes(item.bytes())}`}
                </Text>
              </View>
              <PressableScale
                onPress={() => {
                  void clearSavedData(copy.label, item.clear);
                }}
                disabled={disabled}
                hitSlop={10}
                style={[styles.clearButton, disabled && styles.clearButtonDisabled]}
                accessibilityRole="button"
                accessibilityLabel={`Clear ${copy.label}`}
                accessibilityState={{ disabled }}>
                <Text style={styles.clearLabel}>Clear</Text>
              </PressableScale>
            </View>
          );
        })}

        {typeof heap === 'number' ? (
          <>
            <Text style={styles.sectionTitle} accessibilityRole="header">
              Memory
            </Text>
            <View style={styles.row}>
              <View style={styles.rowText}>
                <Text style={styles.rowTitle}>Memory in use</Text>
                <Text style={styles.rowSub}>
                  Live app memory. Images and graphics are not included.
                </Text>
              </View>
              <RamTag />
            </View>
          </>
        ) : null}

        <Button
          label="Clear temporary files"
          variant="danger"
          onPress={() => {
            void clearEverythingTemporary();
          }}
          disabled={clearAllDisabled}
          loading={busy === 'all'}
          fullWidth
          style={styles.clearAll}
          accessibilityHint="Clears temporary files and reloadable data, but keeps downloads"
        />
        <Text style={styles.footer}>
          Temporary files can always be rebuilt. Removing downloads only deletes the saved
          audio — your playlists, favorites and files stay.
        </Text>
      </ScrollView>
    </SafeAreaView>
  );
}

const stylesFactory = (c: ThemeColors) =>
  StyleSheet.create({
    safeArea: {
      flex: 1,
      backgroundColor: c.bg,
    },
    content: {
      padding: spacing.lg,
      gap: spacing.sm,
      paddingBottom: spacing.xxl,
    },
    summary: {
      padding: spacing.lg,
      borderRadius: radius.md,
      backgroundColor: c.accentSoft,
      borderWidth: 1,
      borderColor: c.accentBorder,
      gap: spacing.xs,
    },
    summaryLabel: {
      ...type.label,
      color: c.accent,
      textTransform: 'uppercase',
    },
    summaryValue: {
      ...type.displayLg,
      color: c.text,
      fontVariant: ['tabular-nums'],
    },
    summaryHint: {
      ...type.bodySm,
      color: c.textSecondary,
    },
    summaryFootnote: {
      ...type.bodySm,
      color: c.accent,
    },
    sectionTitle: {
      ...type.label,
      color: c.textSecondary,
      marginTop: spacing.sm,
    },
    sectionHint: {
      ...type.bodySm,
      color: c.textSecondary,
      marginTop: -spacing.xs,
      marginBottom: spacing.xs,
    },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.md,
      padding: spacing.md,
      borderRadius: radius.md,
      backgroundColor: c.surface1,
      borderWidth: 1,
      borderColor: c.hairlineSoft,
    },
    rowText: {
      flex: 1,
      gap: 2,
      minWidth: 0,
    },
    rowTitle: {
      ...type.bodySemiBold,
      color: c.text,
    },
    rowSub: {
      ...type.bodySm,
      color: c.textSecondary,
    },
    rowStats: {
      ...type.bodySm,
      color: c.accent,
      fontVariant: ['tabular-nums'],
    },
    clearButton: {
      minHeight: control.md,
      paddingHorizontal: spacing.lg,
      borderRadius: radius.pill,
      backgroundColor: c.surface2,
      borderWidth: 1,
      borderColor: c.hairlineSoft,
      alignItems: 'center',
      justifyContent: 'center',
    },
    clearButtonDisabled: {
      opacity: 0.4,
    },
    clearLabel: {
      ...type.bodySemiBold,
      color: c.text,
    },
    clearAll: {
      marginTop: spacing.sm,
    },
    footer: {
      ...type.bodySm,
      color: c.textSecondary,
      textAlign: 'center',
      paddingHorizontal: spacing.md,
    },
  });


export function ErrorBoundary({ error, retry }: { error: Error; retry: () => void }) {
  return <RouteErrorFallback error={error} retry={retry} screen="cache" />;
}
