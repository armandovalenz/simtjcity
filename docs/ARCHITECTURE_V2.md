# SimTJ City — Architecture v2.0

## Decision register
| ID | Decision | Reason | Risk |
|---|---|---|---|
| ADR-001 | OSM extract and GeoJSON + SUMO graph | Real geography and explicit ownership | Geometry/route mismatch |
| ADR-002 | MapLibre GL JS 2D + building extrusions; Three.js vehicles | SimCity-style but data-driven | Rendering performance |
| ADR-003 | S3 for all bulk data; DynamoDB for project/run metadata | Simple pay-per-use MVP | Spatial lookup requires bounded in-memory index |
| ADR-004 | Lambda + API Gateway for short requests | Simpler APIs | 15 minute Lambda invocation ceiling |
| ADR-005 | Step Functions Standard + ECS Fargate ARM64 | Native runTask.sync and long jobs | Task launch cost/latency |
| ADR-006 | AWS IoT Core authenticated MQTT over WSS | Live status and bounded samples | Ordering, reconnect, security |
| ADR-007 | Two Strands agents in Bedrock AgentCore Runtime | Specialized planning and evaluation | Model latency, governance |
| ADR-008 | Kiro Web agents working through contracts + PRs | Parallel execution without conflicts | Integration gaps |
| ADR-009 | Amazon SES for Cognito sign-in email from `noreply@forkork.com` through an SES domain identity with Easy DKIM, sandbox for early testing, email address identity as fallback | Cognito default email sender has a low daily limit and no custom sender address | SES sandbox limits, per-tester verification, sender reputation shared with the Kork_App on `forkork.com`, DMARC alignment of the Sender_Address |
| ADR-010 | MapTiler as the licensed vector tile provider | Hosted styles, fonts and glyphs with origin-restricted API key; already reserved by `docs/BeforeDeployment.md` | Third-party dependency and quota; key exposed in `/config.json`, protected by origin restriction not secrecy |
| ADR-011 | Web hosting on S3 + CloudFront with Origin Access Control, ACM in `us-east-1`, Route 53 alias records in the shared `forkork.com` zone | Static SPA hosting over private origin; ACM for CloudFront must live in `us-east-1`, and alias records resolve the custom domains | Shared hosted zone with the Kork_App; cross-region certificate forces an explicit synth-time region on the Web and Web_Cert stacks |
| ADR-012 | Tailwind CSS 4.3.5 (`tailwindcss` and `@tailwindcss/vite`, both pinned exactly; the plugin supports Vite 8, the repo uses 8.3.5) for the visual design system. The theme is CSS variables generated from the `design/DESIGN.md` tokens, with one source in `apps/web/src/shared`. No runtime CSS-in-JS and no inline `<style>`, so `style-src` keeps no `'unsafe-inline'`. React `style={}` attributes are governed by `style-src` (strictly `style-src-attr`) and are blocked without `'unsafe-inline'`; the 33 current uses migrate to classes. Fonts (Space Grotesk, Inter, optionally Atkinson Hyperlegible Next, all OFL) are self-hosted as WOFF2 under `apps/web`, so `style-src` and `font-src` need no Google Fonts origins. Contrast and focus rules from the accessibility P0 stay mandatory. `web-shell-agent` owns the Tailwind config, theme and shared components; feature agents use them inside their features and do not redefine tokens | Single token source and build-time CSS give a consistent, CSP-safe design system; self-hosting removes a third-party request and keeps font loading under our cache and CSP control | Bundle size growth from WOFF2 files and generated CSS (measure and record it); class-name drift between features, so use shared components and lint for arbitrary values; CSP breakage from any leftover inline style; OFL attribution must ship with the font files |
| ADR-013 | Live telemetry carries every vehicle. The per-sample vehicle cap is removed as a product limit. One telemetry sample may be split into numbered parts so each MQTT message stays under the IoT Core 128 KB payload limit (a worst-case part is sized to about 120 KB). Telemetry stays sampled (about every 2 wall seconds) and stays out of bulk transport: full trajectories remain in S3. A hard safety ceiling on parts per sample remains. Amends the "bounded samples" wording of ADR-006 | The user needs the whole traffic picture live, not the first 200 vehicles | IoT message cost and browser rendering load grow with vehicle count. Mitigation: measure payload bytes, message rate and fps at realistic and maximum counts, record them, and keep the safety ceiling |
| ADR-014 | 3D playback may draw vehicles, ambient pedestrians and pets with glTF/GLB models instead of box geometry. Models must be public domain (CC0) or another licence recorded and approved per asset, committed under `apps/web/src/features/playback/assets/` with a `LICENSES.md` naming source, author, licence and URL for every file. Models are loaded only when 3D playback opens (pedestrian and pet models only when the pedestrian toggle is on), never at app start. Rendering stays instanced: draw calls grow with model variants, not with vehicle or figure count. Vehicle models are scaled to the SUMO vType length of their class, each class keeps a distinct silhouette, and the model and colour for a vehicle or figure are chosen deterministically from its ID or seed. Pedestrians and pets stay decorative and labelled "not simulated". Supersedes the "no GLB models for MVP" rule in the `maplibre-threejs-overlay` skill | The product owner wants a convincing, SimCity-like street scene; recognisable cars, buses, motorcycles, people and dogs make the replay easier to read than boxes | Download size and GPU cost grow with models and animation (measure bundle bytes and fps, record them in `PERFORMANCE.md`); a mislabelled licence on a downloaded asset (keep the licence file per asset and reject unclear licences); realistic models could make simulated output look like observed reality (keep the SIMULATED, REPLAY and "not simulated" labels unchanged) |
| ADR-015 | AI Helper on the existing planning product agent: Amazon Bedrock AgentCore Memory (`AWS::BedrockAgentCore::Memory`, summary, semantic and user-preference strategies, expiring events) owned by the Agents_Stack; Claude Haiku 5.5 through its `us.` inference profile as the Helper model, behind an Amazon Bedrock Guardrail (`AWS::Bedrock::Guardrail` with a pinned `AWS::Bedrock::GuardrailVersion`: prompt-attack and content filters, PII anonymized or blocked, credential and token patterns blocked) that the planning runtime applies and that IAM requires on the Helper model grant; a Node `helper` Lambda behind three JWT-protected API routes that only forwards to the planning runtime | Conversation context across turns without a new datastore (DynamoDB stays metadata-only, S3 stays bulk); a smaller, cheaper model for chat; no new agent or runtime. Memory and runtime stay in the already approved AgentCore service | Memory holds user chat text, so it falls under the privacy rules (per-actor namespaces, 30-day event expiry, a clear endpoint); model and memory quotas are untested; the cross-Region profile routes to us-east-1 and us-east-2; the guardrail can block legitimate messages (false positives) and adds latency per turn, both to be measured on dev |
| ADR-016 | Dev-only demo accounts (exception to D-03): two Cognito users in `simtj-dev-users` with non-deliverable placeholder emails on the reserved `.invalid` domain (`demo.runner.01@demo.simtj.invalid` in `simtj-scenario-runner`, `demo.player.01@demo.simtj.invalid` in `simtj-player`), a permanent password as first factor through the existing choice-based `USER_AUTH` Public_Client (the pool already allows `PASSWORD`; no auth change). The web app signs in with `InitiateAuth` / `RespondToAuthChallenge` against `cognito-idp.<region>.amazonaws.com`, gated by the dev-only CDK key `demoPasswordLogin`, which adds `demoPasswordLogin: true` to the runtime config and that origin to the CSP `connect-src`; the key is rejected in `demo`, membership only in the demo project, credentials in Secrets Manager `/simtj/dev/auth/demo-users`, created and removed by operator scripts, no expiry. Never in `demo` or production; never Admin or Scenario Admin. Everyone else keeps email one-time-code sign-in | Presenters need working logins without a real mailbox for demos | Shared credentials, no MFA and no email recovery. Mitigations: least-privilege roles, dev only, scripted rotation, CloudTrail, session revocation with `scripts/revoke-user-sessions.sh`, scripted removal |
| ADR-017 | Spín (the AI Helper chat on the planning runtime) may request one delegation per turn to the planning or evaluation product agent. The Helper API is the hub: it creates a normal planning request or evaluation request under the caller's identity, role and daily limit, by invoking the existing request Lambdas. Spín's runtime gets no `InvokeAgentRuntime` permission on the other runtime, and the planning and evaluation agents still never call each other or Spín. Results are stored as Recommendation records in the Projects_Table (`RECOMMENDATION#`, `RECSRC#`, no new table). Behind the per-environment flag `SPIN_DELEGATION_ENABLED`, default off. Spec `.kiro/specs/spin-agent-delegation/`. | Users ask Spín for a plan or an evaluation in chat; reusing the request flows keeps one permission check, one daily limit and the existing guards (proposals stay unapproved, reports stay computed-tool) instead of a second path. | Delegated output relayed without its caveats; longer Helper turns against the 25 s agent timeout; a new cross-function invoke grant on the `helper` Lambda; the code, not IAM, limits Projects_Table sort keys to `RECOMMENDATION#`/`RECSRC#`. Flag off until the production gateway and every slice are merged. |

