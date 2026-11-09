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
