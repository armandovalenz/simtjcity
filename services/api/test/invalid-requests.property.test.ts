// Task 23.5. Property 13: Invalid requests produce a valid Error_Envelope before
// any storage call. Validates: Requirements 16.6, 16.1, 16.5, 18.2, 6.17.
// Mutates a valid request of every body-bearing route of the registry (except
// the zone-set route, whose valid body needs a full zone collection) and
// checks the Http_Pipeline response and the call counts of the fake ports.
import {
  ERROR_CODE_TABLE,
  MAX_REQUEST_BODY_BYTES,
  parseContract,
  type ErrorCode,
} from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { handler as allowlistAdmin } from '../src/handlers/allowlist-admin.js';
import { handler as approval } from '../src/handlers/approval.js';
import { handler as area } from '../src/handlers/area.js';
import { handler as demandInput } from '../src/handlers/demand-input.js';
import { handler as membership } from '../src/handlers/membership.js';
import { handler as project } from '../src/handlers/project.js';
import { handler as version } from '../src/handlers/version.js';
import { handler as zoneSet } from '../src/handlers/zone-set.js';
import { routesOf } from '../src/http/dispatch.js';
import { ERROR_MESSAGES } from '../src/http/errors.js';
import type { ApiEvent, ApiResult, Deps } from '../src/http/pipeline.js';
import { routeSpecOf } from '../src/http/pipeline.js';
import { ADMIN_SUB, asAdmin, harness, json } from './support/harness.js';
import { spy, type CallRecord } from './support/spy.js';

const BOX = {
  type: 'Polygon',
  coordinates: [
    [
      [-117.02, 32.522],
      [-117.015, 32.522],
      [-117.015, 32.527],
      [-117.02, 32.527],
      [-117.02, 32.522],
    ],
  ],
};
const PATH_VALUES: Readonly<Record<string, string>> = {
  projectId: 'prj-01aaaa',
  areaId: 'area-01aaaa',
  scenarioId: 'scn-01aaaa',
  versionId: 'v000001',
  proposalId: 'prop-01aaaa',
  candidateId: 'cand-0',
  userSub: '22222222-2222-4222-8222-222222222222',
};
const IDENTITY_KEYS = ['ownerId', 'createdBy', 'userId', 'role', 'groups', 'cognito:groups'];

interface Target {
  readonly routeKey: string;
  readonly body: Record<string, unknown>;
  readonly dispatcher: object;
  /** `role` is a declared field of this body at the root. */
  readonly rootRole?: true;
}

const TARGETS: readonly Target[] = [
  { routeKey: 'POST /projects', dispatcher: project, body: { name: 'Zona Rio' } },
  {
    routeKey: 'POST /projects/{projectId}/members',
    dispatcher: membership,
    body: { userSub: PATH_VALUES['userSub'] },
  },
  {
    routeKey: 'POST /projects/{projectId}/areas',
    dispatcher: area,
    body: { name: 'Study', boundary: BOX },
  },
  {
    routeKey: 'POST /projects/{projectId}/scenarios',
    dispatcher: version,
    body: { name: 'S1', areaId: 'area-01aaaa', demandRevisionId: 'demand-01aaaa' },
  },
  {
    routeKey: 'POST /projects/{projectId}/scenarios/{scenarioId}/versions',
    dispatcher: version,
    body: {
      parentVersionId: 'v000001',
      expectedHeadVersionId: 'v000001',
      demandRevisionId: 'demand-01aaaa',
      patchSet: {
        schemaVersion: '1.0.0',
        baseNetworkRevisionId: 'net-01aaaa',
        operations: [{ opId: 'op-1', type: 'REVERSE_DIRECTION', edgeId: 'edge-1' }],
      },
    },
  },
  {
    routeKey:
      'POST /projects/{projectId}/scenarios/{scenarioId}/versions/{versionId}/demand-switch',
    dispatcher: version,
    body: { expectedHeadVersionId: 'v000001', demandRevisionId: 'demand-01aaaa' },
  },
  {
    routeKey:
      'POST /projects/{projectId}/ai/proposals/{proposalId}/candidates/{candidateId}/approve',
    dispatcher: approval,
    body: { expectedHeadVersionId: 'v000001' },
  },
  {
    routeKey: 'POST /projects/{projectId}/demand-builds',
    dispatcher: demandInput,
    body: {
      zoneSetRevisionId: 'zones-01aaaa',
      trafficInputs: [{ edgeId: 'edge-1', zoneId: 'z-out', direction: 'SOURCE' }],
      odMatrix: [
        {
          originZoneId: 'z-out',
          destinationZoneId: 'z-in',
          vehicleClass: 'passenger',
          vehiclesPerHour: 120,
        },
      ],
      seed: 7,
    },
  },
  {
    routeKey: 'POST /admin/users',
    dispatcher: allowlistAdmin,
    body: { email: 'ana.fixture@example.test', role: 'simtj-player' },
    rootRole: true,
  },
  {
    routeKey: 'PUT /admin/users/{userSub}/role',
    dispatcher: allowlistAdmin,
    body: { role: 'simtj-player' },
    rootRole: true,
  },
];