## Diagram
```mermaid
flowchart TB
  User[User Browser] --> React[React TS: Plan 2D and Experience 3D]
  React --> Map[MapLibre GL JS + Three.js]
  Map --> Tile[Licensed vector tile service]
  React --> Auth[Cognito Auth]
  React --> GW[API Gateway]
  GW --> API[Lambda Project/Area/Scenario API]
  API --> DB[(DynamoDB Projects/Simulations)]
  API --> Bucket[(S3 JSON GeoJSON OSM SUMO Playback)]
  API --> Planner[AgentCore Strands Planning Agent]
  API --> Evaluator[AgentCore Strands Evaluation Agent]
  Planner --> Model[Amazon Bedrock]
  Evaluator --> Model
  Planner --> Tools[Authorized scenario/network read tools]
  Evaluator --> Tools
  Tools --> API
  API --> SF[Step Functions Standard]
  SF -->|ecs:runTask.sync| SUMO[ECS Fargate ARM64 SUMO]
  SUMO --> Bucket
  SUMO --> IoT[AWS IoT Core MQTT]
  IoT -->|authenticated WebSocket| React
  SF --> DB
  React -->|presigned artifact downloads| Bucket
```

## Simulation state machine
`CREATED -> VALIDATING -> QUEUED -> PREPARING -> RUNNING -> FINALIZING -> SUCCEEDED` or `FAILED/CANCELLED`. A task exiting zero does not prove success; the manifest and metrics must validate. MQTT displays interim states; DynamoDB is authoritative. Implement idempotent run creation and monotonic state transitions. Step Functions must catch ECS failure, timeouts and missing manifest.

## Data boundaries
A selected study-area polygon is **not** a complete SUMO graph. Import with network buffer and validate topology; derive a demand snapshot with documented assumptions. Save source, conversion settings, network and transformed geometry separately. Use stable IDs scoped to a network revision. Edits include directional changes, signal timing, stops and public transit routes. Graph mutations may require regenerating SUMO routes, not just editing GeoJSON style.

## Real-time vs replay
MQTT transports `run.progress`, `run.stage`, `run.warning`, `run.completed` and optional sampled bounded vehicle telemetry. Immutable full trajectory chunks land in S3, available to deterministic replay via signed downloads. 3D mode visibly labels LIVE or REPLAY. Never stream unbounded frames through IoT Core.

## Development runtime vs product runtime
Kiro Web development agents write specs and code through isolated GitHub PRs. Product agents are two Python Strands processes running on AgentCore and using Amazon Bedrock; this is a separate multi-agent system. Kiro is not in the request execution path.
