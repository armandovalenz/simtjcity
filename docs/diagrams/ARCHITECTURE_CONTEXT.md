# Architecture context for diagrams

The single source to read before drawing or updating a SimTJ City architecture
diagram. It lists what exists on `main`, how the parts connect, and the drawing
rules, so a diagram can be produced without re-reading the CDK app.

- **Reflects:** `main` at `31ad2b6`, 2026-12-01.
- **Diagram file:** `docs/diagrams/simtj-city-aws-architecture.drawio` (last
  regenerated 2026-11-01, so it predates everything in "Changes since the
  current diagram").
- **Facts come from code.** Every item below names its source file. If code and
  this file disagree, code wins; update this file in the same PR as the diagram.

## How to use this file

Prompt recipe for a future diagram task:

1. Load the skills `aws-drawio-architecture-diagrams` and
   `drawio-aws-quality-critique` (`.kiro/skills/drawio-aws-quality-critique/SKILL.md`).
2. Read this file. Draw only what is listed here; anything not listed is
   unconfirmed and stays off the diagram.
3. Update only the pages a change touches (see "Pages").
4. Run the checker and the routing pass:
   ```bash
   python3 docs/diagrams/tools/critique_drawio.py docs/diagrams/simtj-city-aws-architecture.drawio
   ```
   The routing-verification script is in the critique skill. Both must pass.
5. Diff the `resIcon` set before and after; explain every removal in the PR.

## Drawing rules (summary)

The critique skill is the contract; these are the rules most often broken.

- AWS icons are 60×60, `aspect=fixed`, never resized. Labels sit below the tile:
  at most 2 lines of 26 characters. Detail goes in a note or the legend.
- Every `resourceIcon`: `strokeColor=#ffffff;gradientDirection=north;` plus the
  category colours below. No `shadow=1` on any `mxgraph.aws4.*` cell.
- Pitch between icon centres: ≥ 160 px horizontal, ≥ 150 px vertical. Leave
  ≥ 40 px corridors between groups for long edges.
- Edges: `rounded=1;jettySize=auto;`; primary flow `strokeWidth=2`; returns
  `dashed=1;dashPattern=8 4;`; async visually distinct; labels with
  `labelBackgroundColor=#FFFFFF`. Over ~35 edges on a page: split the page.
- An edge that would cross 2+ icon rows is drawn stack-to-stack; the
  per-component wiring goes on a drill-down page.
- `background="none"`, a content layer plus an annotations layer (title, legend,
  notes), numbered flow markers on the primary path.
- Stacks are logical boundaries: plain rect, `container=1;collapsible=0;`, no
  `grIcon`. Only real AWS boundaries (Cloud, Region, VPC, subnet) use `grIcon`.

### Stencils

Known-good names (the checker's `KNOWN_STENCILS`). Add a new name to the checker
in the same change after confirming it in draw.io `Sidebar-AWS4.js` /
`Sidebar-AWS4b.js`.

| Service | `resIcon` | Category |
|---|---|---|
| API Gateway | `api_gateway` | Networking |
| Lambda | `lambda` | Compute |
| Step Functions | `step_functions` | Application integration |
| ECS / Fargate | `ecs`, `fargate` | Compute |
| ECR | `ecr` | Compute |
| S3 | `s3` | Storage |
| DynamoDB | `dynamodb` | Database |
| CloudFront | `cloudfront` | Networking |
| Cognito | `cognito` | Security |
| ACM | `certificate_manager_3` | Security |
| IAM | `identity_and_access_management` | Security |
| SES | `simple_email_service` | Application integration |
| SNS / SQS / EventBridge | `sns`, `sqs`, `eventbridge` | Application integration |
| CloudWatch | `cloudwatch_2` | Management |
| Systems Manager (Parameter Store) | `systems_manager` | Management |
| Budgets | `budgets_2` | Management |
| IoT Core | `iot_core` | Machine learning colours (per skill) |
| Bedrock | `bedrock` | Machine learning |
| Bedrock AgentCore | `bedrock_agentcore` | Machine learning |
| VPC | `vpc` | Networking |

Not yet in the checker, needed for the current architecture: **Bedrock
Guardrails** and **Secrets Manager**. Verify their names upstream before use;
until then draw them as a labelled note, not a guessed icon.

Category colours (`fillColor` / `gradientColor`): Compute `#D05C17`/`#F78E04`;
Storage `#277116`/`#60A337`; Database `#3334B9`/`#4D72F3`; Networking
`#5A30B5`/`#945DF2`; Security `#C7131F`/`#F54749`; Application integration and
Management `#BC1356`/`#F54749`; Machine learning `#116D5B`/`#4AB29A`.

## Labels and vocabulary

Labels follow `.kiro/steering/glossary.md`:

- **study area**, **network revision**, **demand revision**, **scenario**,
  **scenario version**, **patch set**, **operation**, **run**, **baseline**,
  **candidate**, **result manifest**.
- **product agent** (planning, evaluation) vs. **development agent** (Kiro).
  Never a bare "agent".
- **Spín** is the AI Helper chat. It runs on the planning product agent; it is
  not a third agent.
- Truthfulness labels where data is shown: demand is **synthetic**, output is
  **simulated**, live view is **LIVE** vs **REPLAY**.

## Inventory

### External actors and services

| Node | Draw as | Notes | Source |
|---|---|---|---|
| User (browser) | `users` dedicated shape | Admin-created users only, no self sign-up (D-03) | `docs/ACCESS_CONTROL.md` |
| Browser SPA | plain rect `#F2F3F3` | React 18, MapLibre 2D, Three.js 3D | `apps/web` |
| MapTiler | plain rect `#FFF7E6` (external paid) | Vector style `streets-v2` and terrain `terrain-rgb-v2`. Fetched by the browser; the key is added client-side. Never cached in S3 (ADR-010) | `infrastructure/cdk/cdk.json`, `apps/web/src/shared/map` |
| GitHub Actions | plain rect `#F2F3F3` | OIDC to the CI roles; `deploy.yml` reads `*_IMAGE_DIGEST` repo variables | `.github/workflows/deploy.yml` |
| OpenStreetMap | plain rect `#F2F3F3` | Source of network revisions (ADR-001) | `packages/geospatial/prep` |

### Stacks and their resources

Stacks are created in `infrastructure/cdk/bin/app.ts`, in this order:
Images, Network, Storage, Metadata, Cost, WebCert, Auth, Agents, Realtime,
Simulation, Api, Web, Observability, CiAccess. Physical names are
`SimTJ-<Env>-<Stack>`.

| Stack | Resources to draw | Source |
|---|---|---|
| **Images** | ECR `simtj-<env>-sumo-runner` | `lib/stacks/images-stack.ts` |
| **Network** | VPC, 2 AZs, **no NAT**; one security group; flow log; S3 gateway endpoint | `lib/stacks/network-stack.ts` |
| **Storage** | S3 Artifact_Bucket (all bulk data, ADR-003) | `lib/stacks/storage-stack.ts` |
| **Metadata** | DynamoDB `Projects` and `Simulations` (TableV2) | `lib/stacks/metadata-stack.ts` |
| **Cost** | AWS Budget; Parameter Store limits and flags | `lib/stacks/cost-stack.ts` |
| **WebCert** | ACM certificates in `us-east-1` | `lib/stacks/web-cert-stack.ts` |
| **Auth** | Cognito user pool (email one-time code), groups per role, managed login branding; SES email identities; SNS bounce topic; `pre-token` Lambda; Secrets Manager secret for dev demo users (ADR-016); Route 53 records | `lib/stacks/auth-stack.ts` |
| **Agents** | AgentCore runtimes **planning** and **evaluation**; AgentCore **Memory** for Spín (30-day events; summary, semantic, preference strategies); Bedrock **Guardrail** + pinned version; ECR `simtj-<env>-planning`, `simtj-<env>-evaluation` | `lib/stacks/agents-stack.ts` |
| **Realtime** | IoT Core endpoint; custom authorizer + `iot-authorizer` Lambda; IoT logging | `lib/stacks/realtime-stack.ts` |
| **Simulation** | ECS cluster; Step Functions **RunMachine**, **NetworkPrepMachine**, **DemandBuildMachine** (Standard); Fargate tasks SUMO run, network-prep, demand-build (ARM64); Lambdas below; EventBridge rule on Step Functions execution status → `run-reconciler`; SQS DLQ | `lib/stacks/simulation-stack.ts` |
| **Api** | HTTP API with Cognito JWT authorizer, custom domain + certificate, Route 53 records; request Lambdas (below); AI Lambdas; worker DLQs (SQS); EventBridge rule; Parameter Store API base URL (read by the product agents) | `lib/stacks/api-stack.ts` |
| **Web** | S3 web bucket, CloudFront with Origin Access Control, CloudFront function, response-headers policy (CSP), `config.json` deployed as an object, Route 53 records | `lib/stacks/web-stack.ts` |
| **Observability** | CloudWatch alarms, metric filter, SNS alarm topic with email subscription | `lib/stacks/observability-stack.ts` |
| **CiAccess** | GitHub OIDC provider; diff (plan) and deploy roles per environment | `lib/stacks/ci-access-stack.ts` |

### Lambda components

From `services/api/scripts/function-map.json`, `infrastructure/cdk/lib/routes.ts`
and the Simulation stack. Group them by stack on the diagram, not one icon each
on the overview page.

| Stack | Components |
|---|---|
| Api (request) | `project`, `project-delete-api`, `project-delete-worker`, `membership`, `area`, `zone-set`, `demand-input`, `default-demand`, `version`, `approval`, `artifact-access`, `allowlist-admin`, `helper`, `orphan-sweeper` |
| Api (AI, Python) | `planning-api`, `planning-worker`, `evaluation-api`, `evaluation-worker` |
| Api (comparison) | `comparison` (the only producer of metric deltas) |
| Simulation | `run-create`, `run-read`, `run-cancel`, `run-validator`, `run-finalizer`, `run-failure-handler`, `run-reconciler`, `network-prep-failure`, `demand-build-failure`, `default-demand-trigger` |
| Auth | `pre-token` |
| Realtime | `iot-authorizer` |

### Routes by component

From `infrastructure/cdk/routes.generated.json`. All are behind the Cognito JWT
authorizer.

| Component | Routes |
|---|---|
| `project` | `GET/POST /projects`, `GET /projects/{projectId}` |
| `project-delete-api` | `DELETE /projects/{projectId}`, `GET …/deletion` |
| `membership` | members list, add, get, update, remove |
| `allowlist-admin` | `/admin/users` list, create, disable, enable, role |
| `area` | study areas list, create, get; `GET /fixture-boundary` |
| `zone-set` | zone sets list, create, get |
| `demand-input` | demand builds create, get; demand revisions list, get |
| `default-demand` | `POST …/areas/{areaId}/default-demand` |
| `version` | scenarios list, create, get; scenario versions list, create, get; demand switch |
| `artifact-access` | presigned reads of network revision, zone set, demand revision, scenario version and transit catalog artifacts; feature index |
| `helper` (Spín) | `POST …/ai/helper/chat`, `GET …/ai/helper/memory`, `POST …/ai/helper/memory/clear` |
| `planning-api` | planning requests create, get |
| `evaluation-api` | evaluation requests list, create, get |
| `approval` | `POST …/ai/proposals/{proposalId}/candidates/{candidateId}/approve` and `…/reject` |
| `comparison` | comparisons create, get, list |
| `run-create`, `run-read`, `run-cancel` | `POST /runs`; `GET /runs/{runId}`, `…/results`, `GET /scenarios/{scenarioId}/runs`; `POST /runs/{runId}/cancel` |

### Data stores

**DynamoDB** (`docs/DATA_MODEL.md`). Metadata only, items under 400 KB.

| Table | Keys to show |
|---|---|
| `Projects` | `PROJECT#`/`META`, `MEMBER#`, `AREA#`, `SCENARIO#`; `SCENARIO#`/`VERSION#`; `DEMAND#` pointers; `PROPOSAL#`/`META` and `PROPOSAL#`/`DECISION#`; `AIRATE#<sub>`/`DAY#<date>` (daily AI limit); `IDEMP#` (idempotency) |
| `Simulations` | `RUN#`/`META` (authoritative run state); GSI1 `SCENARIO#`/`STARTED#` |

**S3 Artifact_Bucket** prefixes (`docs/DATA_MODEL.md`):

- `projects/{p}/areas/{a}/revisions/{net}/`: boundary, source OSM, roads,
  SUMO network, network-id-index, feature-index, sidewalks, manifest.
- `projects/{p}/areas/{a}/zone-sets/{z}/`: zones, TAZ, manifest.
- `projects/{p}/demand/{d}/`: demand manifest, OD inputs, vTypes.
- `projects/{p}/scenarios/{s}/versions/{v}/`: `interventions.json` (the patch
  set; the file name stays, the concept is "patch set").
- `projects/{p}/runs/{r}/`: inputs, outputs (result manifest, metrics,
  trajectories, `runner-failure.json`).
- `projects/{p}/ai/{requestId}/result.json`: planning and Spín proposals.
- `projects/{p}/comparisons/{c}/result.json`.
- `transit/catalogs/…`: citywide transit catalog (display and manifest).

**AgentCore Memory**: Spín conversation events (30 days) and long-term
summary, semantic and preference records. Only the planning runtime role may use
it (IR-045).

**IoT Core topics**: `simtj/<env>/projects/<projectId>/runs/<runId>/…`.
Status and sampled telemetry only; telemetry may be split into parts under the
128 KB limit (ADR-013). Full trajectories go to S3.

## Flows

Number these on the overview page. Solid = request/response, dashed = return,
async in the async edge style.

1. **Load the app.** Browser → CloudFront → Web bucket (SPA and `config.json`).
2. **Map tiles.** Browser → MapTiler directly (style, vector tiles,
   terrain-rgb). External, licensed, not cached in AWS.
3. **Sign in.** Browser → Cognito (email one-time code sent by SES; dev also
   allows the ADR-016 demo password). `pre-token` Lambda shapes the role claim.
4. **API calls.** Browser → API Gateway (JWT) → request Lambdas →
   DynamoDB + S3. Writes are **S3 object first, then the DynamoDB pointer** with
   a conditional write.
5. **Study area preparation.** `area` → NetworkPrepMachine → Fargate
   network-prep (OSM to SUMO, reads the transit catalog) → network revision
   artifacts in S3 → `network-prep-failure` on error.
6. **Synthetic demand.** `default-demand` / `default-demand-trigger` /
   `demand-input` → DemandBuildMachine → Fargate demand-build → demand revision
   in S3 → `demand-build-failure` on error.
7. **Run a simulation.** `run-create` → RunMachine: `run-validator`
   (patch set check) → Fargate SUMO task (`ecs:runTask.sync`) →
   `run-finalizer` (verifies the result manifest before SUCCEEDED). Any error →
   `run-failure-handler`. EventBridge execution status → `run-reconciler`
   (backstop).
8. **Live progress.** SUMO task → IoT Core (MQTT) → browser over WSS, through
   the custom authorizer.
9. **Spín.** `helper` Lambda → planning AgentCore runtime (Memory, Guardrail,
   Bedrock model). The runtime's read-only tools call the API (base URL from
   Parameter Store). When Spín drafts an edit, the `helper` Lambda validates it,
   writes the S3 artifact, then one transaction with the `PROPOSAL#` pointer and
   the `AIRATE#` counter.
10. **Accept or reject.** Browser → `approval` → **approve** writes a new
    scenario version (`createdBy.kind = AI_APPROVED`) and a `DECISION#` record;
    **reject** writes only the `DECISION#` record.
11. **Planning requests.** `planning-api` → `planning-worker` → planning
    runtime (Output_Guard) → `PROPOSAL#` pointer and S3 artifact.
12. **Evaluation.** `comparison` computes deltas (comparability gate) →
    `evaluation-api` → `evaluation-worker` → evaluation runtime, which cites the
    computed numbers and never recomputes them.
13. **Artifact reads.** Browser → `artifact-access` → presigned S3 GET.
14. **Deploy.** GitHub Actions (OIDC) → CiAccess roles → `cdk deploy`; images
    by digest from `*_IMAGE_DIGEST` repo variables (ECR).

## Pages

The current file has 4 pages. This is the recommended set; keep each under
~35 edges.

| # | Page | Shows | Flows |
|---|---|---|---|
| 1 | System overview | Actors, every stack as a group, data stores, stack-to-stack edges | 1–4, 7–9, 13 (summarised) |
| 2 | Simulation run lifecycle | RunMachine states, SUMO task, S3 and Simulations writes, IoT, reconciler; the run state list `CREATED → VALIDATING → QUEUED → PREPARING → RUNNING → FINALIZING → SUCCEEDED`, or `FAILED` / `CANCELLED` | 7, 8 |
| 3 | AI: Spín, product agents, approval, comparison | `helper`, planning and evaluation Lambdas, two runtimes, Memory, Guardrail, Bedrock, proposal keys, approve/reject, comparison | 9–12 |
| 4 | Study area, network prep and demand *(new)* | NetworkPrep and DemandBuild machines and tasks, zone sets, transit catalog, artifact-access | 5, 6, 13 |
| 5 | CDK stacks and deploy order | Stack dependency order, CI roles, image digests | 14 |

## Changes since the current diagram (2026-11-01)

To add:

- **Spín (ADR-015):** `helper` Lambda and its 3 routes; AgentCore Memory;
  Bedrock Guardrail; the Helper model (dev uses Claude Haiku 4.5 through an
  inference profile because Haiku 5.5 is account-gated,
  `docs/runbooks/ai-helper.md`).
- **Proposal persistence:** `helper` writes the S3 artifact, then
  `PROPOSAL#` + `AIRATE#` in one transaction.
- **Reject route** on the `approval` Lambda, and `DECISION#` records.
- **Study area and demand:** `zone-set`, `demand-input`, `default-demand`,
  `default-demand-trigger`, NetworkPrepMachine, DemandBuildMachine, their
  failure Lambdas and Fargate tasks (page 4).
- **Transit catalog** artifacts under `transit/catalogs/` and the
  `artifact-access` route that reads them.
- **MapTiler terrain** (`terrain-rgb-v2`) beside the style, both external.
- **Dev demo users** (ADR-016): Secrets Manager secret in Auth.
- **Live telemetry parts** (ADR-013) on the IoT edge label.

No infrastructure change, so not drawn: traffic signal add/remove operations,
editor context menus, the 3D sky/terrain/buildings visuals, and the
launcher-avoid UI fix.

## Not confirmed from code

Leave these off the diagram or mark them as a note until checked:

- The exact Bedrock model behind the planning and evaluation runtimes
  (`config.bedrock.inferenceProfileId`; the 2026-11-01 diagram says Claude
  Sonnet).
- What the Api stack's EventBridge rule triggers (likely the `orphan-sweeper`
  schedule).
