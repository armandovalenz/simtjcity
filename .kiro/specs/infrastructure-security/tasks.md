# Implementation Plan: infrastructure-security

> **Owner:** `infra-agent` — this spec's owned paths are in `.kiro/steering/structure.md`.
> Run these tasks as `infra-agent` (agent picker), or let `simtj-orchestrator` dispatch them.
> An agent whose owned paths differ must delegate to the owner, not edit across the
> boundary. Cross-owner needs go through the "Requests to other owners" flow, and any
> `packages/contracts` change merges first as its own PR. (See `agent-coordination.md`.)

## Overview

`infrastructure-security` is built in TypeScript (AWS CDK v2, Node 24 ESM, Vitest, fast-check) in `infrastructure/cdk`, with Bash and Node `.mjs` operator scripts in `scripts/` and GitHub Actions workflows in `.github/`, as fixed by `design.md`. Tasks run in dependency order, and each task leaves the package in a state where its "Verify" commands exit 0:

1. Land the decision-register rows (ADR-009, ADR-010, ADR-011) and the steering/structure change requests as separate PRs, before any code that depends on them.
2. Complete the package skeleton from `repo-scaffold`: scripts, Vitest config and the committed `cdk.json` context.
3. Build the pure core: naming, limits, `loadConfig`, IAM glob matching, S3 patterns, the permission table and its linter, then the pure planners (auth URLs, CSP, SPA rewrite, DNS plan, ASL bypass check, Runtime_Config, register parser). Every Correctness Property lands next to the function it targets.
4. Build the base constructs and aspects (`SimtjStack`, `ComponentFunction`, `FargateJob`, `JobStateMachine`, custom resources, tags, log groups, cdk-nag).
5. Add the stacks in deploy order, each wired into `bin/app.ts` in the same task so nothing is orphaned: Network, Storage, Metadata (with `ProjectItemsIndex`), Cost/Limits, Auth, Agents, Simulation, Realtime, Api (with project deletion and the AI workers), WebCert/Web, Observability, CiAccess.
6. Add the cross-stack tests (per-role policy snapshots, whole-app and source scans), then cfn-guard, cdk-nag and gitleaks.
7. Add the CI and deploy workflows, the operator scripts, the Request_Register, the README and the SES_Runbook.
8. Run gate G1 and record the evidence.

**Stack task checklist.** Every task that adds a stack applies these steps, and the task text does not repeat them:

- The stack is a `SimtjStack` subclass in `lib/stacks/<name>-stack.ts`, named `<Env_Prefix><Name>`, constructed in `bin/app.ts` with typed construct props only (no `exportName`, no `fromLookup`, no `tryGetContext` outside `loadConfig`).
- Every IAM statement comes from `PERMISSIONS` through `toPolicyStatements`; no stack calls `grant*` helpers that add unreviewed actions.
- Physical names pass `checkPhysicalName`; stateful resources follow `cfg.removal` (8.7); every function is a `ComponentFunction`.
- The colocated `lib/stacks/<name>-stack.test.ts` synthesizes the stack for `dev` and `demo` from a fixture config built with `loadConfig`, and asserts resource counts and the key properties named in the task.
- Verify: `pnpm --filter infrastructure test`, `pnpm --filter infrastructure typecheck`, `pnpm --filter infrastructure lint`, and `pnpm --filter infrastructure synth -c env=dev` and `-c env=demo` with `AWS_PROFILE`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_SESSION_TOKEN` and `CDK_DEFAULT_ACCOUNT` unset and `-c region=<region>` given, exit 0.

**Property tests.** All 22 Correctness Properties are required, never optional (`testing.md`). Each has exactly one fast-check test under Vitest in its own file `infrastructure/cdk/test/properties/pNN-<slug>.test.ts`, inside `describe('Feature: infrastructure-security')`, titled `Property N: <title> (Validates: Requirements X.Y)`, with the tag comment `// Feature: infrastructure-security, Property N: <title>`. The budget of 100 runs and the deterministic CI seed come only from repo-scaffold's `vitest.setup.ts` (`PBT_NUM_RUNS`, `PBT_CI_SEED`). No test passes `numRuns` or `seed`, which the WS-PBT check enforces. Each property compares the function under test with an independent reference predicate written in the test file, never with the implementation itself.

**Path ownership.** `infra-agent` edits only `infrastructure/cdk/**`, `.github/**`, `scripts/**`, and the documents this plan names: the decision-register rows in `docs/ARCHITECTURE_V2.md` (task 1.1) and `docs/runbooks/ses-email.md` (task 27.2). `infrastructure/cdk/**` is a shared path under the serialized-merge rule: one open PR at a time. Follow the `agent-coordination` steering for branch names (`feat/infrastructure-security-<task>`). Tasks 1.1 and 1.2 are separate PRs that merge before the code that depends on them: ADR-009 before task 12, ADR-010 and ADR-011 before task 18.

No task deploys. No task calls AWS with credentials. The only infrastructure commands are `pnpm --filter infrastructure synth`, `pnpm --filter infrastructure diff` (never run by an agent, since it needs credentials) and the test commands (15.8). Every test command is single-shot (`vitest run`, `pnpm test`); no task starts a watch process or a dev server. Operator scripts are tested only against a fake `aws` binary.

## Tasks

- [x] 1. Decision records and change requests (separate PRs, before dependent code)
  - [x] 1.1 Add ADR-009, ADR-010 and ADR-011 to the decision register in `docs/ARCHITECTURE_V2.md` (own PR)
    - ADR-009: Amazon SES for Cognito sign-in email from `noreply@forkork.com` through an SES domain identity with Easy DKIM, sandbox for early testing, email address identity as fallback; reason and risk as in requirements A-16 (sandbox limits, per-tester verification, reputation shared with the Kork_App, DMARC alignment).
    - ADR-010: MapTiler as the licensed tile provider (already reserved by `docs/BeforeDeployment.md`).
    - ADR-011: web hosting on S3 + CloudFront with Origin Access Control, ACM in `us-east-1`, Route 53 alias records in the shared `forkork.com` zone; risk: shared zone with the Kork_App, cross-region certificate (design IS-10, requirements A-11).
    - Continue the existing `| ADR-0NN | decision | reason | risk |` row format. Touch no other part of the document. This PR contains no code; it merges before task 12 (ADR-009) and task 18 (ADR-010, ADR-011).
    - _Requirements: 14.22, 14.25, 21.1, 21.5; design IS-10; tech.md "Changing a locked decision"_

  - [x] 1.2 Open the shared steering and structure change PR (serialized-merge, coordination only)
    - `.kiro/steering/tech.md`: add Amazon SES and the Cognito Essentials plan to the locked stack after ADR-009 merges, and add `uv run ruff format --check .` and `pnpm format:check` to the command list (requirements A-13).
    - `.kiro/steering/structure.md`: assign `docs/runbooks/**` to `infra-agent` (requirements A-16).
    - `.kiro/steering/**` is a shared path. Confirm no other open PR touches it before opening this one. Do not start task 27.2 until the `docs/runbooks/` owner row has merged.
    - _Requirements: 6.3, 14.28; design G-13_

- [x] 2. Package skeleton and committed context
  - [x] 2.1 Complete `infrastructure/cdk/package.json`, `vitest.config.ts` and `tsconfig.json`
    - Scripts limited to exactly `build`, `test` (`vitest run`), `synth` (`cdk synth`) and `diff` (`cdk diff`), plus the `typecheck` and `lint` scripts the root recursion needs. No `deploy` or `destroy` script.
    - Dependencies: `aws-cdk-lib`, `constructs`, `cdk-nag` and the `aws-cdk` CLI from the pnpm catalog (`catalog:`), `@simtj/contracts` as `workspace:*`, `fast-check` as a dev dependency. If `cdk-nag` or `yaml` is not yet in the catalog, add it to the `catalog` block of `pnpm-workspace.yaml` with one exact version (root manifest owned by `infra-agent` through `repo-scaffold`), run `pnpm install`, and commit `pnpm-lock.yaml`.
    - `vitest.config.ts` widens `include` to `['lib/**/*.test.ts', 'test/**/*.test.ts']` and keeps the shared `vitest.setup.ts`.
    - Check that the pinned `aws-cdk-lib` exposes `Runtime.NODEJS_24_X`, `Runtime.PYTHON_3_12`, `UserPool.featurePlan`, `signInPolicy.allowedFirstAuthFactors`, `ManagedLoginVersion.NEWER_MANAGED_LOGIN` and `CfnRuntime` with `RequestHeaderConfiguration`; record the version and results in the PR (requirements R-01, R-02).
    - Verify: `pnpm install --frozen-lockfile`, `pnpm --filter infrastructure typecheck`, `pnpm --filter infrastructure test`.
    - _Requirements: 1.7, 15.1, 15.8_

  - [x] 2.2 Write the committed `infrastructure/cdk/cdk.json` context
    - `app` runs `bin/app.ts` through the repo-scaffold TypeScript runner. `context.environments.dev` and `context.environments.demo` hold only non-secret values: `webDomainName` (`dev.simtjcity.forkork.com`, `simtjcity.forkork.com`), `webHostedZoneName` `forkork.com`, `webOrigins` (exactly `https://<webDomainName>`, plus `http://localhost:5173` in `dev`), `sesSenderDomain` `forkork.com`, `sesSenderLocalPart` `noreply`, `sesExistingIdentity` per Environment satisfying 14.52 (chosen from the SES_Runbook section 1 pre-check, recorded in the PR), `monthlyBudgetUsd`, `alertEmails`, `bedrockModelArns`, `tileStyleUrl`, `tileAttribution`, `iotLoggingOwner`, `githubRepo`.
    - `alertEmails`, `monthlyBudgetUsd`, `githubRepo` and the `bedrockModelArns` list (inference profile ARN of the latest Claude Sonnet plus every routed foundation-model ARN, A-37) are supplied by the human operator. Ask for them; do not invent values and do not call AWS to look them up.
    - No `tileApiKey`, no `sesHostedZoneId` or `webHostedZoneId` unless the human confirms they are agreed, no key whose name contains `admin`, no secret.
    - _Requirements: 6.5, 14.52, 14.56, 21.18, 21.20; design "CDK context keys", A-32_

