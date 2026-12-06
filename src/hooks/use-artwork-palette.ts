import { useEffect, useMemo, useState } from 'react';

import type { Palette } from '@/theme';
import { deriveArtworkPalette } from '@/theme/artwork-palette';
import { getArtworkColors, peekArtworkColor } from '@/utils/art-colors';

/**
 * Theme for the current song: `base` with its brand family rebuilt from the
 * artwork's dominant tone. Extraction is cached and pure JS, so this is cheap
 * on repeat visits; until a color resolves the previous palette stays put
 * rather than flashing the base theme, and a cover that cannot be sampled
 * falls back to `base`.
 *
 * Pass `enabled: false` to keep the exact base palette with no network work -
 * used while the user has artwork-following switched off.
 */
export function useArtworkPalette(
  artwork: string | undefined,
  base: Palette,
  enabled = true,
): Palette {
  const uri = artwork?.trim() || null;
  // The URI is kept beside the colour so a late response for a previous track
  // can never tint the next one, and clearing the track needs no state write.
  // The initial read comes from the extraction cache, so reopening the player
  // on the same song paints the artwork theme on its very first frame.
  const [resolved, setResolved] = useState<{ uri: string; color: string | null } | null>(() => {
    if (!uri) return null;
    const cached = peekArtworkColor(uri);
    return cached === undefined ? null : { uri, color: cached };
  });

  useEffect(() => {
    if (!enabled || !uri) return;
    let cancelled = false;
    void getArtworkColors(uri).then((color) => {
      if (!cancelled) setResolved({ uri, color });
    });
    return () => {
      cancelled = true;
    };
  }, [enabled, uri]);

  const dominant = enabled && uri ? (resolved?.color ?? null) : null;

  return useMemo(
    () => (dominant ? deriveArtworkPalette(base, dominant) : base),
    [base, dominant],
  );
}
