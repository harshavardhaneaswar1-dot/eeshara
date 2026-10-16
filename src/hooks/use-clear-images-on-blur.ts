import { Image } from 'expo-image';
import { useFocusEffect } from 'expo-router';
import { useCallback } from 'react';

/**
 * Screen rule: home keeps its images, every other image-bearing screen drops
 * its textures when left. Mounts nothing — on blur the native image memory
 * cache is cleared, so RAM falls back to the home set. Disk entries stay, so
 * coming back reloads from disk instead of the network.
 */
export function useClearImagesOnBlur(): void {
  useFocusEffect(
    useCallback(() => {
      return () => {
        Image.clearMemoryCache().catch(() => {
          // Decorative cache — nothing to do when there is nothing to free.
        });
      };
    }, []),
  );
}
