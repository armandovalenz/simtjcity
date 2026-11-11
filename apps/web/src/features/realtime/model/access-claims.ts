// Access-token claims for display decisions and client IDs only (RT-16, 13.9). The payload is
// decoded WITHOUT verifying the signature: the Auth_Module already validated the token and the
// Iot_Authorizer verifies it again. Never use these values as an access decision.
import { ROLES, type Role } from '@simtj/contracts';

export interface AccessClaims {
  sub: string;
  /** Exactly one `cognito:groups` value in `ROLES` (RT-5), else `null`. */
  role: Role | null;
  /** Seconds since the epoch. */
  exp: number;
}

const BASE64URL = /^[A-Za-z0-9_-]+$/;

function decodePayload(segment: string): unknown {
  if (!BASE64URL.test(segment)) return null;
  const padded = segment.replaceAll('-', '+').replaceAll('_', '/');
  const binary = atob(padded + '='.repeat((4 - (padded.length % 4)) % 4));
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
}

export function readAccessClaims(token: string): AccessClaims | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3 || parts[1] === undefined) return null;
    const payload = decodePayload(parts[1]);
    if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) return null;
    const p = payload as Record<string, unknown>;
    const sub = p['sub'];
    const exp = p['exp'];
    if (typeof sub !== 'string' || sub.length === 0) return null;
    if (typeof exp !== 'number' || !Number.isFinite(exp)) return null;
    const groups: unknown = p['cognito:groups'];
    const only: unknown = Array.isArray(groups) && groups.length === 1 ? groups[0] : undefined;
    const role = ROLES.find((r) => r === only) ?? null;
    return { sub, role, exp };
  } catch {
    return null;
  }
}
