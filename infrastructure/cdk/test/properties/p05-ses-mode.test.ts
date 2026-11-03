// Feature: infrastructure-security, Property 5: SES configuration resolves to exactly one mode
//
// Property 5 (design "Correctness Properties"; Requirements 14.18, 14.20, 14.25,
// 14.46, 14.49, 14.52, 14.53): `resolveSes(get, env, sesHostedZoneId)` resolves
// the SES sender setup to exactly one of the three `SesMode` kinds and the
// matching Sender_Address, or rejects the input with the `ConfigError` whose key
// names the offending context key.
//
// The rules, re-derived here independently from the requirements so the property
// compares `resolveSes` with a reference it shares no code with:
//
//   - 14.52 / 14.53 (domain present): when `sesSenderDomain` is set it must be a
//     lowercase multi-label DNS name, else `SIMTJ_CONFIG_INVALID: sesSenderDomain`.
//     The local part defaults to `noreply`, is at most 64 chars and matches the
//     SES local-part pattern, else `SIMTJ_CONFIG_INVALID: sesSenderLocalPart`.
//     The Sender_Address is `<localPart>@<domain>`.
//   - 14.25 / 14.46 / 14.49 (existing vs create): with a valid domain, the mode
//     is `DOMAIN_EXISTING` when `sesExistingIdentity` is truthy, otherwise
//     `DOMAIN_CREATE`, which carries the hosted zone id (`sesHostedZoneId` when
//     given, else the `UNSET` sentinel) so DKIM records can be planned.
//   - 14.18 / 14.20 (no domain, email fallback): with no `sesSenderDomain`, a
//     `sesSenderEmail` is required — absent is `SIMTJ_CONFIG_MISSING:
//     sesSenderEmail`, a malformed address is `SIMTJ_CONFIG_INVALID:
//     sesSenderEmail` — and the mode is `EMAIL_FALLBACK` with the email as the
//     Sender_Address.
//
// "Exactly one mode" is asserted directly: on every accepted input the returned
// `mode.kind` is one of the three literals, and the reference independently fixes
// which one. The rule order matters and is mirrored: domain validity is decided
// before the local part, which is decided before the `sesExistingIdentity`
// reading; with no domain the email presence is decided before its format.
//
// The generators drive every branch: the domain present / absent / invalid, the
// local part valid / invalid / absent (so the default applies),
// `sesExistingIdentity` true / false / absent, `sesHostedZoneId` present / absent,
// and `sesSenderEmail` present / absent / invalid.
//
// Validates: Requirements 14.18, 14.20, 14.25, 14.46, 14.49, 14.52, 14.53

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  ConfigError,
  type ContextKey,
  type EnvName,
  resolveSes,
  type SesMode,
} from '../../lib/config.js';

const ENVS: readonly EnvName[] = ['dev', 'demo'];

/**
 * A `get` reader over a plain map of the four SES context keys `resolveSes`
 * reads, matching the resolver `loadConfig` passes in: a key absent from the map
 * reads as `undefined`.
 */
function getter(values: Partial<Record<ContextKey, unknown>>): (key: ContextKey) => unknown {
  return (key: ContextKey) => values[key];
}

// --- Independent reference predicates, re-derived from the requirements -------

/** A lowercase DNS name of at least two labels (re-derived from 14.52/14.53). */
const REF_DNS_NAME = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;
/** A SES sender local part: 1..64 of `[a-z0-9._-]`, alphanumeric at both ends. */
const REF_SES_LOCAL_PART = /^[a-z0-9]([a-z0-9._-]{0,62}[a-z0-9])?$/;

/** Does the reference accept this local part (length and pattern)? */
function localPartOk(localPart: string): boolean {
  return localPart.length >= 1 && localPart.length <= 64 && REF_SES_LOCAL_PART.test(localPart);
}

/**
 * Coerce `sesExistingIdentity` exactly as the resolver does: a real boolean, or
 * the strings `"true"`/`"false"`; absent is `false`. Anything else is an error,
 * but the generator below only ever supplies these admitted values.
 */
function existingIdentity(raw: unknown): boolean {
  if (raw === undefined) return false;
  if (typeof raw === 'boolean') return raw;
  return raw === 'true';
}

/** The outcome the reference expects: either an error key, or a resolved mode. */
type Expected =
  | { ok: false; kind: 'INVALID' | 'MISSING'; key: string }
  | { ok: true; mode: SesMode; senderAddress: string };

/**
 * Re-derive the outcome of `resolveSes` from the requirements, sharing no code
 * with the function under test. Mirrors the documented rule order so the first
 * failing key is the one reported.
 */
