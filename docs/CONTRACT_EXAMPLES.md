# Canonical JSON contract examples

These examples are normative **shape sketches** of the wire contracts, not
deployed API responses. The authority is `packages/contracts`: every block below
is committed as a `valid/<contract>/1.0.0/example-*.json` fixture, parses against
its Zod schema and Pydantic twin, and a test (`src/contract-examples.test.ts`)
asserts each block equals its fixture after JCS canonicalization. IDs, checksums,
ARNs and SUMO versions are **example values** only.

All of these follow the resolved contract conventions: `schemaVersion` is the
three-part `1.0.0`; a run or manifest carries `scenarioVersionId`, while bare
`versionId` is the primary key only inside `ScenarioVersion`; a scenario version
id is the zero-padded `v000001` form; `ScenarioVersion.status` is `READY`; a
patch set carries `baseNetworkRevisionId`; and a transit route operation carries
`mode: "BUS"`. See `packages/contracts/DECISIONS.md` for the losing side of each.

## Project
```json
{
  "schemaVersion": "1.0.0",
  "projectId": "prj-demo",
  "createdBy": "11111111-2222-3333-4444-555555555555",
  "name": "Zona Rio",
  "createdAt": "2026-10-30T20:00:00Z"
}
```

## Study area
```json
{
  "schemaVersion": "1.0.0",
  "areaId": "area-demo",
  "projectId": "prj-demo",
  "name": "Zona Rio",
  "boundary": {
    "type": "Polygon",
    "coordinates": [
      [
        [-117.03, 32.50],
        [-117.00, 32.50],
        [-117.00, 32.53],
        [-117.03, 32.53],
        [-117.03, 32.50]
      ]
    ]
  },
  "bboxWgs84": [-117.03, 32.50, -117.00, 32.53],
  "networkRevisionId": "net-osm001",
  "boundaryS3Key": "projects/prj-demo/areas/area-demo/boundary.geojson",
  "status": "READY"
}
```

## Scenario version (immutable)
```json
{
  "schemaVersion": "1.0.0",
  "versionId": "v000002",
  "scenarioId": "scn-001",
  "projectId": "prj-demo",
  "parentVersionId": "v000001",
  "networkRevisionId": "net-osm001",
  "demandRevisionId": "demand-001",
  "interventionsS3Key": "projects/prj-demo/scenarios/scn-001/versions/v000002/interventions.json",
  "interventionsChecksum": "sha256:0000000000000000000000000000000000000000000000000000000000000000",
  "operationCount": 3,
  "createdBy": { "kind": "USER", "userId": "11111111-2222-3333-4444-555555555555" },
  "createdAt": "2026-10-30T20:00:00Z",
  "status": "READY"
}
```

The `versionId` here is the entity's own primary key. On a run or a manifest the
same value appears as `scenarioVersionId`.

## Patch set
```json
{
  "schemaVersion": "1.0.0",
  "baseNetworkRevisionId": "net-osm001",
  "operations": [
    { "opId": "op-1", "type": "REVERSE_DIRECTION", "edgeId": "edge-105" },
    {
      "opId": "op-2",
      "type": "SET_SIGNAL_PHASE",
      "junctionId": "j-12",
      "phaseId": "p2",
      "durationSeconds": 35
    },
    {
      "opId": "op-3",
      "type": "UPSERT_TRANSIT_ROUTE",
      "routeId": "bus-01",
      "name": "Ruta 1",
      "mode": "BUS",
      "stopIds": ["stop-a", "stop-b"],
      "headwayMinutes": 12
    }
  ]
}
```

## Run
```json
{
  "schemaVersion": "1.0.0",
  "runId": "run-001",
  "projectId": "prj-demo",
  "scenarioId": "scn-001",
  "scenarioVersionId": "v000002",
  "networkRevisionId": "net-osm001",
  "demandRevisionId": "demand-001",
  "seed": 42,
  "durationSeconds": 900,
  "status": "RUNNING",
  "idempotencyKey": "idem-0123456789abcdef",
  "correlationId": "11111111-2222-3333-4444-555555555555",
  "createdBy": "11111111-2222-3333-4444-555555555555",
  "createdAt": "2026-10-30T20:00:00Z",
  "updatedAt": "2026-10-30T20:04:00Z",
  "executionArn": "arn:aws:states:us-west-2:111122223333:execution:simtj:run-001"
}
```

