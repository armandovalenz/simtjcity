// fast-check arbitraries per Contract (design "Testing strategy"; testing.md).
// Each arbitrary builds only documents its Contract accepts, so a property never
// spends a run on a payload rejected for shape alone. Arbitraries are bounded by
// Contract_Constants and, for corpus use, cap arrays at 3 items and free strings
// at 32 characters. fast-check is a peer dependency of the "./testing" subpath,
// imported only from test and corpus code.
//
// Contract families add their arbitraries here as they land.

import fc from 'fast-check';
import { ROLES, type Role } from '../access/roles.js';
import { CURRENT_SCHEMA_VERSION } from '../primitives/schema-version.js';

/** Corpus cap on free-string length (testing.md). */
const MAX_CORPUS_STRING = 32;
/** Corpus cap on array length (testing.md). */
const MAX_CORPUS_ARRAY = 3;

/** A lowercase UUID (any version), matching `UuidSchema` (19.5). */
export const uuidArbitrary: fc.Arbitrary<string> = fc.uuid().map((value) => value.toLowerCase());

/** A UTC timestamp with millisecond precision, matching `UtcTimestampSchema`. */
export const utcTimestampArbitrary: fc.Arbitrary<string> = fc
  .date({
    min: new Date('1970-01-01T00:00:00.000Z'),
    max: new Date('9999-12-31T23:59:59.999Z'),
    noInvalidDate: true,
  })
  .map((date) => date.toISOString());

/** A lowercase email within the RFC 5321 length limits, matching `EmailSchema` (23.27). */
export const emailArbitrary: fc.Arbitrary<string> = fc
  .tuple(
    fc.stringMatching(/^[a-z0-9]{1,16}$/),
    fc.stringMatching(/^[a-z0-9]{1,12}$/),
    fc.constantFrom('com', 'org', 'net', 'mx'),
  )
  .map(([local, domain, tld]) => `${local}@${domain}.${tld}`);

/** A Role value (23.1). */
export const roleArbitrary: fc.Arbitrary<Role> = fc.constantFrom(...ROLES);

/** A display name of 1 to MAX_CORPUS_STRING characters (23.30). */
export const displayNameArbitrary: fc.Arbitrary<string> = fc
  .array(fc.constantFrom('a', 'b', 'c', 'd', 'e', ' ', '1', '2'), {
    minLength: 1,
    maxLength: MAX_CORPUS_STRING,
  })
  .map((chars) => chars.join(''));

/** A `prj-` project ID, matching `ID_SCHEMAS.prj` (19.1). */
export const projectIdArbitrary: fc.Arbitrary<string> = fc
  .stringMatching(/^[a-z0-9]{1,12}$/)
  .map((suffix) => `prj-${suffix}`);

/** `ProjectMembership` documents (23.8). */
export const projectMembershipArbitrary = fc.record({
  schemaVersion: fc.constant(CURRENT_SCHEMA_VERSION.ProjectMembership),
  projectId: projectIdArbitrary,
  userSub: uuidArbitrary,
  addedBy: uuidArbitrary,
  addedAt: utcTimestampArbitrary,
});

/** `AllowlistUser` views (23.24). */
export const allowlistUserArbitrary = fc.record(
  {
    userSub: uuidArbitrary,
    email: emailArbitrary,
    role: roleArbitrary,
    enabled: fc.boolean(),
    createdAt: utcTimestampArbitrary,
    lastSignInAt: utcTimestampArbitrary,
  },
  { requiredKeys: ['userSub', 'email', 'role', 'enabled', 'createdAt'] },
);

/** `CreateAllowlistUserRequest` bodies (23.25). */
export const createAllowlistUserRequestArbitrary = fc.record({
  email: emailArbitrary,
  role: roleArbitrary,
});

/** `ChangeRoleRequest` bodies (23.26). */
export const changeRoleRequestArbitrary = fc.record({
  role: roleArbitrary,
});

/** `ProjectMemberView` items; nullable keys are present and may be `null` (23.31). */
export const projectMemberViewArbitrary = fc.record({
  userSub: uuidArbitrary,
  email: fc.option(emailArbitrary, { nil: null }),
  displayName: fc.option(displayNameArbitrary, { nil: null }),
  role: fc.option(roleArbitrary, { nil: null }),
  addedBy: uuidArbitrary,
  addedAt: utcTimestampArbitrary,
});

/** `ProjectMemberListResponse` pages (23.32). */
export const projectMemberListResponseArbitrary = fc.record({
  items: fc.array(projectMemberViewArbitrary, { maxLength: MAX_CORPUS_ARRAY }),
  nextCursor: fc.option(
    fc.array(fc.constantFrom('a', 'b', 'c', '0', '1', '2', '-', '_'), {
      maxLength: MAX_CORPUS_STRING,
    }).map((chars) => chars.join('')),
    { nil: null },
  ),
});
