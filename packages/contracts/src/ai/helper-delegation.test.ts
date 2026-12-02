// spin-agent-delegation (DC-57): the delegation actions, the `delegation` response field, the
// recommendation targets and the durable `Recommendation` record. Example tests per rule and
// three properties, numbered D1 to D3:
//
//   Property D1: every generated delegation, recommendation and target document parses and
//     survives a JSON round trip.
//   Property D2: a reply with several delegation requests (agent) or several `showDelegation`
//     actions (public) is rejected at /uiActions/{i} of the second one, whatever else it holds.
//   Property D3: a target parses exactly when `crossStreets` is absent or its kind is
//     `ROAD_SEGMENT`.
//
// Older clients: every document written before this change still parses, and a reader that
// predates the new members rejects them, so the contract ships before the agent and the UI.
//
// Validates: spin-agent-delegation requirements 2, 9, 12, 15, 16, 19, 22, 23 and 24.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  CONTRACTS,
  HELPER_AGENT_UI_ACTION_TYPES,
  HELPER_DELEGATION_FAILURES,
  HELPER_DELEGATION_TARGETS,
  HELPER_MEMORY_KINDS,
  HELPER_UI_ACTION_TYPES,
  HelperChatResponseSchema,
  HelperUiActionSchema,
  MAX_METADATA_ITEM_BYTES,
  MAX_RECOMMENDATION_CROSS_STREETS,
  MAX_RECOMMENDATION_TARGETS,
  MAX_RECOMMENDATION_TARGET_NAME_LENGTH,
  MAX_RECOMMENDATION_TEXT_LENGTH,
  MAX_RECOMMENDATIONS_PER_RECORD,
  MAX_SUMO_ID_LENGTH,
  MAX_COMPARISON_PARTICIPANTS,
  RECOMMENDATION_TARGET_KINDS,
  parseContract,
  type ContractName,
} from '../index.js';
import { CONTRACT_FIXTURES_DIR } from '../fixtures-path.js';
import {
  helperAgentChatResponseArbitrary,
  helperAgentChatResponseWithDelegationArbitrary,
  helperChatResponseArbitrary,
  helperDelegateToEvaluationActionArbitrary,
  helperDelegateToPlanningActionArbitrary,
  helperDelegationArbitrary,
  helperShowDelegationActionArbitrary,
  recommendationArbitrary,
  recommendationItemArbitrary,
  recommendationTargetArbitrary,
} from '../testing/index.js';

type Doc = Record<string, unknown>;

function fixture(contract: string, version: string, file: string): Doc {
  return JSON.parse(
    readFileSync(join(CONTRACT_FIXTURES_DIR, 'valid', contract, version, file), 'utf8'),
  ) as Doc;
}
function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
function fieldPairs(name: ContractName, doc: unknown): [string, string][] {
  const result = parseContract(name, doc);
  if (result.ok) return [];
  return result.issues.fieldErrors.map((fe): [string, string] => [fe.path, fe.code]);
}
function ok(name: ContractName, doc: unknown): boolean {
  return parseContract(name, doc).ok;
}

const CORRELATION_ID = '0b6f1c3e-6a4e-4d2b-9f1a-2c3d4e5f6a7b';
const REPLY_BASE = {
  sessionId: 'session-0123456789abcdef',
  reply: 'ok',
  citations: [],
  disclosure: 'AI',
  correlationId: CORRELATION_ID,
};
const PLAN: Doc = {
  type: 'delegateToPlanning',
  goal: 'reduce_travel_time',
  scenarioVersionId: 'v000001',
};
const EVAL: Doc = { type: 'delegateToEvaluation', comparisonId: 'cmp-001' };
const SHOW = (target: string, requestId: string): Doc => ({
  type: 'showDelegation',
  target,
  requestId,
});

