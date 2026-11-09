// JWT payload reader. It does NOT verify the signature: the tokens arrive over TLS from the token
// endpoint, the CSP does not allow the JWKS host, and the server verifies every API call (design).
import { base64UrlDecode } from './base64url';

export function decodeJwtPayload(token: string): Record<string, unknown> | null {
  const parts = token.split('.');
  if (parts.length !== 3 || parts.some((p) => p === '')) return null;
  const bytes = base64UrlDecode(parts[1] ?? '');
  if (bytes === null) return null;
  try {
    const value: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}