- Which ACM certificates the two WebCert certificates cover.
- Stencil names for Bedrock Guardrails and Secrets Manager.
- The Spín sessions store and location context (Requirement 18) are a **spec
  only** (draft PR #292). Do not draw them until implemented.

## Refreshing this file

Re-run these on `main` and update the tables that changed:

```bash
# stack order
grep -oE "new [A-Za-z]+Stack\(" infrastructure/cdk/bin/app.ts
# routes by component
node -e 'const r=require("./infrastructure/cdk/routes.generated.json");const by={};for(const x of r.routes||r){(by[x.component]=by[x.component]||[]).push(x.path)}console.log(by)'
# Lambda components in services/api
cat services/api/scripts/function-map.json
# ADR register
grep -E "^\| ADR-0[0-9]+" docs/ARCHITECTURE_V2.md | cut -d'|' -f2-3
```

## Sources

`infrastructure/cdk/bin/app.ts`, `infrastructure/cdk/lib/stacks/*-stack.ts`,
`infrastructure/cdk/lib/routes.ts`, `infrastructure/cdk/routes.generated.json`,
`infrastructure/cdk/lib/permissions.ts`, `infrastructure/cdk/REQUESTS.md`,
`infrastructure/cdk/cdk.json`, `services/api/scripts/function-map.json`,
`docs/ARCHITECTURE_V2.md`, `docs/DATA_MODEL.md`, `docs/ACCESS_CONTROL.md`,
`docs/runbooks/ai-helper.md`, `.github/workflows/deploy.yml`,
`.kiro/steering/glossary.md`, `docs/diagrams/tools/critique_drawio.py`.
