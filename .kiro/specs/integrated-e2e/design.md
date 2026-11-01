# Design Document: integrated-e2e

## Overview

`integrated-e2e` is the Wave 6 suite that proves the other 13 specs work together. It scripts the MVP exit test of `docs/AIDLC_SPEC_MAP.md` as one ordered Playwright file (the Vertical_Slice), adds the negative paths that the truthfulness rules depend on, checks every API route against the contracts Permission_Matrix, and writes a Trace_Matrix and a per-run Evidence_Report that carries the G6 verdict.

Everything lives under `tests/e2e/**` (owner `integration-owner`). The suite reads other specs' outputs and never edits their paths; what it needs from them is listed in "Requests to other owners".

### Design principles

1. **Seams, not units.** Each assertion crosses at least one service boundary: browser to API, API to storage, runner to manifest, comparison to evaluation. Pure helpers inside the suite (oracles, checkers, generators) are unit- and property-tested in `tests/e2e` with Vitest and `fast-check`.
2. **Independent oracles.** The suite recomputes what a service claims: SHA-256 of each artifact (Manifest_Verifier), each metric delta (Delta_Oracle), each Expected_Outcome (`authorize` from `@simtj/contracts`). It never copies a number from the service under test into its own expectation.
3. **Real where it matters, labeled where it is not.** Local_Fixture_Mode runs real SUMO, real handler bundles, real DynamoDB and S3 semantics through emulators, and the real Iot_Authorizer code. The services that have no faithful local emulator are Contract_Fakes, each listed in `substitutes.json` and named in the Evidence_Report. G6 needs a Cloud_Mode pass.
4. **Fail closed on environment.** Missing approval skips cloud tests with a reason. A wrong Environment, AWS credentials in local mode or any cloud egress stops the run. Nothing defaults to "probably fine".
5. **Evidence is data, not attachments.** The Gate_Verdict is a pure function of test statuses and assertion records. Screenshots, videos and traces are listed and never read by the verdict.

### Research findings that shape the design