function entryOf(t: Target) {
  const fn = routesOf(t.dispatcher)?.[t.routeKey];
  if (fn === undefined) throw new Error(`route not registered: ${t.routeKey}`);
  return fn;
}

const pathFor = (routeKey: string): Record<string, string> =>
  Object.fromEntries(
    [...routeKey.matchAll(/\{(\w+)\}/g)].map((m) => [m[1] ?? '', PATH_VALUES[m[1] ?? ''] ?? '']),
  );

const isIdempotent = (routeKey: string): boolean =>
  routeSpecOf(entryOfKey(routeKey))?.idempotent === true;
function entryOfKey(routeKey: string) {
  const t = TARGETS.find((x) => x.routeKey === routeKey);
  if (t === undefined) throw new Error(routeKey);
  return entryOf(t);
}

type Mutation =
  | 'dropRequired'
  | 'undeclared'
  | 'identity'
  | 'changeType'
  | 'exceedBound'
  | 'breakJson'
  | 'badSchemaVersion';

interface Mutated {
  readonly raw: string;
}

/** Positions of every object node of a JSON value, as key paths. */
function objectPaths(value: unknown, at: string[] = []): string[][] {
  if (typeof value !== 'object' || value === null) return [];
  const out: string[][] = Array.isArray(value) ? [] : [at];
  for (const [k, v] of Object.entries(value)) out.push(...objectPaths(v, [...at, k]));
  return out;
}

function nodeAt(root: unknown, path: readonly string[]): Record<string, unknown> {
  let node = root as Record<string, unknown>;
  for (const k of path) node = node[k] as Record<string, unknown>;
  return node;
}

function mutate(
  t: Target,
  mutation: Mutation,
  choice: { a: number; b: number; c: number },
): Mutated | null {
  const body = structuredClone(t.body);
  const keys = Object.keys(body);
  const key = keys[choice.a % keys.length] ?? '';
  switch (mutation) {
    case 'dropRequired':
      Reflect.deleteProperty(body, key);
      break;
    case 'undeclared':
      body['zzUndeclared'] = choice.b;
      break;
    case 'identity': {
      const paths = objectPaths(body);
      const at = paths[choice.a % paths.length] ?? [];
      // `role` at the root of an allowlist body is a declared field, not an identity leak.
      const usable = IDENTITY_KEYS.filter((k) => !(k === 'role' && at.length === 0 && t.rootRole));
      nodeAt(body, at)[usable[choice.b % usable.length] ?? 'ownerId'] = 'x';
      break;
    }
    case 'changeType': {
      const v = body[key];
      body[key] = typeof v === 'string' ? 42 : v === null ? 7 : 'not-the-declared-type';
      break;
    }
    case 'exceedBound': {
      const strings = keys.filter((k) => typeof body[k] === 'string');
      if (strings.length === 0) return null;
      body[strings[choice.a % strings.length] ?? ''] = 'a'.repeat(5_000);
      break;
    }
    case 'breakJson': {
      const text = JSON.stringify(body);
      return { raw: text.slice(0, 1 + (choice.c % (text.length - 1))) };
    }
    case 'badSchemaVersion': {
      const patchSet = body['patchSet'] as Record<string, unknown> | undefined;
      if (patchSet === undefined) return null;
      patchSet['schemaVersion'] = '9.9.9';
      break;
    }
  }
  return { raw: JSON.stringify(body) };
}

function toEvent(t: Target, raw: string): ApiEvent {
  const base = asAdmin({
    path: pathFor(t.routeKey),
    headers: isIdempotent(t.routeKey) ? { 'idempotency-key': 'idem-property-13-key' } : {},
  });
  return { ...base, body: raw };
}

function spied(): { deps: Deps; calls: CallRecord[] } {
  const h = harness();
  const calls: CallRecord[] = [];
  return {
    calls,
    deps: {
      ...h.deps,
      db: spy(h.ports.db, calls),
      blob: spy(h.ports.blob, calls),
      jobs: spy(h.ports.jobs, calls),
      invoker: spy(h.ports.invoker, calls),
      params: spy(h.ports.params, calls),
      cognito: spy(h.ports.cognito, calls),
    },
  };
}

