// Property 23 (design "Correctness Properties"; Requirements 18.3, 18.4):
// schema version compatibility, in two halves.
//
// Half 1 — the reader rule itself (`isReadable`). For any reader version
// (M, m, p) and document version (M', m', p'), `isReadable(doc, reader)` is true
// exactly when M' === M and m' <= m (18.3 for the accepted case, 18.4 for the
// rejected one). PATCH is irrelevant on both sides. The generator concentrates
// MAJOR and MINOR on a small range so readable and unreadable cases both occur
// many times; the four corner relations (same/different MAJOR crossed with
// minor <=/> reader) are also asserted as explicit examples.
//
// Half 2 — the boundary this feeds, `parseContract('ProjectMembership', doc)`.
// `ProjectMembership` is a document contract, so it carries `schemaVersion`;
// its current reader version is 1.0.0, so the readable set is exactly
// `1.0.x`. An otherwise-valid document whose `schemaVersion` is a well-formed
// semver outside that set (a different MAJOR, or MAJOR 1 with a higher MINOR)
// is rejected with top-level code `UNSUPPORTED_SCHEMA_VERSION` and its only
// field error at `/schemaVersion` (18.4) — every other would-be field error is
// suppressed, because unknown fields are expected from an unknown version. A
// `schemaVersion` that is not a semver at all is an ordinary format failure:
// `VALIDATION_ERROR`, never `UNSUPPORTED_SCHEMA_VERSION`.
//
// Validates: Requirements 18.3, 18.4.

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { parseContract } from '../validate.js';
import {
  CURRENT_SCHEMA_VERSION,
  SEMVER_PATTERN,
  isReadable,
  type SemVer,
} from './schema-version.js';

/**
 * Valid `ProjectMembership` documents, built locally so Property 23 does not
 * depend on the fields the version check ignores. Only `schemaVersion` varies in
 * this property; the remaining fields are drawn from their exact accepted forms
 * (a `prj-` id, two lowercase UUIDs and a UTC timestamp), each of which parses on
 * its own, so every base document is otherwise valid and any rejection is about
 * the version alone.
 */
const uuidArbitrary = fc.uuid().map((value) => value.toLowerCase());
const projectIdArbitrary = fc.stringMatching(/^[a-z0-9]{1,12}$/).map((suffix) => `prj-${suffix}`);
const utcTimestampArbitrary = fc.constantFrom(
  '1970-01-01T00:00:00Z',
  '2026-10-31T12:34:56.789Z',
  '9999-12-31T23:59:59.999Z',
);
const projectMembershipArbitrary = fc.record({
  schemaVersion: fc.constant(CURRENT_SCHEMA_VERSION.ProjectMembership),
  projectId: projectIdArbitrary,
  userSub: uuidArbitrary,
  addedBy: uuidArbitrary,
  addedAt: utcTimestampArbitrary,
});

/** Reference answer for the reader rule: same MAJOR and MINOR not above reader. */
function expectedReadable(
  doc: { major: number; minor: number },
  reader: { major: number; minor: number },
): boolean {
  return doc.major === reader.major && doc.minor <= reader.minor;
}

const semverString = (major: number, minor: number, patch: number): SemVer =>
  `${String(major)}.${String(minor)}.${String(patch)}` as `${number}.${number}.${number}`;

/**
 * A version component concentrated on a small range so both branches of each
 * comparison (equal / different MAJOR, `<=` / `>` MINOR) are exercised often.
 */
const component = fc.nat({ max: 4 });

/** The `ProjectMembership` reader version: 1.0.0, so the readable set is `1.0.x`. */
const READER = CURRENT_SCHEMA_VERSION.ProjectMembership;

