import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ContractValidationError } from '../errors/adapter.js';
import { Sha256ChecksumSchema } from './checksum.js';
import { UtcTimestampSchema, utcTimestampToEpochMillis } from './time.js';

interface EpochCase {
  ts: string;
  epochMillis: number;
  note: string;
}

// Shared with python/src/simtj_contracts/test_helpers.py so both languages
// assert the same numbers (26.10, DC-17, R-07).
const EPOCH_CASES = (
  JSON.parse(
    readFileSync(
      new URL('../../fixtures/utc-timestamp-epoch-millis.json', import.meta.url),
      'utf8',
    ),
  ) as { cases: EpochCase[] }
).cases;

const TIME_SOURCE = readFileSync(new URL('./time.ts', import.meta.url), 'utf8');

describe('utcTimestampToEpochMillis shared table', () => {
  it('covers the required fixed values', () => {
    const stamps = EPOCH_CASES.map((c) => c.ts);
    for (const required of [
      '1970-01-01T00:00:00Z',
      '1970-01-01T00:00:00.999Z',
      '9999-12-31T23:59:59.999Z',
      '2026-02-30T00:00:00Z',
    ]) {
      expect(stamps).toContain(required);
    }
    expect(EPOCH_CASES.some((c) => c.epochMillis < 0)).toBe(true);
  });

  it.each(EPOCH_CASES)('$ts → $epochMillis ($note)', ({ ts, epochMillis }) => {
    expect(UtcTimestampSchema.safeParse(ts).success).toBe(true);
    expect(utcTimestampToEpochMillis(ts)).toBe(epochMillis);
  });
});

describe('time.ts purity', () => {
  it('uses no Date, clock or environment module', () => {
    const imports = [...TIME_SOURCE.matchAll(/from\s+['"]([^'"]+)['"]/g)].map((m) => m[1]);
    // The adapter is pure (no I/O, clock or environment); it builds the
    // ContractValidationError issues. `bounded.js` supplies `contractString()`
    // (DC-24), which is pure as well.
    expect(imports).toEqual(['zod', './bounded.js', '../errors/adapter.js']);
    for (const banned of [/\bDate\b/, /\bperformance\b/, /\bprocess\b/, /\bIntl\b/]) {
      // Comments may mention Date; check code lines only.
      const code = TIME_SOURCE.split('\n')
        .filter((line) => !/^\s*(\/\/|\*|\/\*\*)/.test(line))
        .join('\n');
      expect(code).not.toMatch(banned);
    }
  });
});

describe('UtcTimestamp', () => {
  it('accepts Z with second or millisecond precision only', () => {
    expect(UtcTimestampSchema.safeParse('2026-10-31T12:00:00Z').success).toBe(true);
    expect(UtcTimestampSchema.safeParse('2026-10-31T12:00:00.123Z').success).toBe(true);
    for (const bad of [
      '2026-10-31T12:00:00+00:00',
      '2026-10-31T12:00:00.1Z',
      '2026-10-31T12:00Z',
      '2026-13-01T00:00:00Z',
      '2026-10-31 12:00:00Z',
    ]) {
      expect(UtcTimestampSchema.safeParse(bad).success).toBe(false);
    }
  });

  it('converts to epoch milliseconds with integer arithmetic', () => {
    expect(utcTimestampToEpochMillis('1970-01-01T00:00:00Z')).toBe(0);
    expect(utcTimestampToEpochMillis('1970-01-01T00:00:00.999Z')).toBe(999);
    expect(utcTimestampToEpochMillis('2026-10-31T12:34:56.789Z')).toBe(
      Date.UTC(2026, 9, 31, 12, 34, 56, 789),
    );
    expect(utcTimestampToEpochMillis('1969-12-31T23:59:59Z')).toBe(-1_000);
    expect(utcTimestampToEpochMillis('0000-01-01T00:00:00Z')).toBe(-62_167_219_200_000);
    expect(utcTimestampToEpochMillis('9999-12-31T23:59:59.999Z')).toBe(253_402_300_799_999);
  });

  it('maps a calendar-invalid date to the day arithmetic gives (R-07)', () => {
    expect(utcTimestampToEpochMillis('2026-02-30T00:00:00Z')).toBe(
      utcTimestampToEpochMillis('2026-03-02T00:00:00Z'),
    );
  });

  it('throws ContractValidationError on a malformed string without echoing it', () => {
    expect(() => utcTimestampToEpochMillis('secret-2026')).toThrow(/^invalid UtcTimestamp$/);
    try {
      utcTimestampToEpochMillis('secret-2026');
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(ContractValidationError);
      const { issues } = error as ContractValidationError;
      expect(issues.fieldErrors.map((fe) => [fe.path, fe.code])).toEqual([['', 'INVALID_FORMAT']]);
      expect(JSON.stringify(issues)).not.toContain('secret');
    }
  });
});

describe('Sha256Checksum', () => {
  it('is sha256: plus 64 lowercase hex characters', () => {
    expect(Sha256ChecksumSchema.safeParse(`sha256:${'a'.repeat(64)}`).success).toBe(true);
    expect(Sha256ChecksumSchema.safeParse(`sha256:${'A'.repeat(64)}`).success).toBe(false);
    expect(Sha256ChecksumSchema.safeParse(`sha256:${'a'.repeat(63)}`).success).toBe(false);
  });
});
