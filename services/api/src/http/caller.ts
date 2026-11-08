import { UuidSchema, resolveRole, type Role } from '@simtj/contracts';
import { DomainError } from './errors.js';

/** The identity of the caller, taken only from the validated JWT claims (6.1). */
export interface Caller {
  readonly sub: string;
  readonly role: Role;
}

// A single group name: no whitespace, comma, bracket or quote.
const SINGLE_GROUP_NAME = /^[^\s,[\]"']+$/;

/**
 * Reads the `cognito:groups` claim. API Gateway delivers it as a JSON array, as
 * the string `[a b]` (names split on whitespace), or as a single name. Any other
 * value gives `null`, which leads to 403 FORBIDDEN (6.3).
 */
export function parseGroupsClaim(value: unknown): string[] | null {
  if (Array.isArray(value)) {
    const items: unknown[] = value;
    return items.every((v): v is string => typeof v === 'string') ? [...items] : null;
  }
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (text === '') return null;
  if (text.startsWith('[') && text.endsWith(']')) {
    const inner = text.slice(1, -1).trim();
    // A JSON-encoded array, such as ["a","b"].
    if (inner.startsWith('"')) {
      try {
        const parsed: unknown = JSON.parse(text);
        return Array.isArray(parsed) && parsed.every((v) => typeof v === 'string') ? parsed : null;
      } catch {
        return null;
      }
    }
    if (inner === '') return [];
    const names = inner.split(/\s+/);
    return names.every((n) => SINGLE_GROUP_NAME.test(n)) ? names : null;
  }
  return SINGLE_GROUP_NAME.test(text) ? [text] : null;
}

/**
 * Resolves the caller from JWT claims only (6.1 to 6.3). A missing or malformed
 * `sub` gives 401 UNAUTHENTICATED; a missing, empty or unresolvable
 * `cognito:groups` gives 403 FORBIDDEN. Both happen before any read. No header,
 * body, query or path value is consulted.
 */
export function resolveCaller(claims: Readonly<Record<string, unknown>> | undefined): Caller {
  const sub = UuidSchema.safeParse(claims?.['sub']);
  if (!sub.success) throw new DomainError('UNAUTHENTICATED');
  const groups = parseGroupsClaim(claims?.['cognito:groups']);
  const role = groups === null ? null : resolveRole(groups);
  if (role === null) throw new DomainError('FORBIDDEN');
  return { sub: sub.data, role };
}
