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

## Estimated AWS cost

> **These are pre-deploy estimates, not measured numbers.** No environment has been deployed yet. Fill the [Measured table](infrastructure/cdk/README.md#measured) after the first month of real usage. The project configures a **$100/month budget alert** for both `dev` and `demo` in `cdk.json`.

All estimates assume `us-west-2`, a small active tester group, and MVP-scale usage (~10–30 simulation runs/day in `dev`, ~2–5 in `demo`).

### Service-by-service

| Service | Dev (est./mo) | Demo (est./mo) | Notes |
|---|---:|---:|---|
| ECS Fargate ARM64 (SUMO runs) | $15–45 | $5–15 | **#1 cost driver.** Scales linearly with run count × duration. ARM64/Graviton saves ~20% vs x86. |
| Amazon Bedrock + AgentCore | $3–15 | $3–15 | Depends on model choice and AI request volume. Placeholder model ARNs must be set before deploy. |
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
| **Total estimate** | **$20–80** | **$10–50** | **Well within the $100/month budget alert at MVP scale.** |

### Key drivers and risks

- **ECS Fargate is the largest variable cost.** The default `maxRunDurationSeconds` is 7,200 s (2 hr). If most runs finish in 10–20 min, monthly cost drops to the low end of the range. Monitor `RunDuration` in CloudWatch once deployed and tune accordingly.
- **Bedrock model choice has an outsized effect.** Claude Sonnet is powerful but not the cheapest option. If planning/evaluation latency allows, Claude Haiku cuts AI cost by ~10×. Set real model ARNs in `cdk.json` (`bedrockModelArns`) before the first deploy.
- **S3 trajectory accumulation is a slow-burn risk.** Each run writes trajectory chunks to S3. Add a lifecycle expiry rule (e.g. 90 days) before you have hundreds of stored runs.
- **No costs are measured yet.** Every number above is a hypothesis. See the [AWS Pricing Calculator](https://calculator.aws/pricing/2/calculator.html) for current per-unit rates (Bedrock pricing in particular changes frequently). After the first deploy, record the real first-month cost in `infrastructure/cdk/README.md`.
