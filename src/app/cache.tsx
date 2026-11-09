import { Image } from 'expo-image';
import { useCallback, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { JS_CACHES } from '@/api/cache-inventory';
import { PressableScale } from '@/components/pressable-scale';
import { RamTag } from '@/components/ram-tag';
import { ScreenHeader } from '@/components/screen-header';
import { useToast } from '@/components/toast';
import { control, radius, spacing, type } from '@/constants/tokens';
import { useMiniPlayerInset } from '@/hooks/use-mini-player-inset';
import { type ThemeColors, useThemedStyles } from '@/theme';
import { confirm } from '@/utils/confirm';
import { haptics } from '@/utils/haptics';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

/** Plain-language names for the cache rows shown in Settings. */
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

/**
 * Storage settings: a plain-language summary of cached data plus the controls
 * to clear it. Image caches live beside the in-memory JS caches because they
 * are the other files the app can reclaim.
 */
export default function CacheScreen() {
  const styles = useThemedStyles(stylesFactory);
  const toast = useToast();
  const bottomInset = useMiniPlayerInset();
  const [, setTick] = useState(0);
  const refresh = useCallback(() => setTick((t) => t + 1), []);

  // Chrome-only memory readout. Native has no equivalent, so the row stays hidden.
  const heap =
    typeof performance !== 'undefined' &&
    (performance as unknown as { memory?: { usedJSHeapSize?: number } }).memory
      ?.usedJSHeapSize;

  const totalBytes = JS_CACHES.reduce((sum, item) => sum + item.bytes(), 0);

  const clearOne = (label: string, clear: () => void) => {
    clear();
    haptics.light();
    toast(`${label} cleared`);
    refresh();
  };

  const clearAll = async () => {
    const ok = await confirm({
      title: 'Clear app cache?',
      message:
        'Saved data and temporary files will be removed. They reload when you need them, and your playlists, favorites and downloads stay.',
      confirmLabel: 'Clear all',
      destructive: true,
    });
    if (!ok) return;
    for (const item of JS_CACHES) item.clear();
    Image.clearMemoryCache().catch(() => {});
    Image.clearDiskCache().catch(() => {});
    haptics.medium();
    toast('App cache cleared');
    refresh();
  };

  const clearImages = (disk: boolean) => {
    (disk ? Image.clearDiskCache() : Image.clearMemoryCache())
      .then(() => {
        haptics.light();
        toast(disk ? 'Saved artwork cleared' : 'Artwork cleared from memory');
      })
      .catch(() => toast('Could not clear artwork'));
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
      <ScreenHeader title="Storage" subtitle="Saved data and temporary files" backLabel="Back" />
      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: spacing.xxl + bottomInset }]}
        showsVerticalScrollIndicator={false}>
        <View
          style={styles.summary}
          accessible
          accessibilityLabel={`App cache ${formatBytes(totalBytes)}. Saved data and temporary files.`}>
          <Text style={styles.summaryLabel}>App cache</Text>
          <Text style={styles.summaryValue}>{formatBytes(totalBytes)}</Text>
          <Text style={styles.summaryHint}>
            Saved data and temporary files that help Eeshara open faster. Artwork is stored
            separately.
          </Text>
        </View>

        <Text style={styles.sectionTitle} accessibilityRole="header">
          Saved data
        </Text>
        {JS_CACHES.map((item) => {
          const copy = CACHE_COPY[item.key] ?? item;
          const entries = item.entries();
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
                onPress={() => clearOne(copy.label, item.clear)}
                hitSlop={10}
                style={styles.clearButton}
                accessibilityRole="button"
                accessibilityLabel={`Clear ${copy.label}`}>
                <Text style={styles.clearLabel}>Clear</Text>
              </PressableScale>
            </View>
          );
        })}

        <Text style={styles.sectionTitle} accessibilityRole="header">
          Images
        </Text>
        <View style={styles.row}>
          <View style={styles.rowText}>
            <Text style={styles.rowTitle}>Artwork in memory</Text>
            <Text style={styles.rowSub}>Loaded images used for quick display</Text>
            <Text style={styles.rowStats}>Frees memory immediately</Text>
          </View>
          <PressableScale
            onPress={() => clearImages(false)}
            hitSlop={10}
            style={styles.clearButton}
            accessibilityRole="button"
            accessibilityLabel="Clear image memory cache">
            <Text style={styles.clearLabel}>Clear</Text>
          </PressableScale>
        </View>
        <View style={styles.row}>
          <View style={styles.rowText}>
            <Text style={styles.rowTitle}>Saved artwork</Text>
            <Text style={styles.rowSub}>Stored on this device and reloaded when needed</Text>
          </View>
          <PressableScale
            onPress={() => clearImages(true)}
            hitSlop={10}
            style={styles.clearButton}
            accessibilityRole="button"
            accessibilityLabel="Clear image disk cache">
            <Text style={styles.clearLabel}>Clear</Text>
          </PressableScale>
        </View>

        {typeof heap === 'number' ? (
          <>
            <Text style={styles.sectionTitle} accessibilityRole="header">
              Memory
            </Text>
            <View style={styles.row}>
              <View style={styles.rowText}>
                <Text style={styles.rowTitle}>Memory in use</Text>
                <Text style={styles.rowSub}>Live app memory. Images and graphics are not included.</Text>
              </View>
              <RamTag />
            </View>
          </>
        ) : null}

        <PressableScale
          onPress={clearAll}
          hitSlop={10}
          style={styles.clearAll}
          accessibilityRole="button"
          accessibilityLabel="Clear all caches">
          <Text style={styles.clearAllLabel}>Clear all</Text>
        </PressableScale>
        <Text style={styles.footer}>
          Clearing removes temporary files only. Your playlists, favorites and downloads stay.
        </Text>
      </ScrollView>
    </SafeAreaView>
  );
}

const stylesFactory = (c: ThemeColors) => StyleSheet.create({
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
  sectionTitle: {
    ...type.label,
    color: c.textSecondary,
    marginTop: spacing.sm,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: c.surface,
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
    backgroundColor: c.surfaceRaised,
    borderWidth: 1,
    borderColor: c.hairlineSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  clearLabel: {
    ...type.bodySemiBold,
    color: c.text,
  },
  clearAll: {
    minHeight: control.md,
    borderRadius: radius.pill,
    backgroundColor: c.dangerSoft,
    borderWidth: 1,
    borderColor: c.dangerBorder,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: spacing.sm,
  },
  clearAllLabel: {
    ...type.button,
    color: c.danger,
  },
  footer: {
    ...type.bodySm,
    color: c.textSecondary,
    textAlign: 'center',
    paddingHorizontal: spacing.md,
  },
});