- [x] 3. Naming, limits and configuration (pure)
  - [x] 3.1 Implement `lib/naming.ts` and `lib/table-schema.ts`
    - `envPrefix(env)`, `lowerPrefix(env)`, `stackName(env, name)` and `checkPhysicalName(kind, name, env)` with the kinds `stack`, `mixedCase`, `lowercase` and `agentCoreRuntime` (underscore prefix `simtj_<env>_`, `[a-zA-Z][a-zA-Z0-9_]{0,47}`, no hyphen).
    - `table-schema.ts`: table logical names, `GSI1`/`GSI1PK`/`GSI1SK`, `MemberIndex`/`MemberPK`/`MemberSK`, `PROJECT_ITEMS_INDEX_NAME = 'ProjectItemsIndex'`, `PROJECT_ITEMS_PK_ATTRIBUTE = 'ProjectItemsPK'`, `PROJECT_ITEMS_PROJECTION` (`KEYS_ONLY` on projects, `INCLUDE` [`status`] on simulations, 9.12), `PROJECT_LEADING_KEYS_CONDITION` (`ForAllValues:StringLike` `dynamodb:LeadingKeys` `PROJECT#*`, 3.15), and the TTL attribute `expiresAt`.
    - _Requirements: 8.5, 9.1–9.4, 9.8, 9.11, 9.12, 13.1_

  - [x] 3.2 Write property test for physical names
    - **Property 22: Physical names follow the prefix rule and its single exception**
    - **Validates: Requirements 8.5, 13.1**
    - Generate names with both Environment prefixes, underscore and hyphen variants, lengths around 48, and every `NameKind`.

  - [x] 3.3 Implement `lib/limits.ts`
    - `LIMIT_DEFINITIONS` with every row of design "Limits_Parameters" (default, min, max, integer, `multipleOf`, `requestId`, readers), ranges taken from `@simtj/contracts` constants (`MAX_RUN_DURATION_SECONDS`, `MAX_INDEX_EDGES`, `MAX_TRIP_COUNT`, `MAX_SIM_TIME_SECONDS`), including `maxProjectDeletionSeconds` (900, 60..900) and the `runTaskTimeoutSeconds` mirror.
    - `resolveLimits(overrides)` returns every name exactly once and throws `ConfigError` `SIMTJ_CONFIG_INVALID: limits.<name>` for unknown names and out-of-range values.
    - _Requirements: 5.5; design IS-15, G-14_

  - [x] 3.4 Implement `lib/config.ts` (`loadConfig`, `ConfigError`, `InfraConfig`, `CONTEXT_KEYS`)
    - Resolution per key: top-level `-c` value, then `environments[env][key]`, then the default; lists given with `-c` parse as JSON strings. Rules run in the order of the design table, and the first failure throws.
    - Implement every row of design "CDK context keys": `env`, region and account resolution, `devAccount`/`demoAccount`, web domain and zone keys (`webHostedZoneId` defaults to `sesHostedZoneId`, else `UNSET`), `validateWebOrigins`, P1 domain keys, auth prefix and paths, `refreshTokenValidityHours`, `resolveSes` returning one `SesMode` and the Sender_Address, SES alarm threshold, `emailSandbox`, budget and `alertEmails` (contracts `Email` pattern), `bedrockModelArns` and `inferenceProfileId`, image digests (`sha256:<64 hex>` or `UNSET`), compute keys including `projectDeleteTimeoutSeconds` (60..900) and the Fargate CPU/memory pairs, `limits` through `resolveLimits` plus `maxProjectDeletionSeconds` ≤ `projectDeleteTimeoutSeconds`, `tracing`, `devLogLevel` (ignored in `demo`), tile keys, `terrainSourceUrl` (absolute `https` URL via `new URL`), `githubRepo`, `iotLoggingOwner`.
    - Derive `envPrefix`, `lowerPrefix`, `auth.e2eClient` (`env === 'dev'`), `observability.retentionDays` (30/90), `observability.logLevel` (`INFO` in `demo`), `removal` (`RETAIN` + deletion protection in `demo`). Return a deeply frozen object.
    - `ConfigError.message` is exactly `SIMTJ_CONFIG_<KIND>: <key>` and never contains the rejected value.
    - _Requirements: 2.9, 5.3, 5.5, 5.7, 5.8, 8.1–8.3, 8.8, 13.3, 13.8, 14.4, 14.9, 14.10, 14.12, 14.18–14.20, 14.25, 14.46, 14.49, 14.52–14.54, 18.6, 21.6, 21.7, 21.19, 21.20, 21.25, 21.26, 22.7, 22.8_

  - [x] 3.5 Write property test for environment, region and account resolution
    - **Property 1: Environment, region and account resolution**
    - **Validates: Requirements 8.1, 8.2, 8.3, 8.8**

  - [x] 3.6 Write property test for missing required keys
    - **Property 2: Missing required keys are named**
    - **Validates: Requirements 5.3, 14.19**
    - Also assert the thrown message contains none of the context values.

  - [x] 3.7 Write property test for web origins
    - **Property 3: Web origins are exactly the allowed list**
    - **Validates: Requirements 2.9, 14.10, 21.20**

  - [x] 3.8 Write property test for domain names and hosted zone IDs
    - **Property 4: Domain names and hosted zone IDs**
    - **Validates: Requirements 21.6, 21.7, 21.19, 21.25, 14.54**

  - [x] 3.9 Write property test for SES mode resolution
    - **Property 5: SES configuration resolves to exactly one mode**
    - **Validates: Requirements 14.18, 14.20, 14.25, 14.46, 14.49, 14.52, 14.53**

  - [x] 3.10 Write property test for numeric bounds and Limits_Parameters
    - **Property 6: Numeric bounds and Limits_Parameters**
    - **Validates: Requirements 5.5, 5.8, 14.12, 22.7, 22.8**

  - [x] 3.11 Write property test for the Bedrock model list
    - **Property 7: Bedrock model list**
    - **Validates: Requirements 13.3, 13.8**

  - [x] 3.12 Write the configuration example tests and `test/committed-config.test.ts`
    - Happy path: the committed `cdk.json` loads for `dev` and `demo` with `-c region=us-west-2`-style input supplied by the test (no literal region in `lib/`), and with no hosted zone IDs and no `tileApiKey` (they resolve to `UNSET`).
    - One example per error message in the design table, asserting the exact `SIMTJ_CONFIG_*` string, plus `terrainSourceUrl` examples (`http:`, relative, `javascript:`, credentials, `HTTPS:` accepted).
    - `committed-config.test.ts`: `cdk.json` and `lib/**` contain no `tileApiKey` value and `cdk.json` has no context key whose name contains `admin` (case-insensitive).
    - _Requirements: 1.3, 5.3, 8.1, 8.2, 14.56, 21.18, 21.19, 21.26_

- [x] 4. IAM core: matching, S3 patterns, permission table and linter (pure)
  - [x] 4.1 Implement `lib/iam-match.ts`
    - `iamGlobMatch(pattern, value)` with IAM `*` and `?` semantics only; every other character is literal.
    - _Requirements: 3.4, 12.3_

  - [x] 4.2 Implement `lib/s3-prefixes.ts`
    - `toIamPattern(template)` replaces each `{placeholder}` with `*`. `S3_PATTERNS` as in the design, each value except `project` asserted (in `s3-prefixes.test.ts`) equal to the common prefix of its Key_Builder templates, and `project` equal to the common prefix of all templates. Zone sets are `projects/*/areas/*/zone-sets/*`; no `zones/` pattern exists. The Self_Cleanup patterns `comparisonResult`, `planningResult` and `evaluationReport` are each asserted equal to `toIamPattern` of their single template (3.16).
    - Import the template table from `@simtj/contracts` if it is exported; otherwise (Cross-spec gap G-01) build sample keys with the public Key_Builder functions and check the same coverage, and add a Request_Register note for the export in task 26.1.
    - _Requirements: 2.11, 3.4, 3.16, 22.4; design "Zone set key prefix"_

  - [x] 4.3 Implement `lib/permissions.ts` (`PERMISSIONS`, `toPolicyStatements`) and `lib/iam-exceptions.ts`
    - Encode every row of design "Permission table" as `PermissionEntry` data with `requestingSpec`, `requestId` (`IR-NNN` or `PLATFORM`) and `reason`, including `membership` read-only Cognito actions, `project-delete-api` (Projects_Table actions, `lambda:InvokeFunction` on the worker, read-only `Query` on `simulations/index/ProjectItemsIndex`), `project-delete-worker` (`ListBucket` with `s3:prefix` `projects/*`, `DeleteObject` on `projects/*`, the DynamoDB cascade actions on both tables and their indexes, no `DeleteObjectVersion`, no `Scan`), the AI workers' per-runtime `InvokeAgentRuntime`, the runtimes' Bedrock/ECR/SSM-only grants, the SUMO task IoT publish on `topic/simtj/<env>/projects/*/runs/*`, and the state machine roles. Include the A-48 amendments: `approval` `GetItem` on projects (Source_Version `SCENARIO#*`/`VERSION#*`, `PROPOSAL#*`/`META`) and `GetObject` on `scenarioVersion` (3.14); `ConditionCheckItem` on projects with `PROJECT_LEADING_KEYS_CONDITION` for `demand-build`, `comparison`, `planning-api`, `planning-worker`, `evaluation-api`, `evaluation-worker` and `run-create` (3.15); Self_Cleanup `DeleteObject` for `comparison` on `comparisonResult`, `planning-worker` on `planningResult` and `evaluation-worker` on `evaluationReport` (3.16); `comparison` `Query` on projects/GSI1 (3.17). No entry stays `blocked: true` for IR-014.
    - `toPolicyStatements(entries, ctx)` renders env-scoped ARNs (`ArnContext`: partition, region, account token, env, resource names), skips `blocked` entries, and adds the `s3:prefix` condition for `s3Bucket` refs.
    - `iam-exceptions.ts` lists the only unscoped actions with reasons: `iot:DescribeEndpoint`, `ecr:GetAuthorizationToken`, the Step Functions vended-log delivery actions, and `xray:PutTraceSegments`/`PutTelemetryRecords` when `tracing` is on.
    - _Requirements: 2.11, 3.1, 3.3–3.9, 3.13–3.17, 5.6, 7.2, 12.3, 13.4–13.6, 14.33, 19.5, 22.3–22.5_

  - [x] 4.4 Implement `lintPermissions` and run it from `loadConfig`
    - One check per rule of design "Lint rules": `NO_SERVICE_WILDCARD`, `NO_STAR_RESOURCE`, `NO_SCAN`, `NO_SES_SEND`, `NO_SSM_WRITE`, `AGENT_NO_DATA`, `AGENTCORE_INVOKERS` (worker-to-own-runtime pairing), `COGNITO_ADMIN_SCOPE`, `PROJECT_DELETE_EXCLUSIVE` (with the per-role allowed narrow delete set: `orphan-sweeper` three kinds, `comparison` `comparisonResult`, `planning-worker` `planningResult`, `evaluation-worker` `evaluationReport`), `PROJECT_DELETE_INVOKER`, `PRETOKEN_LOGS_ONLY`, `NO_E2E_SECRET_READ`, `SINGLE_OWNER`, `PROJECT_CONDITION_CHECK`, `REGISTERED`.
    - `REGISTERED` takes an optional set of known register IDs and checks only the `IR-NNN` format when the set is absent; task 26.1 passes the parsed Request_Register IDs.
    - `loadConfig` calls `lintPermissions(PERMISSIONS, cfg)` and throws `SIMTJ_CONFIG_INVALID: permissions` on any violation.
    - _Requirements: 3.1–3.3, 3.8, 3.9, 3.13, 3.15, 3.16, 5.14, 9.9, 13.1, 13.5, 14.24, 14.33, 14.42, 19.5, 20.8, 22.3–22.6_

  - [x] 4.5 Write property test for the permission linter
    - **Property 11: The permission linter matches the IAM rules**
    - **Validates: Requirements 3.1, 3.2, 3.3, 3.8, 3.9, 3.13, 3.15, 3.16, 5.14, 9.9, 13.1, 13.5, 14.24, 14.33, 14.42, 20.8, 22.3, 22.4, 22.5, 22.6**
    - Generators include `s3:DeleteObjectVersion`, `dynamodb:BatchWriteItem`, `dynamodb:ConditionCheckItem` with and without the `LeadingKeys` condition, `*` resources, `projects/*`, the Self_Cleanup patterns and their widened prefixes, every index, conditions and `blocked` flags.

  - [x] 4.6 Write property test for Key_Builder coverage
    - **Property 12: Key_Builder keys are covered by exactly the owning roles**
    - **Validates: Requirements 2.11, 3.4, 3.14, 3.16, 22.6**
    - Include `DeleteObject` owners: the Project_Delete_Worker on every key, `orphan-sweeper` on its three kinds, and each Self_Cleanup writer on its one key kind only.
    - Use the arbitraries from `@simtj/contracts/testing` for builder arguments.

  - [x] 4.7 Write property test for Environment isolation of ARNs
    - **Property 13: No statement crosses Environments**
    - **Validates: Requirements 8.6**

  - [x] 4.8 Write property test for the SUMO publish grant
    - **Property 21: The SUMO publish grant covers exactly the run topics of its Environment**
    - **Validates: Requirements 12.3, 8.6**
    - Generate `projectId` and `runId` from the `@simtj/contracts` ID patterns.

  - [x] 4.9 Write the permission table example tests
    - The real `PERMISSIONS` lints clean for `dev` and `demo`. Each design negative example fails with its rule: `s3:*`, `dynamodb:Scan`, `s3:DeleteObjectVersion` on `project-delete-worker`, `s3:DeleteObject` on `projects/*` for `orphan-sweeper`, `s3:GetObject` on a runtime role, `InvokeAgentRuntime` from `planning-worker` on the evaluation runtime, a Cognito write action on `membership`, `s3:DeleteObject` on `ai` (not `planningResult`) for `planning-worker`, `s3:DeleteObject` on `comparison` for `evaluation-worker`, `ConditionCheckItem` without `LeadingKeys` on `run-create`. The real table holds the 3.14 `approval` reads, the 3.15 `ConditionCheckItem` statements on exactly the seven roles and the 3.17 `comparison` `Query` on projects/GSI1.
    - `loadConfig` with a mutated table throws `SIMTJ_CONFIG_INVALID: permissions`.
    - _Requirements: 3.2, 3.9, 3.13–3.17, 9.9, 13.1, 22.6_

