// Fixtures for the Delegation card tests: only the fields the card reads, cast to the view types.
import type { RecommendationTarget } from '@simtj/contracts';
import type { ApiClient } from '../api/api-client';
import type { ApiResult } from '../api/types';
import type { EvaluationRequestView, PlanningRequestView } from './delegation-model';
import type { StoredRecommendation } from './helper-endpoints';

export const PRJ = 'prj-delegation-test';
export const REQ = 'req-delegation-test';
export const NET = 'net-delegation-test';

export const SEGMENT: RecommendationTarget = {
  kind: 'ROAD_SEGMENT',
  id: 'e12',
  networkRevisionId: NET,
  displayName: 'Av. Revolución',
  crossStreets: ['Calle Sexta', 'Calle Octava'],
};
export const INTERSECTION: RecommendationTarget = {
  kind: 'INTERSECTION',
  id: 'j7',
  networkRevisionId: NET,
  displayName: 'Av. Revolución y Calle Sexta',
};
export const UNNAMED: RecommendationTarget = {
  kind: 'ROAD_SEGMENT',
  id: 'e99',
  networkRevisionId: NET,
};

const base = {
  requestId: REQ,
  projectId: PRJ,
  locale: 'en-US',
  correlationId: '0b6f7c2e-5d1a-4a62-8f0a-2f4f0a6c9d11',
  createdAt: '2026-11-01T10:00:00Z',
} as const;

export function evaluationView(
  status: EvaluationRequestView['status'],
  extra: Partial<EvaluationRequestView> = {},
): EvaluationRequestView {
  return {
    ...base,
    comparisonId: 'cmp-delegation-test',
    goal: 'reduce_travel_time',
    status,
    ...extra,
  };
}

export function planningView(
  status: PlanningRequestView['status'],
  extra: Partial<PlanningRequestView> = {},
): PlanningRequestView {
  return {
    ...base,
    scenarioId: 'scn-delegation-test',
    sourceScenarioVersionId: 'v000001',
    goal: 'reduce_travel_time',
    status,
    ...extra,
  };
}

/** A report with the fields the card reads; the rest of the schema is not needed by the card. */
export function report(
  over: Record<string, unknown> = {},
): NonNullable<EvaluationRequestView['report']> {
  return {
    recommendation: 'Next step to test: shorten the cycle at Av. Revolución y Calle Sexta.',
    recommendationTargets: [INTERSECTION],
    caveats: ['Only one seed was run.'],
    limitations: ['SYNTHETIC_DEMAND: demand is synthetic.'],
    ...over,
  } as unknown as NonNullable<EvaluationRequestView['report']>;
}

export function candidate(
  id: string,
  over: Record<string, unknown> = {},
): NonNullable<PlanningRequestView['proposal']>['candidates'][number] {
  return {
    candidateId: id,
    operations: [{ opId: 'op-1', type: 'REVERSE_DIRECTION', edgeId: 'e12' }],
    rationale: 'Reverse Av. Revolución to shorten the detour.',
    assumptions: ['Demand holds steady.'],
    validated: true,
    targets: [SEGMENT],
    ...over,
  } as unknown as NonNullable<PlanningRequestView['proposal']>['candidates'][number];
}

export function proposal(
  candidates: ReturnType<typeof candidate>[],
): NonNullable<PlanningRequestView['proposal']> {
  return {
    schemaVersion: '1.0.0',
    proposalId: 'prop-delegation-test',
    projectId: PRJ,
    sourceScenarioVersionId: 'v000001',
    baseNetworkRevisionId: NET,
    candidates,
    requiresUserApproval: true,
    correlationId: base.correlationId,
    createdAt: base.createdAt,
  } as unknown as NonNullable<PlanningRequestView['proposal']>;
}

export const REC = 'rec-delegation-test';

