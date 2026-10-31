> **Historical v1.1 reference.** Follow `ARCHITECTURE_V2.md`, `REPOSITORY_AGENT_PLAYBOOK.md` and `DELIVERY_ROADMAP.md` when they differ.

# Kiro Web & Web Agents — parallel delivery playbook

Kiro Web supports **Spec** and **autonomous** modes and produces reviewable pull requests. For an eligible Kiro plan, connect GitHub/GitLab in the browser; do not assume Kiro merges PRs automatically. Reference: https://kiro.dev/docs/web/.

## Rules of engagement
1. Commit contracts/steering first; every web agent reads `README.md`, `docs/DATA_MODEL.md`, `docs/ARCHITECTURE.md` and its own `.kiro/specs/...` before editing.
2. One branch / PR / bounded feature per agent. Explicit owned paths, acceptance criteria, test command, **no changes to shared contracts without separate contract PR**.
3. Agents must not commit credentials, personal AWS keys, downloaded proprietary geodata, giant SUMO outputs or transient tile data. Use fixtures and sanitized samples.
4. Avoid cloud deployments by autonomous agents unless explicitly approved; CDK synth and unit tests permitted. Human reviews IAM, budget, and AgentCore service exposure.
5. PR description: spec ID, requirements coverage, changes, tests run, screenshots/logs, known limitations, blocked dependencies.
6. Coordinate dependencies through PRs; serialized merge of files under `packages/contracts`, `.kiro/steering` and `infrastructure/cdk`.

## Suggested agents / bounded PRs
| Agent | Branch | Owned paths | Depends on | Objective |
|---|---|---|---|---|
| Contract Agent | `feat/contracts` | `packages/contracts/**` | none | Zod/JSON Schemas, TS types and JSON fixtures |
| Geodata Agent | `feat/geodata` | `services/geodata/**` | contracts | area selection, OSM import, S3 manifests, geometry validation |
| Persistence Agent | `feat/persistence` | `services/api/**/projects*`, `services/api/**/scenarios*` | contracts | DDB entities and conditional version API |
| Map Editor Agent | `feat/map-editor` | `apps/web/src/features/editor/**` | contracts | 2D geometry editing and save UX |
| Simulation Agent | `feat/simulation` | `containers/sumo-runner/**`, `services/simulation/**` | contracts, geodata | network preparation, deterministic runs, metrics/trajectory export |
| Cloud Workflow Agent | `feat/workflow` | `services/orchestration/**`, `infrastructure/cdk/**` | contracts, simulation | Step Functions, ECS, IoT, IAM, S3/DDB infrastructure |
| Playback Agent | `feat/playback` | `apps/web/src/features/playback/**` | contracts | 3D traffic visual and MQTT progress |
| Planning AI Agent | `feat/planning-agent` | `services/agents/planning/**` | contracts, persistence | Strands+AgentCore planning tools, structured patches |
| Evaluation AI Agent | `feat/evaluation-agent` | `services/agents/evaluation/**` | contracts, simulation | comparable-run validation and evidenced analysis |
| Integration Agent | `feat/end-to-end` | `tests/e2e/**` | all | scenario flow, UI test and reproducibility |

## Sequence / gates
- **Gate A:** contracts merged, fixture validated, no producer/consumer divergence.
- **Gate B:** save study area and scenario version, reload exact same data, edit one direction/signal/transit route with deterministic checks.
- **Gate C:** local SUMO simulation from fixture works, Fargate ARM64 image builds, Step Functions ECS integration deployed with explicit approval.
- **Gate D:** authorized MQTT progress arrives, S3 trajectory replay works in MapLibre 3D + Three.js.
- **Gate E:** Planning Agent proposes *validatable* patch; Evaluation Agent cites actual comparable SUMO results.
- **Gate F:** automated full demo and screenshots, cost limits and service cleanup documented.

## Copyable Kiro Web delegation prompt
> Work only on the feature spec at `.kiro/specs/<FEATURE>/` on a fresh branch. Read all project steering and `docs/DATA_MODEL.md` first. Respect path ownership in `docs/KIRO_WEB_EXECUTION.md`. Implement requirements, design and tasks; produce tests and fixtures; run feasible checks. Do not edit shared contracts without a dedicated PR, deploy infrastructure, or add paid services without approval. Open a PR with requirement-to-test traceability and honest limitations.
