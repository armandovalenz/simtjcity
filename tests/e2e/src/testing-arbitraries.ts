// Suite-local arbitraries (design: tests/e2e/src/testing/arbitraries.ts). Bounded by small sizes.
import { PERMISSIONS } from '@simtj/contracts';
import fc from 'fast-check';
import type { RouteEntry } from './rbac/route-catalog.js';

const segment = fc.constantFrom('projects', 'runs', 'versions', 'areas', 'comparisons', 'members', 'cancel', 'results');
const param = fc.constantFrom('{projectId}', '{runId}', '{scenarioId}', '{userSub}');

export const pathTemplateArb: fc.Arbitrary<string> = fc
  .array(fc.oneof(segment, param), { minLength: 1, maxLength: 4 })
  .map((p) => `/${p.join('/')}`);

export const routeEntryArb: fc.Arbitrary<RouteEntry> = fc.record({
  method: fc.constantFrom('GET', 'POST', 'PUT', 'DELETE'),
  pathTemplate: pathTemplateArb,
  permission: fc.constantFrom(...PERMISSIONS),
  projectScoped: fc.boolean(),
  usesRunCreator: fc.boolean(),
  destructive: fc.boolean(),
});

export const routeListArb: fc.Arbitrary<RouteEntry[]> = fc.array(routeEntryArb, { minLength: 1, maxLength: 8 });

import type { RequirementDef } from './trace/requirements.js';

const word = fc.constantFrom('Open', 'area', 'run', 'Replay', 'metrics', 'sign-in', 'cleanup', 'RBAC');
export const reqIdArb: fc.Arbitrary<string> = fc
  .tuple(fc.constantFrom('2D-EDITOR', 'DATA-CONTRACTS', 'INTEGRATED-E2E', 'REALTIME-MQTT'), fc.integer({ min: 1, max: 99 }))
  .map(([s, n]) => `REQ-${s}-${String(n).padStart(2, '0')}`);

export const requirementDefsArb: fc.Arbitrary<RequirementDef[]> = fc
  .uniqueArray(
    fc.record({
      id: reqIdArb,
      spec: fc.constantFrom('2d-editor', 'data-contracts', 'integrated-e2e'),
      title: fc.array(word, { minLength: 1, maxLength: 4 }).map((w) => w.join(' ')),
      priority: fc.constantFrom<'P0' | 'P1' | 'P2'>('P0', 'P1', 'P2'),
      file: fc.constantFrom('.kiro/specs/a/requirements.md', '.kiro/specs/b/requirements.md'),
    }),
    { selector: (d) => d.id, maxLength: 10 },
  );

export const testFilePathArb: fc.Arbitrary<string> = fc
  .tuple(fc.constantFrom('tests/e2e/slice', 'packages/x/src', 'services/y'), fc.constantFrom('a', 'b', 'c'), fc.constantFrom('.test.ts', '.spec.ts'))
  .map(([d, n, e]) => `${d}/${n}${e}`);
