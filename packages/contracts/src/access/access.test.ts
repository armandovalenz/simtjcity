import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AUTHZ_REASON_ERROR_CODE, authorize, type AuthzReason } from './authorize.js';
import { PERMISSIONS, PERMISSION_MATRIX, type Grant, type Permission } from './permissions.js';
import { ROLES, resolveRole, type Role } from './roles.js';

// Example-based unit tests for the access-control family (Requirements 23.6,
// 23.16, 23.19). The exhaustive parity/monotonicity/invariant properties live in
// the sibling property-test files (6.4-6.7); this file pins the matrix against
// both the design table and docs/ACCESS_CONTROL.md, the reason→code map, a happy
// path and a documented denial for `authorize` and `resolveRole`, and the purity
// of the access modules.

// --- Parse the permission matrix out of docs/ACCESS_CONTROL.md ------------------

const ACCESS_CONTROL_DOC = readFileSync(
  new URL('../../../../docs/ACCESS_CONTROL.md', import.meta.url),
  'utf8',
);

// The documented column order is Admin, Scenario Admin, Scenario Runner, 3D Player,
// which is exactly ROLES[0..3].
const DOC_ROLE_ORDER: readonly Role[] = ROLES;

/**
 * Map one markdown matrix cell to a Grant, per Requirement 23.6 and DC-8:
 *   - "Y" (incl. "Y (any)", "Y (any in project)") → ALLOW
 *   - "own runs only" → ALLOW_IF_RUN_CREATOR (the one scenario-runner run.cancel cell)
 *   - "via deploy only" → ALLOW for the admin column only (DC-8), DENY otherwise
 *   - "–" / "-" → DENY
 */
function cellToGrant(raw: string | undefined, role: Role): Grant {
  const cell = (raw ?? '').trim();
  if (/^own runs only$/i.test(cell)) return 'ALLOW_IF_RUN_CREATOR';
  if (/^via deploy only$/i.test(cell)) return role === 'simtj-admin' ? 'ALLOW' : 'DENY';
  if (/^y\b/i.test(cell)) return 'ALLOW';
  if (/^[–-]$/.test(cell)) return 'DENY';
  throw new Error(`Unrecognized matrix cell for ${role}: "${raw ?? ''}"`);
}