- [x] 5. Pure planners
  - [x] 5.1 Implement `lib/auth-urls.ts` (`deriveAuthUrls`)
    - _Requirements: 14.9_

  - [x] 5.2 Write property test for callback and logout URLs
    - **Property 8: Callback and logout URLs come only from origins and paths**
    - **Validates: Requirements 14.9**

  - [x] 5.3 Implement `lib/csp.ts` (`buildCsp`)
    - Directives in the fixed order of 21.14; `connect-src` adds the API, Cognito, IoT WSS origins and `https://api.maptiler.com`, de-duplicated; `terrainOrigin`, when given, goes into `connect-src` and `img-src` only; `extraStyleSrc` widens only `style-src`.
    - _Requirements: 21.14, 21.16; design A-39_

  - [x] 5.4 Write property test for the Content-Security-Policy
    - **Property 9: Content-Security-Policy shape**
    - **Validates: Requirements 21.14, 21.16**

  - [x] 5.5 Implement `lib/web/spa-rewrite.js`
    - `cloudfront-js-2.0` viewer-request handler: rewrite to `/index.html` exactly for Navigation_Paths (last segment has no extension, not under `/assets/`, not `/config.json`), otherwise return the request unchanged. Expose `isNavigationPath` to tests through a `module.exports` shim that CloudFront ignores.
    - _Requirements: 21.11, 21.12_

  - [x] 5.6 Write property test for the SPA rewrite
    - **Property 10: Only Navigation_Paths are rewritten to `/index.html`**
    - **Validates: Requirements 21.11, 21.12**
    - Execute the function source through `node:vm`, as CloudFront would load it.

  - [x] 5.7 Implement `lib/dns-plan.ts` (`planDnsRecords`)
    - Three DKIM `CNAME`s only for `DOMAIN_CREATE` with a set `sesHostedZoneId`; exactly one `A` and one `AAAA` for `webDomainName`; P1 `A`/`AAAA` for `apiDomainName` and `A` for `authDomainName` only when set; the ACM validation marker; never TXT, MX, SPF or `_dmarc`.
    - _Requirements: 14.45, 14.47–14.49, 21.8, 21.9, 21.25_

  - [x] 5.8 Write property test for the DNS plan
    - **Property 14: DNS records are exactly the planned set**
    - **Validates: Requirements 14.45, 14.47, 14.48, 14.49, 21.8, 21.9, 21.25**

  - [x] 5.9 Implement `lib/asl-check.ts` (`findValidationBypass`) and the ASL-to-`AslState` reader
    - The reader turns a state machine definition into `AslState[]`, taking `writes` from each state's `Comment` of the form `simtj:writes=<status list>` and following `Next`, `Catch`, `Choices` and `Default`.
    - _Requirements: 11.4_

  - [x] 5.10 Write property test for the manifest validation bypass check
    - **Property 15: The manifest validation step cannot be bypassed**
    - **Validates: Requirements 11.4**
    - The reference predicate enumerates simple paths by brute force on graphs of at most 8 states.

  - [x] 5.11 Implement `lib/runtime-config.ts` (`buildRuntimeConfig`)
    - Exactly the IS-8 key set, `terrainSourceUrl` only when set, `cognitoRegion` = resolved region, `apiBaseUrl` = `https://<apiDomainName>` when set, `cognitoDomain` = `https://<prefix>.auth.<region>.amazoncognito.com` or `https://<authDomainName>`; no `apiUrl` key.
    - _Requirements: 21.16, 21.23, 21.24_

  - [x] 5.12 Write property test for the Runtime_Config
    - **Property 20: Runtime_Config has exactly the declared fields**
    - **Validates: Requirements 21.16, 21.23, 21.26**
    - Includes the `terrainSourceUrl` acceptance half against `loadConfig`.

  - [x] 5.13 Implement `lib/register.ts` (`parseRegister`, `renderRegister`, `checkRegisterLinks`, `RegisterFormatError`)
    - Columns `requestId`, `requestingSpec`, `resources`, `permissions`, `status`, `pr`; IDs `IR-NNN` unique and gap-free; status in the five-value set; `pr` `—` or `#<n>`; cells with `|` or newlines rejected by `renderRegister`; `PLATFORM` always linked.
    - _Requirements: 19.1, 19.5_

  - [x] 5.14 Write property test for the register round trip
    - **Property 16: Request_Register round trip**
    - **Validates: Requirements 19.1**

  - [x] 5.15 Write property test for register links
    - **Property 19: Every permission links to a register row**
    - **Validates: Requirements 19.5**

- [x] 6. Checkpoint: pure core complete
  - Run `pnpm --filter infrastructure test`, `pnpm --filter infrastructure typecheck` and `pnpm --filter infrastructure lint`. Ensure all exit 0 and Properties 1–16 and 19–22 pass, and ask the user if questions arise.

- [x] 7. Base constructs and aspects
  - [x] 7.1 Implement `lib/constructs/simtj-stack.ts` and `lib/external-references.ts`
    - `SimtjStack` sets `env` (resolved region, account possibly unresolved), the `us-east-1` region only when passed by `bin/app.ts`, `ownerSpec` metadata, and overrides `availabilityZones` to two `Fn::Select` over `Fn::GetAZs` so no AZ lookup happens.
    - `external-references.ts` lists the resources referenced but not created by the app (Route 53 zones by ID, an existing SES identity, CDK bootstrap roles, AWS-managed resources), each with a reason.
    - _Requirements: 1.1, 1.4, 1.6, 8.2, 8.3_

  - [x] 7.2 Implement the aspects (`lib/aspects/tags.ts`, `log-groups.ts`, `nag.ts`) and `lib/nag-suppressions.ts`
    - `TagAspect`: `simtj:env`, `simtj:stack`, `simtj:owner-spec` (nearest `ownerSpec`, else `infrastructure-security`) on every taggable resource.
    - `LogGroupAspect`: for every `AWS::Lambda::Function` without `LoggingConfig.LogGroup` (providers, `BucketDeployment`, auto-delete), create `/aws/lambda/<ref>` with Environment retention, set `LoggingConfig` and `LogFormat: JSON`, and add the dependency.
    - `AwsSolutionsChecks` with suppressions only from `nag-suppressions.ts`, each with rule ID and written reason (including `AwsSolutions-CFR1`, `CFR2`, `CFR3` per A-11).
    - _Requirements: 3.11, 4.6, 5.4, 5.12, 19.3_

  - [x] 7.3 Implement `lib/constructs/component-function.ts` (`ComponentFunction`)
    - `arm64`; `nodejs24.x` or `python3.12` (Python only for the four AI component IDs); code from the owning package's build output directory, falling back to the repo-scaffold placeholder when missing; own role with statements from `PERMISSIONS` plus own-log-group writes; own log group with Environment retention; JSON log format; application log level `INFO` in `demo`, `devLogLevel` in `dev`; active tracing when `tracing` is on.
    - `assertNoSecretEnv` rejects environment values that look like secrets; environment carries names, ARNs and parameter paths only.
    - `asyncInvoke` creates `EventInvokeConfig` with `maxRetryAttempts` and an SQS on-failure queue (SSE, TLS-only, 14-day retention).
    - Throws at synth when a function with a route integration has a timeout above 29 s.
    - _Requirements: 3.1, 4.6, 4.8, 5.10, 5.12, 5.15, 10.4–10.6, 18.6, 19.4_

  - [x] 7.4 Implement `lib/constructs/fargate-job.ts` (`FargateJob`)
    - Task definition with `runtimePlatform` LINUX/ARM64, image `<repo>@<digest>` (or `@UNSET`), CPU and memory from config, own task role and own execution role (ECR pull on its repository, logs on its log group only), log group with retention.
    - _Requirements: 3.1, 3.5, 5.8, 11.6, 11.7_

  - [x] 7.5 Implement `lib/constructs/job-state-machine.ts` (`JobStateMachine`)
    - Standard type; definition built from `CustomState` JSON so CDK adds no automatic grants; hand-written role from `PERMISSIONS`; `ecs:runTask.sync` task with container environment overrides and tags; `Catch States.ALL` on every task and Lambda step to the failure function with `ResultPath: $.error`; `simtj:writes=` comments; task and machine `TimeoutSeconds`; logging `ERROR` with `includeExecutionData: false` to `/aws/vendedlogs/states/<name>`; tracing when enabled.
    - _Requirements: 4.2–4.5, 4.8, 11.1–11.3, 11.10, 18.7_

  - [x] 7.6 Implement the custom-resource constructs (`ses-identity-policy.ts`, `ses-verification-waiter.ts`, `iot-endpoint.ts`)
    - `SesIdentityPolicy`: `AwsCustomResource` calling SESv2 `CreateEmailIdentityPolicy` / `UpdateEmailIdentityPolicy` / `DeleteEmailIdentityPolicy` for policy `simtj-<env>-cognito-send` only, policy document limited to `cognito-idp.amazonaws.com`, `ses:SendEmail`/`ses:SendRawEmail` on the identity, conditions `aws:SourceAccount`, `aws:SourceArn` (user pool) and `ses:FromAddress`; provider role limited to those three actions on the identity ARN.
    - `SesVerificationWaiter` (IS-3): Provider framework, `totalTimeout` 60 minutes, polls `GetEmailIdentity` until verification and DKIM are `SUCCESS`.
    - `IotEndpoint`: `iot:DescribeEndpoint` with `endpointType: iot:Data-ATS`, exposing the address.
    - _Requirements: 14.23, 14.50, 21.14; design IS-3, A-39_

  - [x] 7.7 Write the construct unit tests
    - `ComponentFunction`: one role per function, JSON logging, retention 30/90, timeout guard throws above 29 s with a route, `asyncInvoke` produces `EventInvokeConfig` and an on-failure destination, Python runtime rejected for non-AI IDs, a secret-looking environment value throws.
    - `LogGroupAspect` gives a `BucketDeployment` provider function a retained log group; `TagAspect` tags a sample resource with all three tags.
    - `JobStateMachine` definition passes `findValidationBypass` for a sample graph and every task state has `Catch States.ALL`.
    - _Requirements: 3.1, 4.6, 5.4, 5.10, 5.12, 10.6, 11.3_

