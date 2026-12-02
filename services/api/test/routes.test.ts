// Task 23.1: route registry checks against the design "Route table" and the
// "Function map". Requirements 4.10, 6.10 to 6.14, 20.4, 22.1, 25.1, 26.24.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { handler as allowlistAdmin } from '../src/handlers/allowlist-admin.js';
import { handler as approval } from '../src/handlers/approval.js';
import { handler as area } from '../src/handlers/area.js';
import { handler as artifactAccess } from '../src/handlers/artifact-access.js';
import { handler as defaultDemand } from '../src/handlers/default-demand.js';
import { handler as demandInput } from '../src/handlers/demand-input.js';
import { handler as helper, HELPER_PERMISSION } from '../src/handlers/helper.js';
import { handler as membership } from '../src/handlers/membership.js';
import { handler as projectDeleteApi } from '../src/handlers/project-delete-api.js';
import { handler as project } from '../src/handlers/project.js';
import { handler as version } from '../src/handlers/version.js';
import { handler as zoneSet } from '../src/handlers/zone-set.js';
import { routesOf } from '../src/http/dispatch.js';
import { routeSpecOf } from '../src/http/pipeline.js';

const P = '/projects/{projectId}';
const A = `${P}/areas/{areaId}`;
const S = `${P}/scenarios/{scenarioId}`;

interface Expected {
  readonly component: string;
  readonly key: string;
  readonly perm: string;
  readonly idem: boolean;
}
const row = (component: string, key: string, perm: string, idem = false): Expected => ({
  component,
  key,
  perm,
  idem,
});

/** The design "Route table" (Perm and Idem columns), one entry per route. */
const ROUTE_TABLE: readonly Expected[] = [
  row('project', 'POST /projects', 'project.create', true),
  row('project', 'GET /projects', 'ROLE_ONLY'),
  row('project', `GET ${P}`, 'project.view'),
  row('project-delete-api', `DELETE ${P}`, 'project.delete'),
  row('project-delete-api', `GET ${P}/deletion`, 'project.delete'),
  row('membership', `GET ${P}/members`, 'project.members.manage'),
  row('membership', `GET ${P}/members/{userSub}`, 'project.members.manage'),
  row('membership', `PUT ${P}/members/{userSub}`, 'project.members.manage'),
  row('membership', `POST ${P}/members`, 'project.members.manage', true),
  row('membership', `DELETE ${P}/members/{userSub}`, 'project.members.manage'),
  row('area', 'GET /fixture-boundary', 'ROLE_ONLY'),
  row('area', `POST ${P}/areas`, 'studyArea.prepare', true),
  row('area', `GET ${P}/areas`, 'project.view'),
  row('area', `GET ${A}`, 'project.view'),
  row('artifact-access', `GET ${A}/revisions/{networkRevisionId}/feature-index`, 'project.view'),
  row('artifact-access', `GET ${A}/revisions/{networkRevisionId}/artifacts/{role}`, 'project.view'),
  row('artifact-access', 'GET /transit/catalog/artifacts/{role}', 'ROLE_ONLY'),
  row('zone-set', `POST ${A}/zone-sets`, 'zones.manage', true),
  row('zone-set', `GET ${A}/zone-sets`, 'project.view'),
  row('zone-set', `GET ${A}/zone-sets/{zoneSetRevisionId}`, 'project.view'),
  row('artifact-access', `GET ${A}/zone-sets/{zoneSetRevisionId}/artifacts/{role}`, 'project.view'),
  row('default-demand', `POST ${A}/default-demand`, 'demand.edit', true),
  row('demand-input', `POST ${P}/demand-builds`, 'demand.edit', true),
  row('demand-input', `GET ${P}/demand-builds/{demandBuildId}`, 'project.view'),
  row('demand-input', `GET ${P}/demand-revisions`, 'project.view'),
  row('demand-input', `GET ${P}/demand-revisions/{demandRevisionId}`, 'project.view'),
  row(
    'artifact-access',
    `GET ${P}/demand-revisions/{demandRevisionId}/artifacts/{role}`,
    'project.view',
  ),
  row('version', `POST ${P}/scenarios`, 'scenarioVersion.save', true),
  row('version', `GET ${P}/scenarios`, 'project.view'),
  row('version', `GET ${S}`, 'project.view'),
  row('version', `POST ${S}/versions`, 'scenarioVersion.save', true),
  row('version', `GET ${S}/versions`, 'project.view'),
  row('version', `GET ${S}/versions/{versionId}`, 'project.view'),
  row('artifact-access', `GET ${S}/versions/{versionId}/artifacts/{role}`, 'project.view'),
  row('version', `POST ${S}/versions/{versionId}/demand-switch`, 'demand.edit', true),
  row(
    'approval',
    `POST ${P}/ai/proposals/{proposalId}/candidates/{candidateId}/approve`,
    'proposal.approve',
    true,
  ),
  row(
    'approval',
    `POST ${P}/ai/proposals/{proposalId}/candidates/{candidateId}/reject`,
    'proposal.approve',
    true,
  ),
  row('helper', `POST ${P}/ai/helper/chat`, HELPER_PERMISSION, true),
  row('helper', `GET ${P}/ai/helper/memory`, HELPER_PERMISSION),
  row('helper', `POST ${P}/ai/helper/memory/clear`, HELPER_PERMISSION, true),
  row('helper', `GET ${P}/ai/recommendations`, 'evaluation.view'),
  row('helper', `GET ${P}/ai/recommendations/{recommendationId}`, 'evaluation.view'),
  row('helper', `DELETE ${P}/ai/recommendations/{recommendationId}`, 'evaluation.view'),
  row('helper', `PUT ${P}/ai/planning-requests/{requestId}/recommendation`, 'evaluation.view'),
  row('helper', `PUT ${P}/ai/evaluation-requests/{requestId}/recommendation`, 'evaluation.view'),
  row('allowlist-admin', 'GET /admin/users', 'admin.users.manage'),
  row('allowlist-admin', 'POST /admin/users', 'admin.users.manage', true),
  row('allowlist-admin', 'PUT /admin/users/{userSub}/role', 'admin.users.manage'),
  row('allowlist-admin', 'POST /admin/users/{userSub}/disable', 'admin.users.manage', true),
  row('allowlist-admin', 'POST /admin/users/{userSub}/enable', 'admin.users.manage', true),
];