describe('Feature: data-contracts', () => {
  it('Property 23: Schema version compatibility (Validates: Requirements 18.3, 18.4)', () => {
    // --- Half 1: isReadable matches "same MAJOR and MINOR <= reader MINOR". ---
    fc.assert(
      fc.property(
        component,
        component,
        component,
        component,
        component,
        component,
        (docMajor, docMinor, docPatch, readerMajor, readerMinor, readerPatch) => {
          const doc = semverString(docMajor, docMinor, docPatch);
          const reader = semverString(readerMajor, readerMinor, readerPatch);
          const expected = expectedReadable(
            { major: docMajor, minor: docMinor },
            { major: readerMajor, minor: readerMinor },
          );
          expect(isReadable(doc, reader)).toBe(expected);
          // PATCH never changes the answer: the comparison ignores it on both sides.
          expect(isReadable(semverString(docMajor, docMinor, 7), reader)).toBe(expected);
        },
      ),
    );

    // The four corner relations against a fixed 2.3.x reader, as explicit cases.
    expect(isReadable('2.3.0', '2.3.9')).toBe(true); // same MAJOR, MINOR equal
    expect(isReadable('2.1.9', '2.3.0')).toBe(true); // same MAJOR, MINOR lower
    expect(isReadable('2.4.0', '2.3.0')).toBe(false); // same MAJOR, MINOR higher
    expect(isReadable('1.3.0', '2.3.0')).toBe(false); // different MAJOR
    expect(isReadable('3.0.0', '2.3.0')).toBe(false); // different MAJOR
    // A malformed version is never readable, in either position.
    expect(isReadable('1.0', '1.0.0')).toBe(false);
    expect(isReadable('1.0.0', '1.0')).toBe(false);

    // --- Half 2a: a well-formed, unreadable schemaVersion is UNSUPPORTED. ---
    // Draw a semver outside the reader's readable set (1.0.x): either a MAJOR
    // other than 1, or MAJOR 1 with a MINOR of at least 1.
    const unreadableVersion: fc.Arbitrary<SemVer> = fc
      .oneof(
        // Different MAJOR (never 1), any MINOR/PATCH.
        fc.record({ major: fc.integer({ min: 2, max: 9 }), minor: component, patch: component }),
        // Same MAJOR 1, higher MINOR (at least 1).
        fc.record({
          major: fc.constant(1),
          minor: fc.integer({ min: 1, max: 9 }),
          patch: component,
        }),
      )
      .map(({ major, minor, patch }) => semverString(major, minor, patch));

    fc.assert(
      fc.property(projectMembershipArbitrary, unreadableVersion, (doc, version) => {
        // Sanity: the drawn version is a well-formed semver the reader cannot read.
        expect(SEMVER_PATTERN.test(version)).toBe(true);
        expect(isReadable(version, READER)).toBe(false);

        const result = parseContract('ProjectMembership', { ...doc, schemaVersion: version });
        expect(result.ok).toBe(false);
        if (result.ok) return;
        expect(result.issues.code).toBe('UNSUPPORTED_SCHEMA_VERSION');
        // Exactly one field error, and it is at /schemaVersion (18.4).
        expect(result.issues.fieldErrors).toHaveLength(1);
        expect(result.issues.fieldErrors[0]?.path).toBe('/schemaVersion');
        expect(result.issues.fieldErrors[0]?.code).toBe('UNSUPPORTED_SCHEMA_VERSION');
      }),
    );

    // --- Half 2b: a malformed (non-semver) schemaVersion is VALIDATION_ERROR. ---
    // A string that is not MAJOR.MINOR.PATCH is an ordinary format failure, not
    // an unsupported version: the two outcomes must stay distinct (18.4).
    const malformedVersion: fc.Arbitrary<string> = fc
      .oneof(
        fc.constantFrom('', '1', '1.0', '1.0.0.0', 'v1.0.0', '1.0.x', '01.0.0', '1.0.0-rc.1'),
        // Any string that is not a valid semver.
        fc.string({ maxLength: 12 }).filter((s) => !SEMVER_PATTERN.test(s)),
      )
      .filter((s) => !SEMVER_PATTERN.test(s));

    fc.assert(
      fc.property(projectMembershipArbitrary, malformedVersion, (doc, version) => {
        const result = parseContract('ProjectMembership', { ...doc, schemaVersion: version });
        expect(result.ok).toBe(false);
        if (result.ok) return;
        // A malformed version is a plain validation error, never UNSUPPORTED.
        expect(result.issues.code).toBe('VALIDATION_ERROR');
        expect(result.issues.code).not.toBe('UNSUPPORTED_SCHEMA_VERSION');
        // No field error anywhere claims the version is unsupported.
        for (const fe of result.issues.fieldErrors) {
          expect(fe.code).not.toBe('UNSUPPORTED_SCHEMA_VERSION');
        }
      }),
    );
  });
});
