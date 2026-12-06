import { Platform } from 'react-native';

/** True only on `expo start --web`. Native paths never touch the proxy. */
export const IS_WEB = Platform.OS === 'web';

/** Local dev proxy (see `scripts/web-proxy.js`, `npm run proxy`). */
export const WEB_PROXY_BASE = (
  process.env.EXPO_PUBLIC_WEB_PROXY || 'http://localhost:8083'
).replace(/\/$/, '');

export function jiosaavnProxyUrl(query: string): string {
  return `${WEB_PROXY_BASE}/jiosaavn?${query}`;
}

/** Maps a direct YouTube InnerTube URL to its proxy equivalent on web. */
export function youtubeProxyUrl(directUrl: string): string {
  const [path, search = ''] = directUrl.split('?');
  const marker = '/youtubei/v1/';
  const markerIndex = path.indexOf(marker);
  const service =
    markerIndex >= 0
      ? path.slice(markerIndex + marker.length)
      : (path.split('/').pop() ?? '');
  return `${WEB_PROXY_BASE}/youtubei/${service}${search ? `?${search}` : ''}`;
}

export function pageProxyUrl(targetUrl: string): string {
  return `${WEB_PROXY_BASE}/page?url=${encodeURIComponent(targetUrl)}`;
}

/** Web-only JSON forwarding for keyless APIs that otherwise fail CORS. */
export function apiProxyUrl(targetUrl: string): string {
  return `${WEB_PROXY_BASE}/api?url=${encodeURIComponent(targetUrl)}`;
}

/**
 * Web-only artwork routing (planned — not wired into list rendering yet).
 * On native returns the URL unchanged; on web points it at the local
 * `/img` proxy so <img> loads stay same-origin.
 */
export function webImage(url: string | undefined): string | undefined {
  if (!url || !IS_WEB) return url;
  if (url.startsWith(WEB_PROXY_BASE)) return url;
  return `${WEB_PROXY_BASE}/img?url=${encodeURIComponent(url)}`;
}
