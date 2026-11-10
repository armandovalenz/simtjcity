// Endpoints the realtime Feature_Module owns (shell `defineEndpoint`, no shared-file PR needed).
import { ID_SCHEMAS, type ContractOf } from '@simtj/contracts';
import { defineEndpoint } from '../../shared/api/define-endpoint';

type Run = ContractOf<'Run'>;

/** `GET /runs/{runId}`: the authoritative Run read used at open, resync and after `run.completed`. */
export const runsGet = defineEndpoint<undefined, Run>({
  id: 'runs.get',
  method: 'GET',
  path: '/runs/{runId}',
  params: { runId: ID_SCHEMAS.run },
  response: 'Run',
  success: [200],
});

export const runs = { get: runsGet } as const;
