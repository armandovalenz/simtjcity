// Decision_Record of a Helper proposal (Requirement 17 criteria 34 to 37, 54). The record
// says only that a candidate was accepted or rejected. It creates no scenario version and
// changes no scenario, version, run or proposal artifact; only the Approval_Endpoint
// creates a version.
//
// `PK = PROPOSAL#<proposalId>`, `SK = DECISION#<candidateId>`. It carries `ProjectItemsPK`
// so the project cascade deletes it, and no prompt, message text or personal data: the
// caller is a `sub`, never an email.
import {
  CandidateIdSchema,
  ID_SCHEMAS,
  parseContract,
  projectItemsPartitionValue,
  type CandidateDecision,
} from '@simtj/contracts';
import { DomainError } from '../http/errors.js';
import { ConditionFailed, type Db } from '../ports/db.js';
import type { Item } from '../ports/types.js';
import { proposalDecisionKey, proposalPointerKey } from '../store/items.js';

export type ProposalDecision = CandidateDecision['decision'];

/** The stored record: the `CandidateDecision` view plus who decided and the project. */
export interface StoredDecision extends CandidateDecision {
  readonly decidedBy: string;
}

interface DecisionInput {
  readonly projectId: string;
  readonly proposalId: string;
  readonly candidateId: string;
  readonly sub: string;
  readonly decidedAt: string;
  readonly correlationId: string;
}

function decisionItem(decision: ProposalDecision, input: DecisionInput): Item {
  return {
    ...proposalDecisionKey(input.proposalId, input.candidateId),
    ProjectItemsPK: projectItemsPartitionValue({ projectId: input.projectId }),
    projectId: input.projectId,
    proposalId: input.proposalId,
    candidateId: input.candidateId,
    decision,
    decidedAt: input.decidedAt,
    correlationId: input.correlationId,
    decidedBy: input.sub,
  };
}

/** The stored record, or `null`. A record that does not parse is a server fault (500). */
export async function readDecision(
  db: Db,
  proposalId: string,
  candidateId: string,
): Promise<StoredDecision | null> {
  const item = await db.get(proposalDecisionKey(proposalId, candidateId), { consistent: true });
  if (item === null) return null;
  const view = parseContract('CandidateDecision', {
    proposalId: item['proposalId'],
    candidateId: item['candidateId'],
    decision: item['decision'],
    decidedAt: item['decidedAt'],
    correlationId: item['correlationId'],
  });
  const decidedBy = item['decidedBy'];
  if (!view.ok || typeof decidedBy !== 'string') throw new DomainError('INTERNAL_ERROR');
  return { ...view.value, decidedBy };
}

/**
 * Writes `ACCEPTED` after a successful `writeVersion`. Best effort: a lost marker means a
 * later reject is not blocked, and the version stands (design "Approval and reject").
 * Returns whether the marker now exists.
 */
export async function recordAccepted(db: Db, input: DecisionInput): Promise<boolean> {
  try {
    await db.put(decisionItem('ACCEPTED', input), { kind: 'attributeNotExists', attribute: 'PK' });
    return true;
  } catch (error) {
    // A replayed approval finds its own marker: that is success, not a loss.
    return error instanceof ConditionFailed;
  }
}

const toView = (stored: StoredDecision): CandidateDecision => ({
  proposalId: stored.proposalId,
  candidateId: stored.candidateId,
  decision: stored.decision,
  decidedAt: stored.decidedAt,
  correlationId: stored.correlationId,
});

/**
 * The reject endpoint (17.35 to 17.37). Loads the Proposal_Pointer (404 when it is missing,
 * belongs to another project, is not a Helper proposal or names another candidate), then
 * writes `REJECTED` by conditional put. A repeat by the same caller returns the stored
 * body; a record held by anyone else, or `ACCEPTED`, is `PROPOSAL_DECIDED`. It reads no
 * artifact and writes no version.
 */
export async function rejectCandidate(
  db: Db,
  input: DecisionInput,
): Promise<{ readonly decision: CandidateDecision; readonly replay: boolean }> {
  if (
    !ID_SCHEMAS.prop.safeParse(input.proposalId).success ||
    !CandidateIdSchema.safeParse(input.candidateId).success
  ) {
    throw new DomainError('NOT_FOUND');
  }
  const pointer = await db.get(proposalPointerKey(input.proposalId), { consistent: true });
  if (
    pointer === null ||
    pointer['projectId'] !== input.projectId ||
    pointer['origin'] !== 'HELPER_CHAT' ||
    pointer['candidateId'] !== input.candidateId
  ) {
    throw new DomainError('NOT_FOUND');
  }
  const existing = await readDecision(db, input.proposalId, input.candidateId);
  if (existing !== null) return answerExisting(existing, input.sub);
  try {
    await db.put(decisionItem('REJECTED', input), { kind: 'attributeNotExists', attribute: 'PK' });
  } catch (error) {
    if (!(error instanceof ConditionFailed)) throw error;
    // Lost a race with another decision: answer from what is stored now.
    const winner = await readDecision(db, input.proposalId, input.candidateId);
    if (winner === null) throw error;
    return answerExisting(winner, input.sub);
  }
  return {
    decision: {
      proposalId: input.proposalId,
      candidateId: input.candidateId,
      decision: 'REJECTED',
      decidedAt: input.decidedAt,
      correlationId: input.correlationId,
    },
    replay: false,
  };
}

function answerExisting(
  stored: StoredDecision,
  sub: string,
): { readonly decision: CandidateDecision; readonly replay: boolean } {
  if (stored.decision === 'REJECTED' && stored.decidedBy === sub) {
    return { decision: toView(stored), replay: true };
  }
  throw new DomainError('PROPOSAL_DECIDED');
}
