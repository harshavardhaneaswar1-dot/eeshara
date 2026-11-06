/**
 * Minimal `react-native` stand-in for the offline `tsx` harnesses. The real
 * package ships Flow syntax that esbuild cannot parse; the API modules only
 * read `Platform.OS` and then use the native request path directly.
 *
 * Keep this as `android`: `web` would route every request through the local
 * `scripts/web-proxy.js` server, which these scripts do not start.
 */
export const Platform = { OS: 'android' as 'web' | 'ios' | 'android' };

export default { Platform };
