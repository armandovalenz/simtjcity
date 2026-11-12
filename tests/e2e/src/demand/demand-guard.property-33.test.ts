import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { checkDemandBinding, createProjectDemandRegistry, type DemandCarrier } from './demand-guard.js';

const pid = fc.constantFrom('prj-a', 'prj-b', 'prj-c');
const did = fc.constantFrom('demand-1', 'demand-2', 'demand-3');
const carrier: fc.Arbitrary<DemandCarrier> = fc.oneof(
  fc.constantFrom<DemandCarrier['kind']>('scenario-create', 'version-save').map((kind) => ({ kind, requestPath: '/p' }) as DemandCarrier),
  fc.constant<DemandCarrier>({ kind: 'run-item', runId: 'run-1' }),
);

describe('Feature: integrated-e2e', () => {
  it('Property 33: Demand binding guard (Validates: Requirements 3.1, 14.4, 14.6)', () => {
    // Feature: integrated-e2e, Property 33: Demand binding guard
    // @req REQ-INTEGRATED-E2E-14
    fc.assert(
      fc.property(fc.uniqueArray(fc.tuple(pid, did), { selector: (t) => t[0], maxLength: 3 }), pid, fc.option(did, { nil: null }), carrier, (entries, project, carried, c) => {
        const reg = createProjectDemandRegistry();
        for (const [projectId, demandRevisionId] of entries) {
          reg.set({ projectId, areaId: 'area-1', zoneSetRevisionId: 'zs', demandBuildId: 'db', demandRevisionId, buildSeconds: { value: 1, unit: 's' } });
        }
        const own = entries.find((e) => e[0] === project)?.[1];
        const v = checkDemandBinding(project, carried, c, reg);
        if (own !== undefined && carried === own) expect(v).toBeNull();
        else expect(v).toEqual({ code: 'E2E_FOREIGN_DEMAND_REVISION', projectId: project, demandRevisionId: carried, carrier: c });
      }),
    );
  });
  it('a project is registered once', () => {
    const reg = createProjectDemandRegistry();
    const d = { projectId: 'prj-a', areaId: 'a', zoneSetRevisionId: 'z', demandBuildId: 'b', demandRevisionId: 'demand-1', buildSeconds: { value: 1, unit: 's' } };
    reg.set(d);
    expect(() => { reg.set(d); }).toThrow('E2E_DEMAND_ALREADY_REGISTERED');
  });
});
