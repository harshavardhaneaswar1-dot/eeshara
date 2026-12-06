import { moodMetaCacheStats, clearMoodMetaCache } from '@/hooks/use-mood-playlists';
import { playlistPreviewCacheStats, clearPlaylistPreviewCache } from '@/hooks/use-playlist-tracks';
import { artColorCacheStats, clearArtColorCache } from '@/utils/art-colors';

import { feedCacheStats, clearFeedCache } from './jiosaavn';
import { lyricsCacheStats, clearLyricsCache } from './lyrics';
import { movieSongsCacheStats, clearMovieSongsCache } from './movie-songs';
import { suggestCacheStats, clearSuggestCache } from './suggest';
import {
  streamCacheStats,
  clearStreamCache,
  statsCacheStats,
  clearStatsCache,
} from './youtube';

export type CacheInfo = {
  key: string;
  label: string;
  detail: string;
  entries: () => number;
  bytes: () => number;
  clear: () => void;
};

function statsOf(fn: () => { entries: number; bytes: number }) {
  return {
    entries: () => fn().entries,
    bytes: () => fn().bytes,
  };
}

/** Every in-memory JS cache, for the inspector screen. Native image caches
 *  are separate — see the image buttons on that screen. */
export const JS_CACHES: CacheInfo[] = [
  {
    key: 'feeds',
    label: 'Home feeds',
    detail: 'Trending, charts, playlists · 2 min TTL · cap 30',
    ...statsOf(feedCacheStats),
    clear: clearFeedCache,
  },
  {
    key: 'previews',
    label: 'Playlist previews',
    detail: 'Saved-playlist rows · last 30, session lifetime',
    ...statsOf(playlistPreviewCacheStats),
    clear: clearPlaylistPreviewCache,
  },
  {
    key: 'streams',
    label: 'YouTube stream URLs',
    detail: 'Per-video audio URLs · 5 min TTL · cap 150',
    ...statsOf(streamCacheStats),
    clear: clearStreamCache,
  },
  {
    key: 'ytstats',
    label: 'YouTube likes/views',
    detail: 'Per-video stats · 30 min TTL · cap 200',
    ...statsOf(statsCacheStats),
    clear: clearStatsCache,
  },
  {
    key: 'suggest',
    label: 'Search suggestions',
    detail: 'Per query prefix · cap 30',
    ...statsOf(suggestCacheStats),
    clear: clearSuggestCache,
  },
  {
    key: 'artcolor',
    label: 'Artwork colors',
    detail: 'Dominant color per artwork · cap 64',
    ...statsOf(artColorCacheStats),
    clear: clearArtColorCache,
  },
  {
    key: 'moodmeta',
    label: 'Mood covers',
    detail: 'Mood playlist titles + art · 30 min TTL',
    ...statsOf(moodMetaCacheStats),
    clear: clearMoodMetaCache,
  },
  {
    key: 'lyrics',
    label: 'Lyrics',
    detail: 'LRCLib + Genius + JioSaavn + Gaana + lyrics.ovh · demand-only · cap 20',
    ...statsOf(lyricsCacheStats),
    clear: clearLyricsCache,
  },
  {
    key: 'movie-songs',
    label: 'Movie soundtracks',
    detail: 'Film song lists · 30 min TTL · cap 40',
    ...statsOf(movieSongsCacheStats),
    clear: clearMovieSongsCache,
  },
];
