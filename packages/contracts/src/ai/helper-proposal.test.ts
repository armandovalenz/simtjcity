// DC-55: the Helper proposal contracts (ai-planning-agent Requirement 17, task 15). Example
// tests per rule and five properties, numbered P1 to P5 for this contract delta:
//
//   Property P1: every generated Helper proposal document parses and survives a JSON round
//     trip (review action, draft, agent reply, decision, `PlanningProposal` of either origin).
//   Property P2: a public reply parses with at most one `reviewScenarioProposal` and is
//     rejected at /uiActions/{i} of the second one; the agent reply does the same for
//     `proposeScenarioEdit`.
//   Property P3: the public schema rejects `proposeScenarioEdit` and the agent schema rejects
//     `reviewScenarioProposal`, at /uiActions/{i}/type.
//   Property P4: a `reviewScenarioProposal` parses exactly when its three literal flags hold
//     and it has 1 to MAX_HELPER_PROPOSAL_OPERATIONS operations.
//   Property P5 (RF-14b): a `PlanningProposal` is valid exactly when `goal` is present iff
//     `origin` is absent or `PLANNING_REQUEST`, and a `HELPER_CHAT` proposal has exactly one
//     validated candidate. A proposal stored before DC-55 (no `origin`, with `goal`) parses.
//
// Validates: DC-55 (AI Helper scenario edit proposals); ai-planning-agent Requirement 17.5,
// 17.10, 17.11, 17.18, 17.34, 17.55, 17.60.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  CONTRACTS,
  ERROR_CODE_TABLE,
  HELPER_AGENT_UI_ACTION_TYPES,
  HELPER_PROPOSAL_FAILURES,
  HELPER_UI_ACTION_TYPES,
  MAX_HELPER_PROPOSAL_OPERATIONS,
  MAX_OPERATIONS_PER_PATCH_SET,
  PROPOSAL_DECISIONS,
  PROPOSAL_ORIGINS,
  parseContract,
  type ContractName,
} from '../index.js';
import { CONTRACT_FIXTURES_DIR } from '../fixtures-path.js';
import {
  candidateDecisionArbitrary,
  helperAgentChatResponseWithDelegationArbitrary,
  helperChatResponseArbitrary,
  helperComputedChangeArbitrary,
  helperProposeScenarioEditActionArbitrary,
  helperReviewScenarioProposalActionArbitrary,
  planningProposalArbitrary,
  rejectCandidateRequestArbitrary,
} from '../testing/index.js';

const ARBITRARIES: Partial<Record<ContractName, fc.Arbitrary<unknown>>> = {
  HelperComputedChange: helperComputedChangeArbitrary,
  HelperReviewScenarioProposalAction: helperReviewScenarioProposalActionArbitrary,
  HelperProposeScenarioEditAction: helperProposeScenarioEditActionArbitrary,
  HelperChatResponse: helperChatResponseArbitrary,
  HelperAgentChatResponse: helperAgentChatResponseWithDelegationArbitrary,
  RejectCandidateRequest: rejectCandidateRequestArbitrary,
  CandidateDecision: candidateDecisionArbitrary,
  PlanningProposal: planningProposalArbitrary,
};

function fieldPairs(name: ContractName, doc: unknown): [string, string][] {
  const result = parseContract(name, doc);
  if (result.ok) return [];
  return result.issues.fieldErrors.map((fe): [string, string] => [fe.path, fe.code]);
}
function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
type Doc = Record<string, unknown>;

// Fixed documents come from the committed valid fixtures, so no per-test fast-check run count
// or seed is needed (Requirement 7.10).
function fixture(contract: string, version: string, file: string): Doc {
  return JSON.parse(
    readFileSync(join(CONTRACT_FIXTURES_DIR, 'valid', contract, version, file), 'utf8'),
  ) as Doc;
}
const REVIEW = fixture(
  'helper-review-scenario-proposal-action',
  'unversioned',
  'example-review-action.json',
);
const DRAFT = fixture('helper-propose-scenario-edit-action', 'unversioned', 'example-draft.json');
const ENVELOPE = {
  sessionId: 'session-0123456789abcdef',
  reply: 'I prepared a proposal.',
  citations: [],
  disclosure: 'AI',
  correlationId: '11111111-2222-3333-4444-555555555555',
};
const HELPER_PROPOSAL = (): Doc =>
  fixture('planning-proposal', '1.1.0', 'helper-chat-proposal-without-goal.json');
