import { Image } from 'expo-image';
import { useCallback, useEffect, useRef } from 'react';
import type { ListViewToken } from 'react-native';

/**
 * Screen-links pool: only artwork URLs currently on screen are registered.
 * A phone screen fits ~10–15 images, so the pool is capped there — anything
 * scrolled past is dropped and never prefetched. Registry entries are plain
 * URL strings (bytes, not pixels), so the pool itself costs nothing.
 */
export const MAX_VISIBLE_ARTWORK = 15;

/** Bounded dedupe memory so a long session can't grow it without limit. */
const MAX_PREFETCHED_ARTWORK = 60;

const visible = new Set<string>();
const prefetched = new Set<string>();

/** Registers on-screen artwork URLs (LRU-ish: re-seen moves to the back). */
export function markArtworkVisible(urls: (string | undefined)[]): void {
  for (const url of urls) {
    if (!url) continue;
    if (visible.has(url)) visible.delete(url);
    visible.add(url);
  }
  while (visible.size > MAX_VISIBLE_ARTWORK) {
    const oldest = visible.values().next().value;
    if (oldest === undefined) break;
    visible.delete(oldest);
  }
}

/** Prefetches final (already-sized) artwork URLs once per URL. */
export function prefetchArtwork(urls: (string | undefined)[]): void {
  const batch = [...new Set(urls)]
    .filter((url): url is string => url !== undefined && !prefetched.has(url))
    .slice(0, MAX_VISIBLE_ARTWORK);
  if (batch.length === 0) return;
  for (const url of batch) {
    prefetched.add(url);
    visible.add(url);
  }
  while (prefetched.size > MAX_PREFETCHED_ARTWORK) {
    const oldest = prefetched.values().next().value;
    if (oldest === undefined) break;
    prefetched.delete(oldest);
  }
  while (visible.size > MAX_VISIBLE_ARTWORK) {
    const oldest = visible.values().next().value;
    if (oldest === undefined) break;
    visible.delete(oldest);
  }
  Image.prefetch(batch, 'disk').catch(() => {
    // Artwork is decorative — a failed prefetch just loads on mount.
  });
}

/** Shared viewability gate: half-visible for 100ms counts as seen. */
const VIEWABILITY_CONFIG = { itemVisiblePercentThreshold: 50, minimumViewTime: 100 };

/**
 * Reports a list's viewable rows into the pool. Pass an accessor for the
 * list's artwork URL and spread the result onto FlatList/SectionList.
 */
export function useArtworkReporter<Item>(
  artworkOf: (item: Item) => string | undefined,
): {
  viewabilityConfig: { itemVisiblePercentThreshold: number; minimumViewTime: number };
  onViewableItemsChanged: (info: { viewableItems: ListViewToken[] }) => void;
} {
  // FlatList refuses a new onViewableItemsChanged identity mid-life
  // ("Changing onViewableItemsChanged on the fly is not supported") — and
  // callers pass inline accessors, which change every render. So the
  // accessor lives in a ref and the callback below stays permanently stable.
  const artworkRef = useRef(artworkOf);
  useEffect(() => {
    // Synced in an effect (not during render) so the ref tracks the latest
    // accessor without the compiler's render-phase write check firing.
    artworkRef.current = artworkOf;
  }, [artworkOf]);

  const onViewableItemsChanged = useCallback(
    ({ viewableItems }: { viewableItems: ListViewToken[] }) => {
      const getArtwork = artworkRef.current;
      const urls: string[] = [];
      for (const entry of viewableItems) {
        // Section headers/footers arrive as tokens without row items —
        // never let pool bookkeeping crash a list.
        if (entry.isViewable === false || entry.item == null) continue;
        let url: string | undefined;
        try {
          url = getArtwork(entry.item as Item);
        } catch {
          continue;
        }
        if (url) urls.push(url);
      }
      if (urls.length > 0) markArtworkVisible(urls);
    },
    [],
  );

  // Mount-unmount is the only window where a viewability change matters:
  // leaving the screen should drop the pool rather than let it go stale.
  useEffect(
    () => () => {
      visible.clear();
    },
    [],
  );

  return { viewabilityConfig: VIEWABILITY_CONFIG, onViewableItemsChanged };
}
