import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { getYouTubePlaylistMeta } from '@/api/youtube';
import { moodPlaylistsFor, type MoodPlaylist } from '@/data/mood-playlists';
import type { LanguageCode } from '@/state/preferences';

export type MoodPlaylistsStatus = 'loading' | 'ready' | 'error';

export type MoodCard = {
  key: string;
  label: string;
  youtubeId: string;
  title: string;
  artwork: string;
};

type CardsState = {
  key: string;
  cards: MoodCard[];
  error: string | null;
};

const META_TTL_MS = 30 * 60_000;
const metaCache = new Map<string, { title: string; artwork: string; expiresAt: number }>();

/** JS-cache inventory for the cache inspector screen. */
export function moodMetaCacheStats(): { entries: number; bytes: number } {
  return { entries: metaCache.size, bytes: metaCache.size * 200 };
}

export function clearMoodMetaCache(): void {
  metaCache.clear();
}

/**
 * Resolves the curated mood playlists into cards (real title + cover art).
 * Card *art* needs a network call per playlist, so results are cached for
 * 30 minutes — the labels are static, only the covers are fetched.
 *
 * A playlist that fails to resolve is dropped rather than failing the shelf,
 * so a single dead link can't blank the whole section. The shelf reports an
 * error only when the language has curated moods and *none* of them resolve.
 */
export function useMoodPlaylists(language: LanguageCode) {
  const [retryToken, setRetryToken] = useState(0);
  const [state, setState] = useState<CardsState>({ key: '', cards: [], error: null });
  const seqRef = useRef(0);

  const curated = useMemo(() => moodPlaylistsFor(language), [language]);
  const key = useMemo(
    () => `${language}|${curated.map((item) => item.key).join(',')}|${retryToken}`,
    [language, curated, retryToken],
  );

  useEffect(() => {
    if (curated.length === 0) return;
    const seq = ++seqRef.current;

    const load = async (): Promise<MoodCard[]> => {
      const settled = await Promise.allSettled(
        curated.map(async (item: MoodPlaylist) => {
          // No link yet — placeholder card, no network call. Filling in the
          // `youtubeId` later turns it into a real card with zero code change.
          if (!item.youtubeId) {
            return {
              key: item.key,
              label: item.label,
              youtubeId: '',
              title: 'Coming soon',
              artwork: '',
            };
          }
          const hit = metaCache.get(item.youtubeId);
          const meta =
            hit && hit.expiresAt > Date.now()
              ? { title: hit.title, artwork: hit.artwork }
              : await getYouTubePlaylistMeta(item.youtubeId).then((value) => {
                  metaCache.set(item.youtubeId, {
                    title: value.title,
                    artwork: value.artwork,
                    expiresAt: Date.now() + META_TTL_MS,
                  });
                  return { title: value.title, artwork: value.artwork };
                });
          return {
            key: item.key,
            label: item.label,
            youtubeId: item.youtubeId,
            title: meta.title,
            artwork: meta.artwork,
          };
        }),
      );

      const failures = settled.filter(
        (result): result is PromiseRejectedResult => result.status === 'rejected',
      );
      // Every curated playlist failed — that's a real error worth surfacing.
      if (failures.length === settled.length) {
        throw failures[0]?.reason instanceof Error
          ? failures[0].reason
          : new Error('Could not load mood playlists.');
      }
      return settled
        .filter(
          (result): result is PromiseFulfilledResult<MoodCard> => result.status === 'fulfilled',
        )
        .map((result) => result.value);
    };

    load()
      .then((cards) => {
        if (seq !== seqRef.current) return;
        setState({ key, cards, error: null });
      })
      .catch((error: unknown) => {
        if (seq !== seqRef.current) return;
        setState({
          key,
          cards: [],
          error: error instanceof Error ? error.message : 'Could not load mood playlists.',
        });
      });
  }, [curated, key]);

  const refresh = useCallback(() => {
    for (const id of metaCache.keys()) metaCache.delete(id);
    setRetryToken((token) => token + 1);
  }, []);

  const retry = useCallback(() => setRetryToken((token) => token + 1), []);

  const resolved = curated.length === 0 || state.key === key;
  const status: MoodPlaylistsStatus = curated.length
    ? !resolved
      ? 'loading'
      : state.error
        ? 'error'
        : 'ready'
    : 'ready';

  return {
    cards: curated.length ? state.cards : [],
    // True when this language has curated moods at all — gates whether the
    // section renders, so a loading shelf can show its skeleton instead of
    // being hidden by an empty `cards` array.
    hasMoods: curated.length > 0,
    status,
    error: state.error,
    refresh,
    retry,
  };
}
