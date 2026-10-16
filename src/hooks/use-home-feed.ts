import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import {
  getCharts,
  getFeaturedPlaylists,
  getLanguagePlaylists,
  getTrending,
  type ChartRef,
  type MediaCard,
} from '@/api/jiosaavn';

export type FeedStatus = 'loading' | 'ready' | 'error';

export type HomeFeed = {
  charts: ChartRef[];
  language: MediaCard[];
  trending: MediaCard[];
  featured: MediaCard[];
};

const EMPTY_FEED: HomeFeed = { charts: [], language: [], trending: [], featured: [] };

type FeedState = {
  key: string;
  feed: HomeFeed;
  error: string | null;
};

/**
 * Loads the four home shelves in parallel. A single failure never blanks the
 * screen: whatever succeeded is shown, and only an empty feed counts as an
 * error. Status is *derived* from whether the resolved state matches the
 * current key, so effects only ever set state from async callbacks.
 */
export function useHomeFeed(language: string) {
  const [retryToken, setRetryToken] = useState(0);
  const [state, setState] = useState<FeedState>({ key: '', feed: EMPTY_FEED, error: null });
  const [refreshing, setRefreshing] = useState(false);
  const seqRef = useRef(0);
  const refreshSeqRef = useRef(0);

  const key = useMemo(() => `${language}|${retryToken}`, [language, retryToken]);

  const load = useCallback(
    async (loadKey: string, force: boolean) => {
      const seq = ++seqRef.current;
      const [charts, languageShelf, trending, featured] = await Promise.allSettled([
        getCharts(force),
        getLanguagePlaylists(language, force),
        getTrending(force),
        getFeaturedPlaylists(force),
      ]);
      if (seq !== seqRef.current) return;

      const results = { charts, language: languageShelf, trending, featured };
      const failures = Object.values(results).filter(
        (result): result is PromiseRejectedResult => result.status === 'rejected',
      );
      const ok = failures.length < 4;

      setState({
        key: loadKey,
        feed: ok
          ? {
              charts: charts.status === 'fulfilled' ? charts.value : [],
              language: languageShelf.status === 'fulfilled' ? languageShelf.value : [],
              trending: trending.status === 'fulfilled' ? trending.value : [],
              featured: featured.status === 'fulfilled' ? featured.value : [],
            }
          : EMPTY_FEED,
        error: ok
          ? null
          : failures[0]?.reason instanceof Error
            ? failures[0].reason.message
            : 'Could not load music right now.',
      });
    },
    [language],
  );

  useEffect(() => {
    load(key, false);
  }, [load, key]);

  const refresh = useCallback(() => {
    const refreshSeq = ++refreshSeqRef.current;
    setRefreshing(true);
    return load(key, true).finally(() => {
      if (refreshSeq === refreshSeqRef.current) setRefreshing(false);
    });
  }, [key, load]);

  const retry = useCallback(() => setRetryToken((token) => token + 1), []);

  const resolved = state.key === key;
  const status: FeedStatus = resolved ? (state.error ? 'error' : 'ready') : 'loading';

  return { ...state.feed, status, error: state.error, refreshing, refresh, retry };
}
