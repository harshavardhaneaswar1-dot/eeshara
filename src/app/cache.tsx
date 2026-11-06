import { Image } from 'expo-image';
import { useCallback, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { JS_CACHES } from '@/api/cache-inventory';
import { PressableScale } from '@/components/pressable-scale';
import { RamTag, ResourceStats } from '@/components/ram-tag';
import { ScreenHeader } from '@/components/screen-header';
import { useToast } from '@/components/toast';
import { colors, control, radius, spacing, type } from '@/constants/tokens';
import { useMiniPlayerInset } from '@/hooks/use-mini-player-inset';
import { confirm } from '@/utils/confirm';
import { haptics } from '@/utils/haptics';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

/**
 * Live cache inspector: entry counts + estimated bytes for every in-memory
 * JS cache, plus the native image caches (the real RAM owners — expo-image
 * gives no size readout, only clear).
 */
export default function CacheScreen() {
  const toast = useToast();
  const bottomInset = useMiniPlayerInset();
  const [, setTick] = useState(0);
  const refresh = useCallback(() => setTick((t) => t + 1), []);

  // Chrome-only JS heap readout: splits "tab is huge" into JS heap vs
  // everything else (decoded images, GPU, browser cache). Refreshes per render.
  const heap =
    typeof performance !== 'undefined' &&
    (performance as unknown as { memory?: { usedJSHeapSize?: number } }).memory
      ?.usedJSHeapSize;
  const clearOne = (label: string, clear: () => void) => {
    clear();
    haptics.light();
    toast(`Cleared ${label}`);
    refresh();
  };

  const clearAll = async () => {
    const ok = await confirm({
      title: 'Clear all caches?',
      message: 'Feeds, stats and suggestions reload from the network.',
      confirmLabel: 'Clear all',
      destructive: true,
    });
    if (!ok) return;
    for (const item of JS_CACHES) item.clear();
    Image.clearMemoryCache().catch(() => {});
    Image.clearDiskCache().catch(() => {});
    haptics.medium();
    toast('All caches cleared');
    refresh();
  };

  const clearImages = (disk: boolean) => {
    (disk ? Image.clearDiskCache() : Image.clearMemoryCache())
      .then(() => {
        haptics.light();
        toast(disk ? 'Image disk cache cleared' : 'Image memory cleared — this frees RAM now');
      })
      .catch(() => toast('Could not clear image cache'));
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
      <ScreenHeader title="Caches" backLabel="Back" />
      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: spacing.xxl + bottomInset }]}
        showsVerticalScrollIndicator={false}>
        <Text style={styles.note}>
          JS caches below are tiny by design (capped). If RAM climbs, the native image memory
          cache is the usual owner — clear it here and watch the number drop.
        </Text>
        {typeof heap === 'number' && (
          <View style={styles.row}>
            <View style={styles.rowText}>
              <Text style={styles.rowTitle}>App RAM (live)</Text>
              <Text style={styles.rowSub}>Tab JS heap — updates every 2s, excludes images/GPU</Text>
            </View>
            <RamTag />
            <ResourceStats />
          </View>
        )}
        {JS_CACHES.map((item) => (
          <View key={item.key} style={styles.row}>
            <View style={styles.rowText}>
              <Text style={styles.rowTitle}>{item.label}</Text>
              <Text style={styles.rowSub}>{item.detail}</Text>
              <Text style={styles.rowStats}>
                {item.entries()} entries · ~{formatBytes(item.bytes())}
              </Text>
            </View>
            <PressableScale
              onPress={() => clearOne(item.label, item.clear)}
              hitSlop={10}
              style={styles.clearButton}
              accessibilityRole="button"
              accessibilityLabel={`Clear ${item.label}`}>
              <Text style={styles.clearLabel}>Clear</Text>
            </PressableScale>
          </View>
        ))}
        <View style={styles.row}>
          <View style={styles.rowText}>
            <Text style={styles.rowTitle}>Image memory</Text>
            <Text style={styles.rowSub}>Native decoded artworks · no size readout</Text>
            <Text style={styles.rowStats}>frees RAM immediately</Text>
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
            <Text style={styles.rowTitle}>Image disk</Text>
            <Text style={styles.rowSub}>Persisted artwork files · refetch on view</Text>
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
        <PressableScale
          onPress={clearAll}
          hitSlop={10}
          style={styles.clearAll}
          accessibilityRole="button"
          accessibilityLabel="Clear all caches">
          <Text style={styles.clearAllLabel}>Clear all</Text>
        </PressableScale>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  content: {
    padding: spacing.lg,
    gap: spacing.sm,
    paddingBottom: spacing.xxl,
  },
  note: {
    ...type.bodySm,
    color: colors.textSecondary,
    marginBottom: spacing.sm,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.hairlineSoft,
  },
  rowText: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  rowTitle: {
    ...type.bodySemiBold,
    color: colors.text,
  },
  rowSub: {
    ...type.bodySm,
    color: colors.textSecondary,
  },
  rowStats: {
    ...type.bodySm,
    color: colors.accent,
    fontVariant: ['tabular-nums'],
  },
  clearButton: {
    minHeight: control.md,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.hairlineSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  clearLabel: {
    ...type.bodySemiBold,
    color: colors.text,
  },
  clearAll: {
    minHeight: control.md,
    borderRadius: radius.pill,
    backgroundColor: colors.dangerSoft,
    borderWidth: 1,
    borderColor: colors.dangerBorder,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: spacing.sm,
  },
  clearAllLabel: {
    ...type.button,
    color: colors.danger,
  },
});
