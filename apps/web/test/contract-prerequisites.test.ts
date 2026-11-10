// Contract prerequisites of web-shell-auth (design "Consumed contracts" and tasks.md
// "Requests to other owners"). Each missing name fails its own test, naming the gap ID.
// Do not add stubs here: a failure means a separate contracts PR is needed.
import * as contracts from '@simtj/contracts';
import { describe, expect, it } from 'vitest';

type GapId = 'G-1' | 'G-2';

const CONTRACT_NAMES_USED = [
  'Project',
  'CreateProjectRequest',
  'ProjectMembership',
  'ProjectMemberView',
  'ProjectMemberListResponse',
  'ProjectDeletionRecord',
  'CreateMembershipRequest',
  'AllowlistUser',
  'CreateAllowlistUserRequest',
  'ChangeRoleRequest',
  'ErrorEnvelope',
  'TelemetrySample',
] as const;

// Page contracts requested in geo X-03 (gap G-1). Registry names.
const REQUESTED_CONTRACT_NAMES = ['ProjectPage', 'AllowlistUserPage'] as const;

// Type-only exports have no runtime presence; their schemas are checked here.
const SCHEMA_EXPORTS = ['FieldErrorSchema', 'ErrorEnvelopeSchema'] as const;

const VALUE_EXPORTS = [
  'ERROR_CODES',
  'ERROR_CODE_TABLE',
  'ROLES',
  'PERMISSIONS',
  'PERMISSION_KIND',
  'PERMISSION_MATRIX',
  'authorize',
  'SIMULATED',
  'SYNTHETIC_DEMAND',
  'ID_PATTERNS',
  'UuidSchema',
  'parseContract',
  'toErrorEnvelope',
] as const;

const REQUESTED_ERROR_CODES = [
  'ROLE_CONFLICT',
  'LAST_ADMIN',
  'USER_NOT_ALLOWLISTED',
  'PROJECT_HAS_ACTIVE_RUNS',
  'PROJECT_DELETION_FAILED',
] as const;

const REQUESTED_PERMISSIONS = ['admin.users.manage', 'project.delete'] as const;

function missing(kind: string, name: string, gap: GapId): string {
  return `Missing ${kind} "${name}" in @simtj/contracts (gap ${gap}); needs a separate contracts PR.`;
}

function check(present: boolean, kind: string, name: string, gap: GapId): void {
  expect(present, missing(kind, name, gap)).toBe(true);
}

const exported = contracts as Record<string, unknown>;
const registered: readonly string[] = contracts.CONTRACT_NAMES;
const errorCodes: readonly string[] = contracts.ERROR_CODES;
const permissions: readonly string[] = contracts.PERMISSIONS;

describe('contract prerequisites', () => {
  describe('registered contracts', () => {
    it.each(CONTRACT_NAMES_USED)('%s is registered', (name) => {
      check(registered.includes(name), 'contract', name, 'G-1');
    });
    it.each(REQUESTED_CONTRACT_NAMES)('%s is registered', (name) => {
      check(registered.includes(name), 'contract', name, 'G-1');
    });
  });

  describe('exported values', () => {
    it.each(VALUE_EXPORTS)('%s is exported', (name) => {
      check(exported[name] !== undefined, 'export', name, 'G-1');
    });
    it.each(SCHEMA_EXPORTS)('%s is exported', (name) => {
      check(exported[name] !== undefined, 'export', name, 'G-1');
    });
  });

  describe('requested error codes and permissions', () => {
    it.each(REQUESTED_ERROR_CODES)('ERROR_CODES contains %s', (code) => {
      check(errorCodes.includes(code), 'error code', code, 'G-1');
    });
    it.each(REQUESTED_PERMISSIONS)('PERMISSIONS contains %s', (permission) => {
      check(permissions.includes(permission), 'permission', permission, 'G-1');
    });
  });

  describe('label constants', () => {
    it('PRECOMPUTED is exported', () => {
      check(exported['PRECOMPUTED'] !== undefined, 'label constant', 'PRECOMPUTED', 'G-2');
    });
  });
});
