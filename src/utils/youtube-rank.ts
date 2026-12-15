import type { Track } from '@/api/types';

import { titleScore } from '@/utils/title-match';

/**
 * Orders YouTube search rows by fuzzy title match against the query alone.
 *
 * `titleScore` folds case/punctuation/diacritics, strips marketing noise and
 * bracketed qualifiers from the row title, then scores by character edit
 * distance (with token overlap for longer queries) in the 0–1 range. Equal
 * scores — including every row when the query has no usable text — keep the
 * incoming order, so the sort is stable and never drops a row.
 */
export function rankYouTubeRows(rows: Track[], query: string): Track[] {
  const scored = rows.map((row, index) => ({
    row,
    index,
    score: titleScore(query, row.title),
  }));
  scored.sort((a, b) => b.score - a.score || a.index - b.index);
  return scored.map((entry) => entry.row);
}
