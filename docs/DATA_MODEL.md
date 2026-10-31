# Canonical data contracts — v1.1

## Ownership
DynamoDB manages **user/project metadata, area references, scenario lineage, run state, AI request references**. S3 manages **geometry, network, changes, configs, SUMO outputs, playback and metrics**. Tile provider supplies base visual tiles. No PostgreSQL or GIS SQL for MVP.

## DynamoDB tables (two mandatory; third optional)
1. `SimTJ-Projects`: partition `PK`, sort `SK`; entities `PROJECT#id/META`, `PROJECT#id/AREA#id`, `PROJECT#id/SCENARIO#id`, `SCENARIO#id/VERSION#000001` (with GSI to list versions by scenario if PK differs). Owner-index via GSI1PK=`OWNER#sub`, GSI1SK=`PROJECT#createdAt#id`. Explicit query access patterns; no table scans in product flows.
2. `SimTJ-Simulations`: PK=`RUN#id`, SK=`META`; GSI1PK=`SCENARIO#id`, GSI1SK=`STARTED#timestamp#id`; status, version reference, Step Functions execution ARN, ECS task ARN, S3 manifest key, idempotency key, timestamps, structured failure category.
3. `SimTJ-AgentSessions` **optional** for AI audit/request index; do not persist prompts/secrets unnecessarily. Use AgentCore-provided session features only if required.

## S3 canonical keys
```
projects/{projectId}/areas/{areaId}/revisions/{networkRevisionId}/boundary.geojson
projects/{projectId}/areas/{areaId}/revisions/{networkRevisionId}/source.osm.xml
projects/{projectId}/areas/{areaId}/revisions/{networkRevisionId}/roads.geojson
projects/{projectId}/areas/{areaId}/revisions/{networkRevisionId}/network.net.xml
projects/{projectId}/areas/{areaId}/revisions/{networkRevisionId}/manifest.json
projects/{projectId}/scenarios/{scenarioId}/versions/{versionId}/interventions.json
projects/{projectId}/scenarios/{scenarioId}/versions/{versionId}/scenario-manifest.json
projects/{projectId}/runs/{runId}/inputs/...
projects/{projectId}/runs/{runId}/outputs/metrics.json
projects/{projectId}/runs/{runId}/outputs/trajectories-0001.json.gz
projects/{projectId}/runs/{runId}/outputs/manifest.json
projects/{projectId}/ai/{requestId}/result.json
```
All versioned keys immutable; S3 Versioning is recovery, **not** scenario branching.

## Minimal models (schematic)
```json
{
  "Project": {"projectId":"prj-01","ownerId":"cognito-sub","name":"Zona Rio","createdAt":"ISO8601"},
  "StudyArea": {"areaId":"area-01","projectId":"prj-01","boundaryS3Key":".../boundary.geojson","networkRevisionId":"net-01","status":"READY"},
  "Scenario": {"scenarioId":"scn-01","projectId":"prj-01","areaId":"area-01","headVersionId":"v002"},
  "ScenarioVersion": {"versionId":"v002","parentVersionId":"v001","networkRevisionId":"net-01","patchS3Key":".../interventions.json","demandRevisionId":"demand-01","createdBy":"user-or-ai-approved"},
  "SimulationRun": {"runId":"run-01","scenarioId":"scn-01","versionId":"v002","status":"RUNNING","executionArn":"...","resultManifestS3Key":null}
}
```

## Scenario patch contract
```json
{
  "schemaVersion": "1.0",
  "baseNetworkRevisionId": "net-01",
  "operations": [
    {"opId":"op-1","type":"REVERSE_DIRECTION","edgeId":"edge-12","expectedEdgeRevision":"sha256:..."},
    {"opId":"op-2","type":"SET_SIGNAL_PHASE","junctionId":"junction-7","phaseId":"phase-2","durationSeconds":35},
    {"opId":"op-3","type":"UPSERT_TRANSIT_ROUTE","routeId":"bus-01","stopIds":["stop-A","stop-B"],"headwayMinutes":15}
  ]
}
```
Validate against Zod or JSON Schema; verify node/edge references and network connectivity using SUMO; validate stop ordering, permitted routing and timings. JSON changes **must not** be applied blindly to raw OSM or MapLibre base tiles.

## Spatial considerations without PostGIS
- Polygon and road line geometry in GeoJSON, WGS84, `[longitude, latitude]`, stable feature IDs.
- Small-area spatial selection via Turf.js or geospatial Python libraries in preparation job. Precompute bounded bounding boxes, road IDs and intersections. Store prepared feature indexes in S3 for reload speed.
- Capture licensing, source date, OSM attribution and extraction options in manifest.
- Buffer selected polygon before obtaining network to avoid severing connections; enforce size and lane-connectivity validation.
- For complex cross-project spatial discovery, add PostGIS later only if justified.

## Integrity / comparison
- Generate immutable `runFingerprint` hash from `networkRevisionId + scenarioVersion + demandRevision + SUMO version + seed + config`.
- Comparison must disclose mismatched demand, seed, duration and SUMO engine version; do not claim causal comparisons unless compatible.
- Transactional consistency: upload S3 artifact first, then conditional DynamoDB pointer update; orphan cleanup job for abandoned uploads.
