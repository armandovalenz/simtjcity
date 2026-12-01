// Pure model of the Delegation card (spin-agent-delegation, requirements 5, 7, 9, 15 and 23 to 26).
// The card polls a planning or evaluation request and shows its inputs, status and recommendations.
// Everything that can be decided without React lives here, so it is tested without a DOM.
import {
  MAX_HELPER_PROPOSAL_OPERATIONS,
  type ContractOf,
  type HelperDelegationTarget,
  type RecommendationItem,
  type RecommendationTarget,
} from '@simtj/contracts';
import type { HelperReviewAction } from './helper-bridge';
import type { HelperChatResponse, HelperUiAction } from './helper-endpoints';

export type HelperDelegation = NonNullable<HelperChatResponse['delegation']>;
export type DelegationShowAction = Extract<HelperUiAction, { type: 'showDelegation' }>;
export type PlanningRequestView = ContractOf<'PlanningRequestView'>;
export type EvaluationRequestView = ContractOf<'EvaluationRequestView'>;
export type DelegationView = PlanningRequestView | EvaluationRequestView;
export type PlanningCandidate = NonNullable<PlanningRequestView['proposal']>['candidates'][number];

/** How often the card reads the request, and how many failed reads in a row it tolerates. */
export const DELEGATION_POLL_INTERVAL_MS = 3000;
export const DELEGATION_MAX_READ_FAILURES = 3;

/** The request status as the API reports it. Planning has no `INSUFFICIENT_DATA`. */
export type DelegationRequestStatus = DelegationView['status'];

export const isTerminalStatus = (status: DelegationRequestStatus): boolean =>
  status === 'SUCCEEDED' || status === 'FAILED' || status === 'INSUFFICIENT_DATA';

/** The states of a Delegation card. UI-only: not part of the contracts. */
export const DELEGATION_CARD_STATES = [
  'LOADING',
  'QUEUED',
  'RUNNING',
  'SUCCEEDED',
  'FAILED',
  'INSUFFICIENT_DATA',
  'STOPPED',
  'READ_FAILED',
] as const;
export type DelegationCardState = (typeof DELEGATION_CARD_STATES)[number];

/**
 * The state of a card. Pure and total. A terminal status from the server wins over a local stop,
 * because the answer is already there. `STOPPED` means the user stopped waiting, nothing more:
 * the request itself keeps running (there is no cancel route). `READ_FAILED` is a run of failed
 * reads, not a failed request.
 */
export function delegationCardState(args: {
  readonly status: DelegationRequestStatus | null;
  readonly stopped: boolean;
  readonly readFailed: boolean;
}): DelegationCardState {
  const { status, stopped, readFailed } = args;
  if (status !== null && isTerminalStatus(status)) return status;
  if (stopped) return 'STOPPED';
  if (readFailed) return 'READ_FAILED';
  return status ?? 'LOADING';
}

/** The card polls in these states and only these. */
export const isPolling = (state: DelegationCardState): boolean =>
  state === 'LOADING' || state === 'QUEUED' || state === 'RUNNING';

/** Whether "Stop waiting" is offered. */
export const canStopWaiting = isPolling;

// ---- Places (requirements 23 and 26) ---------------------------------------------------------

export interface PlaceChip {
  /** Unique within one recommendation: kind, revision and id. */
  readonly key: string;
  readonly kind: RecommendationTarget['kind'];
  readonly id: string;
  readonly networkRevisionId: string;
  /** The name from the network data, or `null` when the data has none. Never invented. */
  readonly name: string | null;
  readonly crossStreets: readonly string[];
}