const DISPATCHERS: Readonly<Record<string, object>> = {
  project,
  membership,
  area,
  version,
  'zone-set': zoneSet,
  'default-demand': defaultDemand,
  'demand-input': demandInput,
  approval,
  helper,
  'artifact-access': artifactAccess,
  'allowlist-admin': allowlistAdmin,
  'project-delete-api': projectDeleteApi,
};

interface Registered {
  readonly component: string;
  readonly key: string;
  readonly perm: string | undefined;
  readonly idem: boolean | undefined;
  readonly wrapped: boolean;
  readonly specKey: string | undefined;
  readonly response: unknown;
}

function registered(): Registered[] {
  const out: Registered[] = [];
  for (const [component, dispatcher] of Object.entries(DISPATCHERS)) {
    const routes = routesOf(dispatcher);
    if (routes === undefined) throw new Error(`${component}: handler is not a dispatcher`);
    for (const [key, fn] of Object.entries(routes)) {
      const spec = routeSpecOf(fn);
      out.push({
        component,
        key,
        perm: spec?.permission,
        idem: spec?.idempotent,
        wrapped: spec !== undefined,
        specKey: spec?.routeKey,
        response: spec?.response,
      });
    }
  }
  return out;
}

describe('route registry (design Route table)', () => {
  const routes = registered();

  it('registers every route of the design route table exactly once', () => {
    const keys = routes.map((r) => r.key);
    expect(new Set(keys).size).toBe(keys.length);
    const missing = ROUTE_TABLE.filter((e) => !keys.includes(e.key)).map((e) => e.key);
    const extra = keys.filter((k) => !ROUTE_TABLE.some((e) => e.key === k));
    expect({ missing, extra }).toEqual({ missing: [], extra: [] });
    expect(keys.length).toBe(ROUTE_TABLE.length);
  });

  it('serves each route from the component the Function map names', () => {
    for (const e of ROUTE_TABLE) {
      const r = routes.find((x) => x.key === e.key);
      expect(r?.component, e.key).toBe(e.component);
    }
  });

  it('wraps every route in the pipeline under its own route key', () => {
    for (const r of routes) {
      expect(r.wrapped, r.key).toBe(true);
      expect(r.specKey, r.key).toBe(r.key);
    }
  });

  it('matches the Permission and Idem columns (6.10 to 6.14, 22.1, 25.1, 12.1)', () => {
    for (const e of ROUTE_TABLE) {
      const r = routes.find((x) => x.key === e.key);
      expect({ key: e.key, perm: r?.perm, idem: r?.idem }).toEqual({
        key: e.key,
        perm: e.perm,
        idem: e.idem,
      });
    }
  });

  it('requires helper.use on the three Helper routes (DC-50)', () => {
    expect(HELPER_PERMISSION).toBe('helper.use');
    const perms = routes
      .filter((r) => r.component === 'helper' && r.key.includes('/ai/helper/'))
      .map((r) => r.perm);
    expect(perms).toEqual(['helper.use', 'helper.use', 'helper.use']);
  });
  it('requires evaluation.view on the five recommendation routes, which the Helper Lambda serves', () => {
    const perms = routes
      .filter((r) => r.component === 'helper' && r.key.includes('recommendation'))
      .map((r) => r.perm);
    expect(perms).toEqual(Array<string>(5).fill('evaluation.view'));
  });
  it('requires an Idempotency-Key on every POST and on no other method', () => {
    for (const r of routes) {
      expect(r.idem, r.key).toBe(r.key.startsWith('POST '));
    }
  });

  it('has no PUT, PATCH or DELETE under /scenarios/ or /zone-sets/ (4.10, 26.24)', () => {
    const offenders = routes
      .map((r) => r.key)
      .filter(
        (k) =>
          /^(PUT|PATCH|DELETE) /.test(k) &&
          (k.includes('/scenarios/') || k.includes('/zone-sets/')),
      );
    expect(offenders).toEqual([]);
  });

  it('has no DELETE other than the project and member deletes (4.10, 26.24)', () => {
    const deletes = routes.map((r) => r.key).filter((k) => k.startsWith('DELETE '));
    expect(deletes.sort()).toEqual(
      [
        `DELETE ${P}`,
        `DELETE ${P}/members/{userSub}`,
        // The creator or a project owner deletes a durable Recommendation record.
        `DELETE ${P}/ai/recommendations/{recommendationId}`,
      ].sort(),
    );
    expect(routes.filter((r) => r.key.startsWith('PATCH '))).toEqual([]);
  });

  it('has no response Contract with a SUMO local x/y field (20.4)', () => {
    const schemaDir = fileURLToPath(
      new URL('../../../packages/contracts/schema/', import.meta.url),
    );
    // Item Contracts behind schema-checked responses (page envelopes and the like).
    const PAGE_ITEMS: Readonly<Record<string, readonly string[]>> = {
      'GET /admin/users': ['AllowlistUser'],
      [`GET ${P}/areas`]: ['StudyArea'],
      [`GET ${P}/demand-builds/{demandBuildId}`]: ['DemandBuild'],
      [`GET ${P}/demand-revisions`]: ['DemandPointerView'],
      'GET /projects': ['Project'],
      [`GET ${P}/scenarios`]: ['Scenario'],
      [`GET ${S}/versions`]: ['ScenarioVersion'],
      [`GET ${A}/zone-sets`]: ['ZoneSetPointer'],
      [`GET ${P}/ai/recommendations`]: ['Recommendation'],
      [`POST ${P}/scenarios`]: ['Scenario', 'ScenarioVersion'],
      [`GET ${A}/zone-sets/{zoneSetRevisionId}`]: ['ZoneSetPointer', 'ZoneSetManifest'],
    };
    const names = new Set<string>();
    for (const r of routes) {
      if (typeof r.response === 'string') names.add(r.response);
      else if (typeof r.response === 'object' && r.response !== null && 'schema' in r.response) {
        const items = PAGE_ITEMS[r.key];
        expect(items, `declare the response Contracts of ${r.key}`).toBeDefined();
        for (const n of items ?? []) names.add(n);
      }
    }
    expect(names.size).toBeGreaterThan(5);
    const FORBIDDEN = /^(x|y|sumoX|sumoY|.*LocalXY)$/;
    const offenders: string[] = [];
    const walk = (node: unknown, at: string, name: string): void => {
      if (Array.isArray(node)) {
        node.forEach((v: unknown, i) => {
          walk(v, `${at}/${String(i)}`, name);
        });
      } else if (typeof node === 'object' && node !== null) {
        for (const [k, v] of Object.entries(node)) {
          if (k === 'properties' && typeof v === 'object' && v !== null) {
            for (const prop of Object.keys(v as object)) {
              if (FORBIDDEN.test(prop)) offenders.push(`${name}${at}/${prop}`);
            }
          }
          walk(v, `${at}/${k}`, name);
        }
      }
    };
    for (const name of names) {
      const file = `${schemaDir}${name}.schema.json`;
      expect(existsSync(file), `${name} schema exists`).toBe(true);
      walk(JSON.parse(readFileSync(file, 'utf8')) as unknown, '', name);
    }
    expect(offenders).toEqual([]);
  });
});

