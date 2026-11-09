// Task 23.2. Property 6: A non-visible resource and a nonexistent resource are
// indistinguishable. Validates: Requirements 6.15, 6.7, 6.9, 15.2, 15.9, 23.2,
// 26.3, 27.21, 29.10.
// Runs the real route entry points of the registry on the in-memory store. For
// each resource type it compares a response about something that exists but is
// not visible against a response about something that does not exist.
import { PERMISSION_MATRIX, ROLES, type Role } from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { handler as approval } from '../src/handlers/approval.js';
import { handler as area } from '../src/handlers/area.js';
import { handler as artifactAccess } from '../src/handlers/artifact-access.js';
import { handler as demandInput } from '../src/handlers/demand-input.js';
import { handler as project } from '../src/handlers/project.js';
import { handler as version } from '../src/handlers/version.js';
import { handler as zoneSet } from '../src/handlers/zone-set.js';
import { routesOf } from '../src/http/dispatch.js';
import type { ApiEvent, ApiResult } from '../src/http/pipeline.js';
import {
  AREA,
  NET,
  OTHER_PROJECT,
  PROJECT,
  PROPOSAL,
  SCENARIO,
  SOURCE_VERSION,
  T0,
  buildWorld,
  candidateId,
} from './support/approval-world.js';
import {
  ADMIN_SUB,
  USER_A_SUB,
  asRole,
  harness,
  json,
  seedMember,
  seedProject,
  type Harness,
} from './support/harness.js';

const P = '/projects/{projectId}';
const NOT_FOUND_MESSAGE = 'The requested resource was not found.';

function lookup(key: string) {
  for (const d of [project, area, artifactAccess, zoneSet, demandInput, version, approval]) {
    const fn = routesOf(d)?.[key];
    if (fn !== undefined) return fn;
  }
  throw new Error(`route not registered: ${key}`);
}

type Ids = Record<string, string>;
interface ResourceType {
  readonly name: string;
  readonly routeKey: string;
  /** Path ids of the type for a given project and resource ids. */
  readonly extra: readonly string[];
  /** IDs that exist in PROJECT (absent for types the world does not seed). */
  readonly existing: Ids | null;
  readonly body?: unknown;
  readonly headers?: Record<string, string>;
}

const TYPES: readonly ResourceType[] = [
  { name: 'project', routeKey: `GET ${P}`, extra: [], existing: {} },
  {
    name: 'study area',
    routeKey: `GET ${P}/areas/{areaId}`,
    extra: ['areaId'],
    existing: { areaId: AREA },
  },
  {
    name: 'network revision artifact',
    routeKey: `GET ${P}/areas/{areaId}/revisions/{networkRevisionId}/feature-index`,
    extra: ['areaId', 'networkRevisionId'],
    existing: { areaId: AREA, networkRevisionId: NET },
  },
  {
    name: 'zone set',
    routeKey: `GET ${P}/areas/{areaId}/zone-sets/{zoneSetRevisionId}`,
    extra: ['areaId', 'zoneSetRevisionId'],
    existing: null,
  },
  {
    name: 'demand build',
    routeKey: `GET ${P}/demand-builds/{demandBuildId}`,
    extra: ['demandBuildId'],
    existing: null,
  },
  {
    name: 'demand revision',
    routeKey: `GET ${P}/demand-revisions/{demandRevisionId}`,
    extra: ['demandRevisionId'],
    existing: null,
  },
  {
    name: 'scenario',
    routeKey: `GET ${P}/scenarios/{scenarioId}`,
    extra: ['scenarioId'],
    existing: { scenarioId: SCENARIO },
  },
  {
    name: 'scenario version',
    routeKey: `GET ${P}/scenarios/{scenarioId}/versions/{versionId}`,
    extra: ['scenarioId', 'versionId'],
    existing: { scenarioId: SCENARIO, versionId: SOURCE_VERSION },
  },
  {
    name: 'proposal',
    routeKey: `POST ${P}/ai/proposals/{proposalId}/candidates/{candidateId}/approve`,
    extra: ['proposalId', 'candidateId'],
    existing: { proposalId: PROPOSAL, candidateId: candidateId(0) },
    body: { expectedHeadVersionId: SOURCE_VERSION },
    headers: {},
  },
];

const suffix = fc.stringMatching(/^[0-9a-f]{8}$/);
const freshIds = fc.record({
  prj: suffix.map((s) => `prj-zz${s}`),
  area: suffix.map((s) => `area-zz${s}`),
  net: suffix.map((s) => `net-zz${s}`),
  zones: suffix.map((s) => `zones-zz${s}`),
  dbuild: suffix.map((s) => `dbuild-zz${s}`),
  demand: suffix.map((s) => `demand-zz${s}`),
  scn: suffix.map((s) => `scn-zz${s}`),
  ver: fc.integer({ min: 2, max: 999999 }).map((n) => `v${String(n).padStart(6, '0')}`),
  prop: suffix.map((s) => `prop-zz${s}`),
  cand: suffix.map((s) => `cand-zz${s}`),
});
type Fresh = Record<string, string>;
const fid = (f: Fresh, key: string): string => f[key] ?? '';