describe('constants and registration (DC-57)', () => {
  it('adds the new action types, kept in order', () => {
    expect(HELPER_UI_ACTION_TYPES).toEqual([
      'highlightTransitRoutes',
      'reviewScenarioProposal',
      'showDelegation',
    ]);
    expect(HELPER_AGENT_UI_ACTION_TYPES).toEqual([
      'highlightTransitRoutes',
      'proposeScenarioEdit',
      'delegateToPlanning',
      'delegateToEvaluation',
    ]);
  });
  it('lists the delegation targets, failure keys and target kinds', () => {
    expect(HELPER_DELEGATION_TARGETS).toEqual(['planning', 'evaluation']);
    expect(HELPER_DELEGATION_FAILURES).toEqual([
      'DELEGATION_NOT_ALLOWED',
      'DELEGATION_INVALID',
      'DELEGATION_STAGE_INVALID',
      'DELEGATION_UNRESOLVED_TARGET',
      'DELEGATION_RATE_LIMITED',
      'DELEGATION_UNAVAILABLE',
    ]);
    expect(RECOMMENDATION_TARGET_KINDS).toEqual(['ROAD_SEGMENT', 'INTERSECTION', 'TRAFFIC_SIGNAL']);
  });
  it('adds DELEGATION_RECOMMENDATION to the memory kinds and keeps the old ones first', () => {
    expect(HELPER_MEMORY_KINDS).toEqual([
      'summary',
      'semantic',
      'preference',
      'DELEGATION_RECOMMENDATION',
    ]);
  });
  it('registers the new contracts; Recommendation is a document, the versions rose by one MINOR', () => {
    expect(CONTRACTS.HelperDelegateToPlanningAction.kind).toBe('embedded');
    expect(CONTRACTS.HelperDelegateToEvaluationAction.kind).toBe('embedded');
    expect(CONTRACTS.HelperShowDelegationAction.kind).toBe('embedded');
    expect(CONTRACTS.HelperDelegation.kind).toBe('embedded');
    expect(CONTRACTS.RecommendationTarget.kind).toBe('embedded');
    expect(CONTRACTS.RecommendationItem.kind).toBe('embedded');
    expect(CONTRACTS.Recommendation.kind).toBe('document');
    expect(CONTRACTS.Recommendation.currentVersion).toBe('1.0.0');
    expect(CONTRACTS.PlanningProposal.currentVersion).toBe('1.2.0');
    expect(CONTRACTS.EvaluationReport.currentVersion).toBe('1.1.0');
  });
});

