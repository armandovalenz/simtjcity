// Test-only builders for planning proposals and the generators for Properties 55, 23 and 30.
// A fake is labeled a fake: nothing here is a real planning-agent answer.
import {
  CURRENT_SCHEMA_VERSION,
  type Operation,
  type PatchSet,
  type PlanningProposal,
} from '@simtj/contracts';
import fc from 'fast-check';
import { NET_ID, PROJECT_ID } from './fixtures';

/** The targets of the small fixture network, shared by source and candidate so keys collide. */
const TARGETS = [
  { kind: 'edge', edgeId: 'E' },
  { kind: 'edge', edgeId: '-E' },
  { kind: 'edge', edgeId: 'L' },
  { kind: 'signal', junctionId: 'b', phaseId: 'phase-0' },
  { kind: 'signal', junctionId: 'b', phaseId: 'phase-1' },
  { kind: 'route', routeId: 'osm-route-1' },
  { kind: 'route', routeId: 'route-new' },
] as const;

type Target = (typeof TARGETS)[number];

function operationFor(target: Target, variant: 0 | 1, opId: string, seed: number): Operation {
  switch (target.kind) {
    case 'edge':
      return variant === 0
        ? { opId, type: 'REVERSE_DIRECTION', edgeId: target.edgeId }
        : {
            opId,
            type: 'SET_EDGE_DIRECTION',
            edgeId: target.edgeId,
            direction: seed % 2 === 0 ? 'ONE_WAY_FORWARD' : 'TWO_WAY',
          };
    case 'signal':
      return {
        opId,
        type: 'SET_SIGNAL_PHASE',
        junctionId: target.junctionId,
        phaseId: target.phaseId,
        durationSeconds: 10 + (seed % 50),
      };
    case 'route':
      return variant === 0
        ? {
            opId,
            type: 'UPSERT_TRANSIT_ROUTE',
            routeId: target.routeId,
            mode: 'BUS',
            stopIds: ['stop-a', 'stop-b'],
            headwayMinutes: 5 + (seed % 20),
          }
        : { opId, type: 'REMOVE_TRANSIT_ROUTE', routeId: target.routeId };
  }
}

export interface MergeCase {
  readonly source: readonly Operation[];
  readonly candidate: readonly Operation[];
}

/**
 * Source and candidate operations over the same target pool. The same edge or route can carry the
 * other operation type in the candidate, which is the case the old local key got wrong (ED-15).
 */
export const arbMergeCase: fc.Arbitrary<MergeCase> = fc
  .array(
    fc.tuple(fc.constantFrom(0, 1, 2), fc.constantFrom(0, 1, 2), fc.integer({ min: 0, max: 99 })),
    { minLength: TARGETS.length, maxLength: TARGETS.length },
  )
  .map((picks) => {
    const source: Operation[] = [];
    const candidate: Operation[] = [];
    picks.forEach(([s, c, seed], index) => {
      const target = TARGETS[index] as Target;
      if (s > 0) source.push(operationFor(target, (s - 1) as 0 | 1, `op-s${String(index)}`, seed));
      if (c > 0)
        candidate.push(operationFor(target, (c - 1) as 0 | 1, `op-c${String(index)}`, seed + 1));
    });
    return { source, candidate };
  });

export function patchSetOf(
  operations: readonly Operation[],
  networkRevisionId: string = NET_ID,
): PatchSet {
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION.PatchSet,
    baseNetworkRevisionId: networkRevisionId,
    operations: [...operations],
  };
}

/** A schema-shaped proposal. Candidate IDs are `c1`, `c2`, … in order. */
export function proposalOf(
  candidates: ReadonlyArray<readonly Operation[]>,
  over: {
    baseNetworkRevisionId?: string;
    extra?: Partial<PlanningProposal['candidates'][number]>;
  } = {},
): PlanningProposal {
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION.PlanningProposal,
    proposalId: 'prop-test0001',
    projectId: PROJECT_ID,
    sourceScenarioVersionId: 'v000001',
    baseNetworkRevisionId: over.baseNetworkRevisionId ?? NET_ID,
    goal: 'reduce_travel_time',
    candidates: candidates.map((operations, index) => ({
      candidateId: `c${String(index + 1)}`,
      operations: [...operations],
      rationale: 'Test rationale.',
      assumptions: ['Demand is synthetic.'],
      validated: false,
      risks: ['Test risk.'],
      expectedDirection: { metric: 'meanTravelTimeSeconds', direction: 'DECREASE' },
      ...over.extra,
    })),
    requiresUserApproval: true,
    correlationId: '3f1c8a52-7d0e-4b6a-9c1f-0a2b3c4d5e6f',
    createdAt: '2026-10-30T20:00:00Z',
  };
}
