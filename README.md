# SimTJ City

A traffic intervention sandbox over real Tijuana street geometry. Plan street changes on a 2D map, save them as an immutable scenario version, run a SUMO microsimulation, replay it in 3D, and compare candidates against a baseline. Requirements are drafted; no application code exists yet.

## Technology baseline
- React + TypeScript + MapLibre GL JS + Three.js; OSM-derived small-city-area data.
- SUMO ECS Fargate Linux ARM64, Step Functions Standard `ecs:runTask.sync`.
- AWS IoT Core MQTT/WSS for authenticated progress (and bounded live samples); S3 trajectory playback.
- AWS Lambda/API Gateway short APIs; DynamoDB project/scenario/run metadata; **S3 all GeoJSON, JSON, OSM, SUMO and results; no PostgreSQL**.
- Two runtime **Strands Agents on Amazon Bedrock AgentCore**: suggestions and evidence-grounded comparison.
- CDK v2 TypeScript, GitHub PRs, isolated Kiro Web agents and shared cross-language contracts.

## Files to read first
1. `.kiro/steering/product.md`, `tech.md`, `structure.md`, `glossary.md`
2. `docs/AIDLC_SPEC_MAP.md` (spec order, gates, decisions)
3. `docs/ARCHITECTURE_V2.md`, `docs/DATA_MODEL.md`, `docs/CONTRACT_EXAMPLES.md`
4. `docs/ACCESS_CONTROL.md`, `docs/BeforeDeployment.md`
5. `.kiro/specs/<spec>/requirements.md`

## Hard constraints
User-selectable study area is geographically bounded; baseline demand must be documented as synthetic until measured data is obtained. OSM network must have external margin and topology checks. Scenario changes are immutable JSON patch sets; feature IDs are tied to exact network revision. Public transit route/stops/frequency is in scope. Real 3D playback uses SUMO trajectories and deterministic timing, not placeholder animation. AI suggestions require human approval and mechanical validation; AI evaluation must reference computed metrics. MQTT is not the database nor full-trajectory transport. All data is private per project unless explicitly shared.

## Development agents
Each Kiro development agent takes one spec task on one branch and one PR. Rules, merge gates and the task prompt template are in `.kiro/steering/agent-coordination.md`.