- [x] 8. Network_Stack and the `bin/app.ts` entry
  - [x] 8.1 Implement `lib/stacks/network-stack.ts` and create `bin/app.ts`
    - VPC with two AZs from `SimtjStack.availabilityZones`, public subnets only, no NAT; `taskSecurityGroup` with no ingress and one egress TCP 443; S3 and DynamoDB gateway endpoints; flow logs for `REJECT` to a retained log group (IS-2).
    - `bin/app.ts`: `loadConfig(app.node, process.env)`, the three aspects applied to every stack, and `NetworkStack`. Later stack tasks append their stack here.
    - _Requirements: 1.1–1.5, 11.9; design IS-2_

  - [x] 8.2 Write `lib/stacks/network-stack.test.ts`
    - No ingress rule, egress 443 only, S3 gateway endpoint present, subnets use `Fn::GetAZs`, no NAT gateway, both Environments.
    - _Requirements: 1.4, 1.7, 11.9_

- [x] 9. Storage_Stack
  - [x] 9.1 Implement `lib/stacks/storage-stack.ts`
    - `simtj-<env>-artifacts-<account>`: Block Public Access all four, `BucketOwnerEnforced`, `S3_MANAGED`, `enforceSSL`, versioning, noncurrent expiry 30 d `dev` / 90 d `demo`, abort multipart after 7 d, CORS from `webOrigins` with `GET`/`PUT`/`HEAD` and max age 3,600, `DenyStalePresignedUrls` on `s3:signatureAge` > 900,000, `RETAIN` in `demo`. No grants in this stack.
    - _Requirements: 2.1–2.8, 2.10, 8.7_

  - [x] 9.2 Write `lib/stacks/storage-stack.test.ts`
    - Every 2.1–2.8 and 2.10 setting in both Environments, including the noncurrent expiry days and the stale-presign deny statement.
    - _Requirements: 1.7, 2.1–2.8, 2.10_

- [x] 10. Metadata_Stack with `ProjectItemsIndex`
  - [x] 10.1 Implement `lib/stacks/metadata-stack.ts`
    - `SimTJ-<Env>-Projects` with `PK`/`SK`, `GSI1` (`ALL`), `MemberIndex` (`INCLUDE` `addedAt`) and `ProjectItemsIndex` (`ProjectItemsPK`, no sort key, `KEYS_ONLY`); `SimTJ-<Env>-Simulations` with `PK`/`SK`, `GSI1` (`ALL`) and `ProjectItemsIndex` (`ProjectItemsPK`, no sort key, `INCLUDE` [`status`], SR-14). Both on-demand, PITR, SSE, TTL `expiresAt`, `RETAIN` and deletion protection in `demo`. Names from `table-schema.ts`. No third table.
    - _Requirements: 8.7, 9.1–9.8, 9.10–9.12; design IS-12_

  - [x] 10.2 Write `lib/stacks/metadata-stack.test.ts`
    - Exactly two tables; key schemas, index names, key attributes and projections (including `ProjectItemsIndex` with no sort key on both tables, `KEYS_ONLY` on the Projects_Table and `INCLUDE` with exactly `status` as non-key attribute on the Simulations_Table); billing, PITR, SSE, TTL; removal policy per Environment.
    - _Requirements: 1.7, 9.1–9.8, 9.10–9.12_

- [x] 11. Cost_Stack with Limits_Parameters and the Fallback_Flag
  - [x] 11.1 Implement `lib/stacks/cost-stack.ts`
    - Budget `SimTJ-<Env>-Monthly` (`COST`, `MONTHLY`, `monthlyBudgetUsd`, `TagKeyValue` `user:simtj:env$<env>`), notifications ACTUAL 50/80/100 % and FORECASTED 100 % to each `alertEmails` address.
    - One String `AWS::SSM::Parameter` per `LIMIT_DEFINITIONS` entry at `/simtj/<env>/limits/<name>`, decimal string value, including `maxProjectDeletionSeconds` and the `runTaskTimeoutSeconds` mirror.
    - Fallback_Flag `/simtj/demo/demo/fallbackMode` = `off` in `demo` only. Expose `limits` (`parameterArn(name)`, `pathArn()`) and `fallbackFlag`.
    - _Requirements: 5.1, 5.2, 5.5, 7.1; design IS-15, G-14_

  - [x] 11.2 Write `lib/stacks/cost-stack.test.ts`
    - Budget amount, filter and four notifications; every limit parameter name and default; Fallback_Flag only in `demo`.
    - _Requirements: 1.7, 5.1, 5.2, 5.5, 7.1_

- [x] 12. Auth_Stack (requires ADR-009 merged, task 1.1)
  - [x] 12.1 Implement the user pool, domain, branding, app clients, Role_Groups and E2E_Users_Secret in `lib/stacks/auth-stack.ts`
    - User pool `simtj-<env>-users` per design table: Essentials, no self sign-up, email alias and required attribute, `allowedFirstAuthFactors` `{ password: true, emailOtp: true }`, MFA `OFF`, password policy ≥ 12 with four classes, `EMAIL_ONLY` recovery, deletion protection + `RETAIN` in `demo`.
    - Cognito domain (`authDomainPrefix`, `NEWER_MANAGED_LOGIN`); `CfnManagedLoginBranding` for the Public_Client with Cognito-provided values and no per-language settings.
    - Public_Client `simtj-<env>-web`: no secret, exactly `ALLOW_USER_AUTH` + `ALLOW_REFRESH_TOKEN_AUTH`, code grant only, scopes `openid`/`email`/`profile`, IdP `COGNITO`, URLs from `deriveAuthUrls`, 60-min access/ID, refresh `refreshTokenValidityHours`, token revocation, prevent user existence errors. E2E_Client `simtj-dev-e2e` in `dev` only with exactly `ALLOW_USER_PASSWORD_AUTH` + `ALLOW_REFRESH_TOKEN_AUTH` and no OAuth.
    - Four `CfnUserPoolGroup`s from `ROLES`, precedence `4 − ROLE_RANK`. E2E_Users_Secret `/simtj/dev/auth/e2e-users` in `dev` only with generated placeholder content. No `AWS::Cognito::UserPoolUser`. Wire into `bin/app.ts`; expose `userPool`, `publicClient`, `acceptedClientIds`, `cognitoDomainUrl`.
    - _Requirements: 14.1–14.17, 14.36, 14.37, 14.42, 14.43, 16.6_

  - [x] 12.2 Implement the SES resources and the Cognito email configuration
    - By `SesMode`: `DOMAIN_CREATE` creates `ses.EmailIdentity` for the domain with Easy DKIM, no MAIL FROM, `RETAIN`, DKIM `CnameRecord`s from `planDnsRecords` in the zone from `fromHostedZoneAttributes` (only when `sesHostedZoneId` is set), DKIM name/value outputs, and the `SesVerificationWaiter`; `DOMAIN_EXISTING` creates no identity and no record and builds the identity ARN from account, region and domain; `EMAIL_FALLBACK` creates an email identity with no DKIM and no record.
    - Configuration set `simtj-<env>-auth-email` with the SNS (`BOUNCE`, `COMPLAINT`) and CloudWatch (`SEND`, `DELIVERY`, `BOUNCE`, `COMPLAINT`, `REJECT`) destinations; Email_Events_Topic `SimTJ-<Env>-EmailEvents` (SSE, TLS-only, SES publish conditioned on source account and configuration set ARN) subscribed to `alertEmails`.
    - User pool email `DEVELOPER` with the identity ARN, the Sender_Address and the configuration set; `SesIdentityPolicy` in every mode. No role gets `ses:Send*`.
    - _Requirements: 14.18, 14.21–14.25, 14.44, 14.45, 14.47–14.51; design IS-3_

  - [x] 12.3 Implement the Pre_Token_Trigger and the Auth_Stack outputs
    - `ComponentFunction` `pre-token` from `services/api/dist/pre-token`, `nodejs24.x`, `arm64`, 5 s timeout, no environment secret, own logs only; attached with `PRE_TOKEN_GENERATION_CONFIG` and `LambdaVersion.V2_0` (IS-7). Expose `preTokenTrigger` and `functions`.
    - Outputs: user pool ID, Cognito domain, Public_Client ID, Ses_Identity ARN, Sender_Address. Expose `configurationSetName` and `emailEventsTopic` for the Observability_Stack.
    - _Requirements: 14.26, 20.1, 20.7–20.9_

  - [x] 12.4 Write `lib/stacks/auth-stack.test.ts`
    - For `dev` and `demo`: sign-in policy exactly `EMAIL_OTP` + `PASSWORD`, MFA off, Public_Client flows exact, E2E_Client only in `dev` and the only password client, no password-flow client in `demo`, exactly four groups with precedence 0–3, no `UserPoolUser`, token validity, callback URLs from `webOrigins`, E2E secret only in `dev`, `RETAIN` and deletion protection in `demo`.
    - For each `SesMode`: identity resource present or absent, `RETAIN` on a created identity, exactly three DKIM `CNAME`s only in `DOMAIN_CREATE` with a zone ID, no TXT/MX/other record in any mode, no record in `EMAIL_FALLBACK`, identity policy name and conditions, email configuration fields, configuration-set destinations.
    - Pre_Token_Trigger: runtime, architecture, 5 s timeout, V2_0 wiring, no environment secret, role with only own-log actions (20.13).
    - _Requirements: 1.7, 14.2, 14.7, 14.13–14.17, 14.21–14.23, 14.43, 14.45, 14.47–14.49, 14.51, 20.13_

