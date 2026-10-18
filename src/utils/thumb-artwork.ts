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

/**
 * The two size markers the CDNs write. YouTube sizes the image in its query
 * string (`=w544-h544-l90-rj`, `=s1200`); JioSaavn sizes it in the filename
 * (`…-150x150bb.jpg`, `…_50x50.jpg`), never before a `?bch=…` tail. Neither
 * marker sits at the end of the URL, so nothing here is anchored to `$`.
 */
const CROP_SIZE = /w\d+-h\d+/;
const SIZE_PARAM = /=s\d+/;
const FILENAME_SIZE = /(^|[^0-9])\d{2,4}x\d{2,4}/;

function resize(url: string, size: string): string {
  if (YOUTUBE_HOSTS.test(url)) {
    return url
      .replace(CROP_SIZE, `w${size}-h${size}`)
      .replace(SIZE_PARAM, `=s${size}`);
  }
  // `\b500x500\b` never matched `500x500bb` and never a `-150x150.jpg`, so
  // list art silently stayed at full size; match the digits themselves.
  return url.replace(FILENAME_SIZE, `$1${size}x${size}`);
}

export function thumbArtwork(url: string | undefined): string | undefined {
  if (!url) return url;
  return resize(url, YOUTUBE_HOSTS.test(url) ? '100' : '150');
}

/**
 * Row-size variant for ≤60px views (track rows, queue rows, bubble,
 * library thumbs). 50×50×4 ≈ 10KB decoded vs 40KB at 100px — identical on
 * screen, 4x cheaper. Both CDNs serve 50px (verified 200s).
 */
export function rowArtwork(url: string | undefined): string | undefined {
  if (!url) return url;
  return resize(url, '50');
}
