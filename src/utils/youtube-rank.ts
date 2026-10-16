import type { Track } from '@/api/types';
import type { YouTubeStats } from '@/api/youtube';

/** Blended-score weights: popularity dominates, age only breaks near-ties. */
const WEIGHT_LIKES = 0.6;
const WEIGHT_VIEWS = 0.3;
const WEIGHT_RECENCY = 0.1;

/** Months after which the recency factor halves (12 → 0.5, 60 → 0.167). */
const RECENCY_HALF_LIFE_MONTHS = 12;

/** Rows without stats sort below every scored row, keeping their relative order. */
const STATLESS_SCORE = -1;

/**
 * Whole months since an ISO `YYYY-MM-DD` upload — the "5 months ago" number.
 * A day still inside the current month counts as 0 (not a whole month yet).
 */
export function monthsAgo(publishDate: string, now: Date = new Date()): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(publishDate);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const months = (now.getFullYear() - year) * 12 + (now.getMonth() + 1 - month);
  return Math.max(0, months - (now.getDate() < day ? 1 : 0));
}

/**
 * Re-orders YouTube rows by likes 60% / views 30% / recency 10%.
 *
 * Likes and views are `log10`-normalized across the pool (raw magnitudes are
 * useless here — 100K vs 100M both live in the same ranking band once logged),
 * recency decays on months since upload. Rows missing stats score -1 and sink
 * below scored rows in their original order; if every row lacks stats the
 * sort is a no-op, so a failed stats pass never disturbs the views order.
 * Stable tie-break keeps the pre-sort order for equal scores.
 */
export function rankYouTubeRows(rows: Track[], statsById: Record<string, YouTubeStats>): Track[] {
  const blocks = rows.map((row) => {
    const stats = row.source === 'youtube' ? statsById[row.videoId] : undefined;
    if (!stats) return null;
    return {
      logLikes: Math.log10(Math.max(0, stats.likeCount) + 1),
      logViews: Math.log10(Math.max(0, stats.viewCount || row.playCount || 0) + 1),
      months: monthsAgo(stats.publishDate),
    };
  });

  let maxLikes = 0;
  let maxViews = 0;
  for (const block of blocks) {
    if (!block) continue;
    if (block.logLikes > maxLikes) maxLikes = block.logLikes;
    if (block.logViews > maxViews) maxViews = block.logViews;
  }

  const scored = rows.map((row, index) => {
    const block = blocks[index];
    if (!block) return { row, index, score: STATLESS_SCORE };
    const likes = maxLikes > 0 ? block.logLikes / maxLikes : 0;
    const views = maxViews > 0 ? block.logViews / maxViews : 0;
    const recency =
      block.months === null ? 0.5 : RECENCY_HALF_LIFE_MONTHS / (RECENCY_HALF_LIFE_MONTHS + block.months);
    const score = WEIGHT_LIKES * likes + WEIGHT_VIEWS * views + WEIGHT_RECENCY * recency;
    return { row, index, score };
  });

  scored.sort((a, b) => b.score - a.score || a.index - b.index);
  return scored.map((entry) => entry.row);
}
