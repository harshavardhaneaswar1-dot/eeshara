import { useEffect, useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';

import { fonts, radius, spacing, type } from '@/constants/tokens';
import { type ThemeColors, useThemedStyles } from '@/theme';

function readHeapBytes(): number | null {
  if (typeof performance === 'undefined') return null;
  const memory = (performance as unknown as { memory?: { usedJSHeapSize?: number } }).memory;
  return typeof memory?.usedJSHeapSize === 'number' ? memory.usedJSHeapSize : null;
}

function formatMB(bytes: number): string {
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/**
 * Live RAM tag — refreshes every 2s while mounted. Web reports the tab's
 * live JS heap (Chrome only; excludes decoded images/GPU). Native has no
 * OS memory API for its own process, so it shows a dash there.
 */
export function RamTag() {
  const styles = useThemedStyles(stylesFactory);
  const [heap, setHeap] = useState<number | null>(() => readHeapBytes());

  useEffect(() => {
    // Native has no heap readout — the first read is already null, so skip
    // the interval and render the dash once instead of re-rendering forever.
    if (readHeapBytes() === null) return;
    const timer = setInterval(() => setHeap(readHeapBytes()), 2000);
    return () => clearInterval(timer);
  }, []);

  return (
    <View style={styles.tag} accessibilityLabel={`App RAM ${heap !== null ? formatMB(heap) : 'unavailable'}`}>
      <View style={styles.dot} />
      <Text style={styles.label}>RAM</Text>
      <Text style={styles.value}>{heap !== null ? formatMB(heap) : '—'}</Text>
      <Text style={styles.live}>LIVE</Text>
    </View>
  );
}

/**
 * Web-only breakdown of the non-heap side: mounted `<img>` count, decoded
 * pixels, network bytes — plus the closest thing to a total the browser
 * allows: JS heap + decoded image bytes. GPU/driver memory stays invisible
 * to pages, so EST is a floor, not a ceiling.
 */
export function ResourceStats() {
  const styles = useThemedStyles(stylesFactory);
  const [stats, setStats] = useState<{
    heapMB: number | null;
    images: number | null;
    decodedMB: number | null;
    resourcesMB: number | null;
  }>({ heapMB: null, images: null, decodedMB: null, resourcesMB: null });

  useEffect(() => {
    // Measure only exists in a browser. Native ran a 2 s interval that always
    // returned early and rendered nothing — a wake-up every two seconds for a
    // component that can never produce output on this platform.
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;

    const read = () => {
      if (typeof performance === 'undefined') return;
      const memory = (performance as unknown as { memory?: { usedJSHeapSize?: number } }).memory;
      const heapMB =
        typeof memory?.usedJSHeapSize === 'number' ? memory.usedJSHeapSize / 1024 / 1024 : null;
      let images = 0;
      let decoded = 0;
      if (document.images) {
        images = document.images.length;
        for (const img of Array.from(document.images)) {
          const w = (img as HTMLImageElement).naturalWidth ?? 0;
          const h = (img as HTMLImageElement).naturalHeight ?? 0;
          if (w > 0 && h > 0) decoded += w * h * 4;
        }
      }
      let bytes = 0;
      let seen = false;
      for (const entry of performance.getEntriesByType('resource')) {
        const size = (entry as unknown as { encodedBodySize?: number }).encodedBodySize;
        if (typeof size === 'number') {
          bytes += size;
          seen = true;
        }
      }
      setStats({
        heapMB,
        images,
        decodedMB: decoded / 1024 / 1024,
        resourcesMB: seen ? bytes / 1024 / 1024 : null,
      });
    };
    read();
    const timer = setInterval(read, 2000);
    return () => clearInterval(timer);
  }, []);

  if (stats.images === null) return null;
  const est = heapMBAdd(stats.heapMB, stats.decodedMB);
  return (
    <View style={styles.tag} accessibilityLabel="Overall RAM estimate">
      <Text style={styles.label}>IMG</Text>
      <Text style={styles.value}>{stats.images}</Text>
      <Text style={styles.label}>DEC</Text>
      <Text style={styles.value}>
        {stats.decodedMB !== null ? `${stats.decodedMB.toFixed(1)} MB` : '—'}
      </Text>
      <Text style={styles.label}>EST</Text>
      <Text style={styles.value}>{est !== null ? `${est.toFixed(0)} MB` : '—'}</Text>
      <Text style={styles.live}>LIVE</Text>
    </View>
  );
}

function heapMBAdd(heapMB: number | null, decodedMB: number | null): number | null {
  if (heapMB === null || decodedMB === null) return null;
  return heapMB + decodedMB;
}

const stylesFactory = (c: ThemeColors) => StyleSheet.create({
  tag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
    borderRadius: radius.pill,
    backgroundColor: c.surface1,
    borderWidth: 1,
    borderColor: c.hairline,
    alignSelf: 'flex-start',
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: c.accent,
  },
  label: {
    ...type.bodySm,
    color: c.textSecondary,
  },
  value: {
    ...type.bodySm,
    fontFamily: fonts.bodySemiBold,
    color: c.text,
    fontVariant: ['tabular-nums'],
  },
  live: {
    ...type.micro,
    color: c.accent,
  },
});
