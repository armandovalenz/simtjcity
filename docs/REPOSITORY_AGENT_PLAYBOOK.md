# Kiro Web Multi-Agent Delivery Playbook

## Work agreement
- Repo branch `main` is protected. Each web agent creates `feat/<spec>-<task>` and an independently reviewable PR; avoid simultaneous edits to shared files.
- Start every task by reading `README.md`, `.kiro/steering/*`, `docs/ARCHITECTURE_V2.md`, and the chosen spec's requirements/design/tasks.
- Never expand scope beyond the assigned acceptance criteria, and do not regenerate unrelated architecture or change runtime decisions without explicit ADR.
- Do not write code claiming live AWS success unless actually executed and logged; use contract fakes with a conspicuous label otherwise.
- Shared `packages/contracts` always merges first. Open an explicit contracts PR when changing any schema, then rebase dependent branches.

## Ownership matrix
| Agent | Primary owned paths | Depends on |
|---|---|---|
| Contracts | `packages/contracts` | none |
| Infra | `infrastructure/cdk`, `.github` | contracts |
| Geospatial | `packages/geospatial`, area APIs | contracts |
| Map 2D | `apps/web/src/features/editor` | contracts, geospatial fixtures |
| Simulation | `containers/sumo-runner`, simulation APIs | contracts, network fixture |
| MQTT | `services/realtime`, subscription UI | contracts, simulation event fixture |
| 3D | `apps/web/src/features/playback`, `packages/playback` | trajectory schema |
| Planning AI | `services/agents/planning` | network API and contract |
| Evaluation AI | `services/agents/evaluation` | completed-run fixtures |
| Integrator | E2E, integration docs | merged above |

## First agent assignments
1. **Contracts agent:** implement Zod + JSON Schema + Pydantic compatible fixtures, plus versioning. Deliver PR and tagged contract artifact.
2. **Geo agent:** area selection and immutable S3 network preparation with a seeded Zona Río fixture.
3. **Infra agent:** CDK isolated dev stacks, mocked or gated AgentCore provisioner, ECS ARM64 runner, IAM and budgets.
4. **Editor agent:** 2D overlays, direction/signal/transit editing with local fixture API.
5. **Simulation agent:** reproducible run manifest and Fargate SUMO pipeline, use real SUMO in tests.
6. **Realtime and 3D agents:** consume published run/trajectory contracts, avoid changing schema independently.
7. **Two Strands agents:** propose valid patches and evidence-grounded report from fixed scenario fixture.
8. **Integration:** single end-to-end sequence, baseline-vs-change metrics, video evidence, error handling.

## Prompt template for Kiro Web
> Implement only `.kiro/specs/<SPEC>/tasks.md` TASK-XX and its directly required supporting tests. Read requirements.md and design.md first. Preserve architecture v2.0 (S3 bulk + DynamoDB metadata, AgentCore for Strands agents, Step Functions Standard + ECS Fargate ARM64, IoT Core MQTT, MapLibre + Three.js). Do not mutate shared contracts without a separate PR. Deliver tested code, commands/output, assumptions, remaining blockers, and a PR. Do not claim cloud tests were run if unavailable.

## Merge gates
- A changed API is reviewed against `packages/contracts` fixtures; backwards compatibility is explicit.
- Each PR has its own testing evidence and no unrelated formatting churn.
- Merge only after lint, TS build, Python unit tests and CDK synth where applicable.
- Any integration test requiring AWS credentials is labeled environment-dependent and has local fixture alternative.
- Rebase dependent branches after contracts update; run one integrated CI pipeline before demo.

## Failure protocol
When stuck on permissions, unavailable AWS services, OSM limits, or network extraction, agent submits working local fixture implementation plus a clearly labeled blocker. Do not substitute simulated results for an actual SUMO execution when marking full acceptance.