/** All permission tokens the parser recognizes, in their table order. */
function parseDocMatrix(): Map<Permission, Record<Role, Grant>> {
  const permissionSet = new Set<string>(PERMISSIONS);
  const result = new Map<Permission, Record<Role, Grant>>();
  const lines = ACCESS_CONTROL_DOC.split('\n');
  // Rows look like: | `perm.a`, `perm.b` (desc) | Y | Y | – | – |
  for (const line of lines) {
    if (!line.trimStart().startsWith('|')) continue;
    const cells = line
      .split('|')
      .slice(1, -1)
      .map((c) => c.trim());
    if (cells.length !== 1 + DOC_ROLE_ORDER.length) continue; // perm column + 4 roles
    // Extract every `code`-quoted permission token in the first column.
    const firstColumn = cells[0] ?? '';
    const perms = [...firstColumn.matchAll(/`([^`]+)`/g)]
      .map((m) => m[1] ?? '')
      .filter((p) => permissionSet.has(p)) as Permission[];
    if (perms.length === 0) continue;
    const grants = DOC_ROLE_ORDER.map(
      (role, i) => [role, cellToGrant(cells[i + 1], role)] as const,
    );
    for (const perm of perms) {
      result.set(perm, Object.fromEntries(grants) as Record<Role, Grant>);
    }
  }
  return result;
}

// The design table (design.md "Access control"), transcribed independently of the
// production matrix. A=ALLOW, D=DENY, C=ALLOW_IF_RUN_CREATOR. Column order is
// admin, scenario-admin, scenario-runner, player.
const DESIGN_TABLE: Record<Permission, [Grant, Grant, Grant, Grant]> = {
  'project.view': ['ALLOW', 'ALLOW', 'ALLOW', 'ALLOW'],
  'project.create': ['ALLOW', 'DENY', 'DENY', 'DENY'],
  'project.delete': ['ALLOW', 'DENY', 'DENY', 'DENY'],
  'project.members.manage': ['ALLOW', 'DENY', 'DENY', 'DENY'],
  'studyArea.prepare': ['ALLOW', 'ALLOW', 'DENY', 'DENY'],
  'zones.manage': ['ALLOW', 'DENY', 'DENY', 'DENY'],
  'demand.edit': ['ALLOW', 'ALLOW', 'DENY', 'DENY'],
  'scenario.create': ['ALLOW', 'ALLOW', 'DENY', 'DENY'],
  'scenarioVersion.save': ['ALLOW', 'ALLOW', 'DENY', 'DENY'],
  'proposal.request': ['ALLOW', 'ALLOW', 'DENY', 'DENY'],
  'proposal.approve': ['ALLOW', 'ALLOW', 'DENY', 'DENY'],
  'run.create': ['ALLOW', 'ALLOW', 'ALLOW', 'DENY'],
  'run.cancel': ['ALLOW', 'ALLOW', 'ALLOW_IF_RUN_CREATOR', 'DENY'],
  'run.viewLive': ['ALLOW', 'ALLOW', 'ALLOW', 'DENY'],
  'run.replay': ['ALLOW', 'ALLOW', 'ALLOW', 'ALLOW'],
  'comparison.create': ['ALLOW', 'ALLOW', 'ALLOW', 'DENY'],
  'comparison.view': ['ALLOW', 'ALLOW', 'ALLOW', 'ALLOW'],
  'evaluation.request': ['ALLOW', 'ALLOW', 'DENY', 'DENY'],
  'evaluation.view': ['ALLOW', 'ALLOW', 'ALLOW', 'ALLOW'],
  'helper.use': ['ALLOW', 'ALLOW', 'ALLOW', 'ALLOW'],
  'admin.limits': ['ALLOW', 'DENY', 'DENY', 'DENY'],
  'admin.fallbackFlag': ['ALLOW', 'DENY', 'DENY', 'DENY'],
  'admin.users.manage': ['ALLOW', 'DENY', 'DENY', 'DENY'],
};

describe('PERMISSION_MATRIX equals the design table', () => {
  it('covers every registered permission, and no extra', () => {
    expect(new Set(Object.keys(DESIGN_TABLE))).toEqual(new Set(PERMISSIONS));
  });

  it.each(PERMISSIONS)('%s matches the design table for every role', (permission) => {
    const expected = DESIGN_TABLE[permission];
    ROLES.forEach((role, i) => {
      expect(PERMISSION_MATRIX[role][permission]).toBe(expected[i]);
    });
  });
});

describe('PERMISSION_MATRIX equals the matrix parsed from docs/ACCESS_CONTROL.md', () => {
  const docMatrix = parseDocMatrix();

  it('parses a grant for every registered permission', () => {
    expect(new Set(docMatrix.keys())).toEqual(new Set(PERMISSIONS));
  });

  it.each(PERMISSIONS)('%s matches the documented matrix cell-by-cell', (permission) => {
    const docRow = docMatrix.get(permission);
    expect(docRow).toBeDefined();
    for (const role of ROLES) {
      expect(PERMISSION_MATRIX[role][permission]).toBe(docRow?.[role]);
    }
  });
});

describe('AUTHZ_REASON_ERROR_CODE (23.19)', () => {
  it('maps role denials to FORBIDDEN and non-members to NOT_FOUND', () => {
    expect(AUTHZ_REASON_ERROR_CODE).toEqual({
      ROLE_DENIED: 'FORBIDDEN',
      NOT_RUN_CREATOR: 'FORBIDDEN',
      NOT_A_MEMBER: 'NOT_FOUND',
    });
  });

  it('defines a code for every AuthzReason', () => {
    const reasons: AuthzReason[] = ['ROLE_DENIED', 'NOT_A_MEMBER', 'NOT_RUN_CREATOR'];
    for (const reason of reasons) {
      expect(AUTHZ_REASON_ERROR_CODE[reason]).toBeDefined();
    }
  });
});

describe('authorize happy path and documented denial', () => {
  it('grants a project member a permission their role allows', () => {
    expect(
      authorize({
        role: 'simtj-scenario-runner',
        permission: 'run.create',
        isProjectMember: true,
        isRunCreator: false,
      }),
    ).toEqual({ allowed: true, reason: null });
  });

  it('denies a scenario-runner cancelling a run they did not create (NOT_RUN_CREATOR, 23.14)', () => {
    const result = authorize({
      role: 'simtj-scenario-runner',
      permission: 'run.cancel',
      isProjectMember: true,
      isRunCreator: false,
    });
    expect(result).toEqual({ allowed: false, reason: 'NOT_RUN_CREATOR' });
    if (!result.allowed) {
      expect(AUTHZ_REASON_ERROR_CODE[result.reason]).toBe('FORBIDDEN');
    }
  });
});

describe('resolveRole happy path and documented denial', () => {
  it('returns the highest-ranked recognized role (happy path, 23.17)', () => {
    expect(resolveRole(['simtj-player', 'simtj-scenario-admin'])).toBe('simtj-scenario-admin');
  });

  it('returns null when no group is a role value (denial, 23.18)', () => {
    expect(resolveRole(['some-other-group', 'another'])).toBeNull();
    expect(resolveRole([])).toBeNull();
  });
});

describe('access modules are pure (23.16)', () => {
  // Mirrors src/primitives/time.test.ts: parse each module's source and assert it
  // imports no I/O/clock/environment module and uses no Date/process in code.
  const ACCESS_DIR = new URL('.', import.meta.url);
  const sourceFiles = readdirSync(ACCESS_DIR).filter(
    (f) => f.endsWith('.ts') && !f.endsWith('.test.ts'),
  );

  it.each(['roles.ts', 'permissions.ts', 'authorize.ts'])(
    '%s imports no I/O, clock or environment module',
    (file) => {
      const source = readFileSync(new URL(file, ACCESS_DIR), 'utf8');
      const imports = [...source.matchAll(/from\s+['"]([^'"]+)['"]/g)].map((m) => m[1] ?? '');
      for (const spec of imports) {
        expect(spec.startsWith('node:')).toBe(false);
        expect(spec).not.toBe('zod');
      }
      // Strip comment-only lines, then forbid clock/env identifiers in code.
      const code = source
        .split('\n')
        .filter((line) => !/^\s*(\/\/|\*|\/\*\*)/.test(line))
        .join('\n');
      for (const banned of [/\bDate\b/, /\bprocess\b/, /\bperformance\b/, /\bIntl\b/]) {
        expect(code).not.toMatch(banned);
      }
    },
  );

  it('authorize.ts and friends are the only non-test TS files checked', () => {
    // Guards against a new access source file silently escaping the purity check.
    expect(new Set(sourceFiles)).toEqual(
      new Set([
        'roles.ts',
        'permissions.ts',
        'authorize.ts',
        'membership.ts',
        'allowlist.ts',
        'member-view.ts',
      ]),
    );
  });
});
