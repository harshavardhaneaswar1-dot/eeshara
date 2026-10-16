/**
 * Compact count label used by like/view badges (`1.2M`, `428K`, `812`).
 * Fractions below 10 keep one decimal so a 4.5M track never reads as "4M".
 */
export function formatCount(value: number): string {
  if (!Number.isFinite(value) || value < 0) return '0';
  if (value >= 1e9) return `${trimZero(value / 1e9)}B`;
  if (value >= 1e6) {
    const rounded = roundCompact(value / 1e6);
    // Rounding can push 999.9M up to 1000M — promote to the next unit.
    if (rounded >= 1000) return `${trimZero(rounded / 1000)}B`;
    return `${trimZero(rounded)}M`;
  }
  if (value >= 1e3) {
    const rounded = roundCompact(value / 1e3);
    if (rounded >= 1000) return `${trimZero(rounded / 1000)}M`;
    return `${trimZero(rounded)}K`;
  }
  return String(Math.round(value));
}

function roundCompact(value: number): number {
  return value >= 100 ? Math.round(value) : Math.round(value * 10) / 10;
}

function trimZero(value: number): string {
  return String(roundCompact(value));
}
