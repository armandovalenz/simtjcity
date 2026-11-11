// Client log entries (Requirement 12.4): a field allowlist first, then the shell's `sanitizeEntry`.
// A token, URL, client ID or message body is never an argument to a log call; the allowlist is a
// second barrier.
import { sanitizeEntry, type LogEntry, type LogLevel } from '../../../shared';

export const REALTIME_LOG_FIELDS = [
  'event',
  'failureCategory',
  'runId',
  'eventId',
  'sequence',
  'correlationId',
] as const;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Only `correlationId` may hold a UUID; anywhere else it could be a Caller_Subject. */
const guardUuid = (key: string, value: unknown): unknown =>
  key !== 'correlationId' && typeof value === 'string' && UUID_PATTERN.test(value)
    ? '[REDACTED]'
    : value;

export function toRealtimeLogEntry(
  category: string,
  fields: Record<string, unknown>,
  level: LogLevel = 'warn',
): LogEntry {
  const extra: Record<string, unknown> = {};
  for (const key of REALTIME_LOG_FIELDS) {
    if (key === 'event' || key === 'failureCategory') continue;
    if (Object.hasOwn(fields, key)) extra[key] = guardUuid(key, fields[key]);
  }
  return sanitizeEntry({
    ...extra,
    level,
    event:
      typeof fields['event'] === 'string'
        ? String(guardUuid('event', fields['event']))
        : 'realtime',
    failureCategory: String(guardUuid('failureCategory', category)),
  });
}
