# SimTJ City

**Simulator of Traffic Jam, City version.** A traffic intervention sandbox over real Tijuana street geometry. Pick a study area in Zona Río, change street directions, signal timing or bus routes on a 2D map, save the change as an immutable scenario version, run a SUMO microsimulation in AWS, replay every vehicle in 3D, and compare a candidate against its baseline.

SimTJ City explores the *potential* effects of a change. It does not predict or certify real-world outcomes: the traffic demand is synthetic and every result is a simulation, and the app labels both.

- **Live app (dev):** https://dev.simtjcity.forkork.com. Accounts are created by an Admin; there is no self sign-up.
- **Kiroween 2026 write-up:** [KIROWEEN.md](KIROWEEN.md) explains how the project was built with Kiro.

## What you can do

1. **Choose a study area.** Drag a box of up to 4 km² inside a fixed Zona Río rectangle. The app builds the OSM-derived SUMO network, checks its topology, and creates a default synthetic demand revision.
2. **Edit the network in 2D (MapLibre).** Reverse or change a street's direction, retime traffic-signal phases, and edit transit routes, stops and headways.
3. **Save a scenario version.** Each save is an immutable patch set tied to one exact network revision. Versions branch and never overwrite.
4. **Run SUMO.** Step Functions starts the SUMO container on ECS Fargate (ARM64). Progress and sampled live vehicle positions arrive over authenticated MQTT (AWS IoT Core).
5. **Replay in 3D.** MapLibre building extrusions with Three.js vehicles, driven by the SUMO trajectories stored in S3. The view always shows whether it is `LIVE` or `REPLAY`.
6. **Compare.** A comparability gate blocks runs with a different network, demand, seed, duration or engine version. Comparable runs get deterministic deltas for mean travel time, mean waiting time, total delay, throughput and mean stop count.
7. **Ask the AI.** Two Strands product agents run on Amazon Bedrock AgentCore. The **planning agent** proposes patch sets and **Spín**, the in-app AI Helper, can edit scenarios through validated, user-approved API writes. The **evaluation agent** explains finished comparisons and cites the computed metrics. No AI change becomes a scenario version without human approval and mechanical validation.

## Architecture

| Layer | Technology |
|---|---|
| Web app | React 18, TypeScript (strict), Vite, Tailwind CSS 4, MapLibre GL JS, Three.js |
| API | API Gateway + Lambda (Node.js 24 and Python 3.12) |
| Simulation | Step Functions Standard (`ecs:runTask.sync`) → ECS Fargate Linux ARM64 running SUMO |
| Realtime | AWS IoT Core, MQTT over WSS, per-user/project/run topic authorization |
| Storage | S3 for all bulk data (GeoJSON, OSM, SUMO networks, trajectories, metrics, reports); DynamoDB for metadata only. No relational database. |
| AI | Python Strands agents on Amazon Bedrock AgentCore Runtime |
| Auth | Amazon Cognito, passwordless email one-time code through Amazon SES |
| Infrastructure | AWS CDK v2 (TypeScript), deployed by GitHub Actions to `us-west-2` |

The architecture diagram is in [`docs/diagrams/simtj-city-aws-architecture.drawio`](docs/diagrams/simtj-city-aws-architecture.drawio). The decision register (ADRs) is in [`docs/ARCHITECTURE_V2.md`](docs/ARCHITECTURE_V2.md).

## Repository layout

```
apps/web/                  React SPA: editor, playback, realtime and comparison features
packages/contracts/        Zod source of truth, generated JSON Schema and Pydantic models
packages/geospatial/       GeoJSON validation, projection, topology checks
packages/scenario-engine/  Patch set model, apply/undo, validation
packages/demand/           Synthetic demand builder (Python, sumolib)
packages/playback/         Trajectory decoding, simulation clock, interpolation
services/api/              Lambda handlers: projects, areas, scenarios, versions
services/simulation/       Run lifecycle and result-manifest validation
services/realtime/         IoT Core topic authorization and event publishing
services/comparison/       Comparability gate and metric deltas
services/agents/           Planning and evaluation product agents (Strands, AgentCore)
containers/sumo-runner/    SUMO image, Linux ARM64
infrastructure/cdk/        CDK app, one file per stack
tests/e2e/                 Playwright vertical-slice tests
fixtures/zona-rio/         Small license-cleared OSM + SUMO reference area
.kiro/                     Specs, steering, custom agents, hooks and skills used to build this repo
```

Path ownership and naming rules are in [`.kiro/steering/structure.md`](.kiro/steering/structure.md).

## Local development

