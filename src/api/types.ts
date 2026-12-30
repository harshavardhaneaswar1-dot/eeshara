export type MusicSource = 'jiosaavn' | 'youtube';

interface BaseTrack {
  id: string;
  title: string;
  artist: string;
  album: string;
  artwork: string;
  duration: number;
  permaUrl?: string;
  /** Lifetime plays on the source platform — JioSaavn `play_count`, YouTube `NNN plays`. */
  playCount?: number;
  /** Release year — JioSaavn `year`. YouTube rows carry none, stays undefined. */
  year?: string;
  /**
   * JioSaavn `albumid`, used to open the album page. Absent on YouTube rows
   * and on older persisted tracks mapped before this field existed.
   */
  albumId?: string;
  /** JioSaavn `has_lyrics` flag — marks rows that carry lyrics on JioSaavn. */
  hasLyrics?: boolean;
  /**
   * JioSaavn's own language tag from its API rows (e.g. `'Telugu'`), matching
   * the labels in `LANGUAGES`. YouTube rows carry no language metadata — for
   * them this stays undefined and the ranker falls back to script detection.
   */
  language?: string;
}

export interface JiosaavnTrack extends BaseTrack {
  source: 'jiosaavn';
  encryptedMediaUrl: string;
}

export interface YoutubeTrack extends BaseTrack {
  source: 'youtube';
  videoId: string;
  /**
   * Per-row content tag suffix (`ATV`, `OMV`…) from the row's watch endpoint —
   * absent on shapes that carry none. UGC uploads and podcast episodes are
   * dropped at parse time, so a present tag here is always queue-safe.
   */
  musicVideoType?: string;
}

export type Track = JiosaavnTrack | YoutubeTrack;

/**
 * Torrent/download rows are stored as YouTube-shaped tracks with a `local-`
 * video id so the existing queue and download index keep working. They are
 * device files, not YouTube videos, and must never get a YouTube badge or link.
 */
export function isLocalTrack(track: { source: Track['source']; videoId?: string }): boolean {
  return (
    track.source === 'youtube' &&
    typeof track.videoId === 'string' &&
    track.videoId.startsWith('local-')
  );
}