/** Fresh (nonexistent) value of each path parameter. */
function freshValue(param: string, f: Fresh): string {
  const map: Record<string, string> = {
    areaId: fid(f, 'area'),
    networkRevisionId: fid(f, 'net'),
    zoneSetRevisionId: fid(f, 'zones'),
    demandBuildId: fid(f, 'dbuild'),
    demandRevisionId: fid(f, 'demand'),
    scenarioId: fid(f, 'scn'),
    versionId: fid(f, 'ver'),
    proposalId: fid(f, 'prop'),
    candidateId: fid(f, 'cand'),
  };
  const value = map[param];
  if (value === undefined) throw new Error(`no fresh value for ${param}`);
  return value;
}

let keyCounter = 0;
const nextKey = (): string => `idem-p6-${String(++keyCounter).padStart(10, '0')}`;

function request(t: ResourceType, role: Role, sub: string, path: Ids): ApiEvent {
  return asRole(role, sub, {
    path,
    ...(t.body === undefined ? {} : { body: t.body }),
    ...(t.headers === undefined ? {} : { headers: { 'idempotency-key': nextKey() } }),
  });
}

/** Everything a client can observe, with the per-request correlation ID removed. */
function observable(res: ApiResult): unknown {
  const headers = { ...res.headers };
  const headerCorrelation = headers['X-Correlation-Id'] ?? headers['x-correlation-id'];
  delete headers['X-Correlation-Id'];
  delete headers['x-correlation-id'];
  const body = json(res);
  expect(body['correlationId']).toBe(headerCorrelation);
  delete body['correlationId'];
  return { status: res.statusCode, headers, body };
}

async function world(): Promise<Harness> {
  const h = harness();
  await buildWorld(h, { sourceOps: [], candidates: [[]] });
  return h;
}

const nonAdminRoles = ROLES.filter((r) => r !== 'simtj-admin');