- [x] 13. Agents_Stack
  - [x] 13.1 Implement `lib/stacks/agents-stack.ts`
    - ECR `simtj-<env>-planning` and `simtj-<env>-evaluation`: immutable tags, scan on push, keep 10 images.
    - `CfnRuntime` `simtj_<env>_planning` and `simtj_<env>_evaluation`: container `<repo>@<digest>`, `NetworkMode: PUBLIC`, no authorizer configuration (IAM only), `RequestHeaderAllowlist` exactly `['X-Amzn-Bedrock-AgentCore-Runtime-Custom-Simtj-Access-Token']`, environment `BEDROCK_MODEL_ID` and `API_BASE_URL_PARAMETER` (`/simtj/<env>/<agent>/apiBaseUrl`, IS-16). No table or bucket name.
    - One execution role per runtime from `PERMISSIONS` (Bedrock on `bedrockModelArns`, ECR pull on own repo, `ssm:GetParameter` on own parameter by name-built ARN); a separate `iam.Policy` for own log group writes; a `PutRetentionPolicy` custom resource on the runtime log group. No S3 or DynamoDB action. Expose `runtimes`; no data-store props.
    - _Requirements: 3.8, 5.12, 5.13, 8.5, 13.1–13.8, 13.10; design IS-16_

  - [x] 13.2 Write `lib/stacks/agents-stack.test.ts`
    - Both Environments: runtime and repository names, header allowlist equal to the one-element list, no authorizer configuration, `BEDROCK_MODEL_ID` set, same model ARN list on both roles, no action starting `s3:` or `dynamodb:` on either role, no permission on the `approval` function, ECR lifecycle keeps 10.
    - _Requirements: 1.7, 13.1, 13.4, 13.6–13.8, 13.10_

- [x] 14. Simulation_Stack
  - [x] 14.1 Implement the ECR repository, cluster, Fargate jobs and simulation functions in `lib/stacks/simulation-stack.ts`
    - ECR `simtj-<env>-sumo-runner` (immutable, scan on push, keep 10); cluster `SimTJ-<Env>-Sim`, Fargate capacity only; `FargateJob`s `sumo`, `network-prep` (`prepare-network`, `prepCpu`/`prepMemoryMiB`) and `demand-build` (`build-demand`), each with its own roles.
    - `ComponentFunction`s from the function inventory: `run-create` (reserved concurrency `maxConcurrentRuns`), `run-read`, `run-cancel`, `run-validator`, `run-finalizer`, `run-failure-handler`, `run-reconciler` from `services/simulation/dist/<id>`; `network-prep-failure`, `demand-build-failure` from `services/api/dist/<id>`.
    - _Requirements: 3.4, 3.5, 5.8, 5.9, 5.13, 7.2, 11.6–11.8, 12.3, 19.4; design IS-4_

  - [x] 14.2 Implement the run, NetworkPrep and DemandBuild state machines and the reconciler rule
    - `SimTJ-<Env>-Run` through `JobStateMachine`: `RunValidator` → `SumoTask` → `RunFinalizer` → `Done`, `Catch States.ALL` → `FailureHandler` → `Failed`; container environment exactly `RUN_ID`, `CORRELATION_ID`, `RUN_INPUT_MANIFEST_KEY`, `OUTPUT_PREFIX`, `MAX_RUNTIME_SECONDS`; tags `simtj:runId`, `simtj:correlationId`; `PropagateTags: TASK_DEFINITION`; task timeout `runTaskTimeoutSeconds`, machine timeout + 600; `RunFinalizer` is the only state with `simtj:writes=SUCCEEDED`.
    - `SimTJ-<Env>-NetworkPrep` and `SimTJ-<Env>-DemandBuild`: task timeouts from `maxPreparationSeconds` / `maxDemandBuildSeconds`, machine timeout + 300, catch to the job failure function.
    - EventBridge rule `SimTJ-<Env>-RunStatusChange` (`FAILED`, `TIMED_OUT`, `ABORTED` on the run machine) → `run-reconciler`, with a DLQ. Wire into `bin/app.ts`; expose `runFunctions`, the three machines and `functions`.
    - _Requirements: 4.2–4.5, 5.7, 11.1–11.5, 11.10_

  - [x] 14.3 Write `lib/stacks/simulation-stack.test.ts`
    - Read the synthesized run machine definition and assert 4.3, 4.4 and 4.5 (4.7); `findValidationBypass` returns `null` on the real definition and returns a path when a test-only edge from `SumoTask` to a `SUCCEEDED` writer is added; `Catch States.ALL` on every task and Lambda step; type `STANDARD`; `runTask.sync`; logging `ERROR` without execution data; timeouts (5.7); task definition ARM64 and CPU/memory caps; `UNSET` digest placeholder; ECR settings; `run-create` reserved concurrency; only `run-create` may `StartExecution` on the run machine; SUMO task IoT publish and connect resources; `run-create` and the `demand-build` task role each hold `dynamodb:ConditionCheckItem` on the Projects_Table only with `ForAllValues:StringLike` `dynamodb:LeadingKeys` `PROJECT#*` (3.15, SR-13).
    - Synth with `sumoCpu` 8192 fails with `SIMTJ_CONFIG_INVALID: sumoCpu`.
    - _Requirements: 1.7, 3.15, 4.7, 5.7–5.9, 11.1–11.8, 11.10, 12.3_

- [x] 15. Realtime_Stack
  - [x] 15.1 Implement `lib/stacks/realtime-stack.ts`
    - `iot-authorizer` `ComponentFunction` (5 s) with user pool ID, accepted client IDs, table names and topic prefix `simtj/<env>/` as environment; `AWS::IoT::Authorizer` `simtj-<env>-authorizer` (hyphenated, G-16), `SigningDisabled: true`, `EnableCachingForHttp: false`, `ACTIVE`; invoke permission for `iot.amazonaws.com` with the authorizer `SourceArn`.
    - `IotEndpoint` custom resource, exposed as `iotEndpointAddress`. IoT logging only when `iotLoggingOwner` equals this Environment: `AWS::IoT::Logging` `ERROR`, its role, and the `AWSIotLogsV2` log group with retention. No browser IoT policy. Wire into `bin/app.ts`.
    - _Requirements: 12.1, 12.2, 12.4–12.6, 14.42; design IS-5_

  - [x] 15.2 Write `lib/stacks/realtime-stack.test.ts`
    - Authorizer name and settings; authorizer role holds only `GetItem` on both tables and no S3 action; no `AWS::IoT::Policy` grants `iot:Publish`, `iot:Subscribe` or `iot:Receive` on `*`; no browser publish grant; IoT logging present only in the owner Environment; E2E_Client ID accepted only in `dev`.
    - _Requirements: 1.7, 12.1, 12.2, 12.4–12.6, 14.42_

- [x] 16. Checkpoint: data, auth, agents, simulation and realtime stacks
  - Run `pnpm --filter infrastructure test` and both credential-free synths. Ensure all exit 0, and ask the user if questions arise.

- [x] 17. Api_Stack (with project deletion and the AI workers)
  - [x] 17.1 Implement the HTTP API, JWT authorizer, CORS, stage and access logs, and `lib/routes.ts`
    - HTTP API `SimTJ-<Env>-Api` with `HttpJwtAuthorizer` (issuer from the user pool, audience `acceptedClientIds`); CORS from `webOrigins`, route methods, the four allowed headers, max age 600; `$default` stage auto-deploy with 20 rps / burst 40; access log group with the six-field JSON format and no body or `Authorization`.
    - `lib/routes.ts` holds the route table of the design as data (method, path, component ID, `agent` throttle flag, IR ID). No route writes a Limits_Parameter or the Fallback_Flag. Wire the stack into `bin/app.ts`.
    - _Requirements: 4.1, 5.11, 5.14, 10.1–10.3, 14.42_

  - [x] 17.2 Implement the request/response API functions and their routes
    - `ComponentFunction`s `project`, `membership`, `area`, `version`, `artifact-access`, `zone-set`, `demand-input`, `approval`, `allowlist-admin` from `services/api/dist/<id>`, `comparison` from `services/comparison/dist/comparison` (environment also carries `PROJECT_ITEMS_PK_ATTRIBUTE`, 3.18), and the run routes on the Simulation_Stack's `run-create`, `run-read`, `run-cancel`; each ≤ 29 s; environment with table, bucket, index, state machine and parameter names only.
    - `orphan-sweeper` (300 s) on an EventBridge `rate(1 day)` schedule. SSM String parameters `/simtj/<env>/planning/apiBaseUrl` and `/simtj/<env>/evaluation/apiBaseUrl` with the API base URL (IS-16).
    - _Requirements: 3.7, 3.13, 3.14, 3.17, 3.18, 5.6, 5.10, 7.2, 10.4, 10.5, 14.33, 19.4; design IS-14, IS-16_

  - [x] 17.3 Implement project deletion (Requirement 22)
    - `project-delete-api` (≤ 29 s) on `DELETE /projects/{projectId}` and `GET /projects/{projectId}/deletion`, both with the JWT authorizer; `project-delete-worker` with timeout `projectDeleteTimeoutSeconds`, `asyncInvoke` (default 2 retries) and its on-failure queue; `lambda:InvokeFunction` on the worker only from `project-delete-api`.
    - Both receive `PROJECTS_TABLE`, `SIMULATIONS_TABLE`, `ARTIFACT_BUCKET`, `PROJECT_ITEMS_INDEX_NAME`, `PROJECT_ITEMS_PK_ATTRIBUTE`; the worker also gets the `maxProjectDeletionSeconds` parameter path. Expose `projectDeleteWorker`.
    - _Requirements: 10.6, 22.1–22.5, 22.7; design IS-12, IS-13, IS-15_

  - [x] 17.4 Implement the AI API and worker functions
    - `planning-api`, `evaluation-api` (`python3.12`, `arm64`, ≤ 29 s) on their routes, the two `POST` request routes throttled at 1 rps / burst 3; `planning-worker`, `evaluation-worker` (`python3.12`, `arm64`, 290 s, `asyncInvoke` with `maxRetryAttempts: 0` and on-failure queue), each invoked only by its API function, each with `InvokeAgentRuntime` on its own runtime only. Runtime ARNs and the API base URL parameter name go in as environment variables.
    - _Requirements: 3.9, 5.6, 5.10, 5.11, 5.15, 10.4–10.6; design IS-11_

  - [x] 17.5 Implement the P1 `apiDomainName` custom domain
    - Only when `apiDomainName` is set: regional `DomainName` with a regional ACM certificate validated in the Web_Hosted_Zone, `ApiMapping` to `$default`, alias `A` and `AAAA` records from `planDnsRecords`, `disableExecuteApiEndpoint: true`, and `apiBaseUrl` = `https://<apiDomainName>`.
    - _Requirements: 10.7, 21.23, 21.25_

  - [x] 17.6 Write `lib/stacks/api-stack.test.ts`
    - Every route has the authorizer (a test-only route without one fails the check, 10.2); CORS origins and headers; stage and agent route throttling; access log format; runtimes `nodejs24.x`/`python3.12` and `arm64`; timeouts ≤ 29 s for routed functions; AI workers 290 s, `MaximumRetryAttempts: 0` and on-failure destination (5.15); no secret in any function environment; SSM `ssm:GetParameter` grants on limits and Fallback_Flag only for the admitting functions; no `ssm:Put*`/`Delete*` grant (5.14).
    - Project deletion for both Environments: route and status route with authorizer, both functions with own roles, `project-delete-api` grants (Projects_Table actions, invoke on the worker only, `Query` on `simulations/index/ProjectItemsIndex`), worker grants (`ListBucket` with `s3:prefix` `projects/*`, `DeleteObject` on `projects/*`, DynamoDB cascade actions, no `Scan`, no `DeleteObjectVersion`), worker timeout and on-failure destination (22.11). A-48 grants for both Environments: `approval` `GetObject` on `projects/*/scenarios/*/versions/*`; `ConditionCheckItem` on the Projects_Table with `LeadingKeys` `PROJECT#*` for `comparison`, `planning-api`, `planning-worker`, `evaluation-api`, `evaluation-worker`; `DeleteObject` only on `projects/*/comparisons/*/result.json` (`comparison`), `projects/*/ai/*/result.json` (`planning-worker`) and `projects/*/ai/evaluations/*/report.json` (`evaluation-worker`); `comparison` `Query` on `projects/index/GSI1` and `PROJECT_ITEMS_PK_ATTRIBUTE` in its environment. With `apiDomainName` set, the custom domain, mapping and two alias records appear.
    - _Requirements: 1.7, 3.9, 3.14–3.18, 4.1, 5.10, 5.11, 5.14, 5.15, 10.1–10.5, 10.7, 22.1–22.5, 22.7, 22.11_

