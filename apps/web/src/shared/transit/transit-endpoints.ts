// Transit reference catalog endpoint. Citywide and not project-scoped; any authenticated role may
// read it. The response is the existing PresignedArtifact contract. `cache: false` because the URL
// is short-lived (900 s): the Api_Client must not replay an expired one.
import { ARTIFACT_ROLE_PATTERN, type ContractOf } from '@simtj/contracts';
import { z } from 'zod';
import { defineEndpoint } from '../api/define-endpoint';

export const transitCatalogArtifact = defineEndpoint<undefined, ContractOf<'PresignedArtifact'>>({
  id: 'transit.catalogArtifact',
  method: 'GET',
  path: '/transit/catalog/artifacts/{role}',
  params: { role: z.string().regex(ARTIFACT_ROLE_PATTERN) },
  response: 'PresignedArtifact',
  success: [200],
  cache: false,
});