describe('delegation actions (requirements 2, 6, 9)', () => {
  it('the agent may request a planning or an evaluation delegation', () => {
    expect(fieldPairs('HelperAgentChatResponse', { ...REPLY_BASE, uiActions: [PLAN] })).toEqual([]);
    expect(fieldPairs('HelperAgentChatResponse', { ...REPLY_BASE, uiActions: [EVAL] })).toEqual([]);
  });
  it('one delegation per turn: a second request is rejected at /uiActions/1', () => {
    for (const second of [PLAN, EVAL]) {
      expect(
        fieldPairs('HelperAgentChatResponse', { ...REPLY_BASE, uiActions: [PLAN, second] }),
      ).toEqual([['/uiActions/1', 'INVARIANT_VIOLATED']]);
    }
  });
  it('a delegation request and a proposal draft may share a reply', () => {
    // The two limits are separate: the draft limit counts drafts, the delegation limit requests.
    const draft = fixtureDraft();
    expect(
      fieldPairs('HelperAgentChatResponse', { ...REPLY_BASE, uiActions: [draft, PLAN] }),
    ).toEqual([]);
  });
  it('a planning request may name a stored recommendation, and only a rec- id', () => {
    expect(ok('HelperDelegateToPlanningAction', { ...PLAN, recommendationId: 'rec-001' })).toBe(true);
    expect(fieldPairs('HelperDelegateToPlanningAction', { ...PLAN, recommendationId: 'req-001' })).toEqual([
      ['/recommendationId', 'INVALID_FORMAT'],
    ]);
    expect(
      fieldPairs('HelperAgentChatResponse', {
        ...REPLY_BASE,
        uiActions: [{ ...PLAN, recommendationId: 'rec-001' }],
      }),
    ).toEqual([]);
    // An evaluation request has no such field: it reads runs, not a recommendation.
    expect(
      fieldPairs('HelperDelegateToEvaluationAction', { ...EVAL, recommendationId: 'rec-001' }),
    ).toEqual([['/recommendationId', 'UNDECLARED_PROPERTY']]);
  });
  it('the evaluation request keeps the one-of rule of CreateEvaluationRequest', () => {
    const cases: [Doc, string][] = [
      [{ type: 'delegateToEvaluation' }, '/comparisonId'],
      [{ ...EVAL, baselineRunId: 'run-001', comparisonRunIds: ['run-002'] }, '/comparisonId'],
      [{ type: 'delegateToEvaluation', comparisonRunIds: ['run-002'] }, '/baselineRunId'],
      [{ type: 'delegateToEvaluation', baselineRunId: 'run-001' }, '/comparisonRunIds'],
    ];
    for (const [action, path] of cases) {
      expect(fieldPairs('HelperDelegateToEvaluationAction', action)).toEqual([
        [path, 'INVARIANT_VIOLATED'],
      ]);
    }
  });
  it('the agent supplies no scenario, area, locale or request ID', () => {
    for (const extra of ['scenarioId', 'areaId', 'locale', 'requestId', 'projectId']) {
      expect(fieldPairs('HelperDelegateToPlanningAction', { ...PLAN, [extra]: 'x' })).toEqual([
        [`/${extra}`, 'UNDECLARED_PROPERTY'],
      ]);
    }
  });
  it('the public reply rejects the agent members and the agent reply rejects showDelegation', () => {
    for (const action of [PLAN, EVAL]) {
      expect(fieldPairs('HelperChatResponse', { ...REPLY_BASE, uiActions: [action] })).toEqual([
        ['/uiActions/0/type', 'INVALID_ENUM'],
      ]);
    }
    expect(
      fieldPairs('HelperAgentChatResponse', {
        ...REPLY_BASE,
        uiActions: [SHOW('planning', 'req-001')],
      }),
    ).toEqual([['/uiActions/0/type', 'INVALID_ENUM']]);
  });
  it('the agent reply has no delegation object: only the Helper_API builds it', () => {
    const delegation = fixture('helper-delegation', 'unversioned', 'planning-started.json');
    expect(
      fieldPairs('HelperAgentChatResponse', { ...REPLY_BASE, uiActions: [], delegation }),
    ).toEqual([['/delegation', 'UNDECLARED_PROPERTY']]);
  });
  it('the note holds 1 to MAX_PLANNING_NOTE_LENGTH characters', () => {
    expect(fieldPairs('HelperDelegateToPlanningAction', { ...PLAN, note: '' })).toEqual([
      ['/note', 'TOO_SHORT'],
    ]);
    expect(
      fieldPairs('HelperDelegateToPlanningAction', { ...PLAN, note: 'x'.repeat(501) }),
    ).toEqual([['/note', 'TOO_LONG']]);
  });
});

function fixtureDraft(): Doc {
  const draft = fixture('helper-agent-chat-response', 'unversioned', 'reply-with-draft.json');
  const actions = draft['uiActions'] as Doc[];
  const found = actions.find((a) => a['type'] === 'proposeScenarioEdit');
  if (found === undefined) throw new Error('fixture has no draft');
  return found;
}

