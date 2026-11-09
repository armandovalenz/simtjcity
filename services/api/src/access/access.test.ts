import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { PERMISSIONS, PERMISSION_MATRIX, ROLES, type Role } from '@simtj/contracts';
import { createMemoryPorts } from '../adapters/memory/index.js';
import type { Db } from '../ports/db.js';
import type { Key } from '../ports/types.js';
import { decideAccess } from './decide-access.js';
import { loadProjectAccess } from './project-access.js';

const SUB = '11111111-1111-4111-8111-111111111111';
const PID = 'prj-001';

const roleArb = fc.constantFrom<Role>(...ROLES);
const permissionArb = fc.constantFrom(...PERMISSIONS);

describe('decideAccess', () => {
  it('allows a member whose role holds the permission (happy path)', () => {
    expect(
      decideAccess({
        role: 'simtj-admin',
        permission: 'project.view',
        projectExists: true,
        isMember: false,
      }),
    ).toEqual({ kind: 'ALLOW' });
  });

  it('answers NOT_FOUND before FORBIDDEN for a non-member lacking the grant', () => {
    const lacking = PERMISSIONS.find((p) => PERMISSION_MATRIX['simtj-player'][p] === 'DENY');
    if (lacking === undefined) throw new Error('fixture: player has a denied permission');
    expect(
      decideAccess({
        role: 'simtj-player',
        permission: lacking,
        projectExists: true,
        isMember: false,
      }),
    ).toEqual({ kind: 'DENY', code: 'NOT_FOUND' });
    expect(
      decideAccess({
        role: 'simtj-player',
        permission: lacking,
        projectExists: true,
        isMember: true,
      }),
    ).toEqual({ kind: 'DENY', code: 'FORBIDDEN' });
  });

  // Property 7 (decision part)
  // Validates: Requirements 6.16, 6.4, 6.5, 6.8, 6.11, 8.8, 15.3, 26.2, 27.2, 29.3
  it('Property 7: follows the Permission_Matrix with 404 before 403', () => {
    fc.assert(
      fc.property(
        roleArb,
        permissionArb,
        fc.boolean(),
        fc.boolean(),
        (role, permission, projectExists, isMember) => {
          const d = decideAccess({ role, permission, projectExists, isMember });
          if (!projectExists || (role !== 'simtj-admin' && !isMember)) {
            expect(d).toEqual({ kind: 'DENY', code: 'NOT_FOUND' });
          } else if (PERMISSION_MATRIX[role][permission] === 'DENY') {
            expect(d).toEqual({ kind: 'DENY', code: 'FORBIDDEN' });
          } else if (PERMISSION_MATRIX[role][permission] === 'ALLOW') {
            expect(d).toEqual({ kind: 'ALLOW' });
          }
        },
      ),
    );
  });
});

function spyDb(db: Db, log: Key[]): Db {
  return new Proxy(db, {
    get(target, prop, receiver) {
      if (prop === 'batchGet') {
        return (keys: Key[], opts: { consistent: true }) => {
          log.push(...keys);
          return target.batchGet(keys, opts);
        };
      }
      const v: unknown = Reflect.get(target, prop, receiver);
      return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(target) : v;
    },
  });
}

async function seed(opts: {
  project?: Record<string, unknown>;
  member?: boolean;
  record?: boolean;
}) {
  const ports = createMemoryPorts();
  if (opts.project) {
    await ports.db.put({ PK: `PROJECT#${PID}`, SK: 'META', ...opts.project });
  }
  if (opts.member) {
    await ports.db.put({ PK: `PROJECT#${PID}`, SK: `MEMBER#${SUB}` });
  }
  if (opts.record) {
    await ports.db.put({ PK: `PROJECTDELETION#${PID}`, SK: 'META' });
  }
  return ports.db;
}

describe('loadProjectAccess', () => {
  it('finds an existing project and the membership with one batch read', async () => {
    const db = await seed({ project: {}, member: true });
    const log: Key[] = [];
    const r = await loadProjectAccess(spyDb(db, log), {
      projectId: PID,
      sub: SUB,
      role: 'simtj-player',
    });
    expect(r).toEqual({ projectExists: true, isMember: true });
    expect(log).toHaveLength(2);
  });

  it('reports a non-member and a missing project', async () => {
    const db = await seed({ project: {} });
    expect(await loadProjectAccess(db, { projectId: PID, sub: SUB, role: 'simtj-player' })).toEqual(
      { projectExists: true, isMember: false },
    );
    const empty = await seed({});
    expect(
      await loadProjectAccess(empty, { projectId: PID, sub: SUB, role: 'simtj-player' }),
    ).toEqual({ projectExists: false, isMember: false });
  });

  it('never reads a MEMBER# key for an Admin (6.5)', async () => {
    const db = await seed({ project: {}, member: true });
    const log: Key[] = [];
    const r = await loadProjectAccess(spyDb(db, log), {
      projectId: PID,
      sub: SUB,
      role: 'simtj-admin',
    });
    expect(r.projectExists).toBe(true);
    expect(log.some((k) => k.SK.startsWith('MEMBER#'))).toBe(false);
  });

  it('treats a deleting project as absent, except in the deletion variant (GP-22, 29.10)', async () => {
    const db = await seed({ project: { deleting: true }, member: true });
    const input = { projectId: PID, sub: SUB, role: 'simtj-player' as const };
    expect((await loadProjectAccess(db, input)).projectExists).toBe(false);
    expect(await loadProjectAccess(db, { ...input, deletionVariant: true })).toEqual({
      projectExists: true,
      isMember: true,
    });
  });

  it('deletion variant: the deletion record alone counts as existing (29.3, 29.9)', async () => {
    const db = await seed({ record: true, member: true });
    const log: Key[] = [];
    const r = await loadProjectAccess(spyDb(db, log), {
      projectId: PID,
      sub: SUB,
      role: 'simtj-player',
      deletionVariant: true,
    });
    expect(r).toEqual({ projectExists: true, isMember: true });
    expect(log).toHaveLength(3);
    const plain = await loadProjectAccess(db, { projectId: PID, sub: SUB, role: 'simtj-player' });
    expect(plain.projectExists).toBe(false);
  });

  it('a foreign project id is the same 404 (6.9)', async () => {
    const db = await seed({ project: {}, member: true });
    const r = await loadProjectAccess(db, {
      projectId: 'prj-002',
      sub: SUB,
      role: 'simtj-scenario-admin',
    });
    expect(
      decideAccess({ role: 'simtj-scenario-admin', permission: 'project.view', ...r }),
    ).toEqual({ kind: 'DENY', code: 'NOT_FOUND' });
  });
});
