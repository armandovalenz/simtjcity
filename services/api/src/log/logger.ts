import {
  LOG_MESSAGES,
  type LogFields,
  type LogLevel,
  type LogMessage,
  type Logger,
} from '../ports/logger.js';

export { LOG_MESSAGES } from '../ports/logger.js';
export type { LogFields, LogLevel, LogMessage, Logger } from '../ports/logger.js';

const STRING_FIELDS = [
  'requestId',
  'correlationId',
  'routeKey',
  'projectId',
  'areaId',
  'networkRevisionId',
  'zoneSetRevisionId',
  'demandBuildId',
  'scenarioId',
  'versionId',
  'outcome',
  'errorCode',
  'step',
  'failureCategory',
  'agentErrorCode',
  'errorName',
  'awsService',
  'awsOperation',
  'key',
  'actorSubHash',
  'targetSubHash',
  'action',
  'role',
  'triggerSource',
  'assumptionsVersion',
] as const;

const NUMBER_FIELDS = [
  'durationMs',
  'httpStatusCode',
  'count',
  'gatewayEdgeCount',
  'zoneCount',
  'ageHours',
  'pass',
  'deletedObjectCount',
  'deletedItemCount',
  'itemsWithoutProjectItemsPk',
] as const;

/** Every key a log line may carry besides `level` and `message`. */
export const LOG_FIELD_NAMES: ReadonlySet<string> = new Set([...STRING_FIELDS, ...NUMBER_FIELDS]);

const DELETION_FIELDS = [
  'pass',
  'deletedObjectCount',
  'deletedItemCount',
  'itemsWithoutProjectItemsPk',
] as const;

const MAX_STRING_LENGTH = 256;
const REDACTED = '[redacted]';
/** A JWT, an `Authorization` header or a presigned URL signature (18.5). */
const SECRET_SHAPES = /eyJ[\w-]+\.[\w-]+\.[\w-]*|authorization|x-amz-signature|x-amz-credential/i;

const stringFields: ReadonlySet<string> = new Set(STRING_FIELDS);

function sanitizeString(value: string): string {
  if (SECRET_SHAPES.test(value)) return REDACTED;
  return value.length > MAX_STRING_LENGTH ? value.slice(0, MAX_STRING_LENGTH) : value;
}

/**
 * Builds the JSON object of one log line. Throws `TypeError` for a key outside
 * the closed field set, a value of the wrong type, or a `key` next to project
 * deletion fields (29.18).
 */
export function buildLogLine(
  level: LogLevel,
  message: LogMessage,
  fields: LogFields = {},
): Record<string, string | number> {
  if (!LOG_MESSAGES.includes(message)) throw new TypeError('log message is not in the catalogue');
  const line: Record<string, string | number> = { level, message };
  for (const [name, value] of Object.entries(fields)) {
    if (value === undefined) continue;
    if (!LOG_FIELD_NAMES.has(name)) throw new TypeError(`log field not allowed: ${name}`);
    if (stringFields.has(name)) {
      if (typeof value !== 'string') throw new TypeError(`log field must be a string: ${name}`);
      line[name] = sanitizeString(value);
    } else {
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        throw new TypeError(`log field must be a finite number: ${name}`);
      }
      line[name] = value;
    }
  }
  if ('key' in line && DELETION_FIELDS.some((f) => f in line)) {
    throw new TypeError('log field not allowed: key (project deletion lines carry no key)');
  }
  return line;
}

/** Writes one JSON line per call to the sink. The default sink is stdout. */
export function createLogger(
  write: (line: string) => void = (line) => {
    process.stdout.write(`${line}\n`);
  },
): Logger {
  return {
    log(level, message, fields) {
      write(JSON.stringify(buildLogLine(level, message, fields)));
    },
  };
}

/**
 * Every line written by a capturing logger in this module instance, in order. The
 * test hook `test/support/log-scan.setup.ts` scans it after each test file (22.11).
 */
export const CAPTURED_LOG_LINES: string[] = [];
/** A logger that collects lines in memory, for tests. */
export function createCapturingLogger(): Logger & { readonly lines: string[] } {
  const lines: string[] = [];
  const logger = createLogger((line) => {
    lines.push(line);
    CAPTURED_LOG_LINES.push(line);
  });
  return { log: logger.log.bind(logger), lines };
}
