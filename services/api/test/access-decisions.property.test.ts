// Task 23.3. Property 7: Access decisions follow the Permission_Matrix with 404
// before 403. Validates: Requirements 6.16, 6.4, 6.5, 6.8, 6.11, 8.8, 15.3, 26.2,
// 27.2, 29.3.
// Part 1 is model-based over `decideAccess` and every Permission of the route
// registry. Part 2 runs the same cases through the real Http_Pipeline on the
// in-memory store, using a probe route per registered Permission (and per
// deletion variant), because a real route needs a valid body to reach access.
import { PERMISSION_MATRIX, ROLES, type Permission, type Role } from '@simtj/contracts';
import { ID_SCHEMAS } from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { decideAccess } from '../src/access/decide-access.js';
import { handler as allowlistAdmin } from '../src/handlers/allowlist-admin.js';
import { handler as approval } from '../src/handlers/approval.js';
import { handler as area } from '../src/handlers/area.js';
import { handler as artifactAccess } from '../src/handlers/artifact-access.js';
import { handler as demandInput } from '../src/handlers/demand-input.js';
import { handler as membership } from '../src/handlers/membership.js';
import { handler as projectDeleteApi } from '../src/handlers/project-delete-api.js';
import { handler as project } from '../src/handlers/project.js';
import { handler as version } from '../src/handlers/version.js';
import { handler as zoneSet } from '../src/handlers/zone-set.js';
import { routesOf } from '../src/http/dispatch.js';
import { route, routeSpecOf } from '../src/http/pipeline.js';
import { membershipKey, projectKey } from '../src/store/items.js';
import {
  ADMIN_SUB,
  USER_A_SUB,
  asRole,
  harness,
  seedMember,
  seedProject,
} from './support/harness.js';
import { spy, type CallRecord } from './support/spy.js';

const PROJECT = 'prj-01aaaa';
const T0 = '2026-01-01T00:00:00.000Z';

interface ProjectRoute {
  readonly routeKey: string;
  readonly permission: Permission;
  readonly deletionVariant: boolean;
}

const DISPATCHERS = [
  project,
  membership,
  area,
  version,
  zoneSet,
  demandInput,
  approval,
  artifactAccess,
  allowlistAdmin,
  projectDeleteApi,
];

/** Every project-scoped route of the registry with its Permission. */
function projectRoutes(): ProjectRoute[] {
  const out: ProjectRoute[] = [];
  for (const d of DISPATCHERS) {
    for (const fn of Object.values(routesOf(d) ?? {})) {
      const spec = routeSpecOf(fn);
      if (spec === undefined || !spec.projectScoped || spec.permission === 'ROLE_ONLY') continue;
      out.push({
        routeKey: spec.routeKey,
        permission: spec.permission,
        deletionVariant: spec.deletionVariant === true,
      });
    }
  }
  return out;
}

const ROUTES = projectRoutes();

