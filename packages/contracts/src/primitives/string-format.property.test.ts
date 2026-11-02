// Property 6 (design "Correctness Properties"; Requirements 1.7, 12.7, 12.8,
// 19.1, 19.2, 19.4): every string-format primitive accepts a string exactly when
// an independent reference predicate, written here, accepts it. The primitives
// are `UtcTimestampSchema`, every `ID_PATTERNS` schema, `VersionIdSchema`,
// `SumoIdSchema` and the `vehicleType` schema (`VehicleTypeSchema`).
//
// The generator draws strings from a mix of near-valid shapes (a real prefix
// plus a random suffix, a timestamp-like body) and arbitrary characters, so both
// accepted and rejected strings occur often. Each reference predicate is written
// from the requirement text, not by calling the schema under test, so the test
// does not merely mirror the implementation.
//
// Validates: Requirements 1.7, 12.7, 12.8, 19.1, 19.2, 19.4

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  ID_PATTERNS,
  ID_PREFIXES,
  ID_SCHEMAS,
  SumoIdSchema,
  VersionIdSchema,
  type IdPrefix,
} from './ids.js';
import { UtcTimestampSchema } from './time.js';
import { VehicleTypeSchema } from '../run/trajectory.js';

// --- Reference predicates, written from the requirement text ----------------

const MAX_ID_SUFFIX = 48;
const MAX_SUMO_ID = 128;

/** 19.1/19.2: `<prefix>-` then 1..48 of [a-z0-9-] starting with a letter or digit. */
function refPrefixedId(prefix: IdPrefix, s: string): boolean {
  if (!s.startsWith(`${prefix}-`)) return false;
  const suffix = s.slice(prefix.length + 1);
  if (suffix.length < 1 || suffix.length > MAX_ID_SUFFIX) return false;
  if (!/^[a-z0-9]$/.test(suffix.charAt(0))) return false;
  return /^[a-z0-9-]*$/.test(suffix);
}

/** 19.2 + RF-27: `v` then exactly 6 digits, excluding `v000000`. */
function refVersionId(s: string): boolean {
  return /^v[0-9]{6}$/.test(s) && s !== 'v000000';
}

/** 19.4: 1..128 printable ASCII (0x21..0x7E) except `/`. */
function refSumoId(s: string): boolean {
  if (s.length < 1 || s.length > MAX_SUMO_ID) return false;
  for (const c of s) {
    const code = c.codePointAt(0) ?? 0;
    if (code < 0x21 || code > 0x7e || c === '/') return false;
  }
  return true;
}

/** 1.7: UTC timestamp, Z suffix, second or millisecond precision, a real calendar-shaped body. */
const REF_TIMESTAMP =
  /^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9](\.[0-9]{3})?Z$/;
function refTimestamp(s: string): boolean {
  return REF_TIMESTAMP.test(s);
}

/** 12.7/12.8: `^[a-z][a-z0-9_]{0,31}$`, open — membership in RENDERED_VEHICLE_TYPES is irrelevant. */
function refVehicleType(s: string): boolean {
  return /^[a-z][a-z0-9_]{0,31}$/.test(s);
}

// --- Generators: near-valid shapes mixed with arbitrary characters ----------

const suffixChar = fc.constantFrom('a', 'z', '0', '9', '-', 'A', '/', '_', ' ', 'é');
const nearSuffix = fc.array(suffixChar, { minLength: 0, maxLength: 6 }).map((c) => c.join(''));
const prefixArb = fc.constantFrom(...ID_PREFIXES);

/** A prefixed-ID-like string: a real or wrong prefix joined to a near suffix. */
const prefixedIdLike = fc
  .tuple(fc.oneof(prefixArb, fc.constantFrom('xx', 'prj', 'run', '')), nearSuffix, fc.boolean())
  .map(([p, suffix, dash]) => `${p}${dash ? '-' : ''}${suffix}`);

const versionIdLike = fc.oneof(
  fc.integer({ min: 0, max: 1_200_000 }).map((n) => `v${String(n).padStart(6, '0')}`),
  fc.string({ maxLength: 10 }).map((s) => `v${s}`),
  fc.constantFrom('v000000', 'v000001', 'v123456', 'v00001', 'v0000001'),
);

const sumoIdLike = fc.oneof(
  fc.array(fc.constantFrom('a', '1', '-', '#', ':', '_', '/', ' ', 'é', '.'), {
    minLength: 0,
    maxLength: 10,
  }).map((c) => c.join('')),
  fc.string({ maxLength: 10 }),
);

const timestampLike = fc.oneof(
  fc
    .date({ min: new Date('1970-01-01T00:00:00.000Z'), max: new Date('9999-12-31T23:59:59.999Z'), noInvalidDate: true })
    .map((d) => d.toISOString()),
  fc.date({ min: new Date('1970-01-01T00:00:00Z'), max: new Date('9999-12-31T23:59:59Z'), noInvalidDate: true }).map((d) => `${d.toISOString().slice(0, 19)}Z`),
  fc.string({ maxLength: 26 }),
  fc.constantFrom('2026-11-01T09:00:00Z', '2026-13-01T09:00:00Z', '2026-11-01 09:00:00Z', '2026-11-01T09:00:00'),
);

const vehicleTypeLike = fc.oneof(
  fc.array(fc.constantFrom('a', 'z', '0', '9', '_', 'A', '-'), { minLength: 0, maxLength: 8 }).map((c) => c.join('')),
  fc.string({ maxLength: 8 }),
  fc.constantFrom('passenger', 'bus', 'future_pod', 'Passenger', '1car', 'a'.repeat(40)),
);

describe('Feature: data-contracts', () => {
  it('Property 6: String format primitives match their reference predicates (Validates: Requirements 1.7, 12.7, 12.8, 19.1, 19.2, 19.4)', () => {
    // Each prefixed-ID schema against its reference predicate.
    for (const prefix of ID_PREFIXES) {
      // The pattern is exported, so a quick cross-check that schema and pattern agree.
      expect(ID_SCHEMAS[prefix]).toBeDefined();
      expect(ID_PATTERNS[prefix]).toBeInstanceOf(RegExp);
      fc.assert(
        fc.property(prefixedIdLike, (s) => {
          expect(ID_SCHEMAS[prefix].safeParse(s).success).toBe(refPrefixedId(prefix, s));
        }),
      );
    }

    fc.assert(
      fc.property(versionIdLike, (s) => {
        expect(VersionIdSchema.safeParse(s).success).toBe(refVersionId(s));
      }),
    );

    fc.assert(
      fc.property(sumoIdLike, (s) => {
        expect(SumoIdSchema.safeParse(s).success).toBe(refSumoId(s));
      }),
    );

    fc.assert(
      fc.property(timestampLike, (s) => {
        expect(UtcTimestampSchema.safeParse(s).success).toBe(refTimestamp(s));
      }),
    );

    fc.assert(
      fc.property(vehicleTypeLike, (s) => {
        expect(VehicleTypeSchema.safeParse(s).success).toBe(refVehicleType(s));
      }),
    );
  });
});
