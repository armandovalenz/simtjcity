// Pure parts of the editor's Helper_Proposal_Port (Requirement 17.25 to 17.43): Idempotency-Key
// derivation, availability, the href of an accepted version, and the error to outcome table.
import type { ErrorCode } from '@simtj/contracts';
import type {
  HelperProposalAvailability,
  HelperProposalOutcome,
  HelperReviewAction,
  MessageKey,
} from '../../../shared';
import type { EditorState } from '../session/editor-state';
import { sha256Hex } from './sha256';

export type HelperDecision = 'accept' | 'reject';

type ProposalIds = Pick<HelperReviewAction, 'proposalId' | 'candidateId'>;

/**
 * `helper-accept-<sha256(proposalId|candidateId|expectedHeadVersionId)[:40]>` and
 * `helper-reject-<sha256(proposalId|candidateId)[:40]>`. Both are 16 to 128 characters. The key
 * depends only on the inputs, so a retry of the same action reuses it and a lost 201 replays to
 * the same version. A reload that moves the head gives accept a new key.
 */
export function helperIdempotencyKey(
  action: HelperDecision,
  ids: ProposalIds,
  expectedHeadVersionId?: string,
): string {
  const parts =
    action === 'accept'
      ? [ids.proposalId, ids.candidateId, expectedHeadVersionId ?? '']
      : [ids.proposalId, ids.candidateId];
  return `helper-${action}-${sha256Hex(parts.join('|')).slice(0, 40)}`;
}

/** What the editor says about a card: permission first, then whether the card still fits the head. */
export function helperAvailability(
  state: EditorState,
  canApprove: boolean,
  card: Pick<HelperReviewAction, 'scenarioId' | 'sourceScenarioVersionId' | 'networkRevisionId'>,
): HelperProposalAvailability {
  if (!canApprove) return 'NOT_ALLOWED';
  const { version, area } = state;
  if (
    state.mode !== 'version' ||
    state.load.kind !== 'ready' ||
    version === null ||
    area === null ||
    version.scenario.scenarioId !== card.scenarioId ||
    version.headAtLoad !== card.sourceScenarioVersionId ||
    area.context.networkRevisionId !== card.networkRevisionId
  ) {
    return 'STALE';
  }
  return 'READY';
}

/** In-app path that opens `versionId` in the editor, in the shape `routeSearch` writes. */
export function editorVersionHref(
  projectId: string,
  scenarioId: string,
  versionId: string,
  areaId?: string,
): string {
  const params = new URLSearchParams({ scenarioId, versionId });
  if (areaId !== undefined) params.set('areaId', areaId);
  return `/projects/${encodeURIComponent(projectId)}/editor?${params.toString()}`;
}

export const FAILED_GENERIC: MessageKey = 'helper.proposal.failedGeneric';

/** Shell catalog keys for the codes the two endpoints return. Others use the generic text. */
export const MESSAGE_KEYS: Partial<Record<ErrorCode, MessageKey>> = {
  VALIDATION_ERROR: 'errors.VALIDATION_ERROR',
  UNKNOWN_REFERENCE: 'errors.UNKNOWN_REFERENCE',
  NETWORK_REVISION_MISMATCH: 'errors.NETWORK_REVISION_MISMATCH',
  PROPOSAL_DECIDED: 'errors.PROPOSAL_DECIDED',
  FORBIDDEN: 'errors.FORBIDDEN',
  NOT_FOUND: 'errors.NOT_FOUND',
  RATE_LIMITED: 'errors.RATE_LIMITED',
  SERVICE_UNAVAILABLE: 'errors.SERVICE_UNAVAILABLE',
  INTERNAL_ERROR: 'errors.INTERNAL_ERROR',
};

/** A failure that no retry can fix: the card shows a terminal state (17.41, 17.42). */
const TERMINAL: ReadonlySet<string> = new Set([
  'VALIDATION_ERROR',
  'UNKNOWN_REFERENCE',
  'NETWORK_REVISION_MISMATCH',
  'PROPOSAL_DECIDED',
  'FORBIDDEN',
  'NOT_FOUND',
  'CONFLICTING_OPERATIONS',
  'PATCH_SET_MISMATCH',
  'IDEMPOTENCY_CONFLICT',
]);

/** A retry reuses the Idempotency-Key (17.43): transient codes and anything the envelope marks so. */
const RETRYABLE: ReadonlySet<string> = new Set(['RATE_LIMITED', 'SERVICE_UNAVAILABLE']);

export function failedOutcome(code: ErrorCode, envelopeRetryable: boolean): HelperProposalOutcome {
  const retryable = TERMINAL.has(code) ? false : RETRYABLE.has(code) || envelopeRetryable;
  return {
    kind: 'FAILED',
    code,
    retryable,
    messageKey: MESSAGE_KEYS[code] ?? FAILED_GENERIC,
  };
}

/**
 * Maps an error of the Approval_Endpoint or the reject endpoint to a port outcome.
 * `VERSION_CONFLICT` is `STALE` (17.40). `PROPOSAL_DECIDED` is a terminal failure for both calls:
 * the response does not say which decision was recorded, so the card shows the neutral "already
 * accepted or rejected" text instead of guessing.
 */
export function outcomeForError(
  code: ErrorCode | 'UNKNOWN',
  envelopeRetryable: boolean,
): HelperProposalOutcome {
  if (code === 'VERSION_CONFLICT') return { kind: 'STALE' };
  // No usable answer (a network error): retryable with the same key (17.43).
  if (code === 'UNKNOWN') return UNEXPECTED_FAILURE;
  return failedOutcome(code, envelopeRetryable);
}

/** A promise that rejected or an unexpected throw: retryable, same key on the retry. */
export const UNEXPECTED_FAILURE: HelperProposalOutcome = {
  kind: 'FAILED',
  code: 'SERVICE_UNAVAILABLE',
  retryable: true,
  messageKey: 'errors.SERVICE_UNAVAILABLE',
};
