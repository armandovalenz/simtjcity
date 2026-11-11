// Feature: infrastructure-security, Property 14: DNS records are exactly the planned set
//
// Property 14 (design "Correctness Properties"; Requirements 14.45, 14.47,
// 14.48, 14.49, 21.8, 21.9, 21.25): `planDnsRecords(cfg, dkim)` returns exactly
// the Route 53 records SimTJ City creates across the shared `forkork.com` zone —
// nothing more, nothing less — and never a TXT, MX, SPF or `_dmarc` record.
//
// The rules, re-derived here independently from the requirements so the property
// compares `planDnsRecords` with a reference it shares no code with:
//
//   - 14.45 / 14.47 / 14.49 (DKIM CNAMEs): three (one per supplied DKIM record)
//     Easy DKIM `CNAME`s in the `ses` zone, but ONLY when the SES mode is
//     `DOMAIN_CREATE` AND its `hostedZoneId` is a real zone id (not `UNSET`) AND
//     DKIM records are supplied. On the `DOMAIN_EXISTING` path, the
//     `EMAIL_FALLBACK` path, an UNSET zone id, or absent DKIM records, no DKIM
//     record is planned. Each planned CNAME carries the supplied record's name
//     and value, in the order supplied.
//   - 21.8 (web aliases): exactly one `A` and one `AAAA` alias for
//     `webDomainName`, both targeting the Web_Distribution.
//   - 21.9 (ACM validation): exactly one ACM DNS-validation `CNAME` marker, whose
//     concrete name resolves from the certificate at synth (`FROM_CERTIFICATE`).
//   - 21.25 (P1 API / auth): when `apiDomainName` is set, one `A` and one `AAAA`
//     alias for it; when `authDomainName` is set, a single `A` alias for it (no
//     `AAAA`). Absent keys contribute no record.
//   - 14.48 (shared zone is narrow): the plan NEVER contains a TXT, MX, SPF or
//     `_dmarc` record — those belong to the Kork_App on the shared zone.
//
// "Exactly the planned set" is asserted two ways: the reference re-derives the
// full expected record list in the documented stable order (DKIM, then web
// A/AAAA, then ACM marker, then P1 API A/AAAA, then P1 auth A) and the property
// checks deep equality against it; and, independently, it asserts no returned
// record is a TXT, MX, SPF or `_dmarc` record regardless of ordering.
//
// The generators drive every branch: the SES mode across all three kinds (with
// `hostedZoneId` both UNSET and a real id on the DOMAIN_CREATE path), DKIM
// records present (0..3) and absent, the web domain name, and the P1
// `apiDomainName` / `authDomainName` present and absent.
//
// Validates: Requirements 14.45, 14.47, 14.48, 14.49, 21.8, 21.9, 21.25

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import type { SesMode } from '../../lib/config.js';
import { type DkimRecord, planDnsRecords, type PlannedRecord } from '../../lib/dns-plan.js';

// --- Independent reference, re-derived from the requirements ------------------

/** The record types that must NEVER appear on the shared zone (14.48). */
const FORBIDDEN_TYPES = new Set(['TXT', 'MX', 'SPF', '_dmarc']);

/**
 * Re-derive the exact expected record list, in the documented stable order,
 * sharing no code with `planDnsRecords`. Mirrors the rule set above.
 */
function reference(
  mode: SesMode,
  web: {
    domainName: string;
    apiDomainName?: string;
    authDomainName?: string;
  },
  dkim: readonly DkimRecord[] | undefined,
): PlannedRecord[] {
  const expected: PlannedRecord[] = [];

  // DKIM CNAMEs: domain-create path, real zone id, and records supplied.
  if (mode.kind === 'DOMAIN_CREATE' && mode.hostedZoneId !== 'UNSET' && dkim !== undefined) {
    for (const record of dkim) {
      expected.push({
        type: 'CNAME',
        purpose: 'DKIM',
        zone: 'ses',
        name: record.name,
        value: record.value,
      });
    }
  }

  // Web A + AAAA aliases (21.8).
  expected.push({
    type: 'A',
    purpose: 'WEB',
    zone: 'web',
    name: web.domainName,
    alias: 'distribution',
  });
  expected.push({
    type: 'AAAA',
    purpose: 'WEB',
    zone: 'web',
    name: web.domainName,
    alias: 'distribution',
  });

  // ACM validation marker (21.9).
  expected.push({
    type: 'CNAME',
    purpose: 'ACM_VALIDATION',
    zone: 'web',
    name: 'FROM_CERTIFICATE',
  });

  // P1 API A + AAAA aliases (21.25).
  if (web.apiDomainName !== undefined) {
    expected.push({
      type: 'A',
      purpose: 'API',
      zone: 'web',
      name: web.apiDomainName,
      alias: 'apiDomain',
    });
    expected.push({
      type: 'AAAA',
      purpose: 'API',
      zone: 'web',
      name: web.apiDomainName,
      alias: 'apiDomain',
    });
  }

  // P1 auth A alias only, no AAAA (21.25).
  if (web.authDomainName !== undefined) {
    expected.push({
      type: 'A',
      purpose: 'AUTH',
      zone: 'web',
      name: web.authDomainName,
      alias: 'cognitoDomain',
    });
  }

  return expected;
}

