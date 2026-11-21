// Report_Panel endpoints (Requirement 17.2, 17.3, 17.13). They are served by the AI evaluation API,
// not by this feature's service; the Api_Client parses each response with the registered contract.
// `requestId` path values are checked with the contract `req-` pattern.
import { ID_SCHEMAS, type ContractOf } from '@simtj/contracts';
import { defineEndpoint } from '../../../shared/api/define-endpoint';

type CreateEvaluationRequest = ContractOf<'CreateEvaluationRequest'>;
type EvaluationRequestAccepted = ContractOf<'EvaluationRequestAccepted'>;
type EvaluationRequestView = ContractOf<'EvaluationRequestView'>;
type EvaluationReportList = ContractOf<'EvaluationReportList'>;

/** `GET …/ai/evaluation-requests?comparisonId=`: summaries of the SUCCEEDED requests, newest first. */
export const evaluationList = defineEndpoint<undefined, EvaluationReportList>({
  id: 'evaluation.list',
  method: 'GET',
  path: '/projects/{projectId}/ai/evaluation-requests',
  params: { projectId: ID_SCHEMAS.prj },
  response: 'EvaluationReportList',
  success: [200],
});

/** `GET …/ai/evaluation-requests/{requestId}`: the displayed report and the status to poll. */
export const evaluationGet = defineEndpoint<undefined, EvaluationRequestView>({
  id: 'evaluation.get',
  method: 'GET',
  path: '/projects/{projectId}/ai/evaluation-requests/{requestId}',
  params: { projectId: ID_SCHEMAS.prj, requestId: ID_SCHEMAS.req },
  response: 'EvaluationRequestView',
  success: [200],
});

/** `POST …/ai/evaluation-requests` with an `Idempotency-Key`: 202 new, 200 for a reused request. */
export const evaluationCreate = defineEndpoint<CreateEvaluationRequest, EvaluationRequestAccepted>({
  id: 'evaluation.create',
  method: 'POST',
  path: '/projects/{projectId}/ai/evaluation-requests',
  params: { projectId: ID_SCHEMAS.prj },
  request: 'CreateEvaluationRequest',
  response: 'EvaluationRequestAccepted',
  success: [202, 200],
});