Requirements: Node 24 (`.nvmrc`), pnpm, Python 3.12 with [uv](https://docs.astral.sh/uv/).

```bash
pnpm install          # workspace dependencies
uv sync               # Python dependencies
pnpm dev              # run the web app locally
pnpm test             # TypeScript unit tests, single run
uv run pytest         # Python unit tests
pnpm lint && pnpm typecheck
pnpm --filter infrastructure synth   # cdk synth, no credentials needed
```

Deploys go through the manual GitHub `deploy` workflow from `main`:

```bash
gh workflow run deploy.yml -R armandovalenz/simtjcity --ref main -f environment=dev -f stacks=all
```

## Read first

1. `.kiro/steering/product.md`, `tech.md`, `structure.md`, `glossary.md`
2. `docs/AIDLC_SPEC_MAP.md` (spec order, gates, product decisions D-01 to D-15)
3. `docs/ARCHITECTURE_V2.md`, `docs/DATA_MODEL.md`, `docs/CONTRACT_EXAMPLES.md`
4. `docs/ACCESS_CONTROL.md`, `docs/BeforeDeployment.md`
5. `.kiro/specs/<spec>/requirements.md`

## Hard constraints

The study area is geographically bounded, and baseline demand is labeled synthetic until measured data is obtained. The OSM network gets an external margin and topology checks. Scenario changes are immutable JSON patch sets, and feature IDs are tied to an exact network revision. 3D playback uses real SUMO trajectories and deterministic timing, not placeholder animation. AI suggestions require human approval and mechanical validation, and AI evaluation must cite computed metrics. MQTT is neither the database nor the transport for full trajectories. All data is private to its project unless explicitly shared.

## Estimated AWS cost

> **These are estimates, not measured numbers.** The `dev` environment is deployed, but no full month of cost has been recorded yet. Fill the [Measured table](infrastructure/cdk/README.md#measured) after the first month of real usage. The project configures a **$100/month budget alert** for both `dev` and `demo` in `cdk.json`.

All estimates assume `us-west-2`, a small active tester group, and MVP-scale usage (~10–30 simulation runs/day in `dev`, ~2–5 in `demo`).

### Service-by-service

| Service | Dev (est./mo) | Demo (est./mo) | Notes |
|---|---:|---:|---|
| ECS Fargate ARM64 (SUMO runs) | $15–45 | $5–15 | **#1 cost driver.** Scales linearly with run count × duration. ARM64/Graviton saves ~20% vs x86. |
| Amazon Bedrock + AgentCore | $3–15 | $3–15 | Depends on model choice and AI request volume. |
| Lambda (all functions) | $1–3 | $1–3 | ~30 functions; low invocation cost at MVP scale. |
| CloudWatch logs | $1–4 | $1–3 | All Lambda + Fargate + Step Functions logs. Scales with verbosity. |
| MapTiler vector tiles | $0–5 | $0–10 | Free tier: 100k map loads/month. Likely free early on. |
| Step Functions Standard | $0–1 | $0–1 | ~20 state transitions/run at $0.025/1k. Negligible. |
| S3 (trajectories, GeoJSON, SUMO) | $0–2 | $0–2 | Negligible at MVP. Add a lifecycle rule before accumulating thousands of runs. |
| DynamoDB (metadata only) | $0–1 | $0–1 | On-demand; MVP volume stays near free tier. |
| CloudFront + ACM (SPA) | $0–1 | $0–1 | Static assets; within CloudFront free tier. |
| Route 53 | ~$0.50 | ~$0.50 | $0.50/hosted zone/month (shared `forkork.com` zone). |
| AWS IoT Core | $0–1 | $0–1 | Run-status messages; within 250k/month free tier. |
| Cognito + SES (auth email) | $0–1 | $0–1 | Admin-created users only; within free tier for small groups. |
| **Total estimate** | **$20–80** | **$10–50** | **Within the $100/month budget alert at MVP scale.** |

### Key drivers and risks

- **ECS Fargate is the largest variable cost.** The default `maxRunDurationSeconds` is 7,200 s (2 hr). If most runs finish in 10–20 min, monthly cost drops to the low end of the range. Monitor `RunDuration` in CloudWatch and tune accordingly.
- **Bedrock model choice has an outsized effect.** A smaller model such as Claude Haiku costs roughly a tenth of Claude Sonnet per token. Model ARNs are set per environment in `cdk.json` (`bedrockModelArns`).
- **S3 trajectory accumulation is a slow-burn risk.** Each run writes trajectory chunks to S3. Add a lifecycle expiry rule (e.g. 90 days) before you have hundreds of stored runs.
- **No costs are measured yet.** Every number above is a hypothesis. See the [AWS Pricing Calculator](https://calculator.aws/pricing/2/calculator.html) for current per-unit rates. Record the real first-month cost in `infrastructure/cdk/README.md`.

## License

Copyright (C) 2026 Armando Valenzuela Castillo.

SimTJ City is licensed under the [GNU Affero General Public License v3.0](LICENSE). You may use, modify and share it, but you must keep the copyright notices and credit the project. If you run a modified version as a network service, you must also publish its complete source code under the same license. Commercial licenses without the AGPL obligations are available from the copyright holder. Attribution details and third-party licenses are in [NOTICE](NOTICE).
