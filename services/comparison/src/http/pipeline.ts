// Pure parts of the Http_Pipeline (steps 1 and 2): correlation ID and caller. Identity
// and role come from the verified JWT claims only; headers, query and body are never read
// for either (Requirements 1.9, 12.2, 15.3).
import { resolveRole, UUID_PATTERN, type Role } from '@simtj/contracts';
import type { IdSource } from '../app/ports.js';

/** Step 1: reuse the header only when it passes the contract UUID format. */
export function resolveCorrelationId(header: string | undefined, ids: IdSource): string {
  return header !== undefined && UUID_PATTERN.test(header) ? header : ids.uuid();
}

/** `cognito:groups` as an array of strings or as the API Gateway string form `"[a b]"`. */
export function parseGroups(claim: unknown): string[] {
  if (Array.isArray(claim)) return claim.filter((g): g is string => typeof g === 'string');
  if (typeof claim !== 'string') return [];
  const trimmed = claim.trim();
  if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
    const inner = trimmed.slice(1, -1).trim();
    if (inner === '') return [];
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (Array.isArray(parsed)) return parsed.filter((g): g is string => typeof g === 'string');
    } catch {
      // Not JSON: fall through to the whitespace/comma form.
    }
    return inner.split(/[\s,]+/).filter((g) => g !== '');
  }
  return trimmed === '' ? [] : [trimmed];
}

export type Caller =
  { ok: true; sub: string; role: Role | null } | { ok: false; code: 'UNAUTHENTICATED' };

/** Step 2. A `null` role is kept for the route to answer 403 before any read. */
export function parseCaller(claims: Readonly<Record<string, unknown>> | undefined): Caller {
  const sub = claims?.['sub'];
  if (typeof sub !== 'string' || !UUID_PATTERN.test(sub)) {
    return { ok: false, code: 'UNAUTHENTICATED' };
  }
  return { ok: true, sub, role: resolveRole(parseGroups(claims?.['cognito:groups'])) };
}
