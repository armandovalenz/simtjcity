// UTC timestamps (Requirement 1.7) and their conversion to epoch milliseconds
// (26.10, design DC-17). The conversion is integer civil-date arithmetic
// (days-from-civil) over the captured fields. It uses no Date, no clock and no
// environment, so TS and Python return the same number for every string the
// pattern accepts, including calendar-invalid dates such as 30 February (R-07).

import type { z } from 'zod';
import { contractString } from './bounded.js';
import { ContractValidationError, toContractIssues } from '../errors/adapter.js';

/** ISO 8601 UTC with a `Z` suffix and second or millisecond precision. */
export const UTC_TIMESTAMP_PATTERN =
  /^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9](\.[0-9]{3})?Z$/;

/** Stays a string in both languages so round trips are byte-exact. */
export const UtcTimestampSchema = contractString().regex(UTC_TIMESTAMP_PATTERN);

export type UtcTimestamp = z.infer<typeof UtcTimestampSchema>;

const MS_PER_SECOND = 1_000;
const MS_PER_MINUTE = 60 * MS_PER_SECOND;
const MS_PER_HOUR = 60 * MS_PER_MINUTE;
const MS_PER_DAY = 24 * MS_PER_HOUR;
/** Length of `YYYY-MM-DDTHH:MM:SS.mmmZ`. */
const MILLIS_FORM_LENGTH = 24;

/**
 * Days since 1970-01-01 of a proleptic Gregorian date (H. Hinnant,
 * "chrono-Compatible Low-Level Date Algorithms"). Every division floors, which
 * matches Python `//`.
 */
function daysFromCivil(year: number, month: number, day: number): number {
  const y = month <= 2 ? year - 1 : year;
  const era = Math.floor(y / 400);
  const yoe = y - era * 400; // [0, 399]
  const mp = month > 2 ? month - 3 : month + 9; // March = 0
  const doy = Math.floor((153 * mp + 2) / 5) + day - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146_097 + doe - 719_468;
}

/**
 * Epoch milliseconds of a timestamp that already matched `UTC_TIMESTAMP_PATTERN`.
 * For refinements that run after the base shape passed; callers outside the
 * package use `utcTimestampToEpochMillis`.
 * @internal
 */
export function epochMillisOfValidTimestamp(ts: string): number {
  const year = Number(ts.slice(0, 4));
  const month = Number(ts.slice(5, 7));
  const day = Number(ts.slice(8, 10));
  const hour = Number(ts.slice(11, 13));
  const minute = Number(ts.slice(14, 16));
  const second = Number(ts.slice(17, 19));
  const millis = ts.length === MILLIS_FORM_LENGTH ? Number(ts.slice(20, 23)) : 0;
  return (
    daysFromCivil(year, month, day) * MS_PER_DAY +
    hour * MS_PER_HOUR +
    minute * MS_PER_MINUTE +
    second * MS_PER_SECOND +
    millis
  );
}

/**
 * Epoch milliseconds of a UtcTimestamp. Throws `ContractValidationError` for a
 * malformed string; the value is never included in the message or the issues.
 */
export function utcTimestampToEpochMillis(ts: UtcTimestamp): number {
  const parsed = UtcTimestampSchema.safeParse(ts, { reportInput: true });
  if (!parsed.success) {
    throw new ContractValidationError('invalid UtcTimestamp', toContractIssues(parsed.error));
  }
  return epochMillisOfValidTimestamp(ts);
}