| Finding | Source | Effect on the design |
|---|---|---|
| `page.clock` overrides `Date`, timers, `requestAnimationFrame`, `performance` and `Event.timeStamp`; `install()` must come before any other clock call, and time then flows naturally from the given instant. | [Playwright Clock](https://playwright.dev/docs/clock) | The Injected_Clock is installed in a fixture before `page.goto`. Replay fps is read from frame timestamps under the installed clock, which still tick at real rate (R-09). |
| Playwright fails on "No tests found" unless `--pass-with-no-tests` is given; the `test:e2e` root script from `repo-scaffold` passes it. | `repo-scaffold` design, research table | The suite keeps the root script and adds `tests/e2e/package.json` scripts; it does not edit the root manifest. |
| The Session_Hook is `window.__simtjSessionHook.establish({ idToken, accessToken, refreshToken })` in a `build:test` bundle written to `apps/web/dist-test/` (`SIMTJ_TEST_BUILD=1 SIMTJ_E2E_CLIENT_ID=<id>`), never uploaded by the Web_Stack. `establish` runs `validateTokens` against the E2E_Client ID compiled in. The suite must serve `dist-test/` with its own `config.json`. | `web-shell-auth` WS-15, G-8, Session_Hook section | The Web_Server substitute serves `dist-test/` in both modes; Cloud_Mode builds it with the dev E2E_Client ID. Sentinel strings for the 2.9 bundle scan are the ones `web-shell-auth` already lists (`__simtjSessionHook`, `installSessionHook`, `SIMTJ_TEST_BUILD`, `__SIMTJ_TEST_BUILD__`, `SIMTJ_E2E_CLIENT_ID`). |
| Local_Runner_Mode: `python -m simtj_runner.cli local --inputs <dir> --out <dir>` with `FsBlobStore` (keys → relative paths, `put_new` fails if present), `FileRunStatusStore` and `JsonlEventSink` (`events.jsonl`). Exit code is the Runner_Exit_Code. `--engine fake` needs `SIMTJ_ALLOW_FAKE_ENGINE=1`. | `simulation-lifecycle`, Local_Runner_Mode section | The Runner_Bridge maps run input keys to files, runs the image with `--network none`, then uploads outputs, applies status updates and republishes events. The bridge refuses to set `SIMTJ_ALLOW_FAKE_ENGINE`. |
| `authorize` checks role null, then membership (non-admin), then grant, then run creator. `AUTHZ_REASON_ERROR_CODE` maps `NOT_A_MEMBER` → `NOT_FOUND`, the others → `FORBIDDEN`. `studyArea.prepare` is A/A/–/–; `run.cancel` is A/A/C/–; `run.viewLive` is A/A/A/–. | `data-contracts` design, Permission_Matrix | The Expected_Outcome function wraps `authorize` and adds only the Visible_Project rule. User_A prepares the study area (D-14, A-15). |
| The route list lives as data in `infrastructure/cdk/lib/routes.ts` "so `integrated-e2e` can compare it with the exported API". The route table has `DELETE /projects/{projectId}/members/{userSub}` and no other `DELETE`. | `infrastructure-security` route table; `geospatial-persistence` route table | The drift check reads the exported route list. The Cleanup_Script can only remove memberships today; every other Owned_Test_Resource is reported as stranded (gap X-01). |
| `Recorded_Model` hashes the canonical request with the nonce replaced, and a changed request raises `RecordingStale`. Tools run for real against fixtures. | `ai-evaluation-agent`, Recorded_Model section | Slice run IDs are new on every E2E_Run, so the recorded request hash cannot match. The suite needs ID normalization in the Recorded_Model (gap X-04). |
| IR-018: User_E is accepted as data in E2E_Users_Secret. The dev token path without email for the Managed_User is **rejected** (conflicts with infra 14.13). | `infrastructure-security` Request_Register, G-11 | Requirement 7 criteria 15 to 17 token-claim checks run only in Local_Fixture_Mode. In Cloud_Mode they record `skipped` with reason `MANAGED_USER_TOKEN_PATH_REJECTED` (decision E2E-9, gap X-02). |
| The Pre_Token_Trigger resolves native Role_Groups like any other user's, so E2E users need no trigger change. | `geospatial-persistence` X-15, infra G-12 | A-14 is closed. The suite asserts the single-group claim (2.1) and does not special-case it. |
| The comparison service rejects a non-`SUCCEEDED` run with `VALIDATION_ERROR` and field error `RUN_NOT_SUCCEEDED` (400). | `scenario-comparison` design, error table | Requirement 5.3 asserts the Error_Envelope shape and, as documented evidence, records the code; it does not hard-fail on a different code (A-09). |
| Display precision: seconds 1 decimal, vehicles integer, stops 2 decimals, `Intl.NumberFormat` with `signDisplay: 'exceptZero'`. | `scenario-comparison` Comparison_Table formatting | The Display_Check formats the oracle value the same way and compares strings (4.4). |
| `ResultManifest`, `Run` and `RunEvent` carry `correlationId`; `RunEvent.sequence` per stage is rank × 1,000,000 + local counter. `isNewerEvent` is exported. | `data-contracts`, `simulation-lifecycle` principle 5 | Sequence checks use strict `>` over the observed stream; the Correlation_Id check reads the run item and the manifest. |
| Access and ID tokens live 60 minutes on both app clients. | `infrastructure-security` app client table | Access_Token_Lifetime = 3,600 s. The 7.17 bound in Cloud_Mode can take an hour; the slice re-establishes browser sessions before expiry (Session_Manager). |
| Fallback_Flag is `off` in `dev`; Runtime_Config `fallbackMode` is `off` or `precomputed`. | `infrastructure-security`, `web-shell-auth` | 8.6 never runs in Cloud_Mode against `dev`; 8.8 rehearses it locally with a served Runtime_Config. |

### Design decisions

| ID | Decision | Choice | Rejected alternative |
|---|---|---|---|
| E2E-1 | S3 and DynamoDB locally | **Emulators**: MinIO for S3, DynamoDB Local for DynamoDB. The handlers depend on conditional writes (`If-None-Match: *`, `ConditionExpression`), consistent reads, GSIs and pagination; an emulator runs the same SDK calls. `simulation-lifecycle` and `scenario-comparison` already require DynamoDB Local and an S3 endpoint that honours `If-None-Match`, so one tool set serves all suites. A startup self-test proves the conditional-put semantics before the first test. | Contract_Fakes for storage. They would re-implement condition semantics in test code and drift silently (R-02). |
| E2E-2 | Step Functions and ECS locally | **Contract_Fake `sfn-fake`** that interprets the state machine ASL taken from the credential-free `cdk synth` output. It supports `Task` (`lambda:invoke`, `ecs:runTask.sync`), `Choice`, `Pass`, `Succeed`, `Fail`, `Retry` and `Catch`; anything else fails with `SFN_FAKE_UNSUPPORTED`. `ecs:runTask.sync` goes to the Runner_Bridge. | AWS Step Functions Local. It is no longer maintained for feature parity, and a hand-written orchestrator would not read the real ASL. |
| E2E-3 | MQTT and the Iot_Authorizer locally | **Contract_Fake `iot-fake`**: an `aedes` broker over WSS whose connect hook calls the real `createAuthorizerHandler` from `services/realtime` (with DynamoDB Local lookups and a `CognitoJwtVerifier` preloaded through `cacheJwks`), then enforces the returned policy documents for subscribe and receive. An HTTP endpoint accepts IoT Data plane `Publish` from Lambda hosts. | Eclipse Mosquitto (A-01). It cannot run the real authorizer, so the browser connection would be unauthenticated and 3.3 could not hold locally. **Needs confirmation** because it changes A-01. |
| E2E-4 | Cognito locally | **Contract_Fake `identity-fake`**: per-run RSA key, JWKS, `InitiateAuth` (`USER_PASSWORD_AUTH`, `REFRESH_TOKEN_AUTH`), the admin actions that `allowlist-admin` calls, and token claims matching the dev pool shape (issuer string, `client_id`, `token_use`, `cognito:groups` with one Role). Unlisted actions fail with `COGNITO_FAKE_UNSUPPORTED_ACTION`. | Running the Pre_Token_Trigger handler for every token. It adds a path whose only output for E2E users is their native group (X-15). The Managed_User tokens do run it (7.15 to 7.17). |
| E2E-5 | AgentCore and Bedrock locally | **Contract_Fake `agentcore-fake`**: serves `InvokeAgentRuntime` for the evaluation worker and runs the evaluation runtime app in a local `uv run` process with the Recorded_Model. | Mocking the worker's response. It would skip the guard and the tools, and `testing.md` forbids a mocked AI response as evidence. |
| E2E-6 | Lambda functions locally | **Contract_Fake `lambda-host`**: one Node process per TypeScript bundle (`dist/<componentId>/index.mjs`) and one Python shim process per Python handler, fed API Gateway HTTP API v2.0 events by `apigw-fake`, plus `Invoke` with `InvocationType=Event` for the worker functions. `apigw-fake` verifies JWTs with `CognitoJwtVerifier` + `cacheJwks` and copies claims into `requestContext.authorizer.jwt.claims`. | SAM local. It needs Docker per invoke and a template per function, and has no JWT authorizer emulation. |
| E2E-7 | Egress | Defense in depth: Playwright `context.route('**/*')` on every browser context, a `--import` preload in Node hosts that wraps `dns.lookup` and `net.connect`, a `socket.getaddrinfo` patch in Python shims, and `--network none` for the runner container. Each guard reports to one Egress_Log that the active test reads. | Browser-only guard. Handler processes would then reach AWS through the default SDK chain unnoticed. |
| E2E-8 | Child-process credentials | The suite process must hold no AWS credential variables (1.4). Substitute child processes get placeholder signing credentials (`AWS_ACCESS_KEY_ID=e2e-local-fake`, `AWS_SECRET_ACCESS_KEY=e2e-local-fake`), which the emulators accept and AWS would reject, and `AWS_REGION` read from `config/local.json`, never hardcoded in code. They also get `AWS_SHARED_CREDENTIALS_FILE=/dev/null`, `AWS_CONFIG_FILE=/dev/null`, `AWS_EC2_METADATA_DISABLED=true` and one `AWS_ENDPOINT_URL_<SERVICE>` per substitute. | Leaving the SDK default chain on. It would read `~/.aws` on a developer laptop. |
| E2E-9 | Managed_User tokens in Cloud_Mode | Run 7.15 to 7.17 API checks (Allowlist listing, Role change, disable) in both modes. Run the token-claim and refresh-rejection checks only locally; in Cloud_Mode they are a separate test that records `skipped`, reason `MANAGED_USER_TOKEN_PATH_REJECTED`. | A new dev token path, rejected by infra IR-018. |
| E2E-10 | Non-project-scoped routes in the Matrix_Test | For `projectScoped: false`, both membership states are still called (13.4 says every combination), and Expected_Outcome uses `isProjectMember: true` and visibility true. `GET /fixture-boundary` and `GET /projects` use `project.view` in the Route_Catalog, since "role resolves" is not a Permission value. | Calling such routes once per Role. That breaks the "exactly once per combination" count of 13.4. |
| E2E-11 | Route drift source | Local: the route list exported from `infrastructure/cdk/lib/routes.ts` as `routes.generated.json` (request R-INF-3). Cloud: `apigatewayv2:GetRoutes` through the `e2e-cloud` CI role. Path parameter names are normalized to `{}` before comparing. | Parsing the synthesized template. Route keys there are tokens until deploy. |
| E2E-12 | Run work in Local_Fixture_Mode for network preparation and demand build | The Runner_Bridge runs the image's `prepare-network` and `build-demand` task entrypoints on an internal Docker network that reaches only MinIO and DynamoDB Local, through `AWS_ENDPOINT_URL_S3` and `AWS_ENDPOINT_URL_DYNAMODB`. Only `run` uses Local_Runner_Mode (1.2 names it for runs). **Needs confirmation** from `geo-agent` and `simulation-agent` that the task entrypoints honour those variables. | Seeding the reference build as the study area. 2.2 needs a real `READY` transition for a sub-portion. |
| E2E-13 | Session lifetime | The Session_Manager re-establishes each browser session through the Session_Hook with refreshed tokens when the access token is older than 45 minutes of harness time. Refresh happens Node-side through the E2E_Client (`REFRESH_TOKEN_AUTH`). | Relying on the web app's refresh timer. Under the Injected_Clock it computes the due time from a fake "now" that is months earlier, so it never fires. |
| E2E-14 | Workers | `workers: 1`, `fullyParallel: false`. The slice and the RBAC checks share projects and must not race. | Parallel workers. R-03 time pressure is handled by the per-PR and nightly split, not by concurrency. |

## Architecture

### Local_Fixture_Mode topology

```mermaid
flowchart LR
  subgraph pw["Playwright runner (Node 24, no AWS env)"]
    tests["specs + fixtures\n(Injected_Clock, Egress_Guard)"]
    sm["Session_Manager"]
    oracles["Manifest_Verifier · Delta_Oracle\nExpected_Outcome · Evidence"]
  end
  subgraph browser["Chromium contexts (one per E2E_Test_User)"]
    web["apps/web dist-test\n(__simtjSessionHook)"]
  end
  subgraph subs["Local_Substitutes (127.0.0.1, per-run TLS CA)"]
    webserver["web-server\n(dist-test + config.json)"]
    apigw["apigw-fake\n(JWT verify, HTTP API v2 events)"]
    lh["lambda-host\n(Node bundles, Python shims)"]
    idf["identity-fake\n(JWKS, InitiateAuth, admin API)"]
    sfn["sfn-fake\n(ASL from cdk synth)"]
    iot["iot-fake\n(aedes WSS + real Iot_Authorizer)"]
    ac["agentcore-fake\n(evaluation runtime + Recorded_Model)"]
    ssm["ssm-fake"]
    ddb[("DynamoDB Local")]
    s3[("MinIO")]
  end
  subgraph docker["Docker"]
    runner["sumo-runner ARM64\nLocal_Runner_Mode\n--network none"]
    prep["sumo-runner\nprepare-network / build-demand\n(internal net → MinIO, DDB)"]
  end
  tests --> browser
  sm --> idf
  web -->|HTTPS| apigw
  web -->|WSS MQTT| iot
  apigw --> lh
  lh --> ddb & s3 & ssm & sfn & iot & idf & ac
  sfn -->|lambda:invoke| lh
  sfn -->|ecs:runTask.sync| bridge["Runner_Bridge"]
  bridge --> runner
  bridge --> prep
  bridge -->|outputs, status, events| s3 & ddb & iot
  ac --> lh
  oracles --> apigw
```

### Cloud_Mode topology

The Playwright runner runs in the protected `e2e-cloud` CI job. It reads the dev stack outputs and E2E_Users_Secret with the job's read-only role, obtains tokens from the E2E_Client `simtj-dev-e2e`, serves `dist-test/` built with that client ID from a local web server, and drives the dev API Gateway, IoT Core endpoint and AgentCore path. The browser talks to dev endpoints directly; the API origin must allow the local web origin (request R-INF-5).

### Mode resolution and gating

```mermaid
flowchart TD
  start["globalSetup"] --> m{"SIMTJ_E2E_MODE"}
  m -->|unset or local| creds{"AWS_ACCESS_KEY_ID /\nAWS_SESSION_TOKEN /\nAWS_PROFILE set?"}
  creds -->|yes| e1["exit 1: E2E_LOCAL_CREDENTIALS_PRESENT"]
  creds -->|no| local["start Local_Substitutes\nmode = local-fixture"]
  m -->|cloud| env{"SIMTJ_E2E_ENV == dev?"}
  env -->|no| e2["exit 1: E2E_ENV_NOT_ALLOWED\n(before secret or token reads)"]
  env -->|yes| appr{"Cloud_Approval present?"}
  appr -->|no| skip["every Cloud_Mode test skipped:\nCLOUD_MODE_NOT_APPROVED"]
  appr -->|yes| cloud["read dev outputs + secret\nmode = cloud"]
  m -->|other value| e3["exit 1: E2E_MODE_UNKNOWN"]
```

Cloud_Approval is present only when `SIMTJ_E2E_APPROVED_BY` is non-empty **and** the CI job runs under the protected environment `e2e-cloud`. GitHub Actions does not expose the environment name as a default variable, so the `e2e-cloud` job sets `SIMTJ_E2E_CI_ENVIRONMENT=e2e-cloud` in its `env:` block and the OIDC token's `environment` claim is checked by the role trust policy (request R-INF-1). A run on a laptop can never satisfy the second half, because the role only trusts that claim.

### Vertical_Slice sequence

```mermaid
sequenceDiagram
  autonumber
  participant D as User_D (Admin)
  participant A as User_A (Scenario Admin)
  participant B as User_B (Scenario Runner)
  participant C as User_C (3D Player)
  participant E as User_E (non-member)
  participant S as System under test
  participant O as Suite oracles
  Note over D,E: step "sign-in": tokens for all five, single-Role claim check, Session_Hook per context
  D->>S: create Slice_Project {e2eRunId}-slice
  D->>S: add members A, B, C (2.11)
  A->>S: drag Slice_Config box inside Zona Río (studyArea.prepare, D-14)
  S-->>A: StudyArea READY, networkRevisionId (2.2)
  D->>S: upload zone set from fixtures/zona-rio/zones (zones.manage) [gap X-05]
  A->>S: build demand from Slice_Config traffic inputs (demand.edit) [gap X-05]
  A->>S: save v000001 (0 operations) (2.3)
  A->>S: apply operation, validate, save v000002 (2.4, 2.5)
  B->>S: launch baseline + candidate (seed, duration, demand, X-Correlation-Id)
  S-->>B: RunEvents on Events_Topic over WSS (3.3)
  O->>S: Manifest_Verifier on both runs (3.5–3.7)
  C->>S: open candidate in 3D, REPLAY, vehicles at checkSimTimeSeconds (4.1, 4.2)
  B->>S: create comparison (4.3)
  O->>O: Delta_Oracle vs ComparisonResult and C's table (4.4)
  A->>S: request evaluation (4.5–4.7)
  C->>S: open the same report (4.8)
  E->>S: project list without the slice project (7.1)
```

Each numbered group is one `test.step` named after the requirement it covers, so a failure in the Evidence_Report names the spec boundary (R-01).

### Playwright projects

| Project | Files | Depends on | Notes |
|---|---|---|---|
| `checks` | `auth/*.spec.ts`, `lint/*.spec.ts` | — | sign-in page, Session_Hook bundle scan, no-network checks |
| `slice` | `slice/mvp-exit.spec.ts` | `checks` | `test.describe.configure({ mode: 'serial' })`; writes `slice-state.json` |
| `paths` | `negative/*.spec.ts`, `rbac/*.spec.ts`, `truthfulness/*.spec.ts` | `slice` | reads slice IDs; Rbac_Project and Matrix projects are created here |
| `a11y` | `a11y/*.spec.ts` | `checks` | keyboard path in its own project `{e2eRunId}-a11y` |
| `fallback` | `fallback/precomputed-replay.spec.ts` | `slice` | local always (8.8); cloud only `WHERE fallbackMode = precomputed` |

Playwright skips dependents when a dependency fails. The Evidence_Report records those as `skipped` with reason `DEPENDENCY_FAILED:<project>`.

## Components and Interfaces

### Package layout

```
tests/e2e/
├── package.json                    @simtj/e2e (private), scripts: test, test:unit, trace, trace:check, lint:e2e, cleanup
├── playwright.config.ts            E2E_Harness (replaces the repo-scaffold placeholder)
├── vitest.config.ts                unit + property tests of src/**, setupFiles ../../vitest.setup.ts
├── tsconfig.json                   extends ../../tsconfig.base.json
├── global-setup.ts                 Mode_Resolver, guards, Local_Stack start or Cloud_Endpoints load, e2eRunId
├── global-teardown.ts              Evidence_Report write, Cleanup_Script (cloud), Local_Stack stop
├── quarantine.json                 Quarantine_List
├── config/
│   ├── slice.json                  Slice_Config
│   ├── routes.json                 Route_Catalog
│   ├── substitutes.json            Local_Substitute manifest
│   ├── local.json                  ports, region, image digests, timeouts (no secrets)
│   └── selectors.md                approved data-testid allowances (A-05)
├── src/
│   ├── mode/                       resolve-mode.ts, credential-guard.ts, egress-guard.ts, egress-preload.mjs, egress_guard.py
│   ├── local/                      local-stack.ts, compose.yaml, tls.ts, self-test.ts
│   ├── substitutes/                apigw-fake/, lambda-host/, identity-fake/, sfn-fake/, runner-bridge/, iot-fake/,
│   │                               agentcore-fake/, ssm-fake/, web-server/
│   ├── cloud/                      cloud-endpoints.ts, secret.ts
│   ├── identity/                   e2e-users.ts, session-manager.ts
│   ├── api/                        api-client.ts, correlation.ts
│   ├── pages/                      sign-in, project-list, editor, run-status, playback, comparison, report-panel, admin-users
│   ├── verify/                     manifest-verifier.ts, delta-oracle.ts, display-check.ts, findings-check.ts,
│   │                               lifecycle.ts, sequences.ts, wording.ts, snapshot.ts, session-hook-scan.ts
│   ├── rbac/                       route-catalog.ts, expected-outcome.ts, call-plan.ts, route-drift.ts,
│   │                               matrix-runner.ts, mismatch.ts, iot-matrix.ts, polling.ts
│   ├── evidence/                   model.ts, builder.ts, gate.ts, sanitize.ts, measurements.ts, statuses.ts,
│   │                               reporter.ts (Playwright reporter), render-md.ts
│   ├── trace/                      requirements.ts, tags.ts, matrix.ts, render.ts
│   ├── lint/                       source-lint.ts, quarantine-lint.ts
│   ├── cleanup/                    select.ts, run.ts
│   └── fixtures.ts                 test = base.extend({ clock, egress, sessions, api, evidence, quarantine })
├── slice/mvp-exit.spec.ts
├── negative/                       failed-run.spec.ts, schema-reject.spec.ts, incomparable.spec.ts
├── rbac/                           permission-matrix.spec.ts, isolation.spec.ts, ui-gating.spec.ts,
│                                   revocation.spec.ts, run-cancel.spec.ts, allowlist.spec.ts, role-override.spec.ts
├── truthfulness/labels.spec.ts
├── fallback/precomputed-replay.spec.ts
├── a11y/                           keyboard-path.spec.ts, axe-views.spec.ts
├── auth/                           sign-in-page.spec.ts, session-hook-absent.spec.ts
├── scripts/                        trace-matrix.ts, cleanup.ts, lint-e2e.ts
├── traceability/                   matrix.json, matrix.md (generated, committed)
└── .output/                        gitignored: {e2eRunId}/evidence.json, evidence.md, slice-state.json, attachments
```

Unit and property tests sit beside their modules as `*.test.ts` under `src/` and run with `pnpm --filter @simtj/e2e test:unit` (Vitest, single run). They are part of `pnpm test` once `@simtj/e2e` is a workspace member (request R-RS-1).

### Mode_Resolver and guards (`src/mode/`, Requirement 1)

```ts
export type ExecutionMode = 'local-fixture' | 'cloud';
export type ModeResolution =
  | { kind: 'run'; mode: ExecutionMode; env: 'local' | 'dev'; approvedBy: string | null }
  | { kind: 'skip-cloud'; reason: 'CLOUD_MODE_NOT_APPROVED' }
  | { kind: 'abort'; code: 'E2E_LOCAL_CREDENTIALS_PRESENT' | 'E2E_ENV_NOT_ALLOWED' | 'E2E_MODE_UNKNOWN'; detail: string };

export const AWS_CREDENTIAL_VARS = ['AWS_ACCESS_KEY_ID', 'AWS_SESSION_TOKEN', 'AWS_PROFILE'] as const;
export function resolveMode(env: Readonly<Record<string, string | undefined>>): ModeResolution;   // pure

export const CLOUD_HOST_SUFFIXES = ['.amazonaws.com', '.amazoncognito.com'] as const;
export function isCloudHost(host: string): boolean;               // pure: lowercase, strip trailing dot and port, suffix match
export interface EgressLog { record(e: { host: string; source: 'browser' | 'node-host' | 'python-host'; at: number }): void;
  drain(): readonly { host: string; source: string }[] }
export function installBrowserEgressGuard(ctx: BrowserContext, log: EgressLog): Promise<void>;
```

- `resolveMode` evaluates in this order: mode value (unset or `local` → local; `cloud`; other → `E2E_MODE_UNKNOWN`), then for local the credential variables (a variable counts as set when it is present and non-empty), then for cloud `SIMTJ_E2E_ENV === 'dev'` (else `E2E_ENV_NOT_ALLOWED`), then Cloud_Approval (`SIMTJ_E2E_APPROVED_BY` non-blank and `SIMTJ_E2E_CI_ENVIRONMENT === 'e2e-cloud'`). The environment check comes before any secret read or token request (2.10).
- `global-setup.ts` calls `resolveMode(process.env)`. On `abort` it writes the code to stderr, writes a minimal Evidence_Report with `g6: NOT_MET` and reason equal to the code, and throws, so Playwright exits non-zero before the first test (1.4, 1.9).
- On `skip-cloud` the `sessions` fixture calls `test.skip(true, 'CLOUD_MODE_NOT_APPROVED')` in every test, so zero Cloud_Mode tests pass (1.8). No substitute or cloud client starts.
- The browser guard routes `**/*` on every context. A request whose host passes `isCloudHost` is aborted, recorded and the test fails at the end of the step with `E2E_LOCAL_CLOUD_EGRESS: <host>` (1.5). The Node preload and Python shim record to the same log over a local Unix socket; the `egress` fixture drains the log after each test and fails the test when any entry was recorded during it.

### Playwright configuration (`playwright.config.ts`)

```ts
export default defineConfig({
  testDir: '.',
  testMatch: ['**/*.spec.ts'],
  testIgnore: ['src/**', 'node_modules/**', '.output/**'],
  outputDir: '.output/playwright',
  retries: 1,                                   // 12.5
  workers: 1, fullyParallel: false,             // E2E-14
  forbidOnly: true,
  reporter: [['list'], ['./src/evidence/reporter.ts']],
  globalSetup: './global-setup.ts', globalTeardown: './global-teardown.ts',
  use: { trace: 'retain-on-failure', video: 'retain-on-failure', screenshot: 'only-on-failure',
         locale: 'en-US', ignoreHTTPSErrors: mode === 'local-fixture', baseURL: webOrigin },
  projects: [ /* checks, slice, paths, a11y, fallback as in Architecture; each with timeout from config/local.json */ ],
});
```

Timeouts per project come from `config/local.json` and are not assertions: `slice` 3,600 s local and 7,200 s cloud; `paths` 5,400 s cloud because 7.17 may wait one Access_Token_Lifetime. `expect.timeout` stays at the Playwright default; long waits use `expect.poll` with explicit intervals.

### Local_Stack and substitutes (`src/local/`, `src/substitutes/`, Requirement 1.2, 1.3)

`startLocalStack(cfg, e2eRunId)` runs `docker compose -f src/local/compose.yaml up -d --wait` for MinIO and DynamoDB Local (images by digest), creates tables from the synthesized template's `AWS::DynamoDB::Table` resources and buckets from the bucket names in `config/local.json`, runs the storage self-test, starts each Node substitute on a fixed loopback port with a TLS certificate from a per-run CA, and returns a `LocalStack` handle with endpoints and a `stop()`.

| Substitute | Kind | Replaces | Interface it honours | Notes |
|---|---|---|---|---|
| `minio` | emulator | S3 | S3 API incl. `If-None-Match: *` | self-test: second conditional put returns 412 |
| `dynamodb-local` | emulator | DynamoDB | DynamoDB API | tables from `cdk synth` output |
| `sfn-fake` | Contract_Fake | Step Functions (+ ECS `runTask.sync`) | `StartExecution`, `DescribeExecution`, `StopExecution` (JSON 1.0) | ASL from synth; inputs and outputs validated against contracts where one exists |
| `runner-bridge` | Contract_Fake | ECS Fargate task host | container commands `run`, `prepare-network`, `build-demand` | `run` → Local_Runner_Mode, `--network none`; image by digest from `config/local.json` |
| `iot-fake` | Contract_Fake | IoT Core broker, custom authorizer host, IoT Data `Publish` | MQTT 3.1.1/5 over WSS; `POST /topics/{topic}` | calls real `createAuthorizerHandler`; every published payload passes `parseContract('RunEvent')` |
| `identity-fake` | Contract_Fake | Cognito user pool | `InitiateAuth`, `GetUser`, listed admin actions, JWKS | rejects disabled users; revokes refresh tokens on `AdminUserGlobalSignOut` |
| `agentcore-fake` | Contract_Fake | Bedrock AgentCore Runtime + Bedrock | `InvokeAgentRuntime` | Recorded_Model only; output marked `MODEL MODE: RECORDED` |
| `lambda-host` | Contract_Fake | Lambda | API events and async `Invoke` | Node 24 for `.mjs` bundles, Python 3.12 shim for Python handlers |
| `apigw-fake` | Contract_Fake | API Gateway HTTP API + JWT authorizer | routes from `routes.generated.json` | rejects unknown routes with 404 `{"message":"Not Found"}` like HTTP API |
| `ssm-fake` | Contract_Fake | SSM Parameter Store | `GetParameter`, `GetParameters` | values from `config/local.json` (Limits_Parameters, Fallback_Flag) |
| `web-server` | test server | CloudFront + Web_Bucket | static `dist-test/`, `/config.json` | serves a Runtime_Config that passes the shell's config check |

Every Contract_Fake validates each request and response body it handles with `parseContract` when a contract exists for it, and fails the active test with `CONTRACT_FAKE_REJECTED:<substitute>:<contract>` otherwise. The fakes record a call count per action into the Evidence_Report.

**Runner_Bridge for `run`.** For a task with command `run`:
1. Read the run item and its input keys from DynamoDB Local and MinIO; write each object to `<work>/inputs/<key>` (the FsBlobStore key-to-path rule); write the run item to the status file.
2. `docker run --rm --network none --platform linux/arm64 -v <work>:/work <image@digest> python -m simtj_runner.cli local --inputs /work/inputs --out /work/outputs`.
3. While the container runs, tail `events.jsonl`; publish each line, after `parseContract('RunEvent')`, to the run's Events_Topic built with `buildRunTopics`.
4. After exit, apply each status in the status file to DynamoDB Local with the same conditional update the Fargate adapter uses (`status = :from`), upload each output with put-if-absent and return the Runner_Exit_Code to `sfn-fake` as the task result.

The bridge never decides success; the Run_Finalizer Lambda that the ASL calls next does, exactly as in the cloud.

### Cloud endpoints and E2E users (`src/cloud/`, `src/identity/`, Requirements 1.7, 2.1)

```ts
export interface CloudEndpoints { apiBaseUrl: string; iotEndpoint: string; cognitoRegion: string; userPoolId: string;
  e2eClientId: string; webRuntimeConfig: RuntimeConfig }
export function parseDevOutputs(outputs: unknown): CloudEndpoints;            // pure, throws E2E_CLOUD_OUTPUTS_INVALID

export type E2eUserKey = 'User_A' | 'User_B' | 'User_C' | 'User_D' | 'User_E';
export const E2E_USER_ROLES: Readonly<Record<E2eUserKey, Role>> = {
  User_A: 'simtj-scenario-admin', User_B: 'simtj-scenario-runner', User_C: 'simtj-player',
  User_D: 'simtj-admin', User_E: 'simtj-scenario-runner' };
export interface TokenSet { idToken: string; accessToken: string; refreshToken: string; issuedAtMs: number; sub: string }
export interface TokenSource { signIn(user: E2eUserKey): Promise<TokenSet>; refresh(t: TokenSet): Promise<TokenSet> }
export function checkSingleRoleClaim(idClaims: unknown, expected: Role): { ok: true } | { ok: false; groups: unknown };  // pure

export class SessionManager {
  constructor(source: TokenSource, clock: HarnessClock);
  context(user: E2eUserKey): Promise<BrowserContext>;   // creates the context, injects via __simtjSessionHook.establish
  apiToken(user: E2eUserKey): Promise<string>;          // refreshed access token for API calls
}
```

- Cloud token source: `InitiateAuth` with `USER_PASSWORD_AUTH` on the E2E_Client; usernames and passwords from E2E_Users_Secret (`{ users: [{ username, password, group }] }`), mapped to `User_A`..`User_E` by group plus an explicit `key` field (request R-INF-2, because two users share `simtj-scenario-runner`). Local token source: `identity-fake`.
- `context(user)` opens a new context, installs the Injected_Clock and the egress guard, loads `/sign-in`, calls `page.evaluate(t => window.__simtjSessionHook.establish(t), tokens)` and requires `{ ok: true }`. It never clicks "Sign in with email" (2.1).
- Token values are kept in memory only. The Evidence sanitizer (below) is the backstop.

### Api_Client (`src/api/`)

```ts
export interface ApiCall { method: HttpMethod; path: string; body?: unknown; query?: Record<string, string>;
  headers?: Record<string, string>; as: E2eUserKey }
export interface ApiResult { status: number; body: unknown; correlationId: string; latencyMs: number; route: string }
export function createApiClient(o: { baseUrl: string; sessions: SessionManager; latency: LatencyRecorder }): {
  call(c: ApiCall): Promise<ApiResult>;
  envelope(r: ApiResult): ErrorEnvelope;           // parseContract('ErrorEnvelope') or throws E2E_NOT_AN_ENVELOPE
};
```

Every call sends a new UUID v4 `X-Correlation-Id` and, for `POST`, an `Idempotency-Key`. `latencyMs` uses `performance.now()` in the Node process, which the Injected_Clock does not touch. `route` is the matched Route_Catalog template, so latency is grouped per route (11.5).

### Page helpers and selectors (`src/pages/`, Requirement 2.7)

Each helper takes a `Page` and locates elements with `getByRole(role, { name })` using names from the Message_Catalog of the active locale, read from `apps/web` catalog JSON at test start (read-only import of data). A `data-testid` is used only if `config/selectors.md` lists it with its owner and reason. A lint rule in `lint-e2e.ts` fails on any `getByTestId('<id>')` whose ID is not in `selectors.md`.

Readouts the slice needs from feature code are requested, not invented (R-3D-1, R-WS-2): the playback clock text, the rendered vehicle count and the fps sampler from `3d-playback`; accessible names for the mode label, run status and each Label_Bar entry from `web-shell-auth` and the feature owners.

### Vertical_Slice (`slice/mvp-exit.spec.ts`, Requirements 2, 3, 4, 8.1 to 8.5)

The file is one `test.describe.serial` with one test per requirement block. Each step is a `test.step('<REQ id>.<criterion> <title>')`. The step list:

| Step | Actor | Action | Assertions |
|---|---|---|---|
| sign-in | all | tokens, `checkSingleRoleClaim`, Session_Hook | 2.1 |
| project | User_D | `POST /projects` `{e2eRunId}-slice`; add A, B, C | 2.11 exact member set and `addedBy`; 2.12 each list shows it; 7.1 User_E list has no `{e2eRunId}-` project |
| area | User_A | editor: drag the Slice_Config box (keyboard-equivalent covered in a11y) | 2.2 `READY`, displayed `networkRevisionId` equals API value (gap X-06) |
| demand | User_D, User_A | zone set from fixture; demand build with Slice_Config inputs | demand build `READY`; `demandRevisionId` recorded (gap X-05) |
| baseline | User_A | save unedited scenario | 2.3 `v000001`, `operationCount` 0 |
| edit | User_A | apply operation, validate, save | 2.4 `valid: true`, no `ERROR`; 2.5 `v000002`, one operation, `type` and target equal Slice_Config |
| reload | User_A | reload page | 2.6 |
| runs | User_B | launch both runs | 3.1, 3.2, 3.9 |
| progress | User_B | watch run status view | 3.3, 3.4, 3.8 |
| verify | suite | Manifest_Verifier on both | 3.5 to 3.7 |
| replay | User_C | open candidate in 3D | 4.1, 4.2, 8.2, 8.3 |
| compare | User_B, User_C | create comparison; C opens it | 4.3, 4.4, 8.4 |
| evaluate | User_A, User_C | request evaluation; C opens it | 4.5 to 4.8, 8.4 |
| labels | all visited routes | Label_Checker after each navigation | 8.1, 8.2, 8.5 |

Rule 2.13 is enforced by a `SliceActor` type: each step function receives only the session of the user named in its row; there is no "admin fallback" helper in the slice. A lint check fails if `mvp-exit.spec.ts` calls `sessions.context('User_D')` outside the `project` and `demand` steps.

**Progress source (3.3).** The run status helper subscribes from the browser's own connection: the page exposes received events only through the UI, so the suite listens with `page.on('websocket')` frame events on the WSS connection to the IoT endpoint, decodes MQTT PUBLISH frames with `mqtt-packet`, and keeps those on the run's Events_Topic. The assertion is that each progress value shown in the UI equals the `progressPercent` of a received `RunEvent`, and that `sequence` values are strictly increasing. Authenticated means the connection URL carries the token parameter and the broker accepted the connection (CONNACK code 0).

**Timeout (3.8).** `waitForTerminal(runId, boundSeconds)` polls `GET /runs/{runId}` every 10 s with `expect.poll` on harness time and fails with `E2E_RUN_TIMEOUT: <runId> last=<status>`.

### Verifiers (`src/verify/`)

```ts
export const LIFECYCLE = ['CREATED','VALIDATING','QUEUED','PREPARING','RUNNING','FINALIZING','SUCCEEDED'] as const;
export function isOrderedSubsequence(observed: readonly RunStatus[], of: readonly RunStatus[]): boolean;   // pure, 3.4
export function checkStrictlyIncreasing(seqs: readonly number[]): { ok: true } | { ok: false; index: number };  // pure, 3.3

export interface ArtifactFetch { key: string; bytes: Uint8Array | null }      // null = missing in storage
export type ManifestVerdict = { ok: true; checked: number }
  | { ok: false; code: 'E2E_MANIFEST_UNVERIFIED'; runId: string; problems: { key: string; kind: 'CONTRACT' | 'CHECKSUM' | 'MISSING' | 'NOT_LISTED' }[] };
export function verifyManifest(manifestJson: unknown, artifacts: readonly ArtifactFetch[]): ManifestVerdict;  // pure, 3.5–3.7

export function oracleDeltas(baseline: RunMetrics, candidate: RunMetrics): Readonly<Record<D02Metric, number>>;  // pure
export type DeltaMismatch = { metric: D02Metric; candidateRunId: string; expected: number; actual: number | null };
export function checkDeltas(c: ComparisonResult, baseline: RunMetrics, candidates: ReadonlyMap<string, RunMetrics>,
  tolerance?: number /* 1e-9 */): DeltaMismatch[];                                                              // pure, 4.3, 4.4
export function formatAtUnitPrecision(value: number, unit: MetricUnit, locale: SupportedLocale): string;       // pure, 4.4
export function checkFindings(r: EvaluationReport, c: ComparisonResult): { path: string; reason: string }[];  // pure, 4.5, 4.6

export function normalizeForMatch(text: string): string;                    // NFD, strip Mn, NFC, casefold, collapse spaces
export function findPhrases(text: string, phrases: readonly string[]): string[];                               // pure

export type ResourceSnapshot = Readonly<Record<'runs' | 'versions' | 'comparisons' | 'reports' | 'proposals' | 'members', readonly string[]>>;
export function diffSnapshots(before: ResourceSnapshot, after: ResourceSnapshot): { list: string; added: string[]; removed: string[] }[];  // pure, 7.7, 13.10

export function findSessionHookMarkers(files: readonly { path: string; text: string }[], markers: readonly string[]): { path: string; marker: string }[];  // pure, 2.9
```

- **Manifest_Verifier.** The API path is `GET /runs/{runId}/results`, which returns presigned URLs (requested shape check with `simulation-agent`, R-SIM-2). The suite downloads the manifest and every artifact through those URLs, then calls `verifyManifest`. It requires `parseContract('ResultManifest')` to pass, recomputes SHA-256 per `artifactChecksums` entry, requires `metrics.json` and at least one key under `trajectories/` to be listed and present, and reports every problem rather than the first. Presigned URLs are passed to `fetch` and never logged (11.9).
- **Delta_Oracle.** `oracleDeltas` is `candidate[m] - baseline[m]` per D-02 metric over `parseContract('RunMetrics')` values; it imports nothing from `services/comparison`. `checkDeltas` requires `comparable: true`, exactly one entry per (candidate, metric), and `|delta - oracle| <= 1e-9`. The 1e-9 absolute bound of 4.4 is stricter than the contract's relative bound for large values; since both sides compute the same IEEE subtraction from the same parsed numbers, the expected difference is exactly 0.
- **Display check.** `formatAtUnitPrecision` uses `Intl.NumberFormat(locale, { minimumFractionDigits: p, maximumFractionDigits: p, signDisplay: 'exceptZero' })` with p = 1 for seconds, 0 for vehicles, 2 for stops. The comparison helper reads each cell's text by row (metric accessible name) and column (candidate) and compares strings.
- **Wording.** `findPhrases` normalizes both sides the same way the evaluation guard does (`normalize` in `wording.py`). Phrase lists come from `packages/contracts/fixtures/wording/banned-wording.json` (Banned_Wording_List and Prediction_Wording_List) and the Winner_Wording_List file requested from `evaluation-agent` (R-EV-2). The suite reads visible text through `locator.innerText()` of the comparison view and the report panel.

### Negative paths (`negative/`, Requirements 5, 6)

| Test | Actor | Setup | Assertions |
|---|---|---|---|
| `failed-run.spec.ts` | User_A, User_B | in the Slice_Project: `POST …/versions` with a schema-valid `UPSERT_TRANSIT_ROUTE` whose consecutive stops are on Slice_Config `disconnectedStopIds`; B launches a run | 5.1 `FAILED`, `failureCategory: VALIDATION_FAILED`, message names `routeId` and `opId`; 5.2 UI shows "Failed" and the category, no metric, no `SUCCEEDED`, no replay or compare control; 5.3 comparison request returns an Error_Envelope with all four fields, and `GET /projects/{id}/comparisons` is unchanged |
| `schema-reject.spec.ts` | User_A | `POST …/versions` with an operation `type: "TELEPORT_EDGE"` | 5.4 `VALIDATION_ERROR`, a `fieldErrors` path under `/operations/`, version list unchanged |
| `incomparable.spec.ts` | User_B, User_A | run of `v000002` with `alternateSeed`; compare with the slice baseline | 6.1 `comparable: false`, `deltas: []`, one mismatch `field: "seed"`; 6.2 "Not comparable" disclosure naming the field, no delta value in the view; 6.3 empty `findings`, the `en-US` Not_Comparable_Sentence, no Winner_Wording_List phrase |

### Role and membership isolation (`rbac/`, Requirement 7)

- **`isolation.spec.ts`** (7.1 to 7.5): User_E calls every `projectScoped` Route_Catalog route with Slice_Project IDs and compares each 404 envelope's `message` with the message for a never-created `prj-` ID. "No Slice_Project field value" is checked by `containsAnyValue(body, sliceValues)`, where `sliceValues` are the project's names, area, scenario and run IDs other than those in the request path. In Cloud_Mode, 7.4 opens two MQTT connections (User_E, User_C) and one for User_B on a non-terminal run (a Rbac_Project run with the longest Slice_Config duration, cancelled afterwards). In local mode 7.5 calls the authorizer handler directly with the two tokens and records `handler-level`.
- **`ui-gating.spec.ts`** (7.6 to 7.8, 7.14): User_C API attempts with and without the `X-Simtj-Role` header and `role` query parameter; `diffSnapshots` read as User_D before and after; UI views in both locales, each Role_Gated_Control looked up by its accessible name and checked `toBeDisabled()` with `aria-describedby` text equal to the catalog explanation, or absent.
- **`run-cancel.spec.ts`** (7.9 to 7.11): User_B save and proposal attempts (403); User_A run in the Rbac_Project, B cancel → 403 and status not `CANCELLED`; B's own run, B cancel → `CANCELLED`.
- **`revocation.spec.ts`** (7.12, 7.13): User_D deletes B's membership; `pollUntil` calls every `projectScoped` route as B every 5 s until all return 404 or 60 s of harness time pass, then fails with `E2E_MEMBERSHIP_REVOCATION_LATE: <route> <status>`.
- **`allowlist.spec.ts`** (7.15 to 7.18, 7.20): User_D adds the Managed_User through the `/admin/users` page, changes the Role and disables it through the API. Token-claim checks follow E2E-9. 7.20 first lists enabled `simtj-admin` entries; if User_D is not the only one, the test records `skipped` with `LAST_ADMIN_PRECONDITION_UNMET`.
- **7.19** is covered by the Matrix_Test rows for `/admin/users` routes plus an Allowlist snapshot comparison.

### Route_Catalog and Matrix_Test (`rbac/permission-matrix.spec.ts`, `src/rbac/`, Requirement 13)

```ts
export interface RouteEntry { method: HttpMethod; pathTemplate: string; permission: Permission; projectScoped: boolean;
  usesRunCreator: boolean; destructive: boolean; body?: BodyTemplateName; expectedSuccess?: number[] }
export function loadRouteCatalog(json: unknown): { routes: RouteEntry[]; unknownPermissions: string[] };   // pure, 13.3

export function normalizeRouteKey(method: string, path: string): string;     // "GET /projects/{}/areas/{}"
export function diffRoutes(catalog: readonly RouteEntry[], exposed: readonly { method: string; path: string }[]):
  { missingFromCatalog: string[]; notExposed: string[] };                    // pure, 13.2

export type Membership = 'member' | 'non-member';
export interface PlannedCall { route: RouteEntry; role: Role; caller: E2eUserKey; membership: Membership;
  isRunCreator: boolean; target: 'Matrix_Member_Project' | 'Matrix_Other_Project' }
export function planMatrixCalls(routes: readonly RouteEntry[]): PlannedCall[];                           // pure, 13.4, 13.5

export type Outcome = 404 | 403 | 'allowed';
export function expectedOutcome(i: { role: Role; permission: Permission; projectScoped: boolean;
  isProjectMember: boolean; isRunCreator: boolean }): Outcome;                                            // pure, 13.6
export function matchesOutcome(expected: Outcome, actual: { status: number; code: string | null }): boolean; // pure, 13.7–13.9
export interface Mismatch { method: string; pathTemplate: string; role: Role; membership: Membership;
  isRunCreator: boolean; expected: Outcome; actualStatus: number }
export function collectMismatches(results: readonly { call: PlannedCall; status: number; code: string | null }[]): Mismatch[]; // pure, 13.12

export function expectedIotAllow(role: Role, isProjectMember: boolean): boolean;   // authorize('run.viewLive').allowed, 13.13
```

- **Callers.** `simtj-admin` → User_D, `simtj-scenario-admin` → User_A, `simtj-scenario-runner` → User_B, `simtj-player` → User_C (13.4). User_E is not a Matrix_Test caller.
- **Plan.** For each route and Role: one call per membership state; for `usesRunCreator` routes the member state is split into `isRunCreator: true` (target run created by the caller) and `false` (created by another E2E_Test_User). For `projectScoped: false`, both membership states are called with the same target (E2E-10). For `simtj-player`, which cannot create runs, "a run created by the caller" does not exist; the plan uses `isRunCreator: false` for both member calls and records the substitution in the plan output. **Needs confirmation** (D-07 below).
- **Expected_Outcome.** `expectedOutcome` returns 404 when `projectScoped` and not visible (`role !== 'simtj-admin' && !isProjectMember`); otherwise it calls `authorize({ role, permission, isProjectMember: projectScoped ? isProjectMember : true, isRunCreator })` and returns 403 when `allowed` is false, else `allowed`.
- **Targets.** `beforeAll` builds both Matrix projects as User_D and User_A, each with one study area (reusing the slice network revision through the same Slice_Config box), scenario, two versions, a run per runner-capable role (for creator checks), a comparison and an evaluation report. Destructive routes get a fresh target from a `TargetFactory` per call (13.11); the only destructive route today is `DELETE …/members/{userSub}`, whose target is a Throwaway_Member: User_D `PUT`s a membership for a fresh UUID `sub` just before the call and removes it afterwards when the call did not.
- **State checks.** Before each non-GET call whose Expected_Outcome is 404 or 403, the runner reads the target project's child lists and members as User_D, and compares after the call with `diffSnapshots` (13.10).
- **Cost.** Allowed `POST /runs` calls are cancelled at once and counted in `cleanup` (R-07). Allowed evaluation and planning requests use the Recorded_Model locally; in Cloud_Mode they cost real Bedrock tokens, which are reported.
- **Completion.** The runner awaits every call, then fails once with `RBAC_MATRIX_MISMATCH` and the `collectMismatches` table (13.12). The `rbacMatrix` Evidence field holds route count, call count, mismatch count and `CURRENT_SCHEMA_VERSION` (13.15).
- **IoT matrix (13.13).** For each Role and membership state: local mode invokes the handler with the caller token and the target project's run topic; Cloud_Mode calls `iot:TestInvokeAuthorizer` through the `e2e-cloud` role (request R-INF-4). Allow is compared with `expectedIotAllow`.

### Truthfulness and fallback (`truthfulness/`, `fallback/`, Requirement 8)

`checkLabels(page, expectations)` reads the Label_Bar entries by accessible name after each navigation in the slice and in `labels.spec.ts`: `SYNTHETIC DEMAND` on every authenticated route; `SIMULATED` on run results, 3D, comparison and report; exactly one of `LIVE` and `REPLAY` in 3D, with `LIVE` only while the run is non-terminal and the connection is subscribed; `PRECOMPUTED` absent while `fallbackMode` is `off`.

`precomputed-replay.spec.ts` runs locally once per E2E_Run: the web server is restarted with a Runtime_Config `fallbackMode: "precomputed"`, the Fallback_Seeder's copy rules are applied by `seedPrecomputedLocal(verifiedRunId)` (copying the slice candidate's verified objects in MinIO to the precomputed prefix that `infrastructure-security` defines, using its pure seeder check), and the test asserts replay advances, `REPLAY` and `PRECOMPUTED` on every route, no `LIVE`, and a run launch attempt that creates no run and shows the Error_Envelope message (8.6 to 8.8). In Cloud_Mode it runs only `WHERE fallbackMode` is `precomputed`, which `dev` never is (A-10).

