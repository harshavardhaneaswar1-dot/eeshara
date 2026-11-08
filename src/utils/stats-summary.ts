import type { Track } from '@/api/types';

/** "42 min" / "3h 12m" — listening totals are read at a glance, not to the second. */
export function formatListeningTime(totalSeconds: number): string {
  const minutes = Math.round(totalSeconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest > 0 ? `${hours}h ${rest}m` : `${hours}h`;
}

export type ArtistStat = {
  artist: string;
  plays: number;
  tracks: number;
};

/** Aggregates the play-weighted Top 50 into artist totals, biggest first. */
export function rankTopArtists(
  topTracks: Track[],
  counts: Record<string, number>,
  limit = 10,
): ArtistStat[] {
  const byArtist = new Map<string, ArtistStat>();
  for (const track of topTracks) {
    const plays = counts[track.id] ?? 0;
    const entry = byArtist.get(track.artist) ?? {
      artist: track.artist,
      plays: 0,
      tracks: 0,
    };
    entry.plays += plays;
    entry.tracks += 1;
    byArtist.set(track.artist, entry);
  }
  return [...byArtist.values()].sort((a, b) => b.plays - a.plays).slice(0, limit);
}

/** Play-weighted listening time across the tracks the stats provider keeps. */
export function listeningSeconds(topTracks: Track[], counts: Record<string, number>): number {
  return topTracks.reduce(
    (sum, track) => sum + (track.duration || 0) * (counts[track.id] ?? 0),
    0,
  );
}

/**
 * Distinct artists in the kept catalog. Do not use the ranked list length:
 * `rankTopArtists` is capped for display, so a capped list under-reports.
 */
export function distinctArtistCount(topTracks: Track[]): number {
  return new Set(topTracks.map((track) => track.artist)).size;
}
