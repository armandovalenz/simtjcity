---
inclusion: always
---

# Technical steering — SimTJ City

Locked architectural decisions, toolchain and commands. The reasoning behind each
decision is in the register in `docs/ARCHITECTURE_V2.md`.

## Locked stack

**Frontend**

- React 18+ with TypeScript, strict mode.
- MapLibre GL JS for 2D editing and 3D building extrusions.
- Three.js for vehicle overlays on top of the MapLibre scene.
- Tailwind CSS v4 via `@tailwindcss/vite` (pinned exactly, ADR-012) with a CSS-variable theme from `design/DESIGN.md` tokens, single source in `apps/web/src/shared`. No runtime CSS-in-JS, no inline `<style>` or `style={}`. Fonts self-hosted as WOFF2, no Google Fonts.
- Licensed vector tiles from a provider. Never copy or cache tiles into S3 or git.

**Geospatial**

- OSM-derived geography, compliant sourcing and attribution.
- GeoJSON in WGS84 with `[longitude, latitude]` ordering, always.
- SUMO networks require an explicit projection and graph topology validation.
  SUMO local x/y never travels across an API boundary without conversion.
- Full rules — buffering, topology gates, ID provenance, licensing, tooling — are
  in `geospatial.md`, which loads when you touch geospatial or SUMO paths.

**Storage**

- **S3** holds all bulk data: GeoJSON, OSM extracts, SUMO networks, configs,
  trajectories, metrics, reports. Keys are immutable; see `docs/DATA_MODEL.md`.
- **DynamoDB** holds metadata only: projects, areas, scenarios, versions, run
  state, AI request references. It is the authoritative state store.
- No Aurora, no PostgreSQL, no PostGIS in MVP.
- DynamoDB items stay under 400KB — bulk payloads go to S3 with a pointer.

**Compute and orchestration**

- API Gateway + Lambda for short request/response operations.
- Step Functions **Standard** with `ecs:runTask.sync` for the simulation workflow.
- ECS Fargate, Linux **ARM64** (Graviton), running the SUMO image.
- AWS IoT Core, authenticated MQTT over WSS, for run status and sampled live
  telemetry that carries every vehicle (ADR-013). One sample may be split into
  parts so each message stays under the IoT Core 128 KB payload limit, with a
  safety ceiling on parts. Full trajectories go to S3 — MQTT is neither database
  nor bulk transport.

**AI**

- Two separate Python Strands agents on Amazon Bedrock AgentCore Runtime:
  planning and evaluation. They reach data through least-privilege API tools.
  Planning requests and evaluation are read-only, with a separate explicit
  approval endpoint for applying changes.
- Spín, the AI Helper chat, runs on the planning runtime and is not read-only.
  It can edit scenarios and traffic signal cycles through validated, user-approved
  API writes.
- These are product runtime agents, distinct from Kiro development agents.
- Grounding, approval and comparability rules are in `ai-agents.md`, which loads
  under `services/agents/`.

**Infrastructure**

- AWS CDK v2 in TypeScript. No console-authored resources.
- Least-privilege IAM, private buckets, per-user/project/run IoT topic
  authorization, presigned or CloudFront-scoped artifact access.

## Toolchain and versions

| Concern | Choice | Why |
|---|---|---|
| Monorepo | pnpm workspaces | TS packages + apps with strict dependency isolation |
| Node | 24 LTS, pinned in `.nvmrc` | Lambda ships `nodejs24.x`; Node 26 has no Lambda runtime yet |
| Python | 3.12, managed with `uv` | Lambda ships `python3.12`; Strands requires 3.10+; widest geospatial wheel coverage |
| TS tests | Vitest | Fast, Vite-native for the web app |
| Python tests | pytest | — |
| Property-based tests | `fast-check` (TS), `hypothesis` (Python) | Mandatory; rules in `testing.md` |
| E2E | Playwright | — |
| TS lint/format | ESLint 9 flat config + Prettier | — |
| Python lint/format | ruff | — |
| Styling | Tailwind CSS 4.3.5 + `@tailwindcss/vite` 4.3.5 | ADR-012; build-time CSS keeps the CSP free of `'unsafe-inline'` for styles |
| IaC | AWS CDK v2 | ADR-008 |

Target region: **`us-west-2`** (Oregon). It carries AgentCore Runtime, Bedrock,
IoT Core and Fargate ARM64. Do not hardcode it — read it from CDK context and
environment.

## Commands

> No application code exists yet. These are the command contracts the first
> scaffold PR must satisfy; every spec's definition-of-done refers to them. If a
> scaffold needs to deviate, update this file in the same PR.

```bash
pnpm install                  # install all workspace dependencies
pnpm dev                      # run the web app locally
pnpm build                    # build all workspaces
pnpm test                     # unit tests, single run (never watch mode)
pnpm lint                     # ESLint across workspaces
pnpm typecheck                # tsc --noEmit across workspaces
pnpm format                   # Prettier write
pnpm format:check             # Prettier check only, no write (CI gate)

pnpm --filter @simtj/contracts build     # regenerate JSON Schema + Pydantic models
pnpm --filter @simtj/web test            # scope to one workspace

uv sync                       # install Python dependencies
uv run pytest                 # Python unit tests
uv run ruff check .           # Python lint
uv run ruff format .          # Python format
uv run ruff format --check .  # Python format check only, no write (CI gate)

pnpm --filter infrastructure synth       # cdk synth, no credentials needed
pnpm --filter infrastructure diff        # cdk diff against deployed stacks

pnpm test:e2e                 # Playwright, requires local fixtures
```

Use `--run` or equivalent single-shot flags in all automation. Never start watch
processes or dev servers from an agent session.

## Engineering invariants

- **Validate at every boundary** against the versioned schemas in
  `packages/contracts`. Reject unknown operation types and unbounded payloads.
- **Write S3 first, then the DynamoDB pointer** via conditional write. Reconcile
  or clean up stranded artifacts on failure.
- **Idempotency keys on every write** that creates a run or a version.
  Monotonic version numbers, conditional writes, no overwriting immutable objects.
- **Stable IDs are scoped to a network revision.** Preserve the OSM → SUMO
  lane/junction ID mapping, including provenance for generated IDs.
- **Exit code zero is not success.** Validate the result manifest, checksums and
  required metric files before marking a run SUCCEEDED.
- **Errors are machine-readable**: stable code, message, `correlationId`,
  retryability — with no internal details leaked.
- **Correlation IDs survive the whole chain**: API → Step Functions → ECS → S3.
- **Logs are sanitized.** No tokens, secrets, full user prompts or PII. Log
  `requestId`, `projectId`, `scenarioVersionId`, `runId`, durations, failure category.
- **Measure, don't assume.** Performance targets are hypotheses until a measured
  number is recorded. Report actual fps, latency, memory and cost. The full
  testing and evidence standard is in `testing.md`.

## Changing a locked decision

Adding a service or overriding anything above requires a new row in the decision
register in `docs/ARCHITECTURE_V2.md` (continue the `ADR-0NN` sequence with
decision, reason and risk), in its own PR, before the implementing code. Services
not listed in this file are not approved by default.