### Accessibility (`a11y/`, Requirement 9)

- `keyboard-path.spec.ts` uses only `page.keyboard` after the Session_Hook injection; a lint rule fails the file on `.click(`, `.hover(`, `.dblclick(`, `.tap(`, `mouse.` or `dragTo(`. The study-area box is drawn with the editor's keyboard box-drawing controls from `2d-editor`. It asserts the same `v000002`-shaped outcome as 2.5 in its own project (`{e2eRunId}-a11y`, version `v000002`).
- `axe-views.spec.ts` runs `new AxeBuilder({ page }).withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa'])` on the seven views. `classifyAxe(results)` fails on `serious` or `critical` and records every violation (rule ID, impact, target selectors) in `a11y.violations`.

### Injected_Clock and determinism (Requirement 12)

- The `clock` fixture is `auto: true` and runs `page.clock.install({ time: new Date('2026-01-05T15:00:00Z') })` on every page the Session_Manager creates, before the first `goto` (12.2).
- Harness time for bounds (3.8, 7.12, 7.17) is `performance.now()` in the Playwright worker, wrapped as `HarnessClock`, which the page clock does not affect.
- `lint-e2e.ts` (run by `pnpm --filter @simtj/e2e lint:e2e`, wired into `pnpm lint` by the package `lint` script) reports `file:line` for `waitForTimeout(` and for `setTimeout(` used to wait (a `setTimeout` whose callback is a Promise `resolve`, or inside `new Promise`) (12.4); `test.skip(`/`test.fixme(` without a string reason argument (12.10); `Math.random`, `crypto.randomInt` or `Date.now()` inside any `seed` expression (12.1); and `expect(<duration>).toBeLessThan` patterns over harness durations except the three allowed bound helpers (12.3).

