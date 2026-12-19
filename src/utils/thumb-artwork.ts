/**
 * Downscales an artwork URL for list contexts. Everything requests 150×150:
 * 150×150×4 ≈ 90 KB decoded, still far below full 500/544px art while
 * keeping cards and rows crisp on 1.6–3× screens. Player heroes keep the
 * full URL.
 *
 * YouTube serves every size it is asked for (verified 50/100/150/250/544).
 * JioSaavn only serves 500/250/150/50 and 404s on 100, so 150 is the common
 * size both CDNs can serve.
 */
const YOUTUBE_HOSTS = /googleusercontent\.com|ytimg\.com/;

/**
 * The two size markers the CDNs write. YouTube sizes the image in its query
 * string (`=w544-h544-l90-rj`, `=s1200`); JioSaavn sizes it in the filename
 * (`…-150x150bb.jpg`, `…_50x50.jpg`), never before a `?bch=…` tail. Neither
 * marker sits at the end of the URL, so nothing here is anchored to `$`.
 */
const CROP_SIZE = /w(\d+)-h(\d+)/;
const SIZE_PARAM = /=s\d+/;
const FILENAME_SIZE = /(^|[^0-9])\d{2,4}x\d{2,4}/;

function resize(url: string, size: string): string {
  if (YOUTUBE_HOSTS.test(url)) {
    // Keep the provider aspect ratio instead of forcing landscape artwork into a square crop.
    return url.replace(CROP_SIZE, (match, rawWidth: string, rawHeight: string) => {
      const width = Number(rawWidth);
      const height = Number(rawHeight);
      if (!width || !height) return match;
      const scale = Number(size) / Math.max(width, height);
      const nextWidth = Math.max(1, Math.round(width * scale));
      const nextHeight = Math.max(1, Math.round(height * scale));
      return "w" + nextWidth + "-h" + nextHeight;
    });
  }
  // `\b500x500\b` never matched `500x500bb` and never a `-150x150.jpg`, so
  // list art silently stayed at full size; match the digits themselves.
  return url.replace(FILENAME_SIZE, `$1${size}x${size}`);
}

export function thumbArtwork(url: string | undefined): string | undefined {
  if (!url) return url;
  return resize(url, '150');
}

/**
 * Row-size variant for small views (track rows, queue rows, bubble, library
 * thumbs). Kept as an explicit export so row call sites read clearly, but it
 * uses the same 150px source as cards — at 1.6×+ density a 50px bitmap was
 * being upscaled and looked soft.
 */
export function rowArtwork(url: string | undefined): string | undefined {
  if (!url) return url;
  return resize(url, '150');
}