describe('Property 6: a non-visible resource and a nonexistent resource are indistinguishable', () => {
  it('registry exposes every route the property drives', () => {
    for (const t of TYPES) expect(typeof lookup(t.routeKey)).toBe('function');
  });

  it('Property 6 (non-member) Validates: Requirements 6.15, 6.7, 6.9, 15.2, 15.9, 23.2, 26.3, 27.21: resource of a project the caller cannot see', async () => {
    const h = await world();
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(...nonAdminRoles),
        fc.constantFrom(...TYPES),
        freshIds,
        async (role, t, f) => {
          const route = lookup(t.routeKey);
          // The caller is a member of no project: PROJECT exists but is not visible.
          const hidden: Ids = { projectId: PROJECT };
          const missing: Ids = { projectId: fid(f, 'prj') };
          for (const p of t.extra) {
            hidden[p] = t.existing?.[p] ?? freshValue(p, f);
            missing[p] = freshValue(p, f);
          }
          const a = await route(request(t, role, USER_A_SUB, hidden), h.deps);
          const b = await route(request(t, role, USER_A_SUB, missing), h.deps);
          expect(a.statusCode).toBe(404);
          expect(json(a)['message']).toBe(NOT_FOUND_MESSAGE);
          expect(observable(a)).toEqual(observable(b));
        },
      ),
    );
  });

  it('Property 6 (other project) Validates: Requirements 6.15, 15.2, 15.9, 26.3, 27.21: a resource of another project placed under the path project', async () => {
    const h = await world();
    for (const role of nonAdminRoles) {
      await seedMember(h, OTHER_PROJECT, T0, USER_A_SUB);
      const sub = USER_A_SUB;
      await fc.assert(
        fc.asyncProperty(
          fc.constantFrom(
            ...TYPES.filter(
              (t) =>
                t.existing !== null &&
                t.extra.length > 0 &&
                // A member without the Permission gets 403 (404 only hides non-members).
                (t.name !== 'proposal' || PERMISSION_MATRIX[role]['proposal.approve'] === 'ALLOW'),
            ),
          ),
          freshIds,
          async (t, f) => {
            const route = lookup(t.routeKey);
            const foreign: Ids = { projectId: OTHER_PROJECT };
            const missing: Ids = { projectId: OTHER_PROJECT };
            for (const p of t.extra) {
              foreign[p] = t.existing?.[p] ?? '';
              missing[p] = freshValue(p, f);
            }
            const a = await route(request(t, role, sub, foreign), h.deps);
            const b = await route(request(t, role, sub, missing), h.deps);
            expect(a.statusCode).toBe(404);
            expect(observable(a)).toEqual(observable(b));
          },
        ),
      );
    }
    // The same property for Admin, who sees every project but not foreign children.
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(...TYPES.filter((t) => t.existing !== null && t.extra.length > 0)),
        freshIds,
        async (t, f) => {
          const route = lookup(t.routeKey);
          const foreign: Ids = { projectId: OTHER_PROJECT };
          const missing: Ids = { projectId: OTHER_PROJECT };
          for (const p of t.extra) {
            foreign[p] = t.existing?.[p] ?? '';
            missing[p] = freshValue(p, f);
          }
          const a = await route(request(t, 'simtj-admin', ADMIN_SUB, foreign), h.deps);
          const b = await route(request(t, 'simtj-admin', ADMIN_SUB, missing), h.deps);
          expect(a.statusCode).toBe(404);
          expect(observable(a)).toEqual(observable(b));
        },
      ),
    );
  });

  it('Property 6 (deleting) Validates: Requirements 6.15, 29.10: any resource of a project with deleting = true', async () => {
    const h = await world();
    await seedProject(h, 'prj-01dddd', T0, { deleting: true });
    await seedMember(h, 'prj-01dddd', T0, USER_A_SUB);
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(...ROLES),
        fc.constantFrom(...TYPES),
        freshIds,
        async (role, t, f) => {
          const route = lookup(t.routeKey);
          const sub = role === 'simtj-admin' ? ADMIN_SUB : USER_A_SUB;
          const deleting: Ids = { projectId: 'prj-01dddd' };
          const missing: Ids = { projectId: fid(f, 'prj') };
          for (const p of t.extra) {
            deleting[p] = t.existing?.[p] ?? freshValue(p, f);
            missing[p] = freshValue(p, f);
          }
          const a = await route(request(t, role, sub, deleting), h.deps);
          const b = await route(request(t, role, sub, missing), h.deps);
          expect(a.statusCode).toBe(404);
          expect(observable(a)).toEqual(observable(b));
        },
      ),
    );
  });

  it('Property 6 (proposal) Validates: Requirements 23.2, 27.21: missing pointer, pointer of another project and missing candidate look alike', async () => {
    const h = await world();
    await seedMember(h, OTHER_PROJECT, T0, USER_A_SUB);
    const t = TYPES.find((x) => x.name === 'proposal') as ResourceType;
    const route = lookup(t.routeKey);
    await fc.assert(
      fc.asyncProperty(freshIds, async (f) => {
        const ask = (path: Ids) => route(request(t, 'simtj-admin', ADMIN_SUB, path), h.deps);
        const missingPointer = await ask({
          projectId: PROJECT,
          proposalId: fid(f, 'prop'),
          candidateId: candidateId(0),
        });
        const otherProject = await ask({
          projectId: OTHER_PROJECT,
          proposalId: PROPOSAL,
          candidateId: candidateId(0),
        });
        const missingCandidate = await ask({
          projectId: PROJECT,
          proposalId: PROPOSAL,
          candidateId: fid(f, 'cand'),
        });
        expect(missingPointer.statusCode).toBe(404);
        expect(observable(otherProject)).toEqual(observable(missingPointer));
        expect(observable(missingCandidate)).toEqual(observable(missingPointer));
      }),
    );
  });

  it('Property 6 (list) Validates: Requirements 29.10: no GET /projects page contains a deleting project', async () => {
    const list = lookup('GET /projects');
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(...ROLES),
        fc.array(fc.boolean(), { minLength: 1, maxLength: 6 }),
        fc.array(fc.boolean(), { minLength: 6, maxLength: 6 }),
        async (role, deletingFlags, memberFlags) => {
          const h = harness();
          const deletingIds: string[] = [];
          for (const [i, deleting] of deletingFlags.entries()) {
            const id = `prj-0${String(i)}list`;
            await seedProject(
              h,
              id,
              `2026-01-0${String(i + 1)}T00:00:00.000Z`,
              deleting ? { deleting: true } : {},
            );
            if (deleting) deletingIds.push(id);
            if (memberFlags[i] === true)
              await seedMember(h, id, `2026-01-0${String(i + 1)}T00:00:00.000Z`, USER_A_SUB);
          }
          const sub = role === 'simtj-admin' ? ADMIN_SUB : USER_A_SUB;
          const res = await list(asRole(role, sub, { query: { limit: '50' } }), h.deps);
          expect(res.statusCode).toBe(200);
          const ids = (json(res)['items'] as { projectId: string }[]).map((p) => p.projectId);
          for (const id of deletingIds) expect(ids).not.toContain(id);
        },
      ),
    );
  });
});
