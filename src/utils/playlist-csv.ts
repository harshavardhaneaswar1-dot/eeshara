import { getSongById } from '@/api/jiosaavn';
import type { Track } from '@/api/types';
import { getYouTubeVideo } from '@/api/youtube';

/**
 * The CSV contract shared by playlist export and import: exactly four columns —
 * title, artist, album, id — one row per song, in playlist order. The id is the
 * raw source id: JioSaavn's numeric song id, or YouTube's 11-character video
 * id. The header row is written for humans and tolerated (skipped) on import.
 */
export const CSV_HEADER = 'title,artist,album,id';

export type CsvSongRow = {
  title: string;
  artist: string;
  album: string;
  id: string;
};

/** Quotes a CSV field only when it needs it (comma, quote, or newline). */
function csvField(value: string): string {
  const clean = value.replace(/\s+/g, ' ').trim();
  return /[",]/.test(clean) ? `"${clean.replace(/"/g, '""')}"` : clean;
}

/** The id that round-trips through import: JioSaavn's song id or the video id. */
export function trackCsvId(track: Track): string {
  return track.source === 'youtube' ? track.videoId : track.id;
}

/** Serializes a playlist to the four-column CSV format, in playlist order. */
export function buildPlaylistCsv(tracks: readonly Track[]): string {
  const rows: string[] = [CSV_HEADER];
  for (const track of tracks) {
    rows.push(
      [track.title, track.artist, track.album, trackCsvId(track)].map(csvField).join(','),
    );
  }
  return `${rows.join('\n')}\n`;
}

/** "My Mix / 2026?" → "My Mix - 2026.csv" — safe as a cache file name. */
export function csvFileName(title: string): string {
  const clean = title.replace(/[/\\:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim();
  const name = (clean.length > 0 ? clean : 'playlist').slice(0, 80);
  return `${name}.csv`;
}

/** "Road Trip 2026.csv" → "Road Trip 2026" — cleaned up as a playlist title. */
export function csvPlaylistName(fileName: string): string {
  const base = fileName.replace(/\.[^.]+$/, '').replace(/[\r\n\t]+/g, ' ').trim();
  return base.length > 0 ? base.slice(0, 60) : 'Imported playlist';
}

/**
 * RFC-4180-style reader: quoted fields, doubled quotes, and commas/newlines
 * inside quotes. Rows keep every column so the id can be read from the end —
 * an unquoted comma in a title shifts it right, and the id is always last.
 */
function parseCsvRows(text: string): string[][] {
  const clean = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text; // BOM
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;

  const endField = () => {
    row.push(field);
    field = '';
  };
  const endRow = () => {
    endField();
    if (row.some((column) => column.trim().length > 0)) rows.push(row);
    row = [];
  };

  for (let index = 0; index < clean.length; index += 1) {
    const char = clean[index];
    if (quoted) {
      if (char === '"') {
        if (clean[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        field += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ',') {
      endField();
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && clean[index + 1] === '\n') index += 1;
      endRow();
    } else {
      field += char;
    }
  }
  if (field.length > 0 || row.length > 0) endRow();
  return rows;
}

const YOUTUBE_VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

/** Accepts a bare video id or a pasted watch / youtu.be / shorts / embed link. */
function videoIdFromCell(cell: string): string | null {
  const value = cell.trim();
  if (YOUTUBE_VIDEO_ID.test(value)) return value;
  const match = /(?:[?&]v=|youtu\.be\/|\/shorts\/|\/embed\/)([A-Za-z0-9_-]{11})/.exec(value);
  return match ? match[1] : null;
}

/**
 * Parses shared CSV text into song rows. Only the id column matters for
 * playback — title/artist/album ride along for readability. The header row is
 * skipped, empty ids are counted as skipped, and duplicate ids are dropped so
 * an exported-and-reimported file never doubles a song.
 */
export function parsePlaylistCsv(text: string): { rows: CsvSongRow[]; skipped: number } {
  const parsed = parseCsvRows(text);
  const rows: CsvSongRow[] = [];
  let skipped = 0;
  const seen = new Set<string>();

  parsed.forEach((columns, index) => {
    const id = (columns[columns.length - 1] ?? '').trim();
    if (index === 0 && columns[0].trim().toLowerCase() === 'title' && id.toLowerCase() === 'id') {
      return; // header row
    }
    if (id.length === 0) {
      skipped += 1;
      return;
    }
    const key = id.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    rows.push({
      title: columns[0] ?? '',
      artist: columns[1] ?? '',
      album: columns[2] ?? '',
      id,
    });
  });

  return { rows, skipped };
}

/** JioSaavn ids are numeric; everything else is treated as a YouTube video. */
async function resolveRow(id: string): Promise<Track | null> {
  const value = id.trim();
  if (/^\d+$/.test(value)) return getSongById(value);
  const videoId = videoIdFromCell(value);
  return videoId ? getYouTubeVideo(videoId) : null;
}

/**
 * Resolves every row's id to a playable track. JioSaavn and YouTube are
 * different hosts, so rows are fetched in small parallel chunks — a few
 * hundred songs stay well under a minute without tripping rate limits.
 * Unresolvable rows are skipped and counted, never fatal.
 */
export async function resolveCsvRows(
  rows: readonly CsvSongRow[],
): Promise<{ tracks: Track[]; failed: number }> {
  const resolved: (Track | null)[] = new Array(rows.length).fill(null);
  const CHUNK = 6;

  for (let start = 0; start < rows.length; start += CHUNK) {
    const chunk = rows.slice(start, start + CHUNK);
    const settled = await Promise.all(
      chunk.map(async (row) => {
        try {
          return await resolveRow(row.id);
        } catch {
          return null;
        }
      }),
    );
    for (let offset = 0; offset < settled.length; offset += 1) {
      resolved[start + offset] = settled[offset];
    }
  }

  const tracks = resolved.filter((track): track is Track => track !== null);
  return { tracks, failed: rows.length - tracks.length };
}
