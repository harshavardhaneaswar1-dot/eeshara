import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { getLanguageTrendingSongs } from '@/api/jiosaavn';
import type { Track } from '@/api/types';

export type TrendingSongsStatus = 'loading' | 'ready' | 'error';

type SongsState = {
  key: string;
  songs: Track[];
  error: string | null;
};

/**
 * Loads the language-scoped trending songs shelf. Status is *derived* from
 * whether the resolved state matches the current key, so effects only ever
 * set state from async callbacks.
 */
export function useLanguageTrendingSongs(language: string) {
  const [retryToken, setRetryToken] = useState(0);
  const [state, setState] = useState<SongsState>({ key: '', songs: [], error: null });
  const [refreshing, setRefreshing] = useState(false);
  const seqRef = useRef(0);
  const refreshSeqRef = useRef(0);

  const key = useMemo(() => `${language}|${retryToken}`, [language, retryToken]);

  const load = useCallback(
    async (loadKey: string, force: boolean) => {
      const seq = ++seqRef.current;
      const result = await getLanguageTrendingSongs(language, force).then(
        (songs) => ({ songs, error: null as string | null }),
        (error: unknown) => ({
          songs: [] as Track[],
          error: error instanceof Error ? error.message : 'Could not load trending songs.',
        }),
      );
      if (seq !== seqRef.current) return;
      setState({ key: loadKey, songs: result.songs, error: result.error });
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
  const status: TrendingSongsStatus = resolved ? (state.error ? 'error' : 'ready') : 'loading';

  return { songs: state.songs, status, error: state.error, refreshing, refresh, retry };
}
