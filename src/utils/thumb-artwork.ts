/**
 * Downscales an artwork URL for list contexts. Full 500px art in a 44px row
 * wastes GPU texture memory (~1 MB per image); 150px is plenty for rows,
 * cards and shelves. Player heroes keep the full URL.
 */
export function thumbArtwork(url: string | undefined): string | undefined {
  if (!url) return url;
  return url
    .replace(/\b500x500\b/, '150x150')
    .replace(/\bw544-h544\b/, 'w150-h150');
}

/**
 * Row-size variant for ≤60px views (track rows, queue rows, bubble,
 * library thumbs). 50×50×4 ≈ 10KB decoded vs 90KB at 150px — identical on
 * screen, 9x cheaper. Both CDNs serve 50px (verified 200s).
 */
export function rowArtwork(url: string | undefined): string | undefined {
  if (!url) return url;
  return url
    .replace(/\b500x500\b/, '50x50')
    .replace(/\b150x150\b/, '50x50')
    .replace(/\bw544-h544\b/, 'w50-h50')
    .replace(/\bw150-h150\b/, 'w50-h50');
}