function reference(
  values: Partial<Record<ContextKey, unknown>>,
  sesHostedZoneId: string | undefined,
): Expected {
  const domainRaw = values['sesSenderDomain'];

  if (domainRaw !== undefined) {
    // Domain present — the generator only ever supplies a string here.
    const domain = domainRaw as string;
    if (!REF_DNS_NAME.test(domain)) return { ok: false, kind: 'INVALID', key: 'sesSenderDomain' };

    const localRaw = values['sesSenderLocalPart'];
    const localPart = localRaw === undefined ? 'noreply' : (localRaw as string);
    if (!localPartOk(localPart)) {
      return { ok: false, kind: 'INVALID', key: 'sesSenderLocalPart' };
    }

    const existing = existingIdentity(values['sesExistingIdentity']);
    const senderAddress = `${localPart}@${domain}`;
    const mode: SesMode = existing
      ? { kind: 'DOMAIN_EXISTING', domain, localPart }
      : { kind: 'DOMAIN_CREATE', domain, localPart, hostedZoneId: sesHostedZoneId ?? 'UNSET' };
    return { ok: true, mode, senderAddress };
  }

  // No domain — a verified email address identity is required.
  const emailRaw = values['sesSenderEmail'];
  if (emailRaw === undefined) return { ok: false, kind: 'MISSING', key: 'sesSenderEmail' };
  const email = emailRaw as string;
  if (!refEmailOk(email)) return { ok: false, kind: 'INVALID', key: 'sesSenderEmail' };
  return { ok: true, mode: { kind: 'EMAIL_FALLBACK', email }, senderAddress: email };
}

/**
 * A deliberately small, hand-checked email acceptor for the reference, covering
 * exactly the fixed pool of generated addresses rather than restating the
 * contract regex. Valid iff there is one `@`, both sides are non-empty, the
 * domain has at least two dot-separated labels, and no label is empty.
 */
function refEmailOk(email: string): boolean {
  const at = email.indexOf('@');
  if (at <= 0 || at !== email.lastIndexOf('@')) return false;
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  if (local.length === 0) return false;
  const labels = domain.split('.');
  if (labels.length < 2) return false;
  return labels.every((label) => label.length > 0);
}

// --- Generators ---------------------------------------------------------------

/** Domain slot: absent, a valid DNS name, or an invalid one. */
const domainArb = fc.oneof(
  fc.constant(undefined),
  fc.constantFrom('forkork.com', 'simtjcity.forkork.com', 'a.b.com'),
  fc.constantFrom('forkork', 'Forkork.com', 'has space.com', '-bad.com', 'bad-.com', ''),
);

/** Local-part slot: absent (default applies), valid, or invalid. */
const localPartArb = fc.oneof(
  fc.constant(undefined),
  fc.constantFrom('noreply', 'no-reply', 'a', 'mail.box_1'),
  fc.constantFrom('UPPER', 'has space', '.leading', 'trailing.', 'a'.repeat(65), ''),
);

/** `sesExistingIdentity` slot: absent, or one of the admitted boolean forms. */
const existingArb = fc.constantFrom(undefined, true, false, 'true', 'false');

/** Hosted-zone slot: absent, or a plausible zone id (passed as the third arg). */
const hostedZoneArb = fc.constantFrom(undefined, 'Z123456ABCDEFG', 'Z0A1B2C3D4E5F6G7H8I9J');

/** Email slot: absent, valid, or invalid. */
const emailArb = fc.oneof(
  fc.constant(undefined),
  fc.constantFrom('noreply@forkork.com', 'alerts@simtjcity.forkork.com'),
  fc.constantFrom('noreply', 'noreply@', '@forkork.com', 'noreply@localhost', 'a@@b.com'),
);

describe('Feature: infrastructure-security', () => {
  it('Property 5: SES configuration resolves to exactly one mode (Validates: Requirements 14.18, 14.20, 14.25, 14.46, 14.49, 14.52, 14.53)', () => {
    const scenario = fc.record({
      env: fc.constantFrom(...ENVS),
      domain: domainArb,
      localPart: localPartArb,
      existing: existingArb,
      hostedZoneId: hostedZoneArb,
      email: emailArb,
    });

    fc.assert(
      fc.property(scenario, (s) => {
        const values: Partial<Record<ContextKey, unknown>> = {};
        if (s.domain !== undefined) values['sesSenderDomain'] = s.domain;
        if (s.localPart !== undefined) values['sesSenderLocalPart'] = s.localPart;
        if (s.existing !== undefined) values['sesExistingIdentity'] = s.existing;
        if (s.email !== undefined) values['sesSenderEmail'] = s.email;

        const get = getter(values);
        const expected = reference(values, s.hostedZoneId);

        if (!expected.ok) {
          let thrown: unknown;
          try {
            resolveSes(get, s.env, s.hostedZoneId);
          } catch (e) {
            thrown = e;
          }
          expect(thrown).toBeInstanceOf(ConfigError);
          const err = thrown as ConfigError;
          expect(err.kind).toBe(expected.kind);
          expect(err.key).toBe(expected.key);
          expect(err.message).toBe(`SIMTJ_CONFIG_${expected.kind}: ${expected.key}`);
          return;
        }

        const result = resolveSes(get, s.env, s.hostedZoneId);

        // Exactly one mode: the kind is one of the three literals and equals the
        // independently derived one.
        expect(['DOMAIN_CREATE', 'DOMAIN_EXISTING', 'EMAIL_FALLBACK']).toContain(result.mode.kind);
        expect(result.mode.kind).toBe(expected.mode.kind);
        expect(result.mode).toEqual(expected.mode);
        expect(result.senderAddress).toBe(expected.senderAddress);
      }),
    );
  });
});
