// Server log builders (Requirement 12). Closed field lists, one JSON line, keys in declared order.
import { createHash } from 'node:crypto';

export const AUTHORIZER_LOG_FIELDS = [
  'event',
  'runId',
  'projectId',
  'role',
  'decision',
  'reason',
  'durationMs',
  'userRef',
  'connectionId',
] as const;

export const PUBLISH_LOG_FIELDS = [
  'event',
  'runId',
  'eventId',
  'type',
  'sequence',
  'correlationId',
  'code',
  'durationMs',
  'attempts',
] as const;

export const MAX_LOG_STRING = 256;
export const REDACTED = '[REDACTED]';

const JWT_PATTERN = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const EMAIL_SUBSTRING = /[^\s@]+@[^\s@]+\.[^\s@]+/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The only fields that may hold a UUID (a correlation or connection ID). */
const UUID_FIELDS: ReadonlySet<string> = new Set(['correlationId', 'connectionId']);

export type LogValue = string | number | boolean | null;

/** Pure. Numbers and booleans are kept; a string is redacted when it looks like a secret. */
export function sanitizeLogValue(v: unknown, field?: string): LogValue {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v !== 'string') return null;
  if (JWT_PATTERN.test(v) || EMAIL_SUBSTRING.test(v)) return REDACTED;
  if (UUID_PATTERN.test(v) && !(field !== undefined && UUID_FIELDS.has(field))) return REDACTED;
  return v.length > MAX_LOG_STRING ? v.slice(0, MAX_LOG_STRING) : v;
}

/** First 12 hex characters of SHA-256(sub): the only user reference allowed in logs. */
export function userRef(sub: string): string {
  return createHash('sha256').update(sub, 'utf8').digest('hex').slice(0, 12);
}

function buildLine(
  fields: readonly string[],
  values: Readonly<Record<string, unknown>>,
  secrets: readonly string[],
): string {
  const out: Record<string, LogValue> = {};
  const liveSecrets = secrets.filter((s) => s.length > 0);
  for (const key of fields) {
    const raw = values[key];
    if (raw === undefined) continue;
    const clean = sanitizeLogValue(raw, key);
    out[key] =
      typeof raw === 'string' && liveSecrets.some((s) => raw.includes(s)) ? REDACTED : clean;
  }
  return JSON.stringify(out);
}

export function buildAuthorizerLogLine(
  fields: Partial<Record<(typeof AUTHORIZER_LOG_FIELDS)[number], unknown>>,
  secrets: readonly string[],
): string {
  return buildLine(AUTHORIZER_LOG_FIELDS, fields, secrets);
}

export function buildPublishFailureLogLine(
  fields: Partial<Record<(typeof PUBLISH_LOG_FIELDS)[number], unknown>>,
): string {
  return buildLine(PUBLISH_LOG_FIELDS, fields, []);
}