- [x] 18. Web_Cert_Stack and Web_Stack (requires ADR-010 and ADR-011 merged, task 1.1)
  - [x] 18.1 Implement `lib/stacks/web-cert-stack.ts`
    - In `us-east-1` (the only literal, in `bin/app.ts`) with `crossRegionReferences: true`: ACM certificate for `webDomainName` validated by DNS in `fromHostedZoneAttributes(webHostedZoneId, webHostedZoneName)`; P1 certificate for `authDomainName` when set. Expose `webCertificate` and `authCertificate`. Wire into `bin/app.ts`.
    - Confirm on the first credential-free synth that cross-region references work with an unresolved account; if not, apply the design R-04 fallback (SSM parameter in `us-east-1` read by a deploy-time custom resource) and record it in the PR.
    - _Requirements: 1.1, 1.4, 8.4, 21.5_

  - [x] 18.2 Implement `lib/stacks/web-stack.ts`
    - Web_Bucket (BPA all, `BucketOwnerEnforced`, `S3_MANAGED`, `enforceSSL`, no website configuration, `DESTROY` + `autoDeleteObjects`); OAC (`always`, `sigv4`), bucket policy `s3:GetObject` for `cloudfront.amazonaws.com` with `aws:SourceArn` = this distribution; no OAI.
    - `spaRewrite` CloudFront Function from `lib/web/spa-rewrite.js` on the default behavior only; response headers policy `SimTJ-<Env>-Web` (HSTS without subdomains or preload, `nosniff`, `strict-origin-when-cross-origin`, `DENY`, all with override, CSP from `buildCsp` with the API, Cognito and IoT WSS origins and the `terrainSourceUrl` origin in `connect-src` and `img-src` when set).
    - Distribution: only alternate name `webDomainName`, the Web_Cert_Stack certificate, `redirect-to-https`, `TLSv1.2_2021`, `HTTP2_AND_3`, default root object, no custom error responses, behaviors `/*` and `/assets/*`. Alias `A`/`AAAA` from `planDnsRecords`, no `deleteExisting`.
    - `BucketDeployment` `Assets` (immutable cache headers, `prune: false`) and `Shell` (`index.html`, root files and `config.json` from `buildRuntimeConfig`, `no-cache`, invalidation of exactly `/index.html` and `/config.json`). `fallbackMode` from the Fallback_Flag in `demo`, `off` in `dev`. Wire into `bin/app.ts`.
    - _Requirements: 21.1–21.4, 21.8–21.17, 21.21; design IS-8, A-39, A-40_

  - [x] 18.3 Implement the P1 `authDomainName` Cognito custom domain in the Auth_Stack
    - Only when `authDomainName` is set: `UserPoolDomain` custom domain with managed login version 2 and the `us-east-1` certificate from the Web_Cert_Stack, an alias `A` record in the Web_Hosted_Zone from `planDnsRecords`, and `cognitoDomainUrl` = `https://<authDomainName>`.
    - _Requirements: 21.24, 21.25_

  - [x] 18.4 Write `lib/stacks/web-cert-stack.test.ts` and `lib/stacks/web-stack.test.ts`
    - Both Environments: Web_Cert_Stack region `us-east-1` and DNS validation; Web_Bucket without public access or website configuration; OAC and no OAI; bucket policy principal and `SourceArn`; alternate domain name; protocol policy, TLS and HTTP versions; response headers policy fields and the CSP equal to `buildCsp` output; cache headers on both deployments; invalidation paths; the only `AWS::Route53::RecordSet` resources are the `A` and `AAAA` aliases named `webDomainName` (plus the P1 records when their keys are set); Runtime_Config key set.
    - _Requirements: 1.7, 21.1–21.5, 21.8–21.10, 21.13–21.15, 21.17, 21.22, 21.24_

- [x] 19. Observability_Stack
  - [x] 19.1 Implement `lib/stacks/observability-stack.ts`
    - Alarm topic `SimTJ-<Env>-Alarms` (SSE, TLS-only, `alertEmails` subscriptions). Alarms per design table, all `notBreaching` to the topic: run and job machine `ExecutionsFailed`/`ExecutionsTimedOut`; `Errors` and `Throttles` per function; API 5xx > 5 %; `ThrottledRequests` per table; Pre_Token_Trigger p95 `Duration` > 1,000 ms over 15 min and `Errors`; SES `Reputation.BounceRate` ≥ 0.05, `Reputation.ComplaintRate` ≥ 0.001 (names state the account-wide scope), configuration-set `Send` over 24 h > `sesDailySendAlarmThreshold`; `NumberOfMessagesSent` ≥ 1 on the project-delete on-failure queue. Wire into `bin/app.ts`.
    - _Requirements: 14.30, 18.1–18.5, 20.11, 22.9_

  - [x] 19.2 Write `lib/stacks/observability-stack.test.ts`
    - Alarm count equals the expected count derived from the function list; each threshold, period and statistic; every alarm action is the alarm topic.
    - _Requirements: 1.7, 14.30, 18.1–18.5, 20.11, 22.9_

- [x] 20. CI_Access_Stack
  - [x] 20.1 Implement `lib/stacks/ci-access-stack.ts` (`SimTJ-Shared-CiAccess`)
    - OIDC provider for `token.actions.githubusercontent.com` with client ID `sts.amazonaws.com`; `SimTJ-Shared-Deploy-dev` and `-demo` trusting `sub` = `repo:<githubRepo>:environment:<env>`, allowed only `sts:AssumeRole` on the CDK bootstrap roles in the resolved region and `us-east-1`, plus `ses:GetAccount`; `SimTJ-Shared-Diff` trusting `environment:<env>-plan`, limited to CloudFormation describe/get-template/list, the bootstrap version parameter and the bootstrap asset buckets. Max session 3,600 s on all. Tag `simtj:env` = `shared`. Wire into `bin/app.ts`.
    - _Requirements: 16.1–16.4_

  - [x] 20.2 Write `lib/stacks/ci-access-stack.test.ts`
    - Provider URL and audience; each trust policy `sub` and `aud`; permission lists; max session duration; synth fails with `SIMTJ_CONFIG_INVALID: githubRepo` on a malformed value.
    - _Requirements: 1.7, 16.1–16.4_

- [x] 21. Cross-stack tests
  - [x] 21.1 Write `test/role-policies.test.ts` (per-role policy snapshots)
    - Synthesize both Environments, collect every `AWS::IAM::Policy` and inline policy per Component_Role, and compare action and resource lists with the expectation rendered from `PERMISSIONS` plus the own-log statement. An extra action or resource fails. Assert no statement in one Environment names a resource of the other. Assert that `project-delete-worker` is the only role with `s3:DeleteObject` on `projects/*`, and that every other `s3:DeleteObject` resource is one of the `orphan-sweeper` or Self_Cleanup patterns of its own role (3.16, 22.6).
    - _Requirements: 3.1, 3.12, 3.16, 8.6, 22.6_

  - [x] 21.2 Write `test/synth-scan.test.ts` (whole-app scans over a temp `cdk.out`)
    - Synthesize both Environments with `E2E_USER_PASSWORD` set to a sentinel. Assert: every taggable resource carries the three tags; every physical name passes `checkPhysicalName`; every log group has a retention (30/90) and every function has `LoggingConfig.LogGroup` with JSON format; no `AWS::IAM::User` or `AWS::IAM::AccessKey`; no `AWS::Cognito::UserPoolUser`; no log configuration records bodies or execution data; no policy condition uses an email or username; no function environment holds a secret; and no file in `cdk.out/` contains the sentinel or `BEGIN PRIVATE KEY`.
    - _Requirements: 3.10, 4.6, 5.4, 5.12, 8.5, 14.17, 14.38, 14.41, 16.6, 18.7, 19.3_

  - [x] 21.3 Write the source scans (`test/no-literals.test.ts`, `test/no-handler-copies.test.ts`)
    - `bin/` and `lib/` contain no literal AWS region except the single allowlisted `us-east-1` in `bin/app.ts` with the reason "CloudFront accepts ACM certificates only from us-east-1", no 12-digit account ID, no `fromLookup`, no `exportName`, no `SecretValue.unsafePlainText`/`plainText`, no environment-variable read of an auth secret, no literal callback, logout or Cognito domain URL or sender address/domain, and only references listed in `external-references.ts`.
    - No `.ts`, `.js` or `.py` handler file under `infrastructure/cdk/` outside `lib/web/spa-rewrite.js` and the CDK app code.
    - _Requirements: 1.4–1.6, 8.4, 14.9, 14.37, 19.4, 20.2, 22.10_

