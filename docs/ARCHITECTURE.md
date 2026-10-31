> **Historical v1.1 reference.** Follow `ARCHITECTURE_V2.md`, `REPOSITORY_AGENT_PLAYBOOK.md` and `DELIVERY_ROADMAP.md` when they differ.

# SimTJ City — Architecture v1.1

## Architectural decisions
- UI: React/TypeScript + MapLibre GL JS (2D editing, extruded 3D city) + Three.js for animated traffic models.
- Geographic source: compliant OpenStreetMap extracts; GeoJSON for feature editing; immutable OSM and SUMO `.net.xml` snapshots in S3. Do not edit upstream OSM.
- API: API Gateway -> Lambda for short operations; Cognito or equivalent authenticated identity, scoped project authorization.
- Persistent data: **DynamoDB** metadata, indexes, job status and concurrency markers; **S3** all polygon GeoJSON, network geometry, scenario interventions, simulation inputs, metrics, trajectories and reports. No relational database in MVP.
- Orchestration: Step Functions **Standard** with `ecs:runTask.sync`, retries only where idempotent, catch/final status on task error, explicit result manifest validation.
- Sim: ECS Fargate Linux ARM64 (test SUMO image on Graviton) writes artifacts to S3 and publishes bounded progress events via AWS IoT Core MQTT.
- AI: two **Strands** agents on **Bedrock AgentCore Runtime**; Planning proposes candidate patches, Evaluation interprets verified metrics and comparability evidence. Both use least-privilege tools through APIs; no direct unrestricted DB writes or uncontrolled tool loops.
- Distribution: S3/CloudFront frontend; CloudFront or scoped presigned URLs for authorized artifacts. Map tiles from licensed provider, not copied to S3.
- IaC: AWS CDK v2 TypeScript, regional target us-west-2 subject to runtime/service availability.

```mermaid
flowchart TB
  Browser[React + MapLibre 2D/3D + Three.js] --> API[API Gateway / Lambda]
  Browser <-->|Authenticated MQTT over WSS| IoT[AWS IoT Core]
  Browser --> Tiles[Licensed vector tile source]
  API --> DDB[(DynamoDB metadata / status)]
  API --> S3[(S3 GeoJSON / OSM / SUMO / JSON / results)]
  API --> Planner[AgentCore: Strands Planning]
  API --> Evaluator[AgentCore: Strands Evaluation]
  Planner --> Bedrock[Bedrock foundation model]
  Evaluator --> Bedrock
  Planner --> API
  Evaluator --> API
  API --> SF[Step Functions Standard]
  SF -->|ecs:runTask.sync| ECS[ECS Fargate ARM64: SUMO]
  ECS --> S3
  ECS -->|bounded progress and telemetry| IoT
  SF --> DDB
  Browser -->|scoped playback fetch| S3
```

## Data lifecycle
1. Client draws polygon. API creates StudyArea record and stores immutable `boundary.geojson` in S3. Validate size/complexity limits and coordinate order WGS84 `[lng,lat]`.
2. Prep job fetches **licensed** OSM extract with an added buffer, prepares graph and SUMO network, saves canonical geometry and manifest with checksum. Mark area READY only after checks.
3. Scenario root references network revision; `ScenarioVersion` references immutable `interventions.json`, parent version and demand snapshot. Each version is full effective patch set or references an immutable materialized manifest; branch lineage is explicit.
4. Short API creates SimulationRun with status QUEUED, then starts Step Functions execution idempotently. Fargate reads S3 and runs SUMO; progress flows to IoT Core; final artifact manifest is verified by Step Functions before setting SUCCEEDED.
5. 2D/3D playback uses S3 trajectory chunks (CDN/presigned access) while MQTT carries run progress and optional low-rate live sampled positions; UI distinguishes streamed vs finalized data.
6. Evaluation agent reads only comparable final metrics, versions and run provenance, and returns evidence-linked explanation without estimating fabricated gains.

## Nonfunctional & safeguards
- DynamoDB item <= 400KB; put bulk geometry and telemetry in S3.
- Conditional writes + monotonic version numbers; protect against concurrent updates; no overwriting immutable artifacts.
- Stable IDs scoped to network revision; preserve mapping from OSM IDs to SUMO lane/junction IDs, including provenance of generated IDs.
- No arbitrary huge city extracts in hackathon MVP: cap polygons, graph size, active simulations, runtime and spend.
- Never make irreversible edits to original OSM data. Transit stops/frequency, direction reversal and traffic-light phases are **in MVP scope**; initial area may be constrained.
- Workflow failure is not inferred only from ECS STOPPED: check exit status, manifest, expected checksums and required metric files.
- IAM least privilege; IoT topic authorization per user/project/run, TLS; signed S3 object access, no public private-study artifacts.
