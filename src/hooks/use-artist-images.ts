import { useEffect, useMemo, useState } from 'react';

import { getArtistImage } from '@/api/jiosaavn';

/**
 * Resolves profile-photo URLs for a curated artist list. Lookups run a few
 * at a time to stay gentle on the search endpoint, and results land
 * progressively so cards flip from placeholder circles to photos as they
 * arrive. Failures simply stay placeholders — this hook never errors.
 */
export function useArtistImages(names: readonly string[]): Record<string, string> {
  const [images, setImages] = useState<Record<string, string>>({});
  const key = useMemo(() => names.join('|'), [names]);

  useEffect(() => {
    let cancelled = false;
    // Read the names back out of `key` so the effect depends on the joined
    // string only: a parent re-rendering with a fresh array of the same
    // artists produces the same key and must not refetch. `key` is
    // `names.join('|')`, and artist names carry no '|', so the round-trip is
    // the original list.
    const target = key.split('|');

    (async () => {
      const BATCH = 4;
      for (let index = 0; index < target.length; index += BATCH) {
        if (cancelled) return;
        const batch = target.slice(index, index + BATCH);
        const settled = await Promise.allSettled(batch.map((name) => getArtistImage(name)));
        if (cancelled) return;
        setImages((previous) => {
          const next = { ...previous };
          settled.forEach((result, offset) => {
            if (result.status === 'fulfilled' && result.value) {
              next[batch[offset]] = result.value;
            }
          });
          return next;
        });
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [key]);

  return images;
}