/** One chip per target, in order. The name is copied from the target and never composed. */
export function placeChips(targets: readonly RecommendationTarget[] | undefined): PlaceChip[] {
  const seen = new Set<string>();
  const chips: PlaceChip[] = [];
  for (const target of targets ?? []) {
    const key = `${target.kind}:${target.networkRevisionId}:${target.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const name = target.displayName?.trim() ?? '';
    chips.push({
      key,
      kind: target.kind,
      id: target.id,
      networkRevisionId: target.networkRevisionId,
      name: name === '' ? null : name,
      crossStreets: target.crossStreets ?? [],
    });
  }
  return chips;
}

// ---- Recommendations (requirement 15) ---------------------------------------------------------

/**
 * One recommendation as the card shows it. `candidateId` is set for a planning candidate.
 * `targets` is empty for a recommendation about the whole scenario, which the card says.
 */
export interface RecommendationView {
  readonly key: string;
  readonly text: string;
  readonly targets: readonly RecommendationTarget[];
  readonly candidateId?: string;
  /** True when the stored text was cut; the full text stays in the source request. */
  readonly truncated?: boolean;
}

/**
 * The views of stored recommendation items (the record, or the `recommendations` of the card
 * payload). Empty text is dropped, so a stored entry never draws an empty row.
 */
export function recommendationsFromStored(
  items: readonly RecommendationItem[] | undefined,
): RecommendationView[] {
  return (items ?? [])
    .filter((item) => item.text.trim() !== '')
    .map((item, i) => ({
      key: item.candidateId ?? `rec-${String(i)}`,
      text: item.text,
      targets: item.targets ?? [],
      ...(item.candidateId === undefined ? {} : { candidateId: item.candidateId }),
      ...(item.truncated === true ? { truncated: true } : {}),
    }));
}

/** A planning view names a scenario version; an evaluation view names a comparison. */
export const isPlanningView = (view: DelegationView): view is PlanningRequestView =>
  'sourceScenarioVersionId' in view;

/**
 * The recommendations a result carries. Evaluation: the report's `recommendation` with its
 * `recommendationTargets`. Planning: each candidate's `rationale` with its `targets`. A result
 * with none returns an empty list, and the card then draws no recommendations section and no
 * placeholder (requirement 15).
 */
export function recommendationsOf(view: DelegationView | null): RecommendationView[] {
  if (view === null) return [];
  if (!isPlanningView(view)) {
    const evaluation = view;
    const text = evaluation.report?.recommendation?.trim() ?? '';
    return text === ''
      ? []
      : [
          {
            key: 'rec-0',
            text,
            targets: evaluation.report?.recommendationTargets ?? [],
          },
        ];
  }
  return (view.proposal?.candidates ?? [])
    .filter((c) => c.rationale.trim() !== '')
    .map((c) => ({
      key: c.candidateId,
      text: c.rationale,
      targets: c.targets ?? [],
      candidateId: c.candidateId,
    }));
}

/**
 * The review action for a candidate, so the existing Proposal_Card (accept, reject, preview) can
 * handle it. Only a candidate that passed the mechanical check and has 1 to
 * MAX_HELPER_PROPOSAL_OPERATIONS operations qualifies: the action carries `validated: true` as a
 * literal and the card never infers it. Anything else stays text, with a "not checked" note.
 */
export function candidateReviewAction(
  view: PlanningRequestView,
  candidate: PlanningCandidate,
): HelperReviewAction | null {
  const proposal = view.proposal;
  if (proposal === undefined || !candidate.validated) return null;
  const count = candidate.operations.length;
  if (count < 1 || count > MAX_HELPER_PROPOSAL_OPERATIONS) return null;
  return {
    type: 'reviewScenarioProposal',
    proposalId: proposal.proposalId,
    candidateId: candidate.candidateId,
    scenarioId: view.scenarioId,
    sourceScenarioVersionId: proposal.sourceScenarioVersionId,
    networkRevisionId: proposal.baseNetworkRevisionId,
    operations: candidate.operations,
    rationale: candidate.rationale,
    assumptions: candidate.assumptions,
    ...(candidate.risks === undefined ? {} : { risks: candidate.risks }),
    requiresUserApproval: true,
    validated: true,
    simulated: false,
  };
}

/** The `showDelegation` action of a reply, or `undefined`. The contract allows at most one. */
export function showDelegationOf(
  uiActions: readonly HelperUiAction[] | undefined,
): DelegationShowAction | undefined {
  for (const action of uiActions ?? []) {
    if (action.type === 'showDelegation') return action;
  }
  return undefined;
}

/** The target and request a reply's card is about. The `delegation` object wins over the action. */
export function delegationRefOf(args: {
  readonly delegation?: HelperDelegation | undefined;
  readonly uiActions?: readonly HelperUiAction[] | undefined;
}): { readonly target: HelperDelegationTarget; readonly requestId: string } | undefined {
  if (args.delegation !== undefined) {
    return { target: args.delegation.target, requestId: args.delegation.requestId };
  }
  const action = showDelegationOf(args.uiActions);
  return action === undefined ? undefined : { target: action.target, requestId: action.requestId };
}
