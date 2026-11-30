# Canonical data contracts — v1.1

> The normative source of truth for every contract shape, field name, ID prefix
> and bound is `packages/contracts` (`@simtj/contracts` / `simtj_contracts`).
> This document describes the storage layout and the metadata items; where it
> once disagreed with the contracts it has been reconciled to them, and the
> resolved ambiguities are recorded in `packages/contracts/DECISIONS.md`.

## Ownership
DynamoDB manages **user/project metadata, area references, scenario lineage, run state, AI request references**. S3 manages **geometry, network, changes, configs, SUMO outputs, playback and metrics**. Tile provider supplies base visual tiles. No PostgreSQL or GIS SQL for MVP.

## DynamoDB tables (two mandatory; third optional)
1. `SimTJ-Projects`: partition `PK`, sort `SK`; entities `PROJECT#id/META`, `PROJECT#id/AREA#id`, `PROJECT#id/SCENARIO#id`, `SCENARIO#id/VERSION#v000001` (with GSI to list versions by scenario if PK differs). To list projects, a global secondary index projects `GSI1PK=PROJECTS`, `GSI1SK=PROJECT#<createdAt>#<projectId>`. Project membership is a separate item `PROJECT#<projectId>` / `MEMBER#<userSub>` carrying its `MemberIndex`. Explicit query access patterns; no table scans in product flows. Every project-owned item carries the Project_Items_Partition_Value `PROJECTITEMS#<projectId>` so a cascade can enumerate a project's items; the GSI used for that enumeration and its attribute name are defined by `infrastructure-security`, not by this package.
2. `SimTJ-Simulations`: PK=`RUN#id`, SK=`META`; GSI1PK=`SCENARIO#id`, GSI1SK=`STARTED#timestamp#id`; status, `scenarioVersionId` reference, Step Functions execution ARN, ECS task ARN, S3 manifest key, idempotency key, timestamps, structured failure category.
3. `SimTJ-AgentSessions` **optional** for AI audit/request index; do not persist prompts/secrets unnecessarily. Use AgentCore-provided session features only if required.

### Demand pointer
A published or failed demand revision is a `DemandPointer` item at `PROJECT#<projectId>` / `DEMAND#<demandRevisionId>` (index keys and `ProjectItemsPK` are storage detail and not part of the contract). Its fields are `schemaVersion`, `demandRevisionId`, `projectId`, `networkRevisionId`, `zoneSetRevisionId`, `demandBuildId`, `inputFingerprint`, `status` (`READY` or `FAILED`), `synthetic: true`, `dataLabel: "SYNTHETIC_DEMAND"`, `correlationId`, `createdAt`; `manifestS3Key` and `manifestChecksum` exactly when `READY`, `failure { code }` exactly when `FAILED`. `demand/{demandRevisionId}/od-inputs.json` is a `DemandOdInputs` document (`schemaVersion`, `trafficInputs`, `odMatrix`, `timeProfile`). See `packages/contracts/DECISIONS.md` DC-27.

### Project deletion record
The cascade deletion of a project is tracked by a `ProjectDeletionRecord` item at `PROJECTDELETION#<projectId>` / `META`, stored outside the project's own partition so the cascade never deletes it. Its fields are `schemaVersion`, `projectId`, `status` (`DELETING`, `DELETED` or `FAILED`), `requestedBy`, `startedAt`, `correlationId`, and the status-coupled fields `finishedAt`, `deletedObjectCount`, `deletedItemCount`, `failure` and `expiresAt`. `expiresAt` is a numeric Unix epoch-seconds **TTL attribute** present only on a `DELETED` record. While a deletion is in progress the project item carries an optional `deleting` attribute set to `true`; an absent `deleting` means `false`.

### Recommendation record
A `Recommendation` (`packages/contracts`, spin-agent-delegation requirements 15 to 23) is the durable copy of the recommendations a completed delegated planning or evaluation request produced. Only the Helper_API writes it, never a product agent or the model. It lives in `SimTJ-Projects`, in the project's own partition, next to the demand pointer and the membership items.

| Item | `PK` | `SK` | Notes |
|---|---|---|---|
| Recommendation | `PROJECT#<projectId>` | `RECOMMENDATION#<recommendationId>` | The `Recommendation` contract fields plus `ProjectItemsPK`. Immutable: no update path exists and there is no "used" flag. |
| Source marker | `PROJECT#<projectId>` | `RECSRC#<sourceRequestId>` | `{ recommendationId, createdAt }` plus `ProjectItemsPK`. Written in the same transaction as the record, with `attribute_not_exists(PK)`, so one source request yields at most one record. It is not a contract. |

`recommendationId` is `rec-` plus a lowercase ULID, so the sort key orders a project's records by creation time and a `GET` by id needs no scan: the id is the key.