/** A stored `Recommendation` with the fields the UI reads. */
export function recommendationRecord(over: Record<string, unknown> = {}): StoredRecommendation {
  return {
    schemaVersion: '1.0.0',
    recommendationId: REC,
    projectId: PRJ,
    sourceAgent: 'evaluation',
    sourceRequestId: REQ,
    scenarioId: 'scn-delegation-test',
    scenarioVersionId: 'v000001',
    runIds: [],
    recommendations: [
      {
        text: 'Next step to test: shorten the cycle at Av. Revolución y Calle Sexta.',
        targets: [INTERSECTION],
      },
    ],
    createdAt: '2026-11-01T10:05:00Z',
    createdBy: '0b6f7c2e-5d1a-4a62-8f0a-2f4f0a6c9d11',
    ...over,
  } as unknown as StoredRecommendation;
}

/** The record the server would store for a result: its recommendation text and places, as is. */
function recordOf(view: unknown): StoredRecommendation {
  const v = view as Partial<EvaluationRequestView & PlanningRequestView>;
  const items: Record<string, unknown>[] = [];
  const text = v.report?.recommendation;
  if (text !== undefined) {
    items.push({ text, targets: v.report?.recommendationTargets });
  }
  for (const c of v.proposal?.candidates ?? []) {
    items.push({ text: c.rationale, targets: c.targets, candidateId: c.candidateId });
  }
  const planning = v.proposal !== undefined;
  return recommendationRecord({
    sourceAgent: planning ? 'planning' : 'evaluation',
    recommendations: items.map((item) =>
      Object.fromEntries(Object.entries(item).filter(([, value]) => value !== undefined)),
    ),
  });
}

/** A request the fake answers with this error instead of data. */
export const FAIL = { error: true } as const;

/** One call the fake client saw. */
export interface SeenCall {
  readonly id: string;
  readonly args: unknown;
}

function failure(): ApiResult<unknown> {
  return {
    ok: false,
    error: {
      envelope: {
        code: 'SERVICE_UNAVAILABLE',
        message: 'down',
        retryable: true,
        correlationId: base.correlationId,
      },
    },
  } as unknown as ApiResult<unknown>;
}

/**
 * A client whose request GETs answer with `answers` in order, then repeat the last one.
 * Recommendation routes (`helper.recommendations.*`) are not counted by `calls()`: the capture
 * answers with `routes['capture']` (default: `recommendationRecord()`), the list and delete with
 * their entries in `routes`. A `FAIL` entry makes that route fail. `seen()` lists every call.
 */
export function scriptedClient(
  answers: readonly unknown[],
  routes: {
    readonly capture?: unknown;
    readonly list?: unknown;
    readonly delete?: unknown;
  } = {},
): ApiClient & { readonly calls: () => number; readonly seen: () => readonly SeenCall[] } {
  let n = 0;
  const seen: SeenCall[] = [];
  const send = (endpoint: { id: string }, args: unknown): Promise<ApiResult<unknown>> => {
    seen.push({ id: endpoint.id, args });
    let answer: unknown;
    if (endpoint.id.startsWith('helper.recommendations.capture')) {
      answer = 'capture' in routes ? routes.capture : recordOf(answers[answers.length - 1]);
    } else if (endpoint.id === 'helper.recommendations.list') {
      answer = routes.list ?? { items: [], nextCursor: null };
    } else if (endpoint.id === 'helper.recommendations.delete') {
      answer = 'delete' in routes ? routes.delete : null;
    } else {
      answer = answers[Math.min(n, answers.length - 1)];
      n += 1;
    }
    if (typeof answer === 'object' && answer !== null && 'error' in answer) {
      return Promise.resolve(failure());
    }
    return Promise.resolve({ ok: true, status: 200, data: answer, correlationId: 'c' });
  };
  return {
    send: send as unknown as ApiClient['send'],
    clearCache: () => undefined,
    invalidate: () => undefined,
    calls: () => n,
    seen: () => seen,
  };
}
