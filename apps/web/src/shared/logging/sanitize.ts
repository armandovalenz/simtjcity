// Log sanitizing (Requirements 1.16, 14.2, 14.3, 14.4). Pure and recursive.
import type { LogEntry } from './types';

/** Lowercase; keys are compared case-insensitively at any depth. */
export const REDACT_KEYS: ReadonlySet<string> = new Set([
  'authorization',
  'token',
  'idtoken',
  'accesstoken',
  'refreshtoken',
  'code',
  'code_verifier',
  'state',
  'email',
  'prompt',
  'tileapikey',
  'name',
  'username',
  'cognito:username',
  'given_name',
  'family_name',
]);

export const JWT_PATTERN = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
export const EMAIL_PATTERN = /[^\s@]+@[^\s@]+\.[^\s@]+/;
export const MAX_TEXT_LENGTH = 256;
export const MAX_DEPTH = 4;
export const MAX_ARRAY_ITEMS = 20;
export const REDACTED = '[REDACTED]';

const DROP = Symbol('drop');

function sanitizeString(value: string): string {
  if (JWT_PATTERN.test(value) || EMAIL_PATTERN.test(value)) return REDACTED;
  return value.length > MAX_TEXT_LENGTH ? value.slice(0, MAX_TEXT_LENGTH) : value;
}

function sanitizeValue(value: unknown, depth: number): unknown {
  switch (typeof value) {
    case 'function':
    case 'symbol':
    case 'undefined':
      return DROP;
    case 'string':
      return sanitizeString(value);
    case 'bigint':
      return String(value);
    case 'object':
      break;
    default:
      return value;
  }
  if (value === null) return null;
  // An Error never contributes its message or stack: they can hold paths and tokens.
  if (value instanceof Error) return depth > MAX_DEPTH ? REDACTED : { name: value.name };
  if (depth > MAX_DEPTH) return REDACTED;
  if (Array.isArray(value)) {
    const items: unknown[] = [];
    for (const item of (value as unknown[]).slice(0, MAX_ARRAY_ITEMS)) {
      const clean = sanitizeValue(item, depth + 1);
      if (clean !== DROP) items.push(clean);
    }
    return items;
  }
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    if (key === '__proto__') continue;
    if (REDACT_KEYS.has(key.toLowerCase())) {
      out[key] = REDACTED;
      continue;
    }
    const clean = sanitizeValue(item, depth + 1);
    if (clean !== DROP) out[key] = clean;
  }
  return out;
}

/** Redacts, truncates, drops functions and caps depth at 4 and arrays at 20 items. */
export function sanitizeEntry(entry: LogEntry): LogEntry {
  return sanitizeValue(entry, 0) as LogEntry;
}