- [x] 22. Checkpoint: all stacks and cross-stack tests
  - Run `pnpm --filter infrastructure test` and both credential-free synths. Ensure all exit 0, cdk-nag reports no unsuppressed error, and ask the user if questions arise.

- [x] 23. cfn-guard, cdk-nag and secrets scanning
  - [x] 23.1 Write the cfn-guard rules in `infrastructure/cdk/guard/` with `guard/tests/*.yaml`
    - Rules: every bucket has Block Public Access, default encryption and the TLS-only deny; every log group has a retention; Step Functions logging has `includeExecutionData: false`; no IAM statement with `Action: *` or `<service>:*` for a Data_Service; no `AWS::IAM::User`/`AccessKey`; every Lambda function has `LoggingConfig`. Each rule has one passing and one failing test document.
    - _Requirements: 2.12, 3.2, 3.10, 4.6, 18.8, 21.1_

  - [x] 23.2 Finalize `lib/nag-suppressions.ts` and write `test/nag.test.ts`
    - Every suppression carries the rule ID and a written reason; `test/nag.test.ts` synthesizes both Environments with `AwsSolutionsChecks` and asserts zero unsuppressed errors and that every suppression entry has a non-empty reason.
    - _Requirements: 3.11_

  - [x] 23.3 Add `scripts/ci/install-cfn-guard.sh`, `scripts/ci/install-gitleaks.sh` and the gitleaks configuration
    - Each installer downloads a pinned release and verifies its SHA-256 before use; record both versions and checksums in the PR. A gitleaks config under `scripts/ci/` extends the default rules and allowlists nothing in `cdk.out/`.
    - Verify locally only that the scripts pass `bash -n` and `shellcheck` if available; the downloads run in CI.
    - _Requirements: 6.6, 6.7, 16.7_

- [x] 24. CI and deploy workflows (`.github/`)
  - [x] 24.1 Write `.github/workflows/ci.yml`
    - Triggers `pull_request` to `main` and `push` to `main`; workflow `permissions: contents: read`, no `id-token`; concurrency group per PR with `cancel-in-progress: true`; job `checks` on `ubuntu-latest`, `timeout-minutes: 30`.
    - Named steps: SHA-pinned checkout (`fetch-depth: 0`), `pnpm/action-setup` from `packageManager`, `setup-node` from `.nvmrc`, Python 3.12, `setup-uv`; `pnpm install --frozen-lockfile`, `pnpm build`, `pnpm lint`, `pnpm typecheck`, `pnpm test`, `uv sync --locked`, `uv run pytest`, `uv run ruff check .`, `uv run ruff format --check .`, `pnpm --filter @simtj/contracts check:generated`; synth for `dev` and `demo` with `-c region=${{ vars.AWS_REGION }}`, credential variables and `CDK_DEFAULT_ACCOUNT` unset, `--output cdk.out/<env>`; cfn-guard `validate` and `test`; gitleaks over `origin/main..HEAD` and `cdk.out`.
    - P1 job `sumo-image`: SHA-pinned `dorny/paths-filter` on `containers/sumo-runner/**`, QEMU and Buildx, `docker buildx build --platform linux/arm64` with no push.
    - Every `uses:` pinned to a 40-hex commit SHA; no `pull_request_target`.
    - _Requirements: 6.1–6.13_

  - [x] 24.2 Write `.github/workflows/deploy.yml` and `scripts/deploy-gates.sh`
    - `workflow_dispatch` only, input `environment` choice `dev`/`demo` and optional `sesHostedZoneId`; workflow `permissions: contents: read`. Job `plan` in GitHub environment `<env>-plan` with `id-token: write`, `configure-aws-credentials` (`role-to-assume` `SimTJ-Shared-Diff`), `deploy-gates.sh`, `pnpm --filter infrastructure diff` to the job summary. Job `deploy` (`needs: plan`) in GitHub environment `<env>` (human reviewers, A-07) with `role-to-assume` `SimTJ-Shared-Deploy-<env>`, `deploy-gates.sh`, `cdk diff`, then `cdk deploy --all`. `tileApiKey` from the environment secret `TILE_API_KEY`; region from `vars.AWS_REGION`. No `AWS_ACCESS_KEY_ID` or `AWS_SECRET_ACCESS_KEY` reference.
    - `deploy-gates.sh --env <env>` exits 2 on a bad Environment and 5 naming the first failing key: image digests missing/`UNSET`, `tileApiKey` missing/empty/`UNSET`, `webHostedZoneId` `UNSET`, `sesHostedZoneId` missing on the domain-create path, and for `demo` with `sesRequireProductionAccess` `true`, `aws sesv2 get-account` reporting `ProductionAccessEnabled` `false`.
    - _Requirements: 14.29, 14.55, 15.2, 15.3, 15.6, 15.7, 16.5, 21.18, 21.19_

  - [x] 24.3 Write `test/workflows.test.ts`
    - Parse every file in `.github/workflows/` and assert: CI triggers, workflow permissions and no `id-token` in CI, concurrency and timeout, every `uses:` is `owner/repo@<40-hex>`, no `pull_request_target`, every CI step from 6.3–6.7 present with a name; deploy runs only on `workflow_dispatch` with the two-value input, uses the matching environment, calls `deploy-gates.sh` and `cdk diff` before `cdk deploy`, and references no static AWS key secret.
    - _Requirements: 6.1–6.12, 15.2, 15.3, 15.7, 16.5_

- [x] 25. Operator scripts (`scripts/`)
  - [x] 25.1 Write `scripts/lib/guard.sh`
    - `require_interactive` (exit 3 when stdin is not a TTY or `CI` is non-empty, before any `aws` call), `require_env` (exit 2 unless `dev`/`demo`, or `dev` only where stated), `confirm_env` (print Environment, account from `aws sts get-caller-identity` and region, read the typed name, exit 4 on mismatch).
    - _Requirements: 14.32, 14.35, 14.40, 15.4, 15.5, 17.4_

  - [x] 25.2 Write `scripts/lib/stack-order.mjs` (`teardownOrder`)
    - Reads the `cdk.out/manifest.json` dependency shape; returns only the target Environment's stacks (plus `SimTJ-Shared-CiAccess` only with `includeShared`), an empty list for `demo` without `includeDemo`, in reverse dependency order.
    - _Requirements: 17.2, 17.3, 17.6_

  - [x] 25.3 Write property test for the teardown order
    - **Property 17: Teardown order is reverse dependency order**
    - **Validates: Requirements 17.2, 17.3, 17.6**
    - The test imports `scripts/lib/stack-order.mjs` from `infrastructure/cdk/test/properties/`.

  - [x] 25.4 Write `scripts/deploy.sh`
    - `require_interactive`, `confirm_env`, `deploy-gates.sh`, `cdk diff` printed, then `cdk deploy --all` with the given `-c` values. Never run by an agent.
    - _Requirements: 15.4–15.7_

  - [x] 25.5 Write `scripts/teardown.sh`
    - Dry run by default (list stacks and retained resources, exit 0); `--execute` needs `require_interactive` and the typed name; `demo` needs `--include-demo` (else non-zero, nothing deleted); shared stack only with `--include-shared`; deletes in `teardownOrder`; prints every `RETAIN` resource with its ARN at the end.
    - _Requirements: 17.1–17.6_

  - [x] 25.6 Write `scripts/create-first-admin.sh`
    - `--env <env> <email>`; `require_interactive`, `require_env`; email checked against the lowercase contracts `Email` pattern; email only from the positional argument (no default, prompt, file, environment variable or context read, no email literal in the source); `AdminGetUser` must return `UserNotFoundException`, else exit non-zero without change; `AdminCreateUser` with `email`, `email_verified=true`, `--message-action SUPPRESS` and no password; `AdminAddUserToGroup simtj-admin`; print the `sub` and Environment.
    - _Requirements: 14.31, 14.32, 14.56_

  - [x] 25.7 Write `scripts/set-auth-secrets.sh`, `scripts/create-e2e-users.sh` and `scripts/revoke-user-sessions.sh`
    - `set-auth-secrets.sh dev [--file <path>]`: `dev` only, `read -rs` or file input, `put-secret-value --secret-string file:///dev/stdin`, never a secret on the command line or in output.
    - `create-e2e-users.sh dev`: `dev` only; reads the secret JSON `{ "users": [{ "username", "password", "group" }] }`; per user `AdminCreateUser` with a piped random temporary password, `AdminSetUserPassword --permanent`, `AdminAddUserToGroup` to the named existing Role_Group; rejects unknown group names; creates no group.
    - `revoke-user-sessions.sh <env> <username>` (P1): `AdminUserGlobalSignOut`, prints username and Environment.
    - _Requirements: 14.34, 14.35, 14.39, 14.40_

  - [x] 25.8 Write `scripts/lib/seed-check.mjs`, `scripts/seed-demo-fallback.mjs` and `scripts/seed-demo-fallback.sh` (P1)
    - `checkSeedSource` returns the first failing `SeedRefusal` in order or `ok`, using `parseContract('ResultManifest', …)`, SHA-256 per `artifactChecksums` entry and the manifest writer role. The wrapper validates `--run-id` with `ID_PATTERNS.run`, copies to the canonical `demo` run keys only after `ok`, writes the run record labels `SIMULATED`, `SYNTHETIC_DEMAND`, `PRECOMPUTED` with original `runId`, completion time and source Environment, and prints the run ID, object count and labels.
    - `PRECOMPUTED` needs the `data-contracts` change of requirements A-09. Until that contract PR merges, the label write is behind a clear error naming A-09; record the gap in the PR.
    - _Requirements: 7.3–7.6, 7.8_

  - [x] 25.9 Write property test for the fallback seeder check
    - **Property 18: The fallback seeder copies only verified real runs**
    - **Validates: Requirements 7.3, 7.4, 7.6**

  - [x] 25.10 Write `test/scripts.test.ts`
    - Run each script with a fake `aws` binary first in `PATH` that records its arguments. Assert exit code and zero AWS calls for every refusal case: no TTY, `CI=1`, bad Environment, non-`dev` for the dev-only scripts, bad email, existing user, `demo` teardown without `--include-demo`, typed-name mismatch. Assert the success-path calls and output for each script, that no secret value appears in arguments or output, and each `deploy-gates.sh` exit-5 case including `tileApiKey`, `UNSET` zone IDs, missing `sesHostedZoneId` and the production-access gate.
    - _Requirements: 14.29, 14.31, 14.32, 14.34, 14.35, 14.39, 14.40, 14.55, 14.56, 15.4–15.6, 17.1–17.5, 21.18, 21.19_