### Trace_Generator (`scripts/trace-matrix.ts`, `src/trace/`, Requirement 10)

```ts
export interface RequirementDef { id: string; spec: string; title: string; priority: 'P0' | 'P1' | 'P2' | null; file: string }
export function parseRequirementHeadings(spec: string, file: string, text: string): RequirementDef[];   // pure, 10.1
// heading: /^### Requirement \d+: (.+) \((REQ-[A-Z0-9-]+-\d{2}), (P\d)\)\s*$/m ; P0 iff it ends with ", P0)"
export interface ReqTag { reqId: string; file: string; line: number; testName: string | null }
export function extractReqTags(file: string, text: string): ReqTag[];                                    // pure, 10.2
export interface TraceMatrix { requirements: { id: string; spec: string; priority: string | null;
  tests: { file: string; name: string | null }[] }[] }
export function buildTraceMatrix(defs: readonly RequirementDef[], tags: readonly ReqTag[]):
  { matrix: TraceMatrix; unmappedP0: string[]; unknownTags: ReqTag[] };                                  // pure, 10.3–10.5
export function renderMatrixJson(m: TraceMatrix): string;   // canonical: sorted keys, 2-space, LF, trailing newline
export function renderMatrixMd(m: TraceMatrix): string;     // deterministic table, no timestamps
```

