// Property 36: Proposal_Card state follows the port outcomes and permissions.
// Validates: Requirements 17.19, 17.27, 17.28, 17.39, 17.40, 17.41, 17.43, 17.44, 17.45
// Model-based, against the pure state function and the control derivation, never the DOM.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { HelperProposalOutcome } from './helper-bridge';
import {
  PROPOSAL_CARD_STATES,
  proposalCardState,
  proposalControls,
  type ProposalAttempt,
  type ProposalCardAvailability,
  type ProposalIntent,
} from './use-helper-chat';

const FLAGS = { requiresUserApproval: true, validated: true, simulated: false } as const;

const availabilityArb = fc.constantFrom<ProposalCardAvailability>(
  'READY',
  'STALE',
  'NOT_ALLOWED',
  'NO_EDITOR',
);
const intentArb = fc.constantFrom<ProposalIntent>('ACCEPT', 'REJECT');
const outcomeArb: fc.Arbitrary<HelperProposalOutcome> = fc.oneof(
  fc.constant<HelperProposalOutcome>({
    kind: 'ACCEPTED',
    scenarioVersionId: 'v000002',
    href: '/editor?version=v000002',
  }),
  fc.constant<HelperProposalOutcome>({ kind: 'REJECTED' }),
  fc.constant<HelperProposalOutcome>({ kind: 'CANCELLED' }),
  fc.constant<HelperProposalOutcome>({ kind: 'STALE' }),
  fc.boolean().map((retryable): HelperProposalOutcome => ({
    kind: 'FAILED',
    code: retryable ? 'SERVICE_UNAVAILABLE' : 'NETWORK_REVISION_MISMATCH',
    retryable,
    messageKey: 'helper.proposal.failedGeneric',
  })),
);
const attemptArb: fc.Arbitrary<ProposalAttempt> = fc.record({
  intent: intentArb,
  outcome: outcomeArb,
});
const historyArb = fc.array(attemptArb, { maxLength: 6 });
const pendingArb = fc.option(intentArb, { nil: null });

/** The reference model: written from the requirements, independent of the implementation. */
function model(
  availability: ProposalCardAvailability,
  pending: ProposalIntent | null,
  history: readonly ProposalAttempt[],
): string {
  const terminal = history.find(
    (a) =>
      a.outcome.kind === 'ACCEPTED' ||
      a.outcome.kind === 'REJECTED' ||
      (a.outcome.kind === 'FAILED' && !a.outcome.retryable),
  );
  if (terminal !== undefined) {
    return terminal.outcome.kind === 'FAILED' ? 'FAILED' : terminal.outcome.kind;
  }
  if (pending === 'ACCEPT') return 'ACCEPTING';
  if (pending === 'REJECT') return 'REJECTING';
  if (availability === 'NO_EDITOR') return 'NO_EDITOR';
  if (availability === 'NOT_ALLOWED') return 'NOT_ALLOWED';
  const decisive = history.filter((a) => a.outcome.kind !== 'CANCELLED').at(-1);
  if (availability === 'STALE' || decisive?.outcome.kind === 'STALE') return 'STALE';
  if (decisive?.outcome.kind === 'FAILED') return 'FAILED';
  return 'PROPOSED';
}

const run = { numRuns: 100 };

describe('Property 36: Proposal_Card state follows the port outcomes and permissions', () => {
  it('Property 36 matches the reference model and is a known state (Validates: Requirements 17.19, 17.27, 17.39, 17.40, 17.41, 17.43, 17.45)', () => {
    fc.assert(
      fc.property(availabilityArb, pendingArb, historyArb, (availability, pending, history) => {
        const state = proposalCardState(FLAGS, availability, pending, history);
        expect(PROPOSAL_CARD_STATES).toContain(state);
        expect(state).toBe(model(availability, pending, history));
      }),
      run,
    );
  });

  it('Property 36 never enables Accept outside PROPOSED, nor any control without permission or editor (Validates: Requirements 17.27, 17.28, 17.44, 17.45)', () => {
    fc.assert(
      fc.property(availabilityArb, pendingArb, historyArb, (availability, pending, history) => {
        const state = proposalCardState(FLAGS, availability, pending, history);
        const controls = proposalControls(state, history);
        if (controls.accept) expect(state).toBe('PROPOSED');
        const terminalBefore = ['ACCEPTED', 'REJECTED'].includes(model('READY', null, history));
        if (
          !terminalBefore &&
          pending === null &&
          history.every((a) => a.outcome.kind !== 'FAILED')
        ) {
          if (availability === 'NOT_ALLOWED' || availability === 'NO_EDITOR') {
            expect(controls).toMatchObject({
              preview: false,
              accept: false,
              reject: false,
              retry: false,
            });
          }
        }
        if (availability === 'NOT_ALLOWED' || availability === 'NO_EDITOR') {
          // Only a terminal outcome or a request in flight can outrank the missing permission.
          if (!['ACCEPTED', 'REJECTED', 'FAILED', 'ACCEPTING', 'REJECTING'].includes(state)) {
            expect(controls.accept || controls.reject || controls.retry).toBe(false);
          }
        }
      }),
      run,
    );
  });

  it('Property 36 shows STALE when the head differs, keeps Reject, and ends terminal states with no controls (Validates: Requirements 17.19, 17.39, 17.40)', () => {
    fc.assert(
      fc.property(historyArb, (history) => {
        const state = proposalCardState(FLAGS, 'STALE', null, history);
        const terminal = model('STALE', null, history);
        if (['ACCEPTED', 'REJECTED', 'FAILED'].includes(terminal)) {
          expect(state).toBe(terminal);
        } else {
          expect(state).toBe('STALE');
          const controls = proposalControls(state, history);
          expect(controls.accept).toBe(false);
          expect(controls.reject).toBe(true);
        }
        for (const s of ['ACCEPTED', 'REJECTED'] as const) {
          expect(proposalControls(s, history)).toEqual({
            preview: false,
            accept: false,
            reject: false,
            retry: false,
            visible: false,
          });
        }
      }),
      run,
    );
  });

  it('Property 36 is deterministic and offers a retry only after a retryable failure (Validates: Requirements 17.43, 17.41)', () => {
    fc.assert(
      fc.property(availabilityArb, pendingArb, historyArb, (availability, pending, history) => {
        const a = proposalCardState(FLAGS, availability, pending, history);
        const b = proposalCardState(FLAGS, availability, pending, [...history]);
        expect(a).toBe(b);
        const controls = proposalControls(a, history);
        if (controls.retry) {
          expect(a).toBe('FAILED');
          const last = history.filter((x) => x.outcome.kind !== 'CANCELLED').at(-1);
          expect(last?.outcome).toMatchObject({ kind: 'FAILED', retryable: true });
        }
      }),
      run,
    );
  });

  it('Property 36 treats a card whose literal flags are not all set as not actionable (Validates: Requirements 17.18, 17.45)', () => {
    const bad = fc.constantFrom(
      { requiresUserApproval: false, validated: true, simulated: false },
      { requiresUserApproval: true, validated: false, simulated: false },
      { requiresUserApproval: true, validated: true, simulated: true },
    );
    fc.assert(
      fc.property(bad, availabilityArb, (flags, availability) => {
        const state = proposalCardState(flags, availability, null, []);
        expect(state).toBe('NOT_ALLOWED');
        expect(proposalControls(state, []).accept).toBe(false);
      }),
      run,
    );
  });
});