**Access patterns** (every one is a key read or a Query; no scan):
- List a project's recommendations, newest first: `Query PK = PROJECT#<projectId>, SK begins_with RECOMMENDATION#`, descending, one page per request with the usual opaque cursor.
- Get one: `GetItem` of the key above. A record whose `projectId` is not the path's project is treated as absent.
- Capture is idempotent: `GetItem` of `RECSRC#<sourceRequestId>`. A marker whose record is gone means the user deleted it; capture then answers not found and never recreates it.

**Caps.** The text of one recommendation is at most `MAX_RECOMMENDATION_TEXT_LENGTH` (600) characters, a record holds at most `MAX_RECOMMENDATIONS_PER_RECORD` (4) recommendations, each names at most `MAX_RECOMMENDATION_TARGETS` (4) places, and a place name is at most `MAX_RECOMMENDATION_TARGET_NAME_LENGTH` (100) characters. The worst case stays under `MAX_METADATA_ITEM_BYTES`, so there is no S3 overflow. A longer source text is cut at a sentence boundary and flagged `truncated: true`; the full text stays in the source planning or evaluation request.

**Access.** Read with `evaluation.view`, the same as evaluation reports, so every member who can see a report can see its recommendations. Delete is allowed to the user in `createdBy` and to project owners. Writing needs `evaluation.view` on a request that completed with recommendations, and the record names the caller as `createdBy` (audit only).

**Retention.** Records do not expire and carry no TTL, unlike the Helper memory entry (30 days). They go away in two ways: the user deletes one, or the project is deleted. The cascade needs no new code: both items carry `ProjectItemsPK`, so the Project_Deletion_Worker finds them in the project's partition. Clearing the Helper memory never touches them. The source marker is kept when a record is deleted, so a deleted record is not recreated by a later capture; it is removed with the project.

**Stale records.** A record is reported stale, and is not used to start a planning request, when its source request, scenario or scenario version no longer exists or is no longer the scenario head. The record itself is not changed.

## S3 canonical keys
```
projects/{projectId}/areas/{areaId}/revisions/{networkRevisionId}/boundary.geojson
projects/{projectId}/areas/{areaId}/revisions/{networkRevisionId}/source.osm.xml
projects/{projectId}/areas/{areaId}/revisions/{networkRevisionId}/roads.geojson
projects/{projectId}/areas/{areaId}/revisions/{networkRevisionId}/network.net.xml
projects/{projectId}/areas/{areaId}/revisions/{networkRevisionId}/manifest.json
projects/{projectId}/areas/{areaId}/revisions/{networkRevisionId}/conversion-settings.json
projects/{projectId}/areas/{areaId}/revisions/{networkRevisionId}/id-mapping.json
projects/{projectId}/areas/{areaId}/revisions/{networkRevisionId}/network-id-index.json
projects/{projectId}/areas/{areaId}/revisions/{networkRevisionId}/feature-index.json
projects/{projectId}/areas/{areaId}/revisions/{networkRevisionId}/sidewalks.geojson
projects/{projectId}/areas/{areaId}/zone-sets/{zoneSetRevisionId}/zones.geojson
projects/{projectId}/areas/{areaId}/zone-sets/{zoneSetRevisionId}/zones.taz.xml
projects/{projectId}/areas/{areaId}/zone-sets/{zoneSetRevisionId}/manifest.json
projects/{projectId}/demand/{demandRevisionId}/manifest.json
projects/{projectId}/demand/{demandRevisionId}/od-inputs.json
projects/{projectId}/demand/{demandRevisionId}/vtypes.add.xml
projects/{projectId}/demand/{demandRevisionId}/trips.trips.xml
projects/{projectId}/demand/{demandRevisionId}/routes.rou.xml
projects/{projectId}/demand-builds/{demandBuildId}/inputs.json
projects/{projectId}/scenarios/{scenarioId}/versions/{scenarioVersionId}/interventions.json
projects/{projectId}/scenarios/{scenarioId}/versions/{scenarioVersionId}/scenario-manifest.json
projects/{projectId}/runs/{runId}/inputs/{name}
projects/{projectId}/runs/{runId}/outputs/metrics.json
projects/{projectId}/runs/{runId}/outputs/trajectories-0001.json.gz
projects/{projectId}/runs/{runId}/outputs/manifest.json
projects/{projectId}/comparisons/{comparisonId}/result.json
projects/{projectId}/ai/{requestId}/result.json
transit/catalogs/{catalogVersion}/manifest.json
transit/catalogs/{catalogVersion}/display/routes.geojson
transit/catalogs/{catalogVersion}/display/terminals.geojson
transit/catalogs/{catalogVersion}/original/routes.geojson
transit/stop-catalogs/{stopCatalogVersion}/manifest.json
transit/stop-catalogs/{stopCatalogVersion}/stops.geojson
```
The `transit/catalogs/` keys are citywide reference data, not project data: they are read-only for any authenticated user, and the license status of the third-party source is recorded in the catalog manifest. `catalogVersion` is `transit-catalog-` plus 12 lowercase hex digits (a content-hash prefix). `original/routes.geojson` holds the routes with their original drawn coordinates. `transit/stop-catalogs/` is the separate, synthetic stop catalog cut from one route catalog (`stopCatalogVersion` is `transit-stops-` plus 12 lowercase hex digits; every stop is labeled `SYNTHETIC_STOPS`); it has the same read-only, citywide access. See `packages/contracts/DECISIONS.md` DC-48.
All versioned keys immutable; S3 Versioning is recovery, **not** scenario branching. Keys hold no `latest`, date or other mutable segment, and are built and parsed by the Key_Builder in `packages/contracts`.

