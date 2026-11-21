// Two response views of the 2d-editor (G-03, DC-36). Neither carries `schemaVersion` (DC-9):
// both are envelopes around documents that do.
//
// `CreateScenarioResponse` answers `POST /projects/{projectId}/scenarios` with the new
// `Scenario` and its first `ScenarioVersion` (`v000001`, an empty patch set). The route, not
// the contract, guarantees `scenario.headVersionId === version.versionId`.
//
// `ZoneSetWithManifest` answers `GET …/areas/{areaId}/zone-sets/{zoneSetRevisionId}` with the
// pointer and the manifest it points at, so every role that can view the project reads the
// zones from one call.
import { z } from 'zod';
import { ZoneSetPointerSchema } from '../demand/zone-set-pointer.js';
import { ZoneSetManifestSchema } from '../demand/zones.js';
import { ScenarioSchema, ScenarioVersionSchema } from '../scenario/scenario-version.js';

export const CreateScenarioResponseSchema = z.strictObject({
  scenario: ScenarioSchema,
  // Titled so the schema walk (19.3) knows the embedded document owns its `versionId`.
  version: ScenarioVersionSchema.meta({ title: 'ScenarioVersion' }),
});
export type CreateScenarioResponse = z.infer<typeof CreateScenarioResponseSchema>;

export const ZoneSetWithManifestSchema = z.strictObject({
  pointer: ZoneSetPointerSchema,
  manifest: ZoneSetManifestSchema,
});
export type ZoneSetWithManifest = z.infer<typeof ZoneSetWithManifestSchema>;
