// Endpoints the playback Feature_Module owns (shell `defineEndpoint`, no shared-file PR needed).
// None sets `cache: true`: a presigned URL must never enter the Api_Client response cache (8.12).
import { ARTIFACT_ROLE_PATTERN, ID_SCHEMAS, type ContractOf } from '@simtj/contracts';
import { z } from 'zod';
import { defineEndpoint } from '../../shared/api/define-endpoint';

type Run = ContractOf<'Run'>;
type RunResultsView = ContractOf<'RunResultsView'>;
type Scenario = ContractOf<'Scenario'>;
type PresignedArtifact = ContractOf<'PresignedArtifact'>;

/** `GET /runs/{runId}`: the authoritative Run read; gates the replay (9.1). */
export const runsGet = defineEndpoint<undefined, Run>({
  id: 'runs.get',
  method: 'GET',
  path: '/runs/{runId}',
  params: { runId: ID_SCHEMAS.run },
  response: 'Run',
  success: [200],
});

/** `GET /runs/{runId}/results`: manifest plus presigned URLs, held in memory only (8.12). */
export const runsResults = defineEndpoint<undefined, RunResultsView>({
  id: 'runs.results',
  method: 'GET',
  path: '/runs/{runId}/results',
  params: { runId: ID_SCHEMAS.run },
  response: 'RunResultsView',
  success: [200],
});

/** `GET /projects/{projectId}/scenarios/{scenarioId}`: supplies `areaId` for the roads path. */
export const scenariosGet = defineEndpoint<undefined, Scenario>({
  id: 'scenarios.get',
  method: 'GET',
  path: '/projects/{projectId}/scenarios/{scenarioId}',
  params: { projectId: ID_SCHEMAS.prj, scenarioId: ID_SCHEMAS.scn },
  response: 'Scenario',
  success: [200],
});

/** Presigned URL of one network revision artifact; the playback view asks for `role: 'roads'`. */
export const networkArtifact = defineEndpoint<undefined, PresignedArtifact>({
  id: 'networkArtifact.get',
  method: 'GET',
  path: '/projects/{projectId}/areas/{areaId}/revisions/{networkRevisionId}/artifacts/{role}',
  params: {
    projectId: ID_SCHEMAS.prj,
    areaId: ID_SCHEMAS.area,
    networkRevisionId: ID_SCHEMAS.net,
    role: z.string().regex(ARTIFACT_ROLE_PATTERN),
  },
  response: 'PresignedArtifact',
  success: [200],
});

export const playbackEndpoints = { runsGet, runsResults, scenariosGet, networkArtifact } as const;
