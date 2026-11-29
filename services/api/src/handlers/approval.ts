// Component `approval` (design "Function map"): `approveCandidate`, the only route
// that writes an `AI_APPROVED` scenario version (23.10), and `rejectCandidate`, which records
// a REJECTED Decision_Record only (Requirement 17 criteria 35 to 38).
import { CandidateIdSchema, ID_SCHEMAS, type ApproveCandidateRequest } from '@simtj/contracts';
import { approveCandidate } from '../domain/approval.js';
import { enginePatchSetValidator, type PatchSetValidator } from '../domain/patch-set-validation.js';
import { createDispatcher } from '../http/dispatch.js';
import { route } from '../http/pipeline.js';
import { REJECT_ROUTE_KEY, rejectCandidateRoute } from '../routes/reject-candidate.js';
import { createVersionComponentDeps } from '../runtime/deps.js';

const ROUTE_KEY =
  'POST /projects/{projectId}/ai/proposals/{proposalId}/candidates/{candidateId}/approve';

/** `POST …/ai/proposals/{proposalId}/candidates/{candidateId}/approve` (23.1 to 23.12). */
export function makeApproveCandidateRoute(validator: PatchSetValidator) {
  return route<
    ApproveCandidateRequest,
    undefined,
    { projectId: string; proposalId: string; candidateId: string }
  >(
    {
      routeKey: ROUTE_KEY,
      permission: 'proposal.approve',
      projectScoped: true,
      idempotent: true,
      body: 'ApproveCandidateRequest',
      path: {
        projectId: ID_SCHEMAS.prj,
        proposalId: ID_SCHEMAS.prop,
        candidateId: CandidateIdSchema,
      },
      response: 'ScenarioVersion',
    },
    async ({ body, caller, deps, path, idempotency, requestId, correlationId }) => {
      const version = await approveCandidate(deps, {
        projectId: path.projectId,
        proposalId: path.proposalId,
        candidateId: path.candidateId,
        sub: caller.sub,
        request: body,
        validator,
        correlationId,
        onDecisionRecordFailed: () => {
          deps.logger.log('warn', 'helper_proposal.decided', {
            requestId,
            correlationId,
            projectId: path.projectId,
            proposalId: path.proposalId,
            candidateId: path.candidateId,
            outcome: 'ACCEPTED',
            errorCode: 'DECISION_RECORD_LOST',
          });
        },
        onSourceChecksumMismatch: () => {
          deps.logger.log('error', 'stored_contract.invalid', {
            requestId,
            correlationId,
            projectId: path.projectId,
            errorCode: 'SOURCE_CHECKSUM_MISMATCH',
          });
        },
        ...(idempotency === null
          ? {}
          : {
              reserved: idempotency.reserved,
              saveReserved: (reserved: Record<string, string>) =>
                idempotency.saveReserved(reserved),
            }),
      });
      return { status: 201, body: version };
    },
  );
}

export const approveCandidateRoute = makeApproveCandidateRoute(enginePatchSetValidator);

export const handler = createDispatcher(
  { [ROUTE_KEY]: approveCandidateRoute, [REJECT_ROUTE_KEY]: rejectCandidateRoute },
  createVersionComponentDeps,
);