describe('showDelegation and the delegation field (requirements 5, 12, 15)', () => {
  it('a reply with a showDelegation action and a delegation object parses', () => {
    expect(
      fieldPairs('HelperChatResponse', {
        ...REPLY_BASE,
        uiActions: [SHOW('planning', 'req-001')],
        delegation: fixture('helper-delegation', 'unversioned', 'planning-started.json'),
      }),
    ).toEqual([]);
  });
  it('at most one showDelegation per reply', () => {
    expect(
      fieldPairs('HelperChatResponse', {
        ...REPLY_BASE,
        uiActions: [SHOW('planning', 'req-001'), SHOW('evaluation', 'req-002')],
      }),
    ).toEqual([['/uiActions/1', 'INVARIANT_VIOLATED']]);
  });
  it('showDelegation names a known target and a request ID', () => {
    expect(fieldPairs('HelperShowDelegationAction', SHOW('simulation', 'req-001'))).toEqual([
      ['/target', 'INVALID_ENUM'],
    ]);
    expect(fieldPairs('HelperShowDelegationAction', SHOW('planning', 'rep-001'))).toEqual([
      ['/requestId', 'INVALID_FORMAT'],
    ]);
  });
  it('the delegation holds no status or result: the card polls the request', () => {
    const planning = fixture('helper-delegation', 'unversioned', 'planning-started.json');
    for (const extra of ['status', 'proposal', 'report']) {
      expect(fieldPairs('HelperDelegation', { ...planning, [extra]: 'x' })).toEqual([
        [`/${extra}`, 'UNDECLARED_PROPERTY'],
      ]);
    }
  });
  it('a planning delegation needs its scenario version, an evaluation delegation one input form', () => {
    expect(
      fieldPairs('HelperDelegation', {
        target: 'planning',
        requestId: 'req-001',
        goal: 'reduce_travel_time',
      }).map(([path]) => path),
    ).toEqual(['/scenarioId', '/scenarioVersionId']);
    expect(fieldPairs('HelperDelegation', { target: 'evaluation', requestId: 'req-002' })).toEqual([
      ['/comparisonId', 'INVARIANT_VIOLATED'],
    ]);
  });
  it('the recommendations section is absent when there are none, and never empty', () => {
    const done = fixture(
      'helper-delegation',
      'unversioned',
      'evaluation-with-recommendations.json',
    );
    expect(fieldPairs('HelperDelegation', done)).toEqual([]);
    expect(fieldPairs('HelperDelegation', { ...done, recommendations: [] })).toEqual([
      ['/recommendations', 'TOO_FEW_ITEMS'],
    ]);
    const without = clone(done);
    delete without['recommendations'];
    expect(fieldPairs('HelperDelegation', without)).toEqual([]);
  });
});

describe('older clients and older documents (requirement 12)', () => {
  it('a reply without delegation or showDelegation parses as before', () => {
    const reply = fixture('helper-chat-response', 'unversioned', 'reply-with-review-action.json');
    expect(reply['delegation']).toBeUndefined();
    expect(fieldPairs('HelperChatResponse', reply)).toEqual([]);
  });
  it('a reader built before this change rejects the new action type, so the schema ships first', () => {
    const oldTypes = HELPER_UI_ACTION_TYPES.filter((type) => type !== 'showDelegation');
    const oldReader = z.strictObject({
      uiActions: z.array(
        z.strictObject({ type: z.enum(oldTypes as [string, ...string[]]) }).loose(),
      ),
    });
    expect(oldReader.safeParse({ uiActions: [{ type: 'highlightTransitRoutes' }] }).success).toBe(
      true,
    );
    const reply = fixture(
      'helper-chat-response',
      'unversioned',
      'reply-with-planning-delegation.json',
    );
    expect(oldReader.safeParse(reply).success).toBe(false);
    // The new reader accepts both the old and the new reply.
    expect(HelperChatResponseSchema.safeParse(reply).success).toBe(true);
    expect(HelperUiActionSchema.safeParse(SHOW('planning', 'req-001')).success).toBe(true);
  });
  it('a document written before the change still parses: proposal 1.1.0, report 1.0.0, old memory kinds', () => {
    expect(
      fieldPairs(
        'PlanningProposal',
        fixture('planning-proposal', '1.1.0', 'helper-chat-proposal-without-goal.json'),
      ),
    ).toEqual([]);
    expect(
      fieldPairs(
        'EvaluationReport',
        fixture('evaluation-report', '1.0.0', 'dc33-report-with-additions.json'),
      ),
    ).toEqual([]);
    for (const file of ['preference.json', 'semantic.json', 'summary.json']) {
      expect(
        fieldPairs('HelperMemoryRecord', fixture('helper-memory-record', 'unversioned', file)),
      ).toEqual([]);
    }
  });
  it('a 1.2.0 proposal with targets and a 1.1.0 report with targets parse; 1.0.x documents with targets are not required to', () => {
    expect(
      fieldPairs(
        'PlanningProposal',
        fixture('planning-proposal', '1.2.0', 'candidate-with-targets.json'),
      ),
    ).toEqual([]);
    expect(
      fieldPairs(
        'EvaluationReport',
        fixture('evaluation-report', '1.1.0', 'recommendation-with-targets.json'),
      ),
    ).toEqual([]);
  });
  it('a report from a newer MINOR than the reader is rejected', () => {
    const report = fixture('evaluation-report', '1.1.0', 'recommendation-with-targets.json');
    expect(fieldPairs('EvaluationReport', { ...report, schemaVersion: '1.2.0' })).toEqual([
      ['/schemaVersion', 'UNSUPPORTED_SCHEMA_VERSION'],
    ]);
  });
});

