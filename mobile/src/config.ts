// Expo inlines EXPO_PUBLIC_* variables at build time (see .env.example).
const trim = (url: string) => url.replace(/\/$/, '');

export const API_URL = trim(process.env.EXPO_PUBLIC_API_URL || 'http://10.166.222.7:4000');
export const WEB_URL = trim(process.env.EXPO_PUBLIC_WEB_URL || 'http://10.166.222.7:5173');

/** scheme://host:port of the web layer. The WebView refuses to load anything else. */
export const WEB_ORIGIN = WEB_URL.match(/^https?:\/\/[^/]+/)?.[0] ?? WEB_URL;

/**
 * True only for URLs on exactly our web origin. A plain prefix check is not enough:
 * "https://squadup.app.evil.com" starts with "https://squadup.app".
 */
export function isWebOrigin(url: string): boolean {
  return url === WEB_ORIGIN || url.startsWith(`${WEB_ORIGIN}/`) || url.startsWith(`${WEB_ORIGIN}?`) || url.startsWith(`${WEB_ORIGIN}#`);
}
