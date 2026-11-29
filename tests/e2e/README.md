# @simtj/e2e

Integrated vertical-slice tests. Owner: `integration-owner`. Read-only elsewhere.
Findings for other owners: `FINDINGS.md`.

## Default-demand path (new study area to a ready "Preparación del área" panel)

```bash
pnpm install --frozen-lockfile && uv sync --frozen --all-packages && pnpm build   # once
pnpm --filter @simtj/e2e test:default-demand                                      # ~45 s on an Apple M-series laptop
```

Needs Docker (MinIO and DynamoDB Local, stopped afterwards), `openssl`, and a Chromium for Playwright. No AWS call, no
credential. `cdk synth` runs on demand (credential-free) and `@simtj/web` is rebuilt with `build:test`.

| Real (same code as dev) | Substituted (labeled) |
|---|---|
| esbuild Lambda bundles of `services/api` (`area`, `project`, `default-demand`, `default-demand-trigger`, `version`, `artifact-access`, both failure handlers) | S3 and DynamoDB: MinIO, DynamoDB Local |
| `simtj_geoprep.task` and `simtj_demand.task` through `containers/sumo-runner/entrypoint.sh`, production conversion settings, netconvert, od2trips, duarouter (eclipse-sumo wheel), committed `fixtures/zona-rio` OSM | Fargate: a local process (no image, no ARM64, no IAM) |
| NetworkPrep and DemandBuild ASL, Lambda env var names, HTTP API routes and CORS, SSM limits, all from `cdk synth` | Step Functions and SSM: `src/local/fakes.ts` (JSON wire protocol); ASL run by `src/local/asl.ts` (no Retry back-off, no machine timeout) |
| production CSP from `infrastructure/cdk` `buildCsp`; `apps/web` test build in Chromium | Lambda runtime: child process; API Gateway: `src/local/http-hosts.ts` with an authorizer that checks issuer, audience and expiry but not the Cognito signature; Cognito: unsigned JWTs through the test build's Session_Hook |

Tests marked `FAULT INJECTION` change one input of a real component (a task's input object or environment, or deny
`StartExecution`) and say so in the title. Nothing fakes a task result.
## Spín proposal slice (ai-planning-agent Requirement 17, task 21)
```bash
pnpm install --frozen-lockfile && uv sync --all-packages --locked && pnpm prebuild-deps && pnpm --filter infrastructure build   # once
SIMTJ_E2E_CLIENT_ID=e2elocalclient pnpm --filter @simtj/web build:test                                                          # once, and after any apps/web change
pnpm --filter @simtj/e2e test:helper-proposals                                                                                  # ~15 s, no Docker, no AWS
```
Local fixture only. It does not run the cloud, the planning agent or a model, and it does not run the services/api persister or approval code.
| Real | Substituted (labeled, `helper-proposals/backend.ts`) |
|---|---|
| `apps/web` test build in Chromium: shell, editor, Spín dock, Proposal_Card, Helper_Proposal_Port, map preview; production CSP; contract schemas (every substituted body is parsed with the real one); `checkPatchSetReferences` over the committed Zona Río `network-id-index`; the Zona Río roads, feature index and net signal timing (read only) | Product agent: hand-authored `proposeScenarioEdit` drafts keyed by the exact user message (not model output). Helper_API persister, Approval and reject endpoints: one stateful in-process fake (head check, `AI_APPROVED` version, Decision_Record). API Gateway and S3 presign: `page.route`. Cognito: unsigned tokens through the Session_Hook |
Covered: card wording (road segment, intersection), the fixed "Not simulated" and synthetic-demand lines and no metric text, Show on map previews, Accept creates an `AI_APPROVED` version and the editor switches to it, the link, Reject creates nothing, STALE card with Accept disabled, a `VERSION_CONFLICT` reply (FAULT INJECTION), the daily-limit reply with no card, and a keyboard-only accept. Not covered here: the unsaved-changes confirmation dialog (component-tested in `apps/web`), `NO_EDITOR`/`NOT_ALLOWED` roles, locale `es-MX`, retry after a network failure.
The editor also requests `networkGeometry`, `zone-sets`, a demand revision and the run list. The fake answers 404 to them, as the unhandled list in `SlicedBackend.unhandled` records; the editor loads without them.

Live test (`helper-proposals.live.spec.ts`, project `live`, ENVIRONMENT-DEPENDENT): one real chat turn against a deployed dev stack, recording turn latency (annotation `helper-turn-latency-ms`) and the grounding outcome. Skipped unless all of these are set:
`SIMTJ_E2E_MODE=cloud`, `SIMTJ_E2E_ENV=dev`, `SIMTJ_E2E_APPROVED_BY`, `SIMTJ_E2E_CI_ENVIRONMENT=e2e-cloud`, and `SIMTJ_E2E_HELPER_LIVE_{API_URL,ACCESS_TOKEN,PROJECT_ID,AREA_ID,SCENARIO_ID,VERSION_ID,NETWORK_REVISION_ID,EDGE_ID}`.
It spends one daily AI unit and leaves one stored, unaccepted proposal. It has not been run: no deployed Environment was available.
