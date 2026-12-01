// The pure model of the Delegation card: state precedence, places, recommendations and the review
// action of a planning candidate. Properties are over the pure functions, not the DOM.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  DELEGATION_CARD_STATES,
  candidateReviewAction,
  canStopWaiting,
  delegationCardState,
  delegationRefOf,
  isPolling,
  isTerminalStatus,
  placeChips,
  recommendationsFromStored,
  recommendationsOf,
} from './delegation-model';
import {
  INTERSECTION,
  NET,
  SEGMENT,
  UNNAMED,
  candidate,
  evaluationView,
  planningView,
  proposal,
  report,
} from './delegation-testing';

const STATUSES = ['QUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED', 'INSUFFICIENT_DATA'] as const;

describe('delegationCardState', () => {
  it('follows the status while nothing else applies', () => {
    for (const status of STATUSES) {
      expect(delegationCardState({ status, stopped: false, readFailed: false })).toBe(status);
    }
    expect(delegationCardState({ status: null, stopped: false, readFailed: false })).toBe(
      'LOADING',
    );
  });

  it('a terminal status wins over a local stop and a read failure', () => {
    for (const status of ['SUCCEEDED', 'FAILED', 'INSUFFICIENT_DATA'] as const) {
      expect(delegationCardState({ status, stopped: true, readFailed: true })).toBe(status);
    }
  });

  it('a stop wins over a read failure, and both beat a running status', () => {
    expect(delegationCardState({ status: 'RUNNING', stopped: true, readFailed: true })).toBe(
      'STOPPED',
    );
    expect(delegationCardState({ status: 'RUNNING', stopped: false, readFailed: true })).toBe(
      'READ_FAILED',
    );
  });

  // Property: polling and "Stop waiting" are offered exactly in the non-terminal live states.
  it('Property: the card polls exactly while the request is unfinished and not stopped', () => {
    fc.assert(
      fc.property(
        fc.constantFrom<(typeof STATUSES)[number] | null>(null, ...STATUSES),
        fc.boolean(),
        fc.boolean(),
        (status, stopped, readFailed) => {
          const state = delegationCardState({ status, stopped, readFailed });
          expect(DELEGATION_CARD_STATES).toContain(state);
          const live = (status === null || !isTerminalStatus(status)) && !stopped && !readFailed;
          expect(isPolling(state)).toBe(live);
          expect(canStopWaiting(state)).toBe(live);
        },
      ),
    );
  });
});

describe('placeChips', () => {
  it('keeps the network name, cross streets and ID, and never invents a name', () => {
    const chips = placeChips([SEGMENT, INTERSECTION, UNNAMED]);
    expect(chips.map((c) => [c.name, c.id])).toEqual([
      ['Av. Revolución', 'e12'],
      ['Av. Revolución y Calle Sexta', 'j7'],
      [null, 'e99'],
    ]);
    expect(chips[0]?.crossStreets).toEqual(['Calle Sexta', 'Calle Octava']);
  });

  it('treats a blank name as unnamed and drops a repeated place', () => {
    const chips = placeChips([{ ...UNNAMED, displayName: '  ' }, UNNAMED, SEGMENT]);
    expect(chips.map((c) => c.id)).toEqual(['e99', 'e12']);
    expect(chips[0]?.name).toBeNull();
  });

  it('is empty without targets', () => {
    expect(placeChips(undefined)).toEqual([]);
    expect(placeChips([])).toEqual([]);
  });
});

describe('recommendationsOf', () => {
  it('reads the evaluation recommendation with its targets', () => {
    const items = recommendationsOf(evaluationView('SUCCEEDED', { report: report() }));
    expect(items).toHaveLength(1);
    expect(items[0]?.text).toMatch(/^Next step to test/);
    expect(items[0]?.targets).toEqual([INTERSECTION]);
  });

  it('has no recommendations for a report without one, and for any unfinished or failed view', () => {
    expect(
      recommendationsOf(
        evaluationView('SUCCEEDED', { report: report({ recommendation: undefined }) }),
      ),
    ).toEqual([]);
    expect(recommendationsOf(evaluationView('RUNNING'))).toEqual([]);
    expect(recommendationsOf(planningView('FAILED'))).toEqual([]);
    expect(recommendationsOf(null)).toEqual([]);
  });

  it('reads one recommendation per planning candidate, whole-scenario ones with no targets', () => {
    const items = recommendationsOf(
      planningView('SUCCEEDED', {
        proposal: proposal([candidate('cand-1'), candidate('cand-2', { targets: undefined })]),
      }),
    );
    expect(items.map((i) => [i.candidateId, i.targets.length])).toEqual([
      ['cand-1', 1],
      ['cand-2', 0],
    ]);
  });
});

describe('candidateReviewAction', () => {
  const view = (c: ReturnType<typeof candidate>) =>
    planningView('SUCCEEDED', { proposal: proposal([c]) });

  it('builds the literal review action for a validated candidate', () => {
    const c = candidate('cand-1');
    const action = candidateReviewAction(view(c), c);
    expect(action).toMatchObject({
      type: 'reviewScenarioProposal',
      proposalId: 'prop-delegation-test',
      candidateId: 'cand-1',
      scenarioId: 'scn-delegation-test',
      sourceScenarioVersionId: 'v000001',
      networkRevisionId: NET,
      requiresUserApproval: true,
      validated: true,
      simulated: false,
    });
  });

  it('never builds an action for an unvalidated candidate or one without operations', () => {
    const unchecked = candidate('cand-1', { validated: false });
    expect(candidateReviewAction(view(unchecked), unchecked)).toBeNull();
    const empty = candidate('cand-2', { operations: [] });
    expect(candidateReviewAction(view(empty), empty)).toBeNull();
  });
});

describe('delegationRefOf', () => {
  it('prefers the delegation object and falls back to the showDelegation action', () => {
    const action = { type: 'showDelegation', target: 'evaluation', requestId: 'req-2' } as const;
    expect(delegationRefOf({ uiActions: [action] })).toEqual({
      target: 'evaluation',
      requestId: 'req-2',
    });
    expect(
      delegationRefOf({
        uiActions: [action],
        delegation: {
          target: 'planning',
          requestId: 'req-1',
          scenarioId: 'scn-1',
          scenarioVersionId: 'v000001',
          goal: 'reduce_travel_time',
        },
      }),
    ).toEqual({ target: 'planning', requestId: 'req-1' });
    expect(delegationRefOf({ uiActions: [] })).toBeUndefined();
  });
});

describe('recommendationsFromStored', () => {
  it('maps stored items, keeps the truncated flag and drops empty text', () => {
    const views = recommendationsFromStored([
      { text: 'Try a longer green phase.', targets: [INTERSECTION], truncated: true },
      { text: '   ' },
      { text: 'Check the detour.', candidateId: 'cand-1' },
    ]);
    expect(views.map((v) => v.text)).toEqual(['Try a longer green phase.', 'Check the detour.']);
    expect(views[0]).toMatchObject({ truncated: true, targets: [INTERSECTION] });
    expect(views[1]).toMatchObject({ key: 'cand-1', candidateId: 'cand-1', targets: [] });
    expect(views[1]?.truncated).toBeUndefined();
  });

  it('has nothing to show when nothing is stored', () => {
    expect(recommendationsFromStored(undefined)).toEqual([]);
    expect(recommendationsFromStored([])).toEqual([]);
  });
});
