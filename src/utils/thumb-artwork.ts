/**
 * Downscales an artwork URL for list contexts. Full 500px art in a 44px row
 * wastes GPU texture memory (~1 MB per image); 150px is plenty for 132px
 * cards and shelves. Player heroes keep the full URL.
 *
 * YouTube serves every size it is asked for (verified 50/100/150/250/544),
 * so its art drops to 100px in card contexts — 40KB decoded instead of 88KB.
 * JioSaavn only serves 500/250/150/50 and 404s on 100, so its art stays 150.
 */
const YOUTUBE_HOSTS = /googleusercontent\.com|ytimg\.com/;

export function thumbArtwork(url: string | undefined): string | undefined {
  if (!url) return url;
  const size = YOUTUBE_HOSTS.test(url) ? '100' : '150';
  return url
    .replace(/\b500x500\b/, `${size}x${size}`)
    .replace(/\b100x100\b/, `${size}x${size}`)
    .replace(/\b50x50\b/, `${size}x${size}`)
    .replace(/\bw544-h544\b/, `w${size}-h${size}`)
    .replace(/\bw100-h100\b/, `w${size}-h${size}`)
    .replace(/\bw50-h50\b/, `w${size}-h${size}`);
}

/**
 * Row-size variant for ≤60px views (track rows, queue rows, bubble,
 * library thumbs). 50×50×4 ≈ 10KB decoded vs 40KB at 100px — identical on
 * screen, 4x cheaper. Both CDNs serve 50px (verified 200s).
 */
export function rowArtwork(url: string | undefined): string | undefined {
  if (!url) return url;
  return url
    .replace(/\b500x500\b/, '50x50')
    .replace(/\b150x150\b/, '50x50')
    .replace(/\b100x100\b/, '50x50')
    .replace(/\bw544-h544\b/, 'w50-h50')
    .replace(/\bw150-h150\b/, 'w50-h50')
    .replace(/\bw100-h100\b/, 'w50-h50');
}