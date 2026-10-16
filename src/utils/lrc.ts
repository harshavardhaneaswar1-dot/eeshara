/**
 * LRC parser for synced lyrics.
 *
 * LRC is a line-per-line format where each line carries one or more `[mm:ss.xx]`
 * stamps: `[00:17.12] words`. The stamp is where the line *starts*; the next
 * stamp (or the end of the song) ends it. A single line may repeat the same
 * text under several stamps — the usual way a chorus is encoded — so one source
 * line can legitimately produce several timed entries.
 *
 * Only timed lines are returned. Untimed lyrics never reach this parser; the
 * caller renders those as plain text.
 */

export type LyricLine = {
  /** Seconds from the start of the track. */
  time: number;
  text: string;
};

/**
 * A timestamp stamp, built per call so the shared `/g` lastIndex can never
 * leak between a `matchAll` and a `replace` on the same pattern.
 */
function stampPattern(): RegExp {
  return /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
}

/** `[offset:+250]` is milliseconds and shifts the whole file, so it is read first. */
function readOffsetMs(lrc: string): number {
  const match = /\[offset:([+-]?\d+)\]/i.exec(lrc);
  return match ? Number(match[1]) || 0 : 0;
}

/**
 * Parse raw LRC into time-sorted lines. Returns `[]` for anything that isn't
 * usable — the caller falls back to plain text rather than showing a blank page.
 */
export function parseLrc(lrc: string): LyricLine[] {
  if (!lrc) return [];
  const stamp = stampPattern();
  const offsetSec = readOffsetMs(lrc) / 1000;
  const lines: LyricLine[] = [];

  for (const raw of lrc.split('\n')) {
    // Metadata tags (`[ar:]`, `[ti:]`, `[length:]`) carry no digits in the
    // time position, so they simply fail to match and are skipped.
    const stamps = [...raw.matchAll(stamp)];
    if (stamps.length === 0) continue;

    const text = raw.replace(stamp, '').trim();
    // A gap marker (`[02:30.00]`) is a real LRC convention for an instrumental
    // break. Dropping it keeps the highlight from parking on an empty row.
    if (!text) continue;

    for (const match of stamps) {
      const minutes = Number(match[1]);
      const seconds = Number(match[2]);
      const fraction = match[3] ? Number(`0.${match[3]}`) : 0;
      lines.push({
        time: Math.max(0, minutes * 60 + seconds + fraction + offsetSec),
        text,
      });
    }
  }

  lines.sort((a, b) => a.time - b.time);

  // Defensive: some exports repeat a stamp verbatim. Showing it twice would
  // make the highlight stutter, so collapse exact duplicates.
  return lines.filter(
    (line, index) =>
      index === 0 || line.time !== lines[index - 1].time || line.text !== lines[index - 1].text,
  );
}

/**
 * Index of the line that should be highlighted at `currentTime`, or `-1` before
 * the first line starts. Binary search — the list is sorted, and this runs on
 * every status tick.
 */
export function activeLyricIndex(lines: LyricLine[], currentTime: number): number {
  let low = 0;
  let high = lines.length - 1;
  let found = -1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (lines[mid].time <= currentTime) {
      found = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return found;
}