## ID prefixes
Generated IDs carry a fixed prefix: `prj-` (project), `area-` (study area), `net-` (network revision), `demand-` (demand revision), `scn-` (scenario), `run-` (run), `op-` (operation), `prop-` (planning proposal), `rep-` (evaluation report), `cmp-` (comparison), `ev-` (run event), `req-` (AI request), `zones-` (zone set revision) and `dbuild-` (demand build) and `rec-` (recommendation record). A scenario version ID is `v` followed by exactly 6 digits, starting at `v000001`. A `candidateId` carries no prefix; it is scoped to its proposal.

## Minimal models (schematic)
```json
{
  "Project": {"projectId":"prj-01","createdBy":"cognito-sub","name":"Zona Rio","createdAt":"ISO8601"},
  "StudyArea": {"areaId":"area-01","projectId":"prj-01","boundaryS3Key":".../boundary.geojson","networkRevisionId":"net-01","status":"READY"},
  "Scenario": {"scenarioId":"scn-01","projectId":"prj-01","areaId":"area-01","networkRevisionId":"net-01","createdBy":"cognito-sub","headVersionId":"v000002"},
  "ScenarioVersion": {"versionId":"v000002","parentVersionId":"v000001","networkRevisionId":"net-01","interventionsS3Key":".../interventions.json","interventionsChecksum":"sha256:...","demandRevisionId":"demand-01","createdBy":{"kind":"USER","userId":"cognito-sub"},"status":"READY"},
  "SimulationRun": {"runId":"run-01","scenarioId":"scn-01","scenarioVersionId":"v000002","status":"RUNNING","executionArn":"...","resultManifestS3Key":null}
}
```
`createdBy` on a project is an audit field only — project access is decided by project membership and role, never by `createdBy`. A study area status is one of `PENDING`, `PREPARING`, `VALIDATING`, `READY` or `FAILED`; `networkRevisionId` is present exactly when the status is `READY`, and `failure` exactly when the status is `FAILED`.

## Scenario patch contract
```json
{
  "schemaVersion": "1.0.0",
  "baseNetworkRevisionId": "net-01",
  "operations": [
    {"opId":"op-1","type":"REVERSE_DIRECTION","edgeId":"edge-12","expectedEdgeRevision":"sha256:..."},
    {"opId":"op-2","type":"SET_SIGNAL_PHASE","junctionId":"junction-7","phaseId":"phase-2","durationSeconds":35},
    {"opId":"op-3","type":"UPSERT_TRANSIT_ROUTE","routeId":"bus-01","mode":"BUS","stopIds":["stop-A","stop-B"],"headwayMinutes":15}
  ]
}
```
Validate against the versioned Zod / JSON Schema contract; verify node/edge references and network connectivity using SUMO; validate stop ordering, permitted routing and timings. JSON changes **must not** be applied blindly to raw OSM or MapLibre base tiles.

## Spatial considerations without PostGIS
- Polygon and road line geometry in GeoJSON, WGS84, `[longitude, latitude]`, stable feature IDs.
- Small-area spatial selection via Turf.js or geospatial Python libraries in preparation job. Precompute bounded bounding boxes, road IDs and intersections. Store prepared feature indexes in S3 for reload speed.
- Capture licensing, source date, OSM attribution and extraction options in manifest.
- Buffer selected polygon before obtaining network to avoid severing connections; enforce size and lane-connectivity validation.
- For complex cross-project spatial discovery, add PostGIS later only if justified.

## Integrity / comparison
- The immutable run fingerprint is the SHA-256, in `sha256:<64 hex>` form, over the RFC 8785 (JCS) serialization of exactly these 8 fields: `networkRevisionId`, `scenarioVersionId`, `interventionsChecksum`, `demandRevisionId`, `sumoVersion`, `seed`, `durationSeconds`, `sumoConfigChecksum`. Two runs with identical inputs share one fingerprint.
- Comparison must disclose mismatched demand, seed, duration and SUMO engine version; do not claim causal comparisons unless compatible.
- Transactional consistency: upload S3 artifact first, then conditional DynamoDB pointer update; orphan cleanup job for abandoned uploads.
