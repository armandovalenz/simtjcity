// Return target sanitizing (Requirements 3.2, 3.3). Pure.

export const DEFAULT_RETURN_TARGET = '/projects';

export const PUBLIC_ROUTES: readonly string[] = [
  '/sign-in',
  '/auth/callback',
  '/signed-out',
  '/about',
];

// eslint-disable-next-line no-control-regex
const CONTROL_CHARACTER = /[\u0000-\u001f\u007f]/;

/**
 * Accepts only a string that starts with exactly one `/`, has no `\\`, no control character and no
 * `://` before the first `?`, and resolves to `origin`. Public routes and everything else fall back
 * to `/projects`.
 */
export function sanitizeReturnTarget(raw: string | null, origin: string): string {
  if (typeof raw !== 'string' || raw === '') return DEFAULT_RETURN_TARGET;
  if (!raw.startsWith('/') || raw.startsWith('//')) return DEFAULT_RETURN_TARGET;
  if (raw.includes('\\') || CONTROL_CHARACTER.test(raw)) return DEFAULT_RETURN_TARGET;
  const beforeQuery = raw.split('?', 1)[0] ?? raw;
  if (beforeQuery.includes('://')) return DEFAULT_RETURN_TARGET;
  let resolved: URL;
  let base: URL;
  try {
    base = new URL(origin);
    resolved = new URL(raw, base);
  } catch {
    return DEFAULT_RETURN_TARGET;
  }
  if (resolved.origin !== base.origin) return DEFAULT_RETURN_TARGET;
  const result = `${resolved.pathname}${resolved.search}${resolved.hash}`;
  // Dot segments such as `/.//host` can resolve to a protocol-relative path.
  if (!result.startsWith('/') || result.startsWith('//') || result.includes('\\')) {
    return DEFAULT_RETURN_TARGET;
  }
  if (PUBLIC_ROUTES.includes(resolved.pathname)) return DEFAULT_RETURN_TARGET;
  return result === raw ? raw : result;
}