- File discovery walks the repository root in sorted order, excluding `node_modules/`, `.venv/`, `.git/` and `tests/e2e/.output/`, and keeps `*.test.ts`, `*.spec.ts` and `test_*.py` (10.2). Paths are POSIX and repository-relative.
- Tag forms: a comment `// @req REQ-X-NN` or `# @req REQ-X-NN` (applies to the next test definition), a test title or tag containing `@req REQ-X-NN`, or a Playwright annotation `{ type: 'req', description: 'REQ-X-NN' }`. `testName` is the first string argument of the next `test(`/`it(` call, or the next `def test_` name, or null.
- Exit codes: `TRACE_P0_UNMAPPED` (one line per ID), `TRACE_UNKNOWN_REQ <file>`, and with `--check` `TRACE_MATRIX_STALE` when the committed files differ byte-for-byte from the regenerated strings. Output contains no timestamp, commit SHA or absolute path, so two runs on the same commit are identical (10.7).
- The suite's own files carry Req_Tags for every REQ-INTEGRATED-E2E P0 requirement; `trace-matrix.test.ts` asserts this for 10.8.

### Evidence_Report (`src/evidence/`, Requirement 11)

```ts
export function buildEvidence(i: EvidenceInputs): Evidence;            // pure
export function computeGateVerdict(i: { mode: ExecutionMode; tests: readonly TestRecord[];
  quarantine: ReadonlySet<string>; sliceTestIds: ReadonlySet<string>; abortCode: string | null }): GateVerdict;   // pure
export function sanitizeEvidence(e: Evidence, mode: ExecutionMode): { evidence: Evidence; redactions: number };  // pure
export function classifyTestStatus(a: { attempts: readonly ('passed' | 'failed' | 'timedOut' | 'skipped')[];
  quarantined: boolean; skipReason: string | null }): { status: TestStatus; reason: string | null };     // pure
export function percentile(samples: readonly number[], p: number): number | null;                       // nearest-rank, pure
export function measured<T extends number>(value: T | null | undefined, reason: string): Measurement;   // pure
```

- The reporter collects `TestRecord`s in `onTestEnd` and the global teardown merges them with the slice state, substitute call counts, measurements and cleanup output, then calls `buildEvidence`, `sanitizeEvidence` and writes `evidence.json` (canonical JSON) and `evidence.md`.
- `computeGateVerdict` returns `MET` only when `mode === 'cloud'`, no abort code, every slice test has status `passed` and none is in the quarantine set. Otherwise `NOT_MET` with every applicable reason: `CLOUD_SLICE_NOT_RUN` (local mode, or cloud with a skipped slice), `SLICE_FAILED:<testId>`, `SLICE_QUARANTINED:<testId>`, `SLICE_FLAKY:<testId>` (a flaky slice is not a pass; **needs confirmation**, D-06), or the abort code. Attachments are not an input (11.8).
- `sanitizeEvidence` removes values matching a JWT (`eyJ[\w-]+\.[\w-]+\.[\w-]+`), presigned query parameters (`X-Amz-Signature`, `X-Amz-Credential`, `X-Amz-Security-Token` and the whole query string after them), and any value equal to a known secret supplied at runtime (passwords from E2E_Users_Secret). In local mode it also refuses ARNs (`arn:aws[\w-]*:`), 12-digit account IDs in ARN or URL position, and any `executionArn` field; it removes them and counts them in `redactions`. A non-zero `redactions` count is itself recorded, so a leak in a helper is visible.
- `evaluation.promptVersion` comes from the `EvaluationRequestView`; Fargate vCPU-seconds and GB-seconds are `wallClockSeconds × taskCpu/1024` and `× taskMemoryMiB/1024`, with the task size read from the `dev` task definition through the `e2e-cloud` role; cost uses the Limits_Parameters list prices and records their source URL and date. Bedrock tokens come from the evaluation request `usage` when the view exposes it; otherwise `null` with reason `USAGE_NOT_EXPOSED` (R-EV-3).
- `manualChecks` (A-12) is copied from `tests/e2e/manual-checks.json` when present, with status `manual`; it never enters the Gate_Verdict.

### Quarantine and flake policy (Requirement 12.5 to 12.9)

- `retries: 1`. A test that fails then passes is `flaky` with both attempt outcomes (12.6).
- A test whose `testId` (`<file>::<title path>`) is in `quarantine.json` still runs. The reporter maps its final status to `quarantined` with `owner` and `reason` (12.7). The Evidence reporter's `onEnd` returns `{ status }` computed from non-quarantined tests only, which the Playwright Reporter API uses as the overall result and exit code. The first implementation PR verifies this override with the pinned Playwright version and records the result.
- `quarantine-lint.ts` fails on a missing `owner` or `issueUrl`, or `addedOn` older than 14 days before the commit date (`git show -s --format=%cI HEAD`) (12.8).
- A slice test in the Quarantine_List forces `SLICE_QUARANTINED` (12.9).

### Cleanup_Script (`scripts/cleanup.ts`, `src/cleanup/`, Requirements 1.11, 1.12)

```ts
export interface ProjectListing { projectId: string; name: string; createdBy: string; createdAt: string }
export function isOwnedProject(p: ProjectListing, e2eRunId: string, e2eSubs: ReadonlySet<string>): boolean;      // pure
export function selectSweep(ps: readonly ProjectListing[], nowMs: number, e2eSubs: ReadonlySet<string>): ProjectListing[]; // pure, > 24 h, 'e2e-' prefix
export interface CleanupPlanStep { kind: 'membership' | 'project' | 'child'; target: string; route: string | null }
export function planCleanup(owned: readonly OwnedResource[], deleteRoutes: readonly RouteEntry[]): { steps: CleanupPlanStep[];
  strandedNoRoute: OwnedResource[] };                                                                              // pure
```

The script signs in as User_D, lists projects, selects the run's owned projects and the sweep set, deletes through the public API only (child resources first, then memberships, then the project), and writes `cleanup.deleted`, `cleanup.swept` and `cleanup.stranded` (each with the API error code, or `E2E_NO_DELETE_ROUTE` when the catalog has no delete route for the type). With the current route table only memberships can be deleted (gap X-01). Local mode needs no cleanup: the Local_Stack is discarded.

## Data Models

The suite declares no wire shape that exists in `packages/contracts`. It imports `Role`, `ROLES`, `Permission`, `PERMISSIONS`, `authorize`, `AUTHZ_REASON_ERROR_CODE`, `RunStatus`, `RUN_TRANSITIONS`, `D02_METRICS`, `METRIC_UNITS`, `COMPARABILITY_FIELDS`, `CURRENT_SCHEMA_VERSION`, `parseContract` and the contracts `ResultManifest`, `RunMetrics`, `Run`, `RunEvent`, `ComparisonResult`, `EvaluationReport`, `ErrorEnvelope`, `ProjectMembership`, `AllowlistUser`, `PatchSet` and `ScenarioVersion`. It also imports `buildRunTopics` from `@simtj/realtime` and the authorizer handler factory for local mode.

The shapes below are local to `tests/e2e` (test configuration and test output). Each has a Zod schema in `src/**/model.ts` and is parsed at load.

### Slice_Config (`config/slice.json`)

```json
{
  "studyArea": { "name": "e2e Zona Río slice", "box": [[-117.0300, 32.5200], [-117.0200, 32.5200], [-117.0200, 32.5280], [-117.0300, 32.5280], [-117.0300, 32.5200]] },
  "operation": { "type": "REVERSE_DIRECTION", "edgeId": "<from fixture>" },
  "seed": 42, "alternateSeed": 43, "durationSeconds": 1800, "checkSimTimeSeconds": 600,
  "demand": { "zoneSetDir": "fixtures/zona-rio/zones", "trafficInputs": "<file in tests/e2e/config/>" },
  "failedRun": { "routeId": "e2e-broken-route", "disconnectedStopIds": ["<stop A>", "<stop B>"] },
  "expected": { "networkRevisionIdSource": "api" }
}
```

Coordinates are WGS84 `[longitude, latitude]` and must form an `AxisAlignedBox` inside the Fixture_Boundary under 4 km²; the schema reuses `AxisAlignedBoxSchema` from contracts. The values shown are placeholders: `geo-agent` chooses the real box, edge, stops and inputs with the integration owner (A-08), so the baseline is routable within the timeouts. `operation` alternatively holds `{ "type": "SET_SIGNAL_PHASE", "junctionId", "phaseId", "durationSeconds" }`. No field is generated at run time (12.1).

### Route_Catalog (`config/routes.json`)

```json
{ "catalogVersion": 1,
  "routes": [
    { "method": "POST", "pathTemplate": "/projects/{projectId}/areas", "permission": "studyArea.prepare",
      "projectScoped": true, "usesRunCreator": false, "destructive": false, "body": "createStudyArea" },
    { "method": "POST", "pathTemplate": "/runs/{runId}/cancel", "permission": "run.cancel",
      "projectScoped": true, "usesRunCreator": true, "destructive": false },
    { "method": "DELETE", "pathTemplate": "/projects/{projectId}/members/{userSub}", "permission": "project.members.manage",
      "projectScoped": true, "usesRunCreator": false, "destructive": true }
  ] }
```

The full catalog holds one entry per route in the `infrastructure-security` route table and the `geospatial-persistence` ★ routes (about 45). `projectScoped` is true for every route whose target resource belongs to a project, including `/runs/**` and `/comparisons/**`, whose project comes from the stored item. `body` names a builder in `src/rbac/bodies.ts` that produces a contract-valid request for the target project.

### Local_Substitute manifest (`config/substitutes.json`)