## MQTT progress event
```json
{
  "schemaVersion": "1.0.0",
  "eventId": "ev-001",
  "runId": "run-001",
  "sequence": 14,
  "type": "run.progress",
  "occurredAt": "2026-10-30T20:04:00Z",
  "correlationId": "11111111-2222-3333-4444-555555555555",
  "status": "RUNNING",
  "progressPercent": 54,
  "simTimeSeconds": 486
}
```

A lifecycle transition is a separate `run.stage` event carrying `fromStatus` and
`toStatus` (both run-lifecycle values), not a free-text `stage` field on progress.

## Result manifest
```json
{
  "schemaVersion": "1.0.0",
  "runId": "run-001",
  "status": "SUCCEEDED",
  "sumoVersion": "1.20.0",
  "scenarioVersionId": "v000002",
  "networkRevisionId": "net-osm001",
  "demandRevisionId": "demand-001",
  "seed": 42,
  "durationSeconds": 900,
  "runFingerprint": "sha256:0000000000000000000000000000000000000000000000000000000000000000",
  "correlationId": "11111111-2222-3333-4444-555555555555",
  "labels": ["SIMULATED", "SYNTHETIC_DEMAND"],
  "metricsKey": "projects/prj-demo/runs/run-001/outputs/metrics.json",
  "trajectoryKeys": ["projects/prj-demo/runs/run-001/outputs/trajectories-0001.json.gz"],
  "artifactChecksums": [
    {
      "s3Key": "projects/prj-demo/runs/run-001/outputs/metrics.json",
      "checksum": "sha256:1111111111111111111111111111111111111111111111111111111111111111"
    },
    {
      "s3Key": "projects/prj-demo/runs/run-001/outputs/trajectories-0001.json.gz",
      "checksum": "sha256:2222222222222222222222222222222222222222222222222222222222222222"
    }
  ],
  "sumoConfigChecksum": "sha256:5555555555555555555555555555555555555555555555555555555555555555",
  "routability": {
    "requestedTrips": 120,
    "routedTrips": 118,
    "unroutableTrips": 2,
    "byVehicleClass": {
      "passenger": {
        "requestedTrips": 120,
        "routedTrips": 118,
        "unroutableTrips": 2
      },
      "taxi": {
        "requestedTrips": 0,
        "routedTrips": 0,
        "unroutableTrips": 0
      },
      "motorcycle": {
        "requestedTrips": 0,
        "routedTrips": 0,
        "unroutableTrips": 0
      },
      "delivery": {
        "requestedTrips": 0,
        "routedTrips": 0,
        "unroutableTrips": 0
      },
      "truck": {
        "requestedTrips": 0,
        "routedTrips": 0,
        "unroutableTrips": 0
      },
      "trailer": {
        "requestedTrips": 0,
        "routedTrips": 0,
        "unroutableTrips": 0
      },
      "coach": {
        "requestedTrips": 0,
        "routedTrips": 0,
        "unroutableTrips": 0
      },
      "bicycle": {
        "requestedTrips": 0,
        "routedTrips": 0,
        "unroutableTrips": 0
      }
    }
  },
  "teleportCount": 0,
  "vehicleCounts": {
    "inserted": 130,
    "arrived": 125,
    "running": 5,
    "waiting": 0,
    "arrivedTransitBuses": 10
  },
  "stageTimings": {
    "patchApplySeconds": 1.5,
    "rerouteSeconds": 2.5,
    "simulationSeconds": 42.0,
    "uploadSeconds": 3.0
  },
  "candidateIdMapKey": "projects/prj-demo/runs/run-001/outputs/candidate-id-map.json",
  "unroutableTripsKey": "projects/prj-demo/runs/run-001/outputs/unroutable-trips.json"
}
```

The `sumoVersion` and the `checksum` values are example values. A real manifest
records the SUMO version that actually ran and the real SHA-256 of each artifact;
a `SUCCEEDED` manifest must carry both truthfulness labels, a metrics key, at
least one trajectory key, and a checksum entry for the metrics key and for every
trajectory key. It also records `sumoConfigChecksum`, the `routability` counts (total
and per Vehicle_Class, never `bus`, requested = routed + unroutable), `teleportCount`,
`vehicleCounts`, `stageTimings` and `candidateIdMapKey`.

## AI planning proposal
```json
{
  "schemaVersion": "1.0.0",
  "proposalId": "prop-001",
  "projectId": "prj-demo",
  "sourceScenarioVersionId": "v000001",
  "baseNetworkRevisionId": "net-osm001",
  "goal": "reduce_waiting_time",
  "candidates": [
    {
      "candidateId": "cand-a",
      "operations": [
        {
          "opId": "op-a",
          "type": "SET_SIGNAL_PHASE",
          "junctionId": "j-12",
          "phaseId": "p2",
          "durationSeconds": 35
        }
      ],
      "rationale": "Consider more green time for peak demand.",
      "assumptions": ["Synthetic morning demand is unchanged."],
      "validated": false
    }
  ],
  "requiresUserApproval": true,
  "correlationId": "11111111-2222-3333-4444-555555555555",
  "createdAt": "2026-10-30T20:00:00Z"
}
```