describe('recommendation targets (requirements 23 to 25)', () => {
  const segment = fixture(
    'recommendation-target',
    'unversioned',
    'road-segment-with-cross-streets.json',
  );
  it('each kind parses with its id and network revision', () => {
    for (const file of [
      'road-segment-with-cross-streets.json',
      'intersection.json',
      'traffic-signal.json',
    ]) {
      expect(
        fieldPairs('RecommendationTarget', fixture('recommendation-target', 'unversioned', file)),
      ).toEqual([]);
    }
  });
  it('an unnamed feature has no displayName and the schema never invents one', () => {
    const unnamed = fixture('recommendation-target', 'unversioned', 'unnamed-road-segment.json');
    expect(unnamed['displayName']).toBeUndefined();
    expect(fieldPairs('RecommendationTarget', unnamed)).toEqual([]);
  });
  it('the wire names edge and junction are not kinds: the UI vocabulary is the contract vocabulary', () => {
    for (const kind of ['EDGE', 'JUNCTION', 'edge', 'junction', 'tls']) {
      expect(fieldPairs('RecommendationTarget', { ...segment, kind })).toEqual([
        ['/kind', 'INVALID_ENUM'],
      ]);
    }
  });
  it('requires the network revision the id resolves in', () => {
    const without = clone(segment);
    delete without['networkRevisionId'];
    expect(fieldPairs('RecommendationTarget', without)).toEqual([
      ['/networkRevisionId', 'REQUIRED'],
    ]);
  });
  it('bounds the name, the cross streets and the number of targets', () => {
    const long = 'x'.repeat(MAX_RECOMMENDATION_TARGET_NAME_LENGTH + 1);
    expect(fieldPairs('RecommendationTarget', { ...segment, displayName: long })).toEqual([
      ['/displayName', 'TOO_LONG'],
    ]);
    expect(
      fieldPairs('RecommendationTarget', {
        ...segment,
        crossStreets: Array.from({ length: MAX_RECOMMENDATION_CROSS_STREETS + 1 }, () => 'Calle'),
      }),
    ).toEqual([['/crossStreets', 'TOO_MANY_ITEMS']]);
    expect(
      fieldPairs('RecommendationItem', {
        text: 'x',
        targets: Array.from({ length: MAX_RECOMMENDATION_TARGETS + 1 }, () => segment),
      }),
    ).toEqual([['/targets', 'TOO_MANY_ITEMS']]);
  });
  it('targets are optional on the report, the candidate and the item: a whole-scenario recommendation names none', () => {
    const report = fixture('evaluation-report', '1.1.0', 'recommendation-with-targets.json');
    const plain = clone(report);
    delete plain['recommendationTargets'];
    expect(fieldPairs('EvaluationReport', plain)).toEqual([]);
    expect(fieldPairs('EvaluationReport', { ...report, recommendationTargets: [] })).toEqual([
      ['/recommendationTargets', 'TOO_FEW_ITEMS'],
    ]);
  });
  it('the candidate and the report cap targets like the item', () => {
    const candidate = fixture('planning-candidate', 'unversioned', 'candidate-with-targets.json');
    expect(
      fieldPairs('PlanningCandidate', {
        ...candidate,
        targets: Array.from({ length: MAX_RECOMMENDATION_TARGETS + 1 }, () => segment),
      }),
    ).toEqual([['/targets', 'TOO_MANY_ITEMS']]);
  });
});

