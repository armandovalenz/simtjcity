// Route `reject`, served by the `approval` component dispatcher (Requirement 17 criteria 35 to 38, 46, 54): records `REJECTED` in the
// Decision_Record of a Helper proposal candidate. It creates no scenario version and changes
// no scenario, version, run or proposal artifact, and it reads no artifact.
import {
  CandidateIdSchema,
  ID_SCHEMAS,
  type CandidateDecision,
  type RejectCandidateRequest,
} from '@simtj/contracts';
import { rejectCandidate } from '../domain/proposal-decisions.js';
import { route } from '../http/pipeline.js';

export const REJECT_ROUTE_KEY =
  'POST /projects/{projectId}/ai/proposals/{proposalId}/candidates/{candidateId}/reject';

/**
 * `POST …/ai/proposals/{proposalId}/candidates/{candidateId}/reject`: `proposal.approve`,
 * idempotent, 200 with a `CandidateDecision`. A repeat by the same caller returns the same
 * body; a candidate already decided otherwise is `PROPOSAL_DECIDED` (409).
 */
export const rejectCandidateRoute = route<
  RejectCandidateRequest,
  undefined,
  { projectId: string; proposalId: string; candidateId: string }
>(
  {
    routeKey: REJECT_ROUTE_KEY,
    permission: 'proposal.approve',
    projectScoped: true,
    idempotent: true,
    body: 'RejectCandidateRequest',
    // An empty body is the same request as `{}`; any field in it is still rejected.
    normalizeBody: (raw) => raw ?? {},
    path: {
      projectId: ID_SCHEMAS.prj,
      proposalId: ID_SCHEMAS.prop,
      candidateId: CandidateIdSchema,
    },
    response: 'CandidateDecision',
  },
  async ({ caller, deps, path, correlationId, requestId }) => {
    const { decision, replay }: { decision: CandidateDecision; replay: boolean } =
      await rejectCandidate(deps.db, {
        projectId: path.projectId,
        proposalId: path.proposalId,
        candidateId: path.candidateId,
        sub: caller.sub,
        decidedAt: deps.clock.now().toISOString(),
        correlationId,
      });
    deps.logger.log('info', 'helper_proposal.decided', {
      requestId,
      correlationId,
      projectId: path.projectId,
      proposalId: path.proposalId,
      candidateId: path.candidateId,
      outcome: decision.decision,
      ...(replay ? { step: 'replay' } : {}),
    });
    return { status: 200, body: decision };
  },
);