A proposal always sets `requiresUserApproval: true`; it becomes a scenario version
only after human approval and mechanical validation.

## AI evaluation report
```json
{
  "schemaVersion": "1.0.0",
  "reportId": "rep-001",
  "projectId": "prj-demo",
  "comparisonId": "cmp-001",
  "comparisonKind": "STREET_CHANGE",
  "baselineRunId": "run-001",
  "comparisonRunIds": ["run-002"],
  "comparable": true,
  "numericDeltasSource": "computed-tool",
  "findings": [
    {
      "metric": "meanTravelTimeSeconds",
      "candidateRunId": "run-002",
      "baseline": 210,
      "candidate": 195,
      "delta": -15,
      "unit": "seconds",
      "evidenceRunIds": ["run-001", "run-002"]
    }
  ],
  "narrative": "The candidate lowers mean travel time on the main axis.",
  "limitations": [
    "Demand is synthetic: OD volumes are assumptions, not observed traffic. Do not infer measured city effects."
  ],
  "correlationId": "11111111-2222-3333-4444-555555555555",
  "createdAt": "2026-10-30T20:00:00Z"
}
```

`numericDeltasSource` is `computed-tool`: the numbers come from the deterministic
comparison tool (`services/comparison`), cited by `comparisonId`. The narrative
interprets those numbers and never substitutes for them.

## Comparison result
```json
{
  "schemaVersion": "1.0.0",
  "comparisonId": "cmp-001",
  "projectId": "prj-demo",
  "comparisonKind": "STREET_CHANGE",
  "baselineRunId": "run-001",
  "comparisonRunIds": ["run-002"],
  "comparable": true,
  "mismatches": [],
  "deltas": [
    {
      "candidateRunId": "run-002",
      "metric": "meanTravelTimeSeconds",
      "unit": "seconds",
      "baseline": 210,
      "candidate": 195,
      "delta": -15,
      "deltaPercent": -7.142857142857142,
      "betterDirection": "LOWER",
      "outcome": "IMPROVED"
    }
  ],
  "disclosures": [{ "code": "SAME_SCENARIO_VERSION", "runId": "run-002" }],
  "limitations": [{ "code": "SINGLE_SEED", "seed": 42 }],
  "provenance": [
    {
      "runId": "run-001",
      "role": "BASELINE",
      "scenarioId": "scn-001",
      "scenarioVersionId": "v000001",
      "resultManifestS3Key": "projects/prj-demo/runs/run-001/result-manifest.json",
      "metricsKey": "projects/prj-demo/runs/run-001/outputs/metrics.json",
      "metricsChecksum": "sha256:1111111111111111111111111111111111111111111111111111111111111111",
      "runFingerprint": "sha256:0000000000000000000000000000000000000000000000000000000000000000",
      "networkRevisionId": "net-osm001",
      "demandRevisionId": "demand-001",
      "seed": 42,
      "durationSeconds": 900,
      "sumoVersion": "1.20.0"
    },
    {
      "runId": "run-002",
      "role": "CANDIDATE",
      "scenarioId": "scn-001",
      "scenarioVersionId": "v000002",
      "resultManifestS3Key": "projects/prj-demo/runs/run-002/result-manifest.json",
      "metricsKey": "projects/prj-demo/runs/run-002/outputs/metrics.json",
      "metricsChecksum": "sha256:2222222222222222222222222222222222222222222222222222222222222222",
      "runFingerprint": "sha256:3333333333333333333333333333333333333333333333333333333333333333",
      "networkRevisionId": "net-osm001",
      "demandRevisionId": "demand-001",
      "seed": 42,
      "durationSeconds": 900,
      "sumoVersion": "1.20.0"
    }
  ],
  "labels": ["SIMULATED", "SYNTHETIC_DEMAND"],
  "correlationId": "11111111-2222-3333-4444-555555555555",
  "createdAt": "2026-10-30T20:00:00Z"
}
```

The deterministic comparison tool is the one producer of the numbers. Each delta
carries its own `betterDirection` and `outcome`; `disclosures` and `limitations`
record why a causal claim is or is not warranted; `provenance` traces every cited
number back to a run fingerprint and metrics checksum.