// A proposal with no `origin` is a planning-request proposal and carries a goal.
const PLANNING_PROPOSAL = (): Doc => ({
  ...fixture('planning-proposal', '1.0.0', 'example-planning-proposal.json'),
  schemaVersion: '1.1.0',
});
describe('constants and registration (DC-55)', () => {
  it('lists the public and the agent-internal action types', () => {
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
  it('has the proposal failure keys, origins, decisions and bound', () => {
    expect(HELPER_PROPOSAL_FAILURES).toEqual([
      'PROPOSAL_NOT_ALLOWED',
      'PROPOSAL_STALE',
      'PROPOSAL_INVALID',
      'PROPOSAL_UNAVAILABLE',
      'PROPOSAL_RATE_LIMITED',
    ]);
    expect(PROPOSAL_ORIGINS).toEqual(['PLANNING_REQUEST', 'HELPER_CHAT']);
    expect(PROPOSAL_DECISIONS).toEqual(['ACCEPTED', 'REJECTED']);
    expect(MAX_HELPER_PROPOSAL_OPERATIONS).toBe(20);
    expect(MAX_HELPER_PROPOSAL_OPERATIONS).toBeLessThanOrEqual(MAX_OPERATIONS_PER_PATCH_SET);
  });
  it('registers PROPOSAL_DECIDED as a non-retryable 409 (17.34, 17.37)', () => {
    expect(ERROR_CODE_TABLE.PROPOSAL_DECIDED).toEqual({ http: 409, retryable: false });
  });
  it('registers the new contracts; only PlanningProposal is a versioned document', () => {
    expect(CONTRACTS.HelperAgentChatResponse.kind).toBe('view');
    expect(CONTRACTS.HelperReviewScenarioProposalAction.kind).toBe('embedded');
    expect(CONTRACTS.HelperProposeScenarioEditAction.kind).toBe('embedded');
    expect(CONTRACTS.HelperComputedChange.kind).toBe('embedded');
    expect(CONTRACTS.RejectCandidateRequest.kind).toBe('request');
    expect(CONTRACTS.CandidateDecision.kind).toBe('view');
    expect(CONTRACTS.PlanningProposal.currentVersion).toBe('1.2.0');
  });
});

describe('Helper proposal actions (17.5, 17.11, 17.18)', () => {
  it('a review action carries the literal flags and no metric', () => {
    expect(fieldPairs('HelperReviewScenarioProposalAction', REVIEW)).toEqual([]);
    expect(REVIEW['requiresUserApproval']).toBe(true);
    expect(REVIEW['validated']).toBe(true);
    expect(REVIEW['simulated']).toBe(false);
  });
  it.each([
    ['requiresUserApproval', false],
    ['validated', false],
    ['simulated', true],
  ])('rejects %s = %s', (flag, value) => {
    expect(fieldPairs('HelperReviewScenarioProposalAction', { ...REVIEW, [flag]: value })).toEqual([
      [`/${flag}`, 'INVALID_ENUM'],
    ]);
  });
  it('rejects a metric field on a review action', () => {
    expect(
      fieldPairs('HelperReviewScenarioProposalAction', { ...REVIEW, meanTravelTimeSeconds: 1 }),
    ).toEqual([['/meanTravelTimeSeconds', 'UNDECLARED_PROPERTY']]);
  });
  it('a draft carries no proposal, scenario or network-revision ID', () => {
    for (const key of ['proposalId', 'candidateId', 'scenarioId', 'networkRevisionId']) {
      expect(fieldPairs('HelperProposeScenarioEditAction', { ...DRAFT, [key]: 'x' })).toEqual([
        [`/${key}`, 'UNDECLARED_PROPERTY'],
      ]);
    }
  });
  it('the reject body is empty and strict (17.35, 17.36)', () => {
    expect(fieldPairs('RejectCandidateRequest', {})).toEqual([]);
    expect(fieldPairs('RejectCandidateRequest', { reason: 'x' })).toEqual([
      ['/reason', 'UNDECLARED_PROPERTY'],
    ]);
  });
});

describe('sourceRequestId (spin-agent-delegation 4a.4)', () => {
  it('a proposal and a planning request accept a req- source request id, and need none', () => {
    expect(fieldPairs('PlanningProposal', PLANNING_PROPOSAL())).toEqual([]);
    expect(
      fieldPairs('PlanningProposal', { ...PLANNING_PROPOSAL(), sourceRequestId: 'req-001' }),
    ).toEqual([]);
    const request = {
      scenarioId: 'scn-001',
      areaId: 'area-001',
      sourceScenarioVersionId: 'v000001',
      goal: 'reduce_travel_time',
      locale: 'es-MX',
    };
    expect(fieldPairs('CreatePlanningRequest', request)).toEqual([]);
    expect(fieldPairs('CreatePlanningRequest', { ...request, sourceRequestId: 'req-001' })).toEqual(
      [],
    );
  });
  it('rejects a source request id that is not a request id', () => {
    expect(
      fieldPairs('PlanningProposal', { ...PLANNING_PROPOSAL(), sourceRequestId: 'rec-001' }),
    ).toEqual([['/sourceRequestId', 'INVALID_FORMAT']]);
  });
});

describe('PlanningProposal origin (17.10, 17.55)', () => {
  it('a proposal stored before DC-55 (1.0.0, no origin, with goal) still parses', () => {
    const stored = { ...PLANNING_PROPOSAL(), schemaVersion: '1.0.0', goal: 'reduce_travel_time' };
    expect(fieldPairs('PlanningProposal', stored)).toEqual([]);
  });
  it('an absent origin is a planning-request proposal and needs a goal', () => {
    const noGoal = PLANNING_PROPOSAL();
    delete noGoal['goal'];
    expect(fieldPairs('PlanningProposal', noGoal)).toEqual([['/goal', 'INVARIANT_VIOLATED']]);
  });
  it('a Helper proposal has no goal and exactly one validated candidate', () => {
    const base = HELPER_PROPOSAL();
    expect(fieldPairs('PlanningProposal', base)).toEqual([]);
    expect(fieldPairs('PlanningProposal', { ...base, goal: 'reduce_stops' })).toEqual([
      ['/goal', 'INVARIANT_VIOLATED'],
    ]);
    const candidates = base['candidates'] as Doc[];
    const unvalidated = { ...base, candidates: [{ ...candidates[0], validated: false }] };
    expect(fieldPairs('PlanningProposal', unvalidated)).toEqual([
      ['/candidates', 'INVARIANT_VIOLATED'],
    ]);
    const two = {
      ...base,
      candidates: [candidates[0], { ...candidates[0], candidateId: 'second', operations: [] }],
    };
    expect(fieldPairs('PlanningProposal', two)).toEqual([['/candidates', 'INVARIANT_VIOLATED']]);
  });
});

describe('properties (DC-55)', () => {
  it('Property P1: every generated proposal document parses and round-trips', () => {
    // Validates: DC-55, 17.5, 17.10, 17.11
    for (const [name, arbitrary] of Object.entries(ARBITRARIES) as [
      ContractName,
      fc.Arbitrary<unknown>,
    ][]) {
      fc.assert(
        fc.property(arbitrary, (doc) => {
          expect(fieldPairs(name, doc)).toEqual([]);
          expect(fieldPairs(name, clone(doc))).toEqual([]);
        }),
      );
    }
  });
  it('Property P2: at most one proposal action per reply', () => {
    // Validates: DC-55, 17.5, 17.11
    fc.assert(
      fc.property(
        helperChatResponseArbitrary,
        helperReviewScenarioProposalActionArbitrary,
        (response, extra) => {
          const base = clone(response) as Doc;
          const actions = (base['uiActions'] as Doc[]).filter(
            (a) => a['type'] !== 'reviewScenarioProposal',
          );
          const one = { ...base, uiActions: [...actions, extra] };
          expect(fieldPairs('HelperChatResponse', one)).toEqual([]);
          const two = { ...base, uiActions: [...actions, extra, clone(extra)] };
          const pairs = fieldPairs('HelperChatResponse', two);
          const tooMany = actions.length + 2 > 5;
          if (!tooMany) {
            expect(pairs).toEqual([
              [`/uiActions/${String(actions.length + 1)}`, 'INVARIANT_VIOLATED'],
            ]);
          }
        },
      ),
    );
    fc.assert(
      fc.property(
        helperAgentChatResponseWithDelegationArbitrary,
        helperProposeScenarioEditActionArbitrary,
        (response, extra) => {
          const base = clone(response) as Doc;
          const actions = (base['uiActions'] as Doc[]).filter(
            (a) => a['type'] !== 'proposeScenarioEdit',
          );
          const two = { ...base, uiActions: [...actions, extra, clone(extra)] };
          if (actions.length + 2 <= 5) {
            expect(fieldPairs('HelperAgentChatResponse', two)).toEqual([
              [`/uiActions/${String(actions.length + 1)}`, 'INVARIANT_VIOLATED'],
            ]);
          }
        },
      ),
    );
  });
  it('Property P3: neither schema accepts the other side action', () => {
    // Validates: DC-55, 17.11, 17.55
    fc.assert(
      fc.property(
        helperReviewScenarioProposalActionArbitrary,
        helperProposeScenarioEditActionArbitrary,
        (review, draft) => {
          expect(
            fieldPairs('HelperChatResponse', { ...ENVELOPE, uiActions: [draft] }).map(([p]) => p),
          ).toContain('/uiActions/0/type');
          expect(
            fieldPairs('HelperAgentChatResponse', { ...ENVELOPE, uiActions: [review] }).map(
              ([p]) => p,
            ),
          ).toContain('/uiActions/0/type');
        },
      ),
    );
  });
  it('Property P4: flags are literal and operations are 1 to the bound', () => {
    // Validates: DC-55, 17.4, 17.18
    fc.assert(
      fc.property(
        helperReviewScenarioProposalActionArbitrary,
        fc.integer({ min: 0, max: MAX_HELPER_PROPOSAL_OPERATIONS + 3 }),
        fc.constantFrom('requiresUserApproval', 'validated', 'simulated'),
        (review, count, flag) => {
          const base = clone(review) as Doc;
          const template = (base['operations'] as Doc[])[0] as Doc;
          const operations = Array.from({ length: count }, (_v, i) => ({
            ...template,
            opId: `op-${String(i)}`,
          }));
          const pairs = fieldPairs('HelperReviewScenarioProposalAction', { ...base, operations });
          const inBounds = count >= 1 && count <= MAX_HELPER_PROPOSAL_OPERATIONS;
          if (inBounds) expect(pairs).toEqual([]);
          else expect(pairs.map(([p]) => p)).toEqual(['/operations']);
          const flipped = { ...base, [flag]: !(base[flag] as boolean) };
          expect(fieldPairs('HelperReviewScenarioProposalAction', flipped).map(([p]) => p)).toEqual(
            [`/${flag}`],
          );
        },
      ),
    );
  });
  it('Property P5 (RF-14b): goal follows origin and a Helper proposal is one validated candidate', () => {
    // Validates: DC-55, 17.10, 17.55
    fc.assert(
      fc.property(
        planningProposalArbitrary,
        fc.constantFrom(...PROPOSAL_ORIGINS, undefined),
        fc.boolean(),
        (proposal, origin, withGoal) => {
          const doc = clone(proposal) as Doc;
          const first = (doc['candidates'] as Doc[])[0] as Doc;
          doc['candidates'] = [{ ...first, validated: true }];
          delete doc['origin'];
          delete doc['goal'];
          if (origin !== undefined) doc['origin'] = origin;
          if (withGoal) doc['goal'] = 'reduce_travel_time';
          const expectedValid = (origin === 'HELPER_CHAT') !== withGoal;
          const pairs = fieldPairs('PlanningProposal', doc);
          if (expectedValid) expect(pairs).toEqual([]);
          else expect(pairs).toEqual([['/goal', 'INVARIANT_VIOLATED']]);
        },
      ),
    );
  });
});