describe('Recommendation record (requirements 16, 19 to 22)', () => {
  const evaluation = fixture('recommendation', '1.0.0', 'evaluation-source.json');
  const planning = fixture('recommendation', '1.0.0', 'planning-source.json');
  it('parses an evaluation record with runs and a planning record without', () => {
    expect(fieldPairs('Recommendation', evaluation)).toEqual([]);
    expect(fieldPairs('Recommendation', planning)).toEqual([]);
  });
  it('is immutable: no used or applied flag exists (requirement 22)', () => {
    for (const flag of ['used', 'applied', 'updatedAt', 'status']) {
      expect(fieldPairs('Recommendation', { ...evaluation, [flag]: true })).toEqual([
        [`/${flag}`, 'UNDECLARED_PROPERTY'],
      ]);
    }
  });
  it('caps the text per item and the items per record', () => {
    const item = clone((evaluation['recommendations'] as Doc[])[0] as Doc);
    expect(
      fieldPairs('Recommendation', {
        ...evaluation,
        recommendations: [{ ...item, text: 'x'.repeat(MAX_RECOMMENDATION_TEXT_LENGTH + 1) }],
      }),
    ).toEqual([['/recommendations/0/text', 'TOO_LONG']]);
    expect(
      ok('Recommendation', {
        ...evaluation,
        recommendations: [{ ...item, text: 'x'.repeat(MAX_RECOMMENDATION_TEXT_LENGTH) }],
      }),
    ).toBe(true);
    expect(
      fieldPairs('Recommendation', {
        ...evaluation,
        recommendations: Array.from({ length: MAX_RECOMMENDATIONS_PER_RECORD + 1 }, () => item),
      }),
    ).toEqual([['/recommendations', 'TOO_MANY_ITEMS']]);
  });
  it('needs at least one recommendation: a result with none leaves no record', () => {
    expect(fieldPairs('Recommendation', { ...evaluation, recommendations: [] })).toEqual([
      ['/recommendations', 'TOO_FEW_ITEMS'],
    ]);
  });
  it('rejects duplicate run IDs and runs on a planning record', () => {
    expect(fieldPairs('Recommendation', { ...evaluation, runIds: ['run-001', 'run-001'] })).toEqual(
      [['/runIds/1', 'DUPLICATE']],
    );
    expect(fieldPairs('Recommendation', { ...planning, runIds: ['run-001'] })).toEqual([
      ['/runIds', 'INVARIANT_VIOLATED'],
    ]);
  });
  it('is a DynamoDB item: its worst case fits MAX_METADATA_ITEM_BYTES with 3 bytes per character', () => {
    // A BMP character outside ASCII takes 3 bytes in UTF-8. IDs are ASCII by pattern.
    const wide = (n: number): string => '\u20ac'.repeat(n);
    const target = {
      kind: 'ROAD_SEGMENT',
      id: 'e'.repeat(MAX_SUMO_ID_LENGTH),
      networkRevisionId: `net-${'a'.repeat(48)}`,
      displayName: wide(MAX_RECOMMENDATION_TARGET_NAME_LENGTH),
      crossStreets: Array.from({ length: MAX_RECOMMENDATION_CROSS_STREETS }, () =>
        wide(MAX_RECOMMENDATION_TARGET_NAME_LENGTH),
      ),
    };
    const item = {
      text: wide(MAX_RECOMMENDATION_TEXT_LENGTH),
      targets: Array.from({ length: MAX_RECOMMENDATION_TARGETS }, () => target),
      truncated: true,
      candidateId: 'c'.repeat(48),
    };
    const record = {
      schemaVersion: '1.0.0',
      recommendationId: `rec-${'a'.repeat(48)}`,
      projectId: `prj-${'a'.repeat(48)}`,
      sourceAgent: 'evaluation',
      sourceRequestId: `req-${'a'.repeat(48)}`,
      scenarioId: `scn-${'a'.repeat(48)}`,
      scenarioVersionId: 'v999999',
      runIds: Array.from(
        { length: MAX_COMPARISON_PARTICIPANTS },
        (_v, i) => `run-${String(i)}${'a'.repeat(46)}`,
      ),
      recommendations: Array.from({ length: MAX_RECOMMENDATIONS_PER_RECORD }, () => item),
      createdAt: '2026-01-02T03:04:05.000Z',
      createdBy: CORRELATION_ID,
    };
    expect(fieldPairs('Recommendation', record)).toEqual([]);
    const bytes = Buffer.byteLength(JSON.stringify(record), 'utf8');
    expect(bytes).toBeLessThanOrEqual(MAX_METADATA_ITEM_BYTES);
  });
});

