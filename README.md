# SimTJ City — Kiro Web implementation pack v2.0

**Implementation-focused specs, not a scaffold.** The previous v1.1 pack contained 23 files but several were very short; v2.0 replaces them with testable feature specifications plus detailed architecture, API/domain examples, agent assignment rules and an integration roadmap.

## Technology baseline
- React + TypeScript + MapLibre GL JS + Three.js; OSM-derived small-city-area data.
- SUMO ECS Fargate Linux ARM64, Step Functions Standard `ecs:runTask.sync`.
- AWS IoT Core MQTT/WSS for authenticated progress (and bounded live samples); S3 trajectory playback.
- AWS Lambda/API Gateway short APIs; DynamoDB project/scenario/run metadata; **S3 all GeoJSON, JSON, OSM, SUMO and results; no PostgreSQL**.
- Two runtime **Strands Agents on Amazon Bedrock AgentCore**: suggestions and evidence-grounded comparison.
- CDK v2 TypeScript, GitHub PRs, isolated Kiro Web agents and shared cross-language contracts.

## Files to read first
1. `docs/ARCHITECTURE_V2.md`
2. `docs/REPOSITORY_AGENT_PLAYBOOK.md`
3. `docs/CONTRACT_EXAMPLES.md`
4. `.kiro/steering/product.md`, `tech.md`, `agent-coordination.md`
5. `.kiro/specs/<chosen-feature>/{requirements,design,tasks}.md`
6. `docs/DELIVERY_ROADMAP.md`

## Initial delivery order
`data-contracts → geospatial-persistence + infrastructure-security → 2d-editor + simulation-lifecycle → realtime-mqtt + 3d-playback → ai-planning-agent + ai-evaluation-agent → integrated E2E`.

## Hard constraints
User-selectable study area is geographically bounded; baseline demand must be documented as synthetic until measured data is obtained. OSM network must have external margin and topology checks. Scenario changes are immutable JSON patch sets; feature IDs are tied to exact network revision. Public transit route/stops/frequency is in scope. Real 3D playback uses SUMO trajectories and deterministic timing, not placeholder animation. AI suggestions require human approval and mechanical validation; AI evaluation must reference computed metrics. MQTT is not the database nor full-trajectory transport. All data is private per project unless explicitly shared.

## Web agents
Copy the task prompt in `docs/REPOSITORY_AGENT_PLAYBOOK.md`, assign a single task/spec and a GitHub branch, and demand real test evidence in every PR. Kiro account/repo access is a prerequisite to be verified, not assumed.
