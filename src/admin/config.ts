/**
 * Where the API lives.
 *
 * Empty by default, which keeps every request relative (`/api/...`) — correct
 * for local development through the Vite proxy, and for any deployment where
 * the site and API share an origin (e.g. Cloudflare proxying /api/* to the
 * backend).
 *
 * Set VITE_API_BASE_URL at build time to point the frontend at a different
 * origin, such as the API on Render while the site is on Cloudflare Pages:
 *
 *   VITE_API_BASE_URL=https://api.aurelis-digital.com
 *
 * Vite inlines this at build time, so changing it requires a rebuild — it is a
 * deployment setting, not a runtime one.
 */
const configured = (import.meta.env.VITE_API_BASE_URL ?? '').trim().replace(/\/$/, '');

export const API_BASE_URL = configured;

/** True when the API is on a different origin, so requests need CORS + credentials. */
export const IS_CROSS_ORIGIN = configured.length > 0;

/** Builds an absolute API URL from a leading-slash path such as `/auth/login`. */
export function apiUrl(path: string): string {
  return `${API_BASE_URL}/api${path.startsWith('/') ? path : `/${path}`}`;
}