```json
{ "manifestVersion": 1,
  "substitutes": [
    { "name": "minio", "kind": "emulator", "replaces": "S3", "version": "<pinned at implementation>", "image": "minio/minio@sha256:<digest>" },
    { "name": "dynamodb-local", "kind": "emulator", "replaces": "DynamoDB", "version": "<pinned>", "image": "amazon/dynamodb-local@sha256:<digest>" },
    { "name": "sfn-fake", "kind": "contract-fake", "replaces": "Step Functions", "version": "1.0.0", "source": "tests/e2e/src/substitutes/sfn-fake" },
    { "name": "runner-bridge", "kind": "contract-fake", "replaces": "ECS Fargate", "version": "1.0.0", "source": "tests/e2e/src/substitutes/runner-bridge" },
    { "name": "iot-fake", "kind": "contract-fake", "replaces": "IoT Core", "version": "1.0.0", "source": "…", "dependsOn": [{ "package": "aedes", "version": "<pinned>" }] },
    { "name": "identity-fake", "kind": "contract-fake", "replaces": "Cognito", "version": "1.0.0", "source": "…" },
    { "name": "agentcore-fake", "kind": "contract-fake", "replaces": "Bedrock AgentCore", "version": "1.0.0", "source": "…", "model": "Recorded_Model" },
    { "name": "lambda-host", "kind": "contract-fake", "replaces": "Lambda", "version": "1.0.0", "source": "…" },
    { "name": "apigw-fake", "kind": "contract-fake", "replaces": "API Gateway", "version": "1.0.0", "source": "…" },
    { "name": "ssm-fake", "kind": "contract-fake", "replaces": "SSM Parameter Store", "version": "1.0.0", "source": "…" }
  ] }
```

A schema check requires that `replaces` covers at least S3, DynamoDB, Step Functions, IoT Core, Cognito and Bedrock AgentCore (1.3). The Evidence_Report copies `name`, `replaces` and `version` of each substitute that started (1.6).

### Evidence_Report (`evidence.json`)

```ts
type TestStatus = 'passed' | 'failed' | 'skipped' | 'flaky' | 'quarantined';
type Measurement = { value: number; unit: string } | { value: null; reason: string };
interface Evidence {
  evidenceVersion: 1;
  e2eRunId: string;                                  // ^e2e-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$
  mode: 'local-fixture' | 'cloud'; environment: 'local' | 'dev';
  commitSha: string; startedAt: string; endedAt: string;
  g6: { verdict: 'MET' | 'NOT_MET'; reasons: string[] };
  approvedBy: string | null;                          // cloud only
  versions: { node; python; playwright; browser; sumo; sumoRunnerImageDigest; contractsSchemaVersion; evaluationPromptVersion };
  substitutes: { name: string; replaces: string; version: string; calls: Record<string, number> }[];   // local only
  slice: { projectId; scenarioId; baselineVersionId; candidateVersionId; baselineRunId; candidateRunId;
           networkRevisionId; demandRevisionId; seed; comparisonId; reportId } | null;
  tests: { testId: string; project: string; status: TestStatus; reason: string | null; attempts: string[];
           reqIds: string[]; owner?: string }[];
  measurements: { apiLatencyMs: Record<string, { p50: Measurement; p95: Measurement; n: number }>;
                  runLaunchToTerminalSeconds: Record<string, Measurement>; launchToFirstRunEventMs: Record<string, Measurement>;
                  replayFps: { median: Measurement; p5: Measurement; environment: string };
                  evaluationRequestToSucceededSeconds: Measurement };
  cost: { fargateVcpuSeconds: Measurement; fargateGbSeconds: Measurement; bedrockInputTokens: Measurement;
          bedrockOutputTokens: Measurement; computedUsd: Measurement; pricingSource: { url: string; date: string } | null } | null;  // cloud only
  rbacMatrix: { routes: number; calls: number; mismatches: number; contractsSchemaVersion: string } | null;
  isolationChecks: { check: string; level: 'network' | 'handler-level' }[];
  a11y: { violations: { view: string; ruleId: string; impact: string; targets: string[] }[] };
  cleanup: { deleted: string[]; swept: string[]; stranded: { resource: string; code: string }[] } | null;
  manualChecks: { check: string; status: 'manual'; verifier: string; date: string }[];
  attachments: { kind: 'screenshot' | 'video' | 'trace'; path: string }[];
  redactions: number;
}
```

### Trace_Matrix (`traceability/matrix.json`)

```json
{ "requirements": [
  { "id": "REQ-INTEGRATED-E2E-01", "spec": "integrated-e2e", "priority": "P0",
    "tests": [{ "file": "tests/e2e/src/mode/resolve-mode.test.ts", "name": "Property 1: …" }] } ] }
```

Sorted by `id`; `tests` sorted by `file`, then `name` (null last).

### Quarantine_List (`quarantine.json`)

```json
{ "entries": [{ "testId": "rbac/revocation.spec.ts::membership revocation", "owner": "geo-agent",
  "reason": "membership cache exceeds 60 s", "issueUrl": "https://github.com/<org>/simtjcity/issues/<n>", "addedOn": "2026-11-02" }] }
```

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system-essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

The suite's job is integration, so most criteria are fixture-based Playwright checks. The properties below target the pure helpers that decide pass or fail for those checks: if an oracle or a gate is wrong, every integration result built on it is wrong. The three `FOR ALL` criteria of the requirements map to Properties 10 and 11 (4.4), Property 27 (13.4) and Property 30 (13.13). Each property names the function it tests; all live under `tests/e2e/src/` and run with Vitest and `fast-check`.

### Property 1: Mode resolution and cloud gating

*For any* environment map (mode unset, `local`, `cloud` or another string; `SIMTJ_E2E_ENV` any string or unset; `SIMTJ_E2E_APPROVED_BY` unset, blank or non-blank; `SIMTJ_E2E_CI_ENVIRONMENT` any value; each of `AWS_ACCESS_KEY_ID`, `AWS_SESSION_TOKEN`, `AWS_PROFILE` unset, empty or set; plus unrelated variables), `resolveMode` returns: local `run` when mode is unset or `local` and no credential variable is non-empty; `abort E2E_LOCAL_CREDENTIALS_PRESENT` when mode is local and one is; `abort E2E_ENV_NOT_ALLOWED` when mode is `cloud` and the env is not `dev`, whatever the approval values; `skip-cloud CLOUD_MODE_NOT_APPROVED` when mode is `cloud`, env is `dev` and approval is incomplete; cloud `run` only when all three cloud conditions hold; `abort E2E_MODE_UNKNOWN` otherwise. Unrelated variables never change the result.

**Validates: Requirements 1.1, 1.4, 1.7, 1.8, 1.9, 2.10**

### Property 2: Cloud host classification

*For any* host string built from random labels, with optional upper case, trailing dot and `:port`, `isCloudHost` returns true exactly when the normalized host ends with `.amazonaws.com` or `.amazoncognito.com`. Lookalikes such as `amazonaws.com.example.test`, `notamazonaws.com` and `amazoncognito.com.evil` return false.

**Validates: Requirements 1.5**

### Property 3: Evidence sanitization

*For any* generated Evidence value into which JWT-shaped strings, presigned query strings, known secret values, ARNs, 12-digit account IDs and `executionArn` fields are inserted at arbitrary nested positions, `sanitizeEvidence(e, mode)` returns an Evidence whose canonical JSON contains none of the JWTs, presigned query parameters or secrets in either mode, and none of the ARNs, account IDs or execution fields in `local-fixture` mode. `redactions` equals the number of inserted values that were removed, and an input with nothing inserted is returned unchanged with `redactions: 0`.

**Validates: Requirements 1.6, 11.9**

### Property 4: Gate verdict

*For any* mode, abort code (or none), set of test records with any statuses, quarantine set and set of slice test IDs, `computeGateVerdict` returns `MET` exactly when mode is `cloud`, there is no abort code, the slice set is non-empty and every slice test is `passed` and not quarantined. Otherwise it returns `NOT_MET` whose reasons include `CLOUD_SLICE_NOT_RUN` in local mode or when no slice test passed in cloud, `SLICE_QUARANTINED:<id>` for each quarantined slice test, and `SLICE_FAILED:<id>` for each failed one. Adding, removing or changing attachments in the Evidence inputs never changes the verdict.

**Validates: Requirements 1.10, 11.8, 12.9**

### Property 5: Cleanup touches only owned resources

*For any* generated project listing (names with and without the `{e2eRunId}-` and `e2e-` prefixes, `createdBy` inside and outside the E2E subs, `createdAt` before and after the 24-hour mark) and any set of delete routes, the projects selected by `isOwnedProject` and `selectSweep` are exactly those whose name has the required prefix, whose `createdBy` is an E2E sub and, for the sweep, whose age exceeds 24 hours. `planCleanup` places every owned resource in exactly one of `steps` or `strandedNoRoute`, never plans a step for a non-owned resource, and orders child steps before membership steps before the project step.

**Validates: Requirements 1.11, 1.12**

### Property 6: Session_Hook markers are found in the right file

*For any* generated set of bundle files with random text, and any subset of those files into which one or more Session_Hook marker strings are inserted at random positions, `findSessionHookMarkers` reports exactly the files of that subset, each with the marker it contains, and reports nothing for a set with no insertion.

**Validates: Requirements 2.9**

### Property 7: Event sequence check

*For any* strictly increasing list of non-negative integers, `checkStrictlyIncreasing` returns `ok`. *For any* such list in which one element is replaced by a value less than or equal to its predecessor, it returns the index of the first such element.

**Validates: Requirements 3.3**

### Property 8: Lifecycle subsequence check

*For any* subsequence of `LIFECYCLE` (order kept, elements dropped), `isOrderedSubsequence` returns true. *For any* sequence obtained from one by swapping two distinct elements, repeating an element, or inserting `FAILED`, `CANCELLED` or a non-status string, it returns false.

**Validates: Requirements 3.4**

### Property 9: Manifest verification

*For any* generated contract-valid `ResultManifest` with matching artifact bytes that include `metrics.json` and at least one trajectory chunk, `verifyManifest` returns `ok`. *For any* such input changed by flipping a byte of an artifact, removing an artifact's bytes, removing `metrics.json` or every trajectory chunk from the listing, or breaking the contract, it returns `E2E_MANIFEST_UNVERIFIED` with the manifest's `runId` and exactly one problem per changed key with the matching kind.

**Validates: Requirements 3.5, 3.6, 3.7**

### Property 10: Delta oracle agreement

*For all* generated baseline and candidate `RunMetrics` pairs (values within `MAX_METRIC_VALUE`) and a `ComparisonResult` whose deltas are built from them, `checkDeltas` returns no mismatch. *For any* such result in which some deltas are moved by more than 1e-9, removed, duplicated or given an unknown `candidateRunId`, it returns exactly the changed (candidate, metric) pairs, with the oracle value equal to `candidate[m] - baseline[m]`.

**Validates: Requirements 4.3, 4.4**

### Property 11: Display at unit precision

*For all* finite metric values within the contract bounds, each `MetricUnit` and each Supported_Locale, `formatAtUnitPrecision` returns a string with exactly p fraction digits (p = 1 for seconds, 0 for vehicles, 2 for stops), a sign only when the rounded value is non-zero, and a parsed value within 0.5 × 10^-p of the input.

**Validates: Requirements 4.4**

### Property 12: Findings cite delta entries

*For any* generated comparable `ComparisonResult` and an `EvaluationReport` whose findings copy `baseline`, `candidate` and `delta` from delta entries of the same `metric` and `candidateRunId`, and whose `evidenceRunIds` are drawn from the baseline and candidate IDs, `checkFindings` returns no problem. *For any* such report with a changed numeric value, a finding naming a metric or candidate absent from the deltas, or an `evidenceRunIds` entry outside the two runs, it returns one problem per change at the changed path.

**Validates: Requirements 4.5, 4.6**

### Property 13: Phrase detection

*For any* text built from words that contain no listed phrase, `findPhrases` returns an empty list. *For any* such text with a phrase of the list inserted at a random word boundary, in random letter case, with extra internal whitespace, and (for `es-MX` phrases) with or without accents, `findPhrases` returns that phrase.

**Validates: Requirements 4.7, 6.3, 8.4**

### Property 14: Snapshot difference

*For any* two generated Resource_Snapshots, `diffSnapshots` returns an empty list exactly when every list holds the same set of IDs in both, and otherwise returns, per list, `added` = after − before and `removed` = before − after, independent of the order of IDs.

**Validates: Requirements 7.7, 13.10**

### Property 15: Axe classification

*For any* generated axe result with violations of random impacts, `classifyAxe` fails exactly when at least one violation has impact `serious` or `critical`, and records every violation (rule ID, impact, targets) whatever its impact.

**Validates: Requirements 9.4, 9.5**

### Property 16: Requirement heading round trip

*For any* generated list of requirement definitions (spec names, titles with punctuation, IDs `REQ-<SPEC>-NN`, priorities P0 to P2) rendered into a requirements document with random non-heading lines between them, `parseRequirementHeadings` returns the same definitions in document order, and marks P0 exactly for headings ending in `, P0)`.

**Validates: Requirements 10.1**

### Property 17: Req_Tag extraction round trip

