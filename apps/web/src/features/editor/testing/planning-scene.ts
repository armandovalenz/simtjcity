// Test-only scripted planning and approval endpoints for the editor suites. A fake is labeled a
// fake: these answers stand in for the planning agent and the Approval_Endpoint.
import type { Operation } from '@simtj/contracts';
import { scenarioVersion } from './fixtures';
import { patchSetOf, proposalOf } from './proposals';
import { okResult, type RenderOptions, type Responder } from './render';

export const CORRELATION = '3f1c8a52-7d0e-4b6a-9c1f-0a2b3c4d5e6f';
export const SAVED_SOURCE: Operation = {
  opId: 'op-src1',
  type: 'SET_EDGE_DIRECTION',
  edgeId: 'L',
  direction: 'ONE_WAY_REVERSE',
};
export const SOURCE_SIGNAL: Operation = {
  opId: 'op-src2',
  type: 'SET_SIGNAL_PHASE',
  junctionId: 'b',
  phaseId: 'phase-0',
  durationSeconds: 30,
};
export const REPLACING: Operation = { opId: 'op-cand1', type: 'REVERSE_DIRECTION', edgeId: 'L' };
export const ADDING: Operation = {
  opId: 'op-cand2',
  type: 'SET_SIGNAL_PHASE',
  junctionId: 'b',
  phaseId: 'phase-0',
  durationSeconds: 25,
};
export const ADDING_2: Operation = {
  opId: 'op-cand3',
  type: 'SET_SIGNAL_PHASE',
  junctionId: 'b',
  phaseId: 'phase-1',
  durationSeconds: 25,
};
export const UNKNOWN_EDGE: Operation = { opId: 'op-bad1', type: 'REVERSE_DIRECTION', edgeId: 'ZZ' };

export function planningScene(
  operations: readonly Operation[],
  proposalOver: { baseNetworkRevisionId?: string } = {},
  extra: Partial<RenderOptions['scene'] & object> = {},
  source: readonly Operation[] = [SOURCE_SIGNAL],
): NonNullable<RenderOptions['scene']> {
  const proposal = proposalOf([operations], proposalOver);
  const override: Record<string, Responder> = {
    'planning.create': () =>
      okResult({ requestId: 'req-test0001', status: 'QUEUED', correlationId: CORRELATION }, 202),
    'planning.get': () =>
      okResult({
        requestId: 'req-test0001',
        projectId: 'prj-test0001',
        scenarioId: 'scn-test0001',
        sourceScenarioVersionId: 'v000001',
        goal: 'reduce_travel_time',
        locale: 'en-US',
        status: 'SUCCEEDED',
        correlationId: CORRELATION,
        createdAt: '2026-10-30T20:00:00Z',
        proposal,
      }),
    'proposals.approve': () => okResult(scenarioVersion('v000002', operations.length), 201),
    ...extra.override,
  };
  return {
    patchSet: patchSetOf(source),
    ...extra,
    override,
  };
}
