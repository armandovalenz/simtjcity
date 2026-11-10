// Closed-field structured logger (Requirement 15.5). Only the fields below reach a log
// record; every other key is dropped, so a token, a request body, a presigned URL or an
// email passed by mistake cannot be logged. Values are primitives with a length bound.
import { truncate } from './errors/safe-error.js';
import type { Logger, LogFields } from './ports/logger.js';

export const ALLOWED_LOG_FIELDS = Object.freeze([
  'requestId',
  'projectId',
  'scenarioVersionId',
  'runId',
  'correlationId',
  'status',
  'fromStatus',
  'toStatus',
  'durationMs',
  'count',
  'failureCategory',
  'outcome',
  'routeKey',
  'role',
  'permission',
  'httpStatus',
  'step',
] as const);
export type AllowedLogField = (typeof ALLOWED_LOG_FIELDS)[number];

const ALLOWED = new Set<string>(ALLOWED_LOG_FIELDS);
const MAX_VALUE_LENGTH = 256;
const EVENT_PATTERN = /^[A-Z][A-Z0-9_]{0,63}$/;
export const INVALID_EVENT_NAME = 'LOG_EVENT_INVALID';

export type LogLevel = 'info' | 'warn' | 'error';
export type LogRecord = Readonly<Record<string, string | number | boolean>> & {
  readonly level: LogLevel;
  readonly event: string;
};

/** Builds the record for one call. Pure, so the property test can target it. */
export function buildLogRecord(level: LogLevel, event: string, fields?: LogFields): LogRecord {
  const record: Record<string, string | number | boolean> = {
    level,
    event: EVENT_PATTERN.test(event) ? event : INVALID_EVENT_NAME,
  };
  for (const [name, value] of Object.entries(fields ?? {})) {
    if (!ALLOWED.has(name) || value === undefined) continue;
    if (typeof value === 'string') record[name] = truncate(value, MAX_VALUE_LENGTH);
    else if (typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))) {
      record[name] = value;
    }
  }
  return record as LogRecord;
}

/** A Logger that writes one JSON line per call to `write` (console in Lambda). */
export function createLogger(write: (line: string) => void = console.log): Logger {
  const emit = (level: LogLevel, event: string, fields?: LogFields): void => {
    write(JSON.stringify(buildLogRecord(level, event, fields)));
  };
  return {
    info: (event, fields) => {
      emit('info', event, fields);
    },
    warn: (event, fields) => {
      emit('warn', event, fields);
    },
    error: (event, fields) => {
      emit('error', event, fields);
    },
  };
}