*For any* generated test source in TypeScript or Python containing Req_Tags in the comment, title and annotation forms at random lines, `extractReqTags` returns exactly the inserted IDs with their lines and following test names. *For any* generated repository-relative path, the file filter keeps it exactly when it matches `*.test.ts`, `*.spec.ts` or `test_*.py` and no segment is `node_modules` or `.venv`.

**Validates: Requirements 10.2**

### Property 18: Trace_Matrix determinism and order

*For any* generated requirement definitions and tags, `renderMatrixJson(buildTraceMatrix(defs, tags).matrix)` and `renderMatrixMd(...)` are byte-identical across any permutation of `defs` and of `tags`, list requirements sorted by ID and tests sorted by file then name, and list each tag under its requirement exactly once.

**Validates: Requirements 10.3, 10.7**

### Property 19: Trace gating

*For any* generated definitions and tags, `unmappedP0` equals the set of P0 IDs that no tag cites, and `unknownTags` equals the tags whose ID no definition holds.

**Validates: Requirements 10.4, 10.5**

### Property 20: Stale check

*For any* generated definitions and tags, the `--check` comparison passes against the strings just rendered from them, and fails with `TRACE_MATRIX_STALE` against the strings rendered from inputs that differ by one added, removed or changed tag or definition whenever the rendered matrix differs.

**Validates: Requirements 10.6**

### Property 21: Evidence is always complete

*For any* generated EvidenceInputs, including an aborted run with no tests and no slice state, `buildEvidence` returns a value that passes the Evidence schema and holds `e2eRunId`, `mode`, `commitSha`, `environment`, `startedAt`, `endedAt` and `g6`.

**Validates: Requirements 11.1**

### Property 22: Test status classification

*For any* attempt list of length 1 or 2, quarantine flag and skip reason, `classifyTestStatus` returns `quarantined` when quarantined; else `skipped` with the reason when skipped; else `flaky` when a failure is followed by a pass; else `passed` when the only attempt passed; else `failed`. Every status other than `passed` carries a non-empty reason, and the overall result computed by the reporter is failure exactly when some non-quarantined test is `failed`.

**Validates: Requirements 11.4, 12.6, 12.7**

### Property 23: Measurements are measured or null

*For any* non-empty sample list and `p` in [0, 100], `percentile` returns a sample value between the minimum and maximum that equals the nearest-rank reference, and is non-decreasing in `p`; for an empty list it returns null. *For any* input to `measured`, the result is a finite number with a unit, or `null` with a non-empty reason; undefined, null, NaN and infinite inputs always give `null`.

**Validates: Requirements 11.5, 11.7**

### Property 24: Source lint locates forbidden waits and bare skips

*For any* generated clean test source, `lintE2eSource` reports nothing. *For any* such source with a `waitForTimeout(` call, a waiting `setTimeout(`, or a `test.skip(`/`test.fixme(` without a reason string inserted at line L, it reports one finding with the file path and line L and the rule ID; a `test.skip(cond, 'reason')` with a string reason is not reported.

**Validates: Requirements 12.4, 12.10**

### Property 25: Quarantine lint

*For any* generated Quarantine_List and commit date, `lintQuarantine` reports exactly the entries missing `owner` or `issueUrl` or whose `addedOn` is more than 14 days before the commit date, each with its `testId`.

**Validates: Requirements 12.8**

### Property 26: Route catalog validation and drift

*For any* generated catalog and exposed-route list, `loadRouteCatalog` reports exactly the entries whose `permission` is not in `PERMISSIONS`, and `diffRoutes` reports exactly the normalized route keys in the symmetric difference, where two routes that differ only in path parameter names count as the same.

**Validates: Requirements 13.2, 13.3**

### Property 27: Matrix call plan completeness

*For all* generated Route_Catalogs, `planMatrixCalls` returns each (route, Role, membership state) exactly once, plus, for routes with `usesRunCreator: true`, exactly one member-state call with `isRunCreator: true` and one with `false` per Role (Player substitution recorded as specified). The caller is User_D, User_A, User_B or User_C by Role, the target is the Matrix_Member_Project for the member state and the Matrix_Other_Project otherwise, the plan length is the sum over routes of 4 × (2 + 1 if `usesRunCreator`), and every call to a `destructive` route has a target ID used by no other call.

**Validates: Requirements 13.4, 13.5, 13.11**

### Property 28: Expected_Outcome follows authorize

*For any* Role, Permission, `projectScoped`, `isProjectMember` and `isRunCreator`, `expectedOutcome` returns 404 exactly when `projectScoped` is true, the Role is not `simtj-admin` and the caller is not a member; otherwise it returns 403 exactly when `authorize` returns `allowed: false`, and `allowed` otherwise. `matchesOutcome` accepts 404 only with code `NOT_FOUND`, 403 only with code `FORBIDDEN`, and `allowed` only for a status other than 403 and 404.

**Validates: Requirements 13.6, 13.7, 13.8, 13.9, 7.19**

### Property 29: Mismatch collection is complete

*For any* generated planned calls and observed statuses and codes, `collectMismatches` returns exactly the calls for which `matchesOutcome` is false, in plan order, each with `method`, `pathTemplate`, Role, membership, `isRunCreator`, expected outcome and actual status. The Matrix runner, driven by a fake client that fails some calls, issues every planned call before reporting.

**Validates: Requirements 13.12**

### Property 30: IoT authorization matches run.viewLive

*For all* four Roles and both membership states, `expectedIotAllow(role, member)` equals `authorize({ role, permission: 'run.viewLive', isProjectMember: member, isRunCreator: false }).allowed`, and the realtime `decideConnection` with a valid token, that Role, a found run in the target project and that membership returns `allowed` with the same value. *For any* generated run lookup (found or not) and token check outcome, `decideConnection` never allows when the token is invalid or the run is not found.

**Validates: Requirements 13.13**

## Error Handling

Suite codes are strings in failure messages and in the Evidence_Report `reason`. They never reach a product API.

| Code | Raised by | When | Effect |
|---|---|---|---|
| `E2E_LOCAL_CREDENTIALS_PRESENT` | `resolveMode` | local mode with a credential variable set | exit non-zero before the first test; minimal Evidence with `NOT_MET` |
| `E2E_ENV_NOT_ALLOWED` | `resolveMode` | cloud mode, env not `dev` | same; no secret read, no token request |
| `E2E_MODE_UNKNOWN` | `resolveMode` | mode value not `local` or `cloud` | same |
| `CLOUD_MODE_NOT_APPROVED` | `sessions` fixture | cloud, dev, approval incomplete | every test skipped with this reason |
| `E2E_LOCAL_CLOUD_EGRESS: <host>` | Egress_Guard | any cloud-host request in local mode | current test fails |
| `E2E_LOCAL_STACK_UNHEALTHY: <substitute>` | `startLocalStack` | a substitute fails to start or its self-test fails | global setup aborts; Evidence records the substitute |
| `CONTRACT_FAKE_REJECTED:<substitute>:<contract>` | Contract_Fakes | a payload fails its contract | current test fails |
| `SFN_FAKE_UNSUPPORTED`, `COGNITO_FAKE_UNSUPPORTED_ACTION` | fakes | ASL state or Cognito action outside the supported list | current test fails, naming the state or action |
| `E2E_CLOUD_OUTPUTS_INVALID` | `parseDevOutputs` | missing or malformed stack output | global setup aborts |
| `E2E_ROLE_CLAIM_MISMATCH: <user>` | `checkSingleRoleClaim` | token groups not exactly the expected Role | slice fails at the sign-in step |
| `E2E_SESSION_HOOK_FAILED: <reason>` | Session_Manager | `establish` returns `ok: false` or is absent | test fails |
| `E2E_MANIFEST_UNVERIFIED` | Manifest_Verifier | contract, checksum, missing or unlisted artifact | slice fails, naming `runId` and keys |
| `E2E_RUN_TIMEOUT` | `waitForTerminal` | bound exceeded | slice fails with `runId` and last status |
| `E2E_DELTA_MISMATCH`, `E2E_FINDINGS_MISMATCH` | Delta_Oracle, Findings_Check | checker reports a problem | slice fails with the table of differences |
| `E2E_WORDING_FOUND: <phrase>` | wording checks | a listed phrase in visible text | test fails |
| `E2E_MEMBERSHIP_REVOCATION_LATE`, `E2E_USER_DISABLE_LATE` | polling helpers | bound exceeded | test fails with route and status |
| `E2E_NOT_AN_ENVELOPE` | Api_Client | an error response is not an `ErrorEnvelope` | test fails; body is not logged |
| `RBAC_ROUTE_CATALOG_DRIFT`, `RBAC_UNKNOWN_PERMISSION`, `RBAC_MATRIX_MISMATCH` | Matrix_Test | as in Requirement 13 | test fails after all calls |
| `TRACE_P0_UNMAPPED`, `TRACE_UNKNOWN_REQ`, `TRACE_MATRIX_STALE` | Trace_Generator | as in Requirement 10 | script exits 1 |
| `E2E_LINT_<RULE>` | `lint-e2e.ts` | lint rules of 2.7, 2.13, 9.1, 12.1, 12.3, 12.4, 12.8, 12.10 | `pnpm lint` fails with file and line |
| `E2E_NO_DELETE_ROUTE` | Cleanup_Script | no delete route for a resource type | resource listed under `cleanup.stranded` |
| `MANAGED_USER_TOKEN_PATH_REJECTED`, `LAST_ADMIN_PRECONDITION_UNMET`, `DEPENDENCY_FAILED:<project>` | specific tests | precondition outside the suite | test recorded `skipped` with the reason |

Further rules:

- **Teardown always writes evidence.** `global-teardown.ts` wraps every step in `try/finally`: it writes the Evidence_Report even when the stack fails to stop or cleanup throws, and it records the thrown error class and message (sanitized) under the failing section.
- **No retries inside assertions.** Polling is explicit (`expect.poll` with a stated interval and bound). Playwright `retries: 1` is the only retry, and it is visible as `flaky`.
- **Error bodies.** Error responses are parsed as `ErrorEnvelope`; the suite logs `code`, `correlationId` and `retryable` and never the full body of a success response.
- **Cleanup errors** never change test statuses; they appear in `cleanup.stranded` with the API error code.

## Testing Strategy

### Layers

| Layer | Runner | What it covers |
|---|---|---|
| Helper unit and property tests | Vitest + `fast-check`, `pnpm --filter @simtj/e2e test:unit` (single run) | Properties 1 to 30 and example tests for each pure helper |
| Substitute self-tests | Vitest with the Local_Stack started | each Contract_Fake accepts every valid fixture in `packages/contracts/fixtures/` for its contracts and rejects every invalid one with `CONTRACT_FAKE_REJECTED`; MinIO conditional put returns 412; `sfn-fake` runs the synthesized run state machine with stub Lambdas through success, failure and catch paths |
| E2E suite, local | Playwright, `pnpm test:e2e` | every Playwright file in Local_Fixture_Mode, per PR on an ARM64 runner |
| E2E suite, cloud | Playwright, `SIMTJ_E2E_MODE=cloud SIMTJ_E2E_ENV=dev` in the `e2e-cloud` job | slice and Matrix_Test against `dev`; the G6 evidence |
| Trace and lint | `pnpm --filter @simtj/e2e trace:check`, `lint:e2e` | Requirement 10 and the lint rules, per PR |

### Property test configuration

- `fast-check` with the global budget of 100 runs from the root `vitest.setup.ts` (`fc.configureGlobal`); `tests/e2e/vitest.config.ts` lists it in `setupFiles`. No property lowers the budget. Property 30's Role × membership domain has 8 points; the property enumerates them all and adds 100 generated run-lookup and token cases.
- Each property is one test named `Property N: <title>` with a comment `// Feature: integrated-e2e, Property N: <property text>` and `// Validates: Requirements X.Y` and a Req_Tag for the same criteria.
- Generators are bounded by `Contract_Constants` (`MAX_METRIC_VALUE`, `MAX_DELTAS`, bounded string lengths), so generated contracts never fail for size alone.
- A shrunk counterexample is committed as an example test after the fix.

### Example and edge-case tests (beside each helper)

Per `testing.md`, each helper has a happy-path example, an invalid-input example with the documented code, and a fixture-based boundary test where a boundary exists:

- `resolveMode`: `AWS_PROFILE=dev` in local; `SIMTJ_E2E_ENV=demo` in cloud; approval with a whitespace-only name. A spy proves the secret reader and token source are not called in the `E2E_ENV_NOT_ALLOWED` path (2.10).
- `waitForTerminal` and the revocation and disable polls with a fake HarnessClock: success one tick before the bound, failure one tick after, last observed status in the message (3.8, 7.13, 7.18).
- `verifyManifest` against the committed `packages/contracts/fixtures` result manifest and a Zona Río Verified_Run output from `simulation-lifecycle` fixtures.
- `formatAtUnitPrecision`: `-0.04` seconds formats with no sign; `0.5` vehicles rounds half-even or half-expand exactly as `Intl` does in the pinned Node.
- `trace-matrix.test.ts`: the repository's own `tests/e2e` files cite every REQ-INTEGRATED-E2E P0 requirement (10.8).
- Lint rules: one passing and one failing fixture file per rule (2.7 test-id allowlist, 2.13 actor rule, 9.1 pointer calls, 12.1 seed source, 12.3 duration assertions).
- `substitutes.json` and `routes.json` schema tests (1.3, 13.1).