// --- Generators ---------------------------------------------------------------

/** A single Easy DKIM record as surfaced by `EmailIdentity#dkimRecords`. */
const dkimRecordArb: fc.Arbitrary<DkimRecord> = fc.record({
  name: fc.constantFrom(
    'token1._domainkey.forkork.com',
    'token2._domainkey.forkork.com',
    'token3._domainkey.forkork.com',
  ),
  value: fc.constantFrom('token1.dkim.amazonses.com', 'token2.dkim.amazonses.com'),
});

/** DKIM slot: absent, or 0..3 supplied records (the Easy DKIM set is three). */
const dkimArb: fc.Arbitrary<readonly DkimRecord[] | undefined> = fc.oneof(
  fc.constant(undefined),
  fc.array(dkimRecordArb, { minLength: 0, maxLength: 3 }),
);

/** A real hosted zone id, or the `UNSET` sentinel, on the DOMAIN_CREATE path. */
const hostedZoneArb: fc.Arbitrary<string> = fc.constantFrom(
  'UNSET',
  'Z123456ABCDEFG',
  'Z0A1B2C3D4E5F6G7H8I9J',
);

/** SES mode across all three kinds, with UNSET and set zone ids for DOMAIN_CREATE. */
const sesModeArb: fc.Arbitrary<SesMode> = fc.oneof(
  fc.record({
    kind: fc.constant('DOMAIN_CREATE' as const),
    domain: fc.constantFrom('forkork.com', 'simtjcity.forkork.com'),
    localPart: fc.constantFrom('noreply', 'no-reply'),
    hostedZoneId: hostedZoneArb,
  }),
  fc.record({
    kind: fc.constant('DOMAIN_EXISTING' as const),
    domain: fc.constantFrom('forkork.com', 'simtjcity.forkork.com'),
    localPart: fc.constantFrom('noreply', 'no-reply'),
  }),
  fc.record({
    kind: fc.constant('EMAIL_FALLBACK' as const),
    email: fc.constantFrom('noreply@forkork.com', 'alerts@simtjcity.forkork.com'),
  }),
);

/** Web domain name. */
const webDomainArb = fc.constantFrom('dev.simtjcity.forkork.com', 'simtjcity.forkork.com');

/** P1 API domain slot: present or absent. */
const apiDomainArb = fc.oneof(fc.constant(undefined), fc.constantFrom('api.simtjcity.forkork.com'));

/** P1 auth domain slot: present or absent. */
const authDomainArb = fc.oneof(
  fc.constant(undefined),
  fc.constantFrom('auth.simtjcity.forkork.com'),
);

describe('Feature: infrastructure-security', () => {
  it('Property 14: DNS records are exactly the planned set (Validates: Requirements 14.45, 14.47, 14.48, 14.49, 21.8, 21.9, 21.25)', () => {
    const scenario = fc.record({
      mode: sesModeArb,
      domainName: webDomainArb,
      apiDomainName: apiDomainArb,
      authDomainName: authDomainArb,
      dkim: dkimArb,
    });

    fc.assert(
      fc.property(scenario, (s) => {
        const web = {
          domainName: s.domainName,
          ...(s.apiDomainName !== undefined ? { apiDomainName: s.apiDomainName } : {}),
          ...(s.authDomainName !== undefined ? { authDomainName: s.authDomainName } : {}),
        };
        const cfg = { ses: { mode: s.mode }, web } as Parameters<typeof planDnsRecords>[0];

        const result = planDnsRecords(cfg, s.dkim);
        const expected = reference(s.mode, web, s.dkim);

        // Exactly the planned set, in the documented stable order.
        expect(result).toEqual(expected);

        // The shared zone stays narrow: no TXT, MX, SPF or `_dmarc` ever (14.48).
        for (const record of result) {
          expect(FORBIDDEN_TYPES.has(record.type)).toBe(false);
          expect(FORBIDDEN_TYPES.has(record.purpose)).toBe(false);
        }
      }),
    );
  });
});