describe('memory kind (requirement 16)', () => {
  it('accepts DELEGATION_RECOMMENDATION and rejects an unknown kind', () => {
    const entry = fixture('helper-memory-record', 'unversioned', 'delegation-recommendation.json');
    expect(fieldPairs('HelperMemoryRecord', entry)).toEqual([]);
    expect(fieldPairs('HelperMemoryRecord', { ...entry, kind: 'RECOMMENDATION' })).toEqual([
      ['/kind', 'INVALID_ENUM'],
    ]);
  });
  it('a memory record still has no numeric field', () => {
    const entry = fixture('helper-memory-record', 'unversioned', 'delegation-recommendation.json');
    expect(fieldPairs('HelperMemoryRecord', { ...entry, metric: 12 })).toEqual([
      ['/metric', 'UNDECLARED_PROPERTY'],
    ]);
  });
});

describe('properties', () => {
  const roundTrip: [ContractName, fc.Arbitrary<unknown>][] = [
    ['HelperDelegateToPlanningAction', helperDelegateToPlanningActionArbitrary],
    ['HelperDelegateToEvaluationAction', helperDelegateToEvaluationActionArbitrary],
    ['HelperShowDelegationAction', helperShowDelegationActionArbitrary],
    ['HelperDelegation', helperDelegationArbitrary],
    ['RecommendationTarget', recommendationTargetArbitrary],
    ['RecommendationItem', recommendationItemArbitrary],
    ['Recommendation', recommendationArbitrary],
    ['HelperChatResponse', helperChatResponseArbitrary],
    ['HelperAgentChatResponse', helperAgentChatResponseWithDelegationArbitrary],
  ];
  it.each(roundTrip)(
    'D1: every generated %s parses and survives a JSON round trip',
    (name, arbitrary) => {
      fc.assert(
        fc.property(arbitrary, (doc) => {
          const first = parseContract(name, doc);
          expect(first.ok).toBe(true);
          const again = parseContract(name, JSON.parse(JSON.stringify(doc)));
          expect(again.ok).toBe(true);
        }),
        { numRuns: 50 },
      );
    },
  );
  it('D1b: helperAgentChatResponseArbitrary keeps its pre-delegation space and still parses', () => {
    fc.assert(
      fc.property(helperAgentChatResponseArbitrary, (doc) => {
        expect(parseContract('HelperAgentChatResponse', doc).ok).toBe(true);
        const types = doc.uiActions.map((a) => a.type);
        expect(types).not.toContain('delegateToPlanning');
        expect(types).not.toContain('delegateToEvaluation');
        expect(doc).not.toHaveProperty('delegation');
      }),
      { numRuns: 50 },
    );
  });
  it('D2: a second delegation request, or a second showDelegation, is rejected at its index', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.oneof(
            helperDelegateToPlanningActionArbitrary,
            helperDelegateToEvaluationActionArbitrary,
          ),
          {
            minLength: 2,
            maxLength: 3,
          },
        ),
        (actions) => {
          const result = parseContract('HelperAgentChatResponse', {
            ...REPLY_BASE,
            uiActions: actions,
          });
          expect(result.ok).toBe(false);
          if (result.ok) return;
          expect(result.issues.fieldErrors.map((fe) => [fe.path, fe.code])).toEqual(
            actions.slice(1).map((_a, i) => [`/uiActions/${String(i + 1)}`, 'INVARIANT_VIOLATED']),
          );
        },
      ),
      { numRuns: 50 },
    );
    fc.assert(
      fc.property(
        fc.array(helperShowDelegationActionArbitrary, { minLength: 2, maxLength: 3 }),
        (actions) => {
          const result = parseContract('HelperChatResponse', { ...REPLY_BASE, uiActions: actions });
          expect(result.ok).toBe(false);
          if (result.ok) return;
          expect(result.issues.fieldErrors.map((fe) => fe.path)).toEqual(
            actions.slice(1).map((_a, i) => `/uiActions/${String(i + 1)}`),
          );
        },
      ),
      { numRuns: 50 },
    );
  });
  it('D3: cross streets parse exactly on a road segment', () => {
    fc.assert(
      fc.property(
        recommendationTargetArbitrary,
        fc.constantFrom(...RECOMMENDATION_TARGET_KINDS),
        (target, kind) => {
          const doc = { ...target, kind, crossStreets: ['Calle Sexta'] };
          expect(ok('RecommendationTarget', doc)).toBe(kind === 'ROAD_SEGMENT');
        },
      ),
      { numRuns: 50 },
    );
  });
});