### Integration tests

The Playwright files in "Components and Interfaces" are the integration tests. Each test and step carries the Req_Tags of the criteria it checks. They run against real handler bundles, real SUMO in the ARM64 image, DynamoDB Local and MinIO locally, and against `dev` in Cloud_Mode. They are not property-based: their inputs are the fixed Slice_Config, and their cost per iteration is minutes.

### Definition of done and evidence

Each implementation PR records the commands that ran and their summary lines: `pnpm --filter @simtj/e2e test:unit`, `pnpm --filter @simtj/e2e lint:e2e`, `pnpm --filter @simtj/e2e trace:check`, `pnpm test:e2e` (local), and, for the G6 PR, the `e2e-cloud` job URL and the `evidence.json` artifact. The PR states which substitutes were fakes. A local-only pass is reported as `NOT_MET: CLOUD_SLICE_NOT_RUN` and never as G6.

## Requests to other owners

Each request merges before the dependent `tests/e2e` PR (requirements merge rule).

| ID | Owner | Request | Needed for |
|---|---|---|---|
| R-RS-1 | `repo-scaffold` (`infra-agent`) | Add `tests/e2e` to `pnpm-workspace.yaml` as `@simtj/e2e`; keep `test:e2e` pointing at `tests/e2e/playwright.config.ts`; add `tests/e2e/.output/` to `.gitignore`; include `@simtj/e2e` `test:unit` in `pnpm test` and `lint:e2e` in `pnpm lint` | A-03, 12.4 |
| R-INF-1 | `infra-agent` (`.github/`) | Workflows: `e2e-local` per PR on a `linux/arm64` runner (uploads `tests/e2e/.output/**`); `e2e-trace` running `trace:check`; `e2e-cloud` under the protected environment `e2e-cloud` with required reviewers, `workflow_dispatch` input `approvedBy` → `SIMTJ_E2E_APPROVED_BY`, `SIMTJ_E2E_CI_ENVIRONMENT=e2e-cloud`, `SIMTJ_E2E_MODE=cloud`, `SIMTJ_E2E_ENV=dev`, OIDC role trusted only for `environment:e2e-cloud` | A-02, A-04, 1.7, 1.8 |
| R-INF-2 | `infra-agent` | E2E_Users_Secret entries carry `key` (`User_A`..`User_E`), because User_B and User_E share a group (IR-018 accepted User_E) | 2.1 |
| R-INF-3 | `infra-agent` | Export `lib/routes.ts` as `infrastructure/cdk/routes.generated.json` through `pnpm --filter infrastructure routes:export` (credential-free) | E2E-6, E2E-11, 13.2 |
| R-INF-4 | `infra-agent` | `e2e-cloud` role: `cloudformation:DescribeStacks` on the dev stacks, `secretsmanager:GetSecretValue` on `/simtj/dev/auth/e2e-users` (an explicit exception to the `NO_E2E_SECRET_READ` check), `apigateway:GET` on the dev HTTP API routes, `iot:TestInvokeAuthorizer` on the dev authorizer, `ecs:DescribeTaskDefinition` on the sumo task, `ssm:GetParameter` on the price Limits_Parameters | 1.7, 11.6, 13.2, 13.13 |
| R-INF-5 | `infra-agent` | Dev-only: the E2E_Client ID as an Auth_Stack output; dev API CORS allows the local web origin `https://127.0.0.1:4173` | Cloud_Mode browser sessions |
| R-INF-6 | `infra-agent` | Export the Fallback_Seeder's pure check and prefix rule from a module importable without CDK constructs | 8.8 |
| R-GEO-1 | `geo-agent` | Slice_Config values (box, `edgeId` or `junctionId` and phase, stops with no connected path, traffic inputs) chosen from the fixture (A-08) | 2.2, 3.1, 5.1 |
| R-GEO-2 | `geo-agent` | `DELETE /projects/{projectId}` with `project.delete`, cascading or tombstoning children (A-06) | 1.11, X-01 |
| R-GEO-3 | `geo-agent`, `simulation-agent` | Confirm the `prepare-network` and `build-demand` task entrypoints honour `AWS_ENDPOINT_URL_S3` / `AWS_ENDPOINT_URL_DYNAMODB` | E2E-12 |
| R-SIM-1 | `simulation-agent` | Document the FsBlobStore key-to-path rule and `run-input.json` lookup as a stable interface, and confirm `cli local` accepts inputs for any project and run ID | Runner_Bridge |
| R-SIM-2 | `simulation-agent` | `GET /runs/{runId}/results` returns every manifest-listed key with a presigned URL | 3.5, 3.6 |
| R-RT-1 | `realtime-agent` | Export `createAuthorizerHandler`, `decideConnection` and `buildRunTopics` from a test-usable entry point; accept an injected `TokenVerifier` preloaded with `cacheJwks` | E2E-3, 7.5, 13.13 |
| R-WS-1 | `web-shell-agent` | Test build accepts `apiBaseUrl` and `iotEndpoint` on `127.0.0.1` with an explicit port; `establish` may be called again on a live session to replace tokens; the Message_Catalog JSON files are readable from a stable path | E2E-13, local mode |
| R-WS-2 | `web-shell-agent` and feature owners | Accessible names for each Label_Bar entry, the LIVE / REPLAY mode label and the run status | 4.1, 8.1 to 8.3 |
| R-3D-1 | `3d-agent` | Test-build-only readouts gated by `__SIMTJ_TEST_BUILD__`: playback clock seconds, rendered vehicle count, frame timestamp sampler; plus the page objects the 3D design offers | 4.2, 11.5 |
| R-ED-1 | `map-editor-agent` | Keyboard box drawing for the study area; agreement that the four editor E2E criteria (2d-editor G-09) are written under `tests/e2e/editor/` by `integration-owner` | 9.1 |
| R-SC-1 | `comparison-agent` | Comparison table with row headers (metric name) and column headers (candidate) and an accessible "Not comparable" disclosure | 4.4, 6.2 |
| R-EV-1 | `evaluation-agent` | Recorded_Model ID normalization (replace values matching `ID_PATTERNS` with positional placeholders before hashing and restore them on replay); recordings `e2e-slice` and `e2e-incomparable`; runtime selects the Recorded_Model only through a non-deployed configuration | E2E-5, X-04 |
| R-EV-2 | `evaluation-agent`, `contracts-agent` | Move the Winner_Wording_List into `packages/contracts/fixtures/wording/` beside the banned and prediction lists | 6.3 |
| R-EV-3 | `evaluation-agent` | `EvaluationRequestView` exposes `promptVersion` and `usage` (input and output tokens) | 11.2, 11.6 |

**Proposed `data-testid` allowances** (`config/selectors.md`, each to be accepted by the owner): `map-canvas` (`2d-editor`, the MapLibre canvas for the pointer drag in the slice, which has no accessible role) and `playback-canvas` (`3d-playback`, the WebGL canvas, for the screenshot attachment only). Nothing else; everything else uses role and name.

## Decisions needing confirmation

| ID | Question | Default in this design |
|---|---|---|
| D-01 | Replace Mosquitto (A-01) with an `aedes`-based Contract_Fake that runs the real Iot_Authorizer? | Yes (E2E-3) |
| D-02 | Emulators for S3 and DynamoDB, Contract_Fakes for the rest, with no ADR because they are test-only? | Yes (E2E-1, E2E-2, A-01) |
| D-03 | Run Managed_User token checks (7.15 to 7.17) only locally, and skip them in Cloud_Mode with `MANAGED_USER_TOKEN_PATH_REJECTED`? | Yes (E2E-9); needs a requirements amendment |
| D-04 | Use the image's task entrypoints with endpoint overrides for network preparation and demand build locally? | Yes (E2E-12) |
| D-05 | Call non-project-scoped routes in both membership states with the same expectation? | Yes (E2E-10) |
| D-06 | Does a `flaky` slice test block G6? | Yes, `SLICE_FLAKY` |
| D-07 | Player has no own run for creator checks: use `isRunCreator: false` for both member calls? | Yes |
| D-08 | Slice demand: User_D uploads the fixture zone set, User_A builds demand? | Yes (X-05) |
| D-09 | Per-PR scope if Local_Fixture_Mode exceeds 20 minutes (R-03) | Per PR: `checks`, `slice`, `paths` without the Matrix_Test; nightly: everything |
| D-10 | ARM64 CI runner availability (A-04) | Required; no x86 emulation |

## Cross-spec gaps

| ID | With | Gap | Proposal |
|---|---|---|---|
| X-01 | `geospatial-persistence`, `infrastructure-security` | No delete route except memberships, so cleanup strands every project, area, scenario, version, run, comparison and report (A-06). | R-GEO-2; until then the stranded list is the honest result. |
| X-02 | `infrastructure-security`, this spec | IR-018 rejects the dev token path for the Managed_User, so 7.15 to 7.17 token checks cannot run in Cloud_Mode. | Amend those criteria to Local_Fixture_Mode for token claims (D-03). |
| X-03 | `infrastructure-security` | The `NO_E2E_SECRET_READ` policy check forbids reading the E2E secret, but the `e2e-cloud` role must. | Name the `e2e-cloud` role as the only allowed reader (R-INF-4). |
| X-04 | `ai-evaluation-agent` | The Recorded_Model's strict request hash includes run, comparison and report IDs, which are new on every E2E_Run, so a recording made once can never match. | R-EV-1 ID normalization. |
| X-05 | `geospatial-persistence`, `synthetic-demand`, this spec | 3.1 names "the fixture's `demandRevisionId`", but the fixture holds a zone set and no demand revision, and demand is built per project (D-14). | Add the demand step (D-08) and amend 3.1 to "the demand revision built in the slice". |
| X-06 | `geospatial-persistence`, this spec | 2.2 compares with a `networkRevisionId` "recorded in `fixtures/zona-rio/`", which holds only the reference build ID `net-fixture-zona-rio-v1`. A new sub-portion preparation gets a new ID unless preparation is content-addressed. | Amend 2.2 to compare the displayed ID with the API's `StudyArea.networkRevisionId` and the manifest `source` with the fixture attribution, or have `geo-agent` record the expected ID. |
| X-07 | `data-contracts` | 4.4 uses an absolute tolerance of 1e-9; RF-06 uses 1e-9 × max(1, \|baseline\|). | Keep 4.4; both sides compute the same subtraction, so the difference is 0. |
| X-08 | `2d-editor` | Editor G-09: four E2E criteria with no owner under `tests/e2e/**`. | R-ED-1. |
| X-09 | `web-shell-auth` | A Session_Hook session refreshes through `/oauth2/token` with the E2E_Client, which has no OAuth flows, so in-browser refresh may fail. | E2E-13 avoids it; `web-shell-auth` should state the expected behavior. |
| X-10 | this spec | 1.3 lists six services and A-01 names Mosquitto; the design adds Lambda, API Gateway and SSM substitutes and uses `aedes`. | Amend 1.3 and A-01 after D-01. |
| X-11 | `ai-evaluation-agent` | The report list route (EA-13) is pending; 4.8 opens User_A's report as User_C and needs either that route or the `requestId` passed in the URL. | The slice passes the `requestId` until EA-13 lands. |

## Risks

| ID | Risk | Mitigation |
|---|---|---|
| R-01 | One late spec blocks G6 (requirements R-01). | One `test.step` per spec boundary; dependents record `DEPENDENCY_FAILED`. |
| R-02 | Contract_Fakes drift from AWS (requirements R-02). | Emulators for storage, real ASL, real authorizer code, contract validation in every fake, and G6 only from Cloud_Mode. |
| R-03 | Local run time over 20 minutes per PR. | D-09 split; the Evidence_Report records the measured duration so the split is decided on numbers. |
| R-04 | Trace gate fails because other specs lack Req_Tags (A-07). | One request per spec; advisory mode only with human sign-off. |
| R-05 | Cost and stranded data in `dev` (requirements R-05, R-07). | Prefixed names, 24-hour sweep, immediate cancel of matrix runs, X-01 until delete routes exist. |
| R-06 | Recorded_Model makes local evaluation pass only for recorded inputs. | R-EV-1; a Slice_Config change re-records through `evaluation-agent`. |
| R-07 | Local substitutes are a large amount of test code. | Each fake supports only the actions listed in `substitutes.json` and fails closed on anything else; self-tests run on every PR. |
| R-08 | Replay fps under the Injected_Clock: `install()` fakes `requestAnimationFrame` and `performance`, so measured frame times come from the faked clock even though it flows at real rate. | The fps record states "measured under Playwright clock install"; the authoritative fps evidence stays the `3d-playback` benchmark in `PERFORMANCE.md`. |
| R-09 | 7.17 in Cloud_Mode waits up to one Access_Token_Lifetime (3,600 s). | It runs in the `paths` project with its own timeout and after the slice, so it does not delay the slice result. |
| R-10 | The Playwright `onEnd` status override for quarantined tests may differ across versions. | Verified in the first PR with the pinned version; fallback is a wrapper script that reads `evidence.json`. |
