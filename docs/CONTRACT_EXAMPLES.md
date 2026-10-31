# Canonical JSON contract examples

These examples are normative **shape sketches**, not deployed API responses. Before coding, contracts agent should put full JSON Schemas in `packages/contracts/schema` and test cross-language parsing. IDs are examples only.

## Project
```json
{"schemaVersion":"1.0","projectId":"prj-demo","ownerId":"user-sub","name":"Zona Rio","createdAt":"2026-10-30T20:00:00Z"}
```

## Study area
```json
{"schemaVersion":"1.0","areaId":"area-demo","projectId":"prj-demo","networkRevisionId":"net-osm-001","status":"READY","boundaryS3Key":"projects/prj-demo/areas/area-demo/revisions/net-osm-001/boundary.geojson","bboxWgs84":[-117.03,32.50,-117.00,32.53]}
```

## Scenario version (immutable)
```json
{"schemaVersion":"1.0","scenarioId":"scn-001","versionId":"v002","parentVersionId":"v001","networkRevisionId":"net-osm-001","demandRevisionId":"demand-001","interventionsS3Key":"projects/prj-demo/scenarios/scn-001/versions/v002/interventions.json","status":"VALIDATED"}
```

## Patch set
```json
{"schemaVersion":"1.0","networkRevisionId":"net-osm-001","operations":[{"opId":"op-1","type":"REVERSE_DIRECTION","edgeId":"edge-105"},{"opId":"op-2","type":"SET_SIGNAL_PHASE","junctionId":"j-12","phaseId":"p2","durationSeconds":35},{"opId":"op-3","type":"UPSERT_TRANSIT_ROUTE","routeId":"bus-01","stopIds":["stop-a","stop-b"],"headwayMinutes":12}]}
```

## Simulation job
```json
{"schemaVersion":"1.0","runId":"run-001","scenarioId":"scn-001","scenarioVersionId":"v002","networkRevisionId":"net-osm-001","demandRevisionId":"demand-001","seed":42,"durationSeconds":900,"status":"RUNNING","executionArn":"arn:aws:states:REGION:ACCOUNT:execution:simtj:sample"}
```

## MQTT progress event
```json
{"schemaVersion":"1.0","eventId":"ev-001","runId":"run-001","sequence":14,"type":"run.progress","stage":"SIMULATING","status":"RUNNING","progressPercent":54,"occurredAt":"2026-10-30T20:04:00Z"}
```

## Results manifest
```json
{"schemaVersion":"1.0","runId":"run-001","status":"SUCCEEDED","sumoVersion":"RECORD_ACTUAL_VERSION","scenarioVersionId":"v002","networkRevisionId":"net-osm-001","demandRevisionId":"demand-001","seed":42,"durationSeconds":900,"metricsKey":"projects/prj-demo/runs/run-001/outputs/metrics.json","trajectoryKeys":["projects/prj-demo/runs/run-001/outputs/trajectories-0001.json.gz"],"artifactChecksums":{"metrics":"sha256:ACTUAL_HASH"}}
```

## AI planning proposal
```json
{"schemaVersion":"1.0","proposalId":"prop-001","sourceScenarioVersionId":"v001","goal":"reduce_waiting_time","candidates":[{"candidateId":"a","operations":[{"opId":"op-a","type":"SET_SIGNAL_PHASE","junctionId":"j-12","phaseId":"p2","durationSeconds":35}],"rationale":"Consider more green time for peak demand","assumptions":["Synthetic morning demand"],"validated":false}],"requiresUserApproval":true}
```

## AI evaluation report
```json
{"schemaVersion":"1.0","reportId":"rep-001","baselineRunId":"run-001","comparisonRunIds":["run-002"],"comparable":true,"numericDeltasSource":"computed-tool","findings":[{"metric":"meanTravelTimeSeconds","baseline":210,"candidate":195,"delta":-15,"unit":"seconds","evidenceRunIds":["run-001","run-002"]}],"limitations":["Synthetic demand; do not infer measured city effects"]}
```
