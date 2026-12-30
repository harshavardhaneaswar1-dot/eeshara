import { useEffect, useMemo, useRef, useState } from 'react';

import { searchTracks } from '@/api/jiosaavn';
import type { Track } from '@/api/types';
import { getLanguage, languageLabel } from '@/state/preferences';
import { preferLanguage } from '@/utils/language-rank';

export type PicksStatus = 'idle' | 'loading' | 'ready' | 'error';

const MAX_PICKS = 12;
const MIN_SEED_PLAYS = 2;
const MIN_PICKS = 4;

type SeedArtist = { name: string; count: number };

/**
 * Derives the artist you play most (across favorites and history) and pulls a
 * fresh top-20 for them — the local stand-in for Last.fm-style recommendations.
 * `enabled: false` keeps it idle so screens that might not need picks don't
 * fire a search on mount. `count` is how many of the user's songs are by that
 * artist — the shelf caption uses it to explain WHY these picks exist.
 */
function topArtist(history: Track[], favorites: Track[]): SeedArtist {
  const counts = new Map<string, number>();
  for (const track of [...favorites, ...history]) {
    for (const part of track.artist.split(',')) {
      const name = part.trim();
      if (!name || /^unknown/i.test(name)) continue;
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
  }

  let best = '';
  let bestCount = 0;
  for (const [name, count] of counts) {
    if (count > bestCount) {
      best = name;
      bestCount = count;
    }
  }
  return bestCount >= MIN_SEED_PLAYS ? { name: best, count: bestCount } : { name: '', count: 0 };
}

type PicksState = {
  key: string;
  tracks: Track[];
  error: string | null;
};

export function usePicks(history: Track[], favorites: Track[], enabled = true) {
  const [retryToken, setRetryToken] = useState(0);
  const [state, setState] = useState<PicksState>({ key: '', tracks: [], error: null });
  const seqRef = useRef(0);

  const seedInfo = useMemo(
    () => (enabled ? topArtist(history, favorites) : { name: '', count: 0 }),
    [history, favorites, enabled],
  );
  const seed = seedInfo.name;
  const key = `${seed}|${retryToken}`;
  const playedIds = useMemo(
    () => new Set([...history, ...favorites].map((track) => track.id)),
    [history, favorites],
  );

  useEffect(() => {
    if (!seed) return;
    const seq = ++seqRef.current;
    const requestKey = `${seed}|${retryToken}`;

    const timer = setTimeout(() => {
      searchTracks(seed, 20)
        .then((results) => {
          if (seq !== seqRef.current) return;
          // Preferred language first — picks is a JioSaavn search, so the
          // rows' own language tags decide, no script guessing needed.
          setState({
            key: requestKey,
            tracks: preferLanguage(results, languageLabel(getLanguage())),
            error: null,
          });
        })
        .catch((err: unknown) => {
          if (seq !== seqRef.current) return;
          setState({
            key: requestKey,
            tracks: [],
            error: err instanceof Error ? err.message : 'Could not build picks.',
          });
        });
    }, 350);

    return () => clearTimeout(timer);
  }, [seed, retryToken]);

  const resolved = seed !== '' && state.key === key;
  const status: PicksStatus = !seed ? 'idle' : !resolved ? 'loading' : state.error ? 'error' : 'ready';

  // Filtering happens at render so a new play doesn't refetch the whole shelf.
  // While a new seed resolves, keep the previous tracks on screen instead of
  // blanking to [] during the debounce.
  const tracks = useMemo(() => {
    if (!seed) return [];
    if (!resolved) {
      const fresh = state.tracks.filter((track) => !playedIds.has(track.id));
      return (fresh.length >= MIN_PICKS ? fresh : state.tracks).slice(0, MAX_PICKS);
    }
    if (state.error) return [];
    const fresh = state.tracks.filter((track) => !playedIds.has(track.id));
    return (fresh.length >= MIN_PICKS ? fresh : state.tracks).slice(0, MAX_PICKS);
  }, [seed, resolved, state.tracks, state.error, playedIds]);

  return {
    tracks,
    seed,
    seedCount: seedInfo.count,
    status,
    error: state.error,
    refresh: () => setRetryToken((token) => token + 1),
    retry: () => setRetryToken((token) => token + 1),
  };
}