describe('Property 7: access decisions follow the Permission_Matrix with 404 before 403', () => {
  it('the registry holds project-scoped routes, incl. both project.delete routes', () => {
    expect(ROUTES.length).toBeGreaterThan(20);
    const deletes = ROUTES.filter((r) => r.deletionVariant).map((r) => r.routeKey);
    expect(deletes.sort()).toEqual([
      'DELETE /projects/{projectId}',
      'GET /projects/{projectId}/deletion',
    ]);
    expect(
      ROUTES.filter((r) => r.deletionVariant).every((r) => r.permission === 'project.delete'),
    ).toBe(true);
  });

  it('Property 7 (decideAccess) Validates: Requirements 6.16, 6.4, 6.5, 6.8, 6.11, 8.8, 15.3, 26.2, 27.2, 29.3', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...ROLES),
        fc.boolean(),
        fc.boolean(),
        fc.constantFrom(...ROUTES),
        (role, projectExists, isMember, r) => {
          const decision = decideAccess({
            role,
            permission: r.permission,
            projectExists,
            isMember,
          });
          const denied = PERMISSION_MATRIX[role][r.permission] === 'DENY';
          if (!projectExists || (role !== 'simtj-admin' && !isMember)) {
            expect(decision).toEqual({ kind: 'DENY', code: 'NOT_FOUND' });
          } else if (denied) {
            expect(decision).toEqual({ kind: 'DENY', code: 'FORBIDDEN' });
          } else {
            expect(decision).toEqual({ kind: 'ALLOW' });
          }
        },
      ),
    );
  });

  it('Property 7 (pipeline) Validates: Requirements 6.16, 6.4, 6.5, 6.8, 6.11, 29.3: denial writes nothing and an Admin reads no MEMBER# key', async () => {
    const permissions = [...new Set(ROUTES.map((r) => r.permission))];
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(...ROLES),
        fc.boolean(), // project item exists
        fc.boolean(), // caller is a member
        fc.boolean(), // only the deletion record exists (deletion variant)
        fc.constantFrom(...permissions),
        fc.boolean(), // deletion variant
        async (role, hasProject, isMember, onlyRecord, permission, deletionVariant) => {
          if (deletionVariant && permission !== 'project.delete') return;
          const h = harness();
          const sub = role === 'simtj-admin' ? ADMIN_SUB : USER_A_SUB;
          const projectExistsInStore = hasProject && !(deletionVariant && onlyRecord);
          if (projectExistsInStore) await seedProject(h, PROJECT, T0);
          if (deletionVariant && onlyRecord) {
            await h.ports.db.put({
              PK: `PROJECTDELETION#${PROJECT}`,
              SK: 'META',
              projectId: PROJECT,
              status: 'DELETING',
            });
          }
          if (isMember && role !== 'simtj-admin') await seedMember(h, PROJECT, T0, sub);

          const calls: CallRecord[] = [];
          const deps = { ...h.deps, db: spy(h.ports.db, calls) };
          let handlerRan = false;
          const probe = route(
            {
              routeKey: 'GET /probe/{projectId}',
              permission,
              projectScoped: true,
              idempotent: false,
              path: { projectId: ID_SCHEMAS.prj },
              response: { empty: true },
              ...(deletionVariant ? { deletionVariant: true } : {}),
            },
            () => {
              handlerRan = true;
              return Promise.resolve({ status: 204 });
            },
          );
          const itemsBefore = JSON.stringify(h.ports.db.items());
          const objectsBefore = JSON.stringify(h.ports.blob.currentKeys());
          const res = await probe(asRole(role, sub, { path: { projectId: PROJECT } }), deps);

          const exists = deletionVariant ? projectExistsInStore || onlyRecord : hasProject;
          const expected = decideAccess({ role, permission, projectExists: exists, isMember });
          if (expected.kind === 'ALLOW') {
            expect(res.statusCode).toBe(204);
            expect(handlerRan).toBe(true);
          } else {
            expect(res.statusCode).toBe(expected.code === 'NOT_FOUND' ? 404 : 403);
            expect(handlerRan).toBe(false);
            expect(JSON.stringify(h.ports.db.items())).toBe(itemsBefore);
            expect(JSON.stringify(h.ports.blob.currentKeys())).toBe(objectsBefore);
          }
          if (role === 'simtj-admin') {
            const memberReads = calls.filter((c) => JSON.stringify(c.args).includes('MEMBER#'));
            expect(memberReads).toEqual([]);
          } else {
            // The member key is read exactly through the access stage.
            expect(JSON.stringify(calls.map((c) => c.args))).toContain(
              JSON.stringify(membershipKey(PROJECT, sub)),
            );
          }
          expect(JSON.stringify(calls.map((c) => c.args))).toContain(
            JSON.stringify(projectKey(PROJECT)),
          );
        },
      ),
    );
  });

  it('a project that only has a deletion record resolves for the two deletion routes and not for others (29.3)', async () => {
    const h = harness();
    await h.ports.db.put({
      PK: `PROJECTDELETION#${PROJECT}`,
      SK: 'META',
      projectId: PROJECT,
      status: 'DELETING',
    });
    const mk = (deletionVariant: boolean) =>
      route(
        {
          routeKey: 'GET /probe/{projectId}',
          permission: 'project.delete',
          projectScoped: true,
          idempotent: false,
          path: { projectId: ID_SCHEMAS.prj },
          response: { empty: true },
          ...(deletionVariant ? { deletionVariant: true } : {}),
        },
        () => Promise.resolve({ status: 204 }),
      );
    const ev = asRole('simtj-admin' satisfies Role, ADMIN_SUB, { path: { projectId: PROJECT } });
    expect((await mk(true)(ev, h.deps)).statusCode).toBe(204);
    expect((await mk(false)(ev, h.deps)).statusCode).toBe(404);
  });
});