describe('handler bundles (design Function map)', () => {
  const FUNCTION_MAP = [
    'project',
    'membership',
    'area',
    'version',
    'zone-set',
    'demand-input',
    'default-demand',
    'default-demand-trigger',
    'approval',
    'artifact-access',
    'allowlist-admin',
    'pre-token',
    'orphan-sweeper',
    'network-prep-failure',
    'demand-build-failure',
    'project-delete-api',
    'project-delete-worker',
    'helper',
  ];
  const root = new URL('../', import.meta.url);

  it('lists exactly the Function map components in scripts/function-map.json', () => {
    const listed = JSON.parse(
      readFileSync(new URL('scripts/function-map.json', root), 'utf8'),
    ) as string[];
    expect([...listed].sort()).toEqual([...FUNCTION_MAP].sort());
  });

  it('has one handler source file per Function map component and no other', () => {
    const files = readdirSync(new URL('src/handlers/', root))
      .filter((f) => f.endsWith('.ts') && !/\.(test|property\.test)\.ts$/.test(f))
      .map((f) => f.slice(0, -3));
    expect(files.sort()).toEqual([...FUNCTION_MAP].sort());
  });

  it('exports a Lambda `handler` from every component module', async () => {
    for (const id of FUNCTION_MAP) {
      const mod = (await import(`../src/handlers/${id}.ts`)) as { handler?: unknown };
      expect(typeof mod.handler, id).toBe('function');
    }
  });
});