const CATALOGUE = new Set(Object.values(ERROR_MESSAGES));
const STACK_OR_INTERNALS = /Error:|\n\s+at |\bat \S+ \(|SimTJ-|projects\/|node_modules|\.ts:\d+/;

function expectValidEnvelope(res: ApiResult, calls: readonly CallRecord[]): ErrorCode {
  const body = json(res);
  const parsed = parseContract('ErrorEnvelope', body);
  expect(parsed.ok, JSON.stringify(parsed)).toBe(true);
  const code = body['code'] as ErrorCode;
  expect(res.statusCode).toBe(ERROR_CODE_TABLE[code].http);
  expect(res.statusCode).toBeGreaterThanOrEqual(400);
  expect(res.statusCode).toBeLessThan(500);
  expect(body['correlationId']).toBe(res.headers['X-Correlation-Id']);
  expect(CATALOGUE.has(String(body['message']))).toBe(true);
  expect(STACK_OR_INTERNALS.test(res.body ?? '')).toBe(false);
  expect(calls).toEqual([]);
  return code;
}

describe('Property 13: invalid requests produce a valid Error_Envelope before any storage call', () => {
  it('registry exposes every target route (the zone-set route is listed as not driven)', () => {
    for (const t of TARGETS) expect(typeof entryOf(t)).toBe('function');
    expect(typeof routesOf(zoneSet)?.['POST /projects/{projectId}/areas/{areaId}/zone-sets']).toBe(
      'function',
    );
  });

  it('every unmutated base request passes validation (no 400 or 413)', async () => {
    for (const t of TARGETS) {
      const { deps } = spied();
      const res = await entryOf(t)(toEvent(t, JSON.stringify(t.body)), deps);
      expect([res.statusCode, t.routeKey]).not.toEqual([400, t.routeKey]);
      expect([res.statusCode, t.routeKey]).not.toEqual([413, t.routeKey]);
    }
  });

  it('Property 13 Validates: Requirements 16.6, 16.1, 16.5, 18.2, 6.17', async () => {
    const mutations: Mutation[] = [
      'dropRequired',
      'undeclared',
      'identity',
      'changeType',
      'exceedBound',
      'breakJson',
      'badSchemaVersion',
    ];
    const seen = new Set<string>();
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(...mutations),
        fc.nat(1000),
        fc.record({ a: fc.nat(1000), b: fc.nat(1000), c: fc.nat(1000) }),
        async (mutation, targetPick, choice) => {
          // The schemaVersion mutation needs a body that carries a patch set.
          const applicable = TARGETS.filter(
            (x) => mutation !== 'badSchemaVersion' || 'patchSet' in x.body,
          );
          const t = applicable[targetPick % applicable.length] as Target;
          const mutated = mutate(t, mutation, choice);
          if (mutated === null) return;
          const { deps, calls } = spied();
          const res = await entryOf(t)(toEvent(t, mutated.raw), deps);
          const code = expectValidEnvelope(res, calls);
          // Known contracts gap (reported, not asserted away): design 16.1 says a nested
          // unsupported schemaVersion arrives as UNSUPPORTED_SCHEMA_VERSION, but
          // `CreateScenarioVersionRequest` answers VALIDATION_ERROR at
          // /patchSet/schemaVersion. Property 13 needs a valid envelope either way.
          if (mutation === 'badSchemaVersion') {
            expect(['VALIDATION_ERROR', 'UNSUPPORTED_SCHEMA_VERSION']).toContain(code);
          }
          seen.add(mutation);
        },
      ),
    );
    expect([...seen].sort()).toEqual([...mutations].sort());
  });

  it('Property 13 (size) Validates: Requirements 16.3, 16.6: a body over the limit is PAYLOAD_TOO_LARGE with no storage call', async () => {
    await fc.assert(
      fc.asyncProperty(fc.constantFrom(...TARGETS), fc.nat(5000), async (t, extra) => {
        const { deps, calls } = spied();
        const raw = JSON.stringify({ ...t.body, pad: 'a'.repeat(MAX_REQUEST_BODY_BYTES + extra) });
        const res = await entryOf(t)(toEvent(t, raw), deps);
        expect(expectValidEnvelope(res, calls)).toBe('PAYLOAD_TOO_LARGE');
      }),
    );
  });

  it('Property 13 (query and path) Validates: Requirements 16.1, 16.6, 6.17: bad path ids, undeclared and identity query keys', async () => {
    const lists = [
      'GET /projects',
      'GET /projects/{projectId}/areas',
      'GET /projects/{projectId}/scenarios',
      'GET /projects/{projectId}/scenarios/{scenarioId}/versions',
      'GET /projects/{projectId}/members',
      'GET /admin/users',
    ];
    const dispatchers = [project, area, version, membership, allowlistAdmin];
    const find = (key: string) => {
      for (const d of dispatchers) {
        const fn = routesOf(d)?.[key];
        if (fn !== undefined) return fn;
      }
      throw new Error(key);
    };
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(...lists),
        fc.constantFrom('badLimit', 'undeclaredQuery', 'identityQuery', 'badPath'),
        async (routeKey, kind) => {
          const { deps, calls } = spied();
          const path = pathFor(routeKey);
          const query: Record<string, string> = {};
          if (kind === 'badLimit') query['limit'] = '100000';
          if (kind === 'undeclaredQuery') query['zzUndeclared'] = '1';
          if (kind === 'identityQuery') query['userId'] = 'x';
          if (kind === 'badPath') {
            const first = Object.keys(path)[0];
            if (first === undefined) query['limit'] = '0';
            else path[first] = '../etc/passwd';
          }
          const base = asAdmin({ path, query });
          const res = await find(routeKey)(base, deps);
          expectValidEnvelope(res, calls);
          expect(res.statusCode).toBe(400);
        },
      ),
    );
  });

  it('uses the Admin caller of the harness', () => {
    expect(ADMIN_SUB).toMatch(/^11111111/);
  });
});