- [x] 26. Request_Register
  - [x] 26.1 Write `infrastructure/cdk/REQUESTS.md` and wire `REGISTERED` into synth
    - The six-column table with rows IR-001 to IR-019 exactly as in design "Request_Register", including IR-001 (Pre_Token_Trigger, 20.2), the A-48 amendments recorded as `ACCEPTED (amended)` on IR-005, IR-010, IR-012 (SR-13, SR-14), IR-014 (comparison list on `GSI1`, no index, no `BLOCKED` part), IR-015 and IR-016, IR-018 (User_E accepted as data, token path rejected) and IR-019 (both project deletion functions, both routes, `ProjectItemsIndex`, `maxProjectDeletionSeconds`, on-failure queue and alarm). Add a row for the G-01 Key_Builder template export if task 4.2 used the fallback.
    - `loadConfig` reads `REQUESTS.md` with `parseRegister` and passes the IDs to `lintPermissions`, so an entry whose `requestId` has no row fails synth with `SIMTJ_CONFIG_INVALID: permissions`.
    - _Requirements: 19.1, 19.2, 19.5, 20.2, 22.10_

  - [x] 26.2 Write `test/register.test.ts`
    - `REQUESTS.md` parses; every `PERMISSIONS` entry and every `ComponentFunction` component ID references an existing row; IR-001 names `geospatial-persistence` and the Pre_Token_Trigger; IR-019 names `geospatial-persistence`, both deletion functions and the route; IR-012 names SR-13 and SR-14; IR-014 has no `BLOCKED` status and names `GSI1`.
    - _Requirements: 19.1, 19.5, 20.2, 22.10_

- [x] 27. README and runbooks
  - [x] 27.1 Write `infrastructure/cdk/README.md`
    - Deploy prerequisites: CDK bootstrap in the region and `us-east-1`; Bedrock model access for `bedrockModelArns` with `aws bedrock list-inference-profiles` and a confirmation date field; `simtj:env` cost allocation tag activation; GitHub environments `<env>` with reviewers and `<env>-plan` (A-07); the IS-3, IS-5 and IS-6 first-deploy checks.
    - First-deploy sequence (clean `pnpm build`, `scripts/deploy.sh` or the Deploy_Workflow, SES_Runbook), development agent rule 15.8, and a "Measured" section with empty rows for the Pre_Token_Trigger p95 over ≥ 20 sign-ins and refreshes (20.12), first synth duration and first-month cost, marked "not measured" until a human-approved deploy fills them.
    - _Requirements: 13.9, 15.8, 20.12_

  - [x] 27.2 Write `docs/runbooks/ses-email.md` (after the task 1.2 owner row merges)
    - The eight sections of 14.28 in order: pre-checks (`aws sesv2 get-email-identity --email-identity forkork.com`, `aws route53 get-hosted-zone --id <sesHostedZoneId>`, SPF and DMARC reads); per-Environment `cdk.json` keys and deploy-time `sesHostedZoneId`; post-deploy verification and DKIM `SUCCESS` check (14.27); Tester_Identity verification while in the sandbox; first Admin with `scripts/create-first-admin.sh`; email-address fallback; P1 production access and dedicated subdomain; execution log template (date, operator, Environment, account ID, region) with the first Admin email kept out of git.
    - _Requirements: 14.27, 14.28; design IS-3_

  - [x] 27.3 Write `test/runbook.test.ts` and `test/readme.test.ts`
    - Read the SES_Runbook `##` headings and assert the eight sections in order and the required commands; assert the README contains the Bedrock prerequisite with `aws bedrock list-inference-profiles` and a date field, and the "Measured" section.
    - _Requirements: 13.9, 14.28, 20.12_

- [ ] 28. Gate G1 evidence
  - [x] 28.1 Run the G1 commands on a clean clone
    - Fresh `git clone` of the branch into a scratch directory with no `node_modules/`, `cdk.out/` or caches, and with `AWS_PROFILE`, every `AWS_*` credential variable and `CDK_DEFAULT_ACCOUNT` unset. Run `pnpm install --frozen-lockfile`, `pnpm build`, `pnpm --filter infrastructure test`, `pnpm --filter infrastructure synth -c env=dev -c region=<region>` and `-c env=demo -c region=<region>`, `pnpm lint`, `pnpm typecheck`, with and without `CI=1`. Capture exit codes, one template per stack in `cdk.out/`, and the synth duration.
    - _Requirements: 1.3, 6.5_

  - [ ] 28.2 Run the negative checks in a scratch worktree
    - Use `git worktree add` on a scratch branch. Apply each mutation of design "Negative checks" one at a time (`s3:*`, `dynamodb:Scan`, route without authorizer, `RunFinalizer` bypass, `tileApiKey` in `cdk.json`, `webOrigins` `*`, `zone-sets` → `zones` in a local Key_Builder stub, `s3:DeleteObjectVersion` on the worker, `s3:DeleteObject` on `projects/*` for `orphan-sweeper`, `planning-worker` Self_Cleanup delete widened to `ai`, `comparison` `ConditionCheckItem` without `LeadingKeys`, `s3:GetObject` on a runtime role), run its command, record the exit code and the failing rule or message, then revert. Commit none of it, remove the worktree with `git worktree remove`, and never run `git reset --hard` on the main checkout.
    - _Requirements: 2.9, 3.2, 3.15, 3.16, 9.9, 10.2, 11.4, 13.1, 21.18, 22.6_

  - [ ] 28.3 Record the G1 evidence in the PR description
    - Exit codes and summary lines from 28.1; the pinned versions of `aws-cdk-lib`, `aws-cdk`, `cdk-nag`, cfn-guard and gitleaks; the R-01/R-02 API checks from 2.1; the R-04 cross-region result from 18.1; each negative check from 28.2; the open cross-spec gaps (G-01, G-02, G-03, G-11, G-16, G-17, A-09) and the environment-dependent checks of the design that stay unverified until a human-approved deploy.
    - Enter only observed values. If a check failed or could not run, say so, with the reason and what unblocks it.
    - _Requirements: 1.3, 6.5, 20.12_

- [ ] 29. Gate G1 checkpoint
  - Run `pnpm --filter infrastructure synth -c env=dev` and `pnpm --filter infrastructure synth -c env=demo` (each with `-c region=<region>`) with no AWS credentials, and `pnpm --filter infrastructure test`. Ensure all three exit 0 and the G1 evidence is complete, and ask the user if questions arise.

## Notes

- No task is marked optional. `testing.md` forbids optional property tests, and the stack assertion tests, per-role snapshots, scans and script tests are the acceptance evidence for the declarative criteria (1.7, 3.12, 4.7, 13.10, 20.13, 21.22, 22.11).
- Tasks 1.1 and 1.2 are separate PRs with no code. ADR-009 gates task 12, ADR-010 and ADR-011 gate task 18, and the `docs/runbooks/` owner row gates task 27.2. Task 2.1 may touch the pnpm catalog, a root manifest that `infra-agent` owns through `repo-scaffold`; it follows the serialized-merge rule.
- No task deploys or runs `cdk diff` against an account. The environment-dependent checks in the design (IS-3, IS-6, 13.10 header pass-through, project deletion counts, `EMAIL_OTP` sign-in, Pre_Token_Trigger p95, CloudFront 403/404) run only after a human-approved deploy and are recorded then.
- Cross-spec gaps stay out of this spec's PRs: G-01 (Key_Builder template export), G-02/G-03 (job entrypoints and failure handlers), G-11 (User_E), G-16 (`realtime-mqtt` authorizer name), G-17 (`geospatial-persistence` worker safety margin before the 900 s timeout), and A-09 (`PRECOMPUTED` label in `data-contracts`). Each needs its own PR in the owning spec.
- Property test files live under `infrastructure/cdk/test/properties/`, one per property, so property tasks never share a file and can run in parallel waves.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "1.2", "2.1"] },
    { "id": 1, "tasks": ["2.2", "3.1", "3.3", "4.1", "5.1", "5.3", "5.5", "5.9", "5.13"] },
    { "id": 2, "tasks": ["3.2", "3.4", "4.2", "5.2", "5.4", "5.6", "5.10", "5.14", "5.15"] },
    { "id": 3, "tasks": ["3.5", "3.6", "3.7", "3.8", "3.9", "3.10", "3.11", "3.12", "4.3", "5.7", "5.11"] },
    { "id": 4, "tasks": ["4.4", "5.8", "5.12"] },
    { "id": 5, "tasks": ["4.5", "4.6", "4.7", "4.8", "4.9"] },
    { "id": 6, "tasks": ["7.1"] },
    { "id": 7, "tasks": ["7.2", "7.3", "7.4", "7.6"] },
    { "id": 8, "tasks": ["7.5"] },
    { "id": 9, "tasks": ["7.7", "8.1"] },
    { "id": 10, "tasks": ["8.2", "9.1"] },
    { "id": 11, "tasks": ["9.2", "10.1"] },
    { "id": 12, "tasks": ["10.2", "11.1"] },
    { "id": 13, "tasks": ["11.2", "12.1"] },
    { "id": 14, "tasks": ["12.2"] },
    { "id": 15, "tasks": ["12.3"] },
    { "id": 16, "tasks": ["12.4", "13.1"] },
    { "id": 17, "tasks": ["13.2", "14.1"] },
    { "id": 18, "tasks": ["14.2"] },
    { "id": 19, "tasks": ["14.3", "15.1"] },
    { "id": 20, "tasks": ["15.2", "17.1"] },
    { "id": 21, "tasks": ["17.2"] },
    { "id": 22, "tasks": ["17.3"] },
    { "id": 23, "tasks": ["17.4"] },
    { "id": 24, "tasks": ["17.5"] },
    { "id": 25, "tasks": ["17.6", "18.1"] },
    { "id": 26, "tasks": ["18.2"] },
    { "id": 27, "tasks": ["18.3"] },
    { "id": 28, "tasks": ["18.4", "19.1"] },
    { "id": 29, "tasks": ["19.2", "20.1"] },
    { "id": 30, "tasks": ["20.2", "21.1", "21.2", "21.3"] },
    { "id": 31, "tasks": ["23.1", "23.2", "23.3"] },
    { "id": 32, "tasks": ["24.1", "24.2"] },
    { "id": 33, "tasks": ["24.3", "25.1", "25.2"] },
    { "id": 34, "tasks": ["25.3", "25.4", "25.5", "25.6", "25.7", "25.8"] },
    { "id": 35, "tasks": ["25.9", "25.10"] },
    { "id": 36, "tasks": ["26.1"] },
    { "id": 37, "tasks": ["26.2", "27.1", "27.2"] },
    { "id": 38, "tasks": ["27.3"] },
    { "id": 39, "tasks": ["28.1"] },
    { "id": 40, "tasks": ["28.2"] },
    { "id": 41, "tasks": ["28.3"] }
  ]
}
```
