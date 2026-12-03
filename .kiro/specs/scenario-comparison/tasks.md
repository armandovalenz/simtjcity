# Implementation Plan: scenario-comparison

> **Owner:** `comparison-agent` — this spec's owned paths are in `.kiro/steering/structure.md`.
> Run these tasks as `comparison-agent` (agent picker), or let `simtj-orchestrator` dispatch them.
> An agent whose owned paths differ must delegate to the owner, not edit across the
> boundary. Cross-owner needs go through the "Requests to other owners" flow, and any
> `packages/contracts` change merges first as its own PR. (See `agent-coordination.md`.)

## Overview

`scenario-comparison` is built in two parts fixed by `design.md`: the TypeScript Lambda `@simtj/comparison` (`services/comparison/`, one function named `comparison`) and the `comparison` Feature_Module under `apps/web/src/features/comparison/`, including the Report_Panel of Requirement 17. Tasks run in dependency order, and each task leaves its workspace in a state where its "Verify" commands exit 0:

> **Deviation:** earlier drafts named the package `@simtj/comparison-service`. The enforced `check-workspace.mjs` WS-NAME gate requires `@simtj/comparison`, so the gate wins and every reference uses `@simtj/comparison`.

1. Land the `services/comparison` skeleton with the contract prerequisite test, the purity lint on `engine/`, `identity/`, `access/`, `eligibility/` and `listing/`, the ports and the labeled in-memory MetaStore and BlobStore fakes with the Run_Snapshot arbitraries.
2. Build the pure core: error envelopes and correlation IDs, the endpoint permission map and `decideAccess`, `validateCreateRequest`, `checkRunItems`, `verifyRunArtifacts`, `verifyDemandManifest`, the Input_Set and `deriveComparisonId`, then the engine (`computeDeltaEntry` and `outcomeOf` by exact sign, `classifyComparisonKind`, disclosures, limitations, provenance, demand totals, `compareRuns`), the list sort key and page tokens, and the request log. Close with the pure core checkpoint.
3. Build the app orchestration: the Comparison_Pointer schema, the Http_Pipeline, `createComparison` (S3 conditional write first, then the `TransactWriteItems` of the pointer `Put` and the project-not-deleting `ConditionCheck`, with cleanup of an object this request wrote), `getComparison` and `listComparisons`. Then the AWS adapters, the handler and the handler-level properties. Close with the service checkpoint.
4. Build the feature: the skeleton and endpoints, the pure models (table, controls, selection, notices, not-compared lines, demand totals, lineage, list rows, sentences, announcements, banned-phrase matcher), the Report_Panel models, then the views (Run_Picker, Comparison_List, Comparison_Detail with the Comparison_Table and Source controls, labels, disclosures, the "Not compared" state, Lineage_Panel P1, Demand_Totals_Table P1, Report_Panel with polling and evidence links), the bilingual catalog key list, the copy check, wiring and the accessibility tests.
5. Write `services/comparison/EVIDENCE.md`, the G4 fixture tests, and close with the gate G4 checkpoint.

**Handler checklist.** Every service task applies these steps, and the task text does not repeat them:

- Keep decisions in the pure folders (`engine/`, `identity/`, `access/`, `eligibility/`, `listing/`, `request/`). They import nothing from `app/` or `adapters/`, no `@aws-sdk/*`, no `node:fs`, and no `Date`. Orchestration in `app/` depends only on the interfaces in `app/ports.ts`. Only `handler.ts` builds adapters from the environment.
- Import every shared shape and constant from `@simtj/contracts`; never redeclare one. Parse every stored item and every S3 document read with `parseContract` (the Comparison_Pointer with the service-internal `ComparisonPointerItem` schema). Write the pointer only through `buildPointerItem`.
- Return errors only through `http/envelope.ts` `toErrorEnvelope`, with status and `retryable` from `ERROR_CODE_TABLE` and fixed messages. Log only through `app/log.ts` `buildRequestLog`, one line per request.
- Write example tests per criterion (`testing.md`): one happy path with explicit input and output, one invalid input asserting the documented code, and, where they apply, missing field, unauthorized caller, malformed payload, duplicate request and timeout. Handler tasks add one fixture-based test with `APIGatewayProxyEventV2` events against the in-memory ports.
- Verify: `pnpm --filter @simtj/comparison test`, `pnpm --filter @simtj/comparison typecheck` and `pnpm --filter @simtj/comparison lint` exit 0.

**Copy checklist.** Every feature task that renders user-visible text applies these steps, and the task text does not repeat them:

- Take every string from the Message_Catalog through `useT()` or `t()`: Comparison_View strings in the `comparison` namespace, Report_Panel strings in the shell `evaluation` namespace (SC-13), outcome texts from `comparison.outcome.*`. The feature never writes catalog values; a missing key goes into the catalog request to `web-shell-agent` (see "Requests to other owners") and task 16.1 checks the key list.
- Use "road segment" and "intersection" in copy, never "edge" or "junction". Use the non-causal sentence form of 11.7; never a phrase of the Banned_Wording_List, which is imported from `apps/web/src/shared/i18n/banned-wording.ts` and never copied locally.
- Render every number from the stored `ComparisonResult` or `EvaluationReport` with display rounding only (9.4, 16.20, 17.5). Convey outcome, mismatches and disclosures as text; color and icons are additions (11.3). No control filters, hides, collapses or reorders by `outcome` (9.7).
- Render a control the Session_Role lacks not at all: no hidden or disabled element in the DOM (14.1, 17.14). Show errors only through the shell's `ErrorMessage` with the `correlationId`, and no metric value (9.8, 14.5).
- Write example tests per criterion with Testing Library and `msw` fakes: one happy path, one error path asserting the Error_Presenter copy and `correlationId`. Render each view in both Supported_Locales at least once.
- Verify: `pnpm --filter @simtj/web test`, `pnpm --filter @simtj/web typecheck` and `pnpm --filter @simtj/web lint` exit 0.

**Property tests.** All 42 Correctness Properties are required, never optional (`testing.md`). Each has exactly one test, in TypeScript with fast-check under Vitest, in its own file named `<module>.property-<N>.test.ts` beside the unit under test. Properties 1 to 26 and 42 run in `pnpm --filter @simtj/comparison test`: 1 to 4, 8 to 18, 21 and 23 to 26 against the pure functions and `createComparison`/`getComparison`, and 5, 6, 7, 19, 20, 22 and 42 through the real `handler` with API Gateway v2 event fixtures against the in-memory MetaStore and BlobStore. Properties 27 to 41 run in the jsdom suite of `pnpm --filter @simtj/web test`. Tests sit in `describe('Feature: scenario-comparison')` with the title `Property N: <title> (Validates: Requirements X.Y)` and the tag comment `// Feature: scenario-comparison, Property N: <property text>`. The budget of 100 runs and the deterministic CI seed come only from repo-scaffold's root `vitest.setup.ts` (`PBT_NUM_RUNS`, `PBT_CI_SEED`, `fc.configureGlobal`). No test passes `numRuns` or `seed`, which the WS-PBT check enforces. Properties 6, 27 and 37 also enumerate their finite domains exhaustively in one loop inside the same test, so they need no budget override; Properties 5 and 22 bound their sequence lengths, never the budget. Generators for shared shapes come from `@simtj/contracts/testing`; Run_Snapshots, Demand_Snapshots, Input_Sets and defect injection come from `services/comparison/src/testing/arbitraries.ts`. Clocks and ID sources are injected; no test reads wall-clock time or the network. A shrunk counterexample becomes a committed example test once fixed. Browser-only checks (axe-core with `color-contrast`, visible focus) run in `pnpm --filter @simtj/web test:browser` (task 16.6), never in the jsdom suite.

**Path ownership.** `comparison-agent` edits only `services/comparison/**` and `apps/web/src/features/comparison/**`. It edits nothing under `packages/contracts/**`, `infrastructure/cdk/**`, `.github/**`, `scripts/**`, root workspace manifests, `apps/web/src/shared/**`, `apps/web/src/app/**`, the `apps/web/*` config files, `fixtures/**`, `tests/e2e/**`, `.kiro/steering/**` or this spec's `requirements.md` and `design.md`; those needs are requests below. The `structure.md` path-ownership row for `scenario-comparison` (`comparison-agent`, `services/comparison/**`, `apps/web/src/features/comparison/**`) lives in `.kiro/steering/`, a serialized shared file, so adding or correcting that row is a shared-file request to the steering owner and is never edited from this spec's branches. Run fixtures this spec needs live under `services/comparison/fixtures/`; `fixtures/zona-rio/` belongs to `geo-agent` and is read only. Follow the `agent-coordination` steering for branch naming (`feat/scenario-comparison-<task>`).

**Requests to other owners.** These are consumed only after they merge; the contract prerequisite tests (tasks 1.1 and 12.1) fail naming each missing item with its gap ID.

- `infra-agent` (Request_Register rows in `infrastructure/cdk/REQUESTS.md`, filed as one batch before task 9 starts): the IR-014 amendments of G-02 (Comparison_Pointer in the Projects_Table, `Query` on `projects/index/GSI1` with `GSI1PK = PROJECT#<projectId>#COMPARISONS`, closing the BLOCKED list index) and G-11 (`dynamodb:ConditionCheckItem` on the Projects_Table, `s3:DeleteObject` on the `comparison` key pattern only, the `PROJECT_ITEMS_PK_ATTRIBUTE` environment variable); the three routes with the Cognito authorizer, the `comparison` function environment (table names, bucket, Limits_Parameters) and timeout; `@aws-sdk/client-s3`, `@aws-sdk/client-dynamodb` and `@aws-sdk/lib-dynamodb` in the pnpm `catalog` (root manifest); the CI DynamoDB Local and S3-compatible service containers for task 9.4. Criteria 12.6 and 12.7 (cloud part) are satisfied by these rows and a human-approved `dev` deploy, not by code in this plan.
- `contracts-agent` (`packages/contracts/**`, serialized): CR-01 to CR-10 of design "Data Models" (G-01), the run page contract name (G-08), the `nextToken`/`nextCursor` naming decision (G-09), and the `@simtj/contracts/testing` arbitraries for every new shape. CR-11 (`ResultManifest.routability`, `simulation-lifecycle` A-03) and CR-12 (`DemandPointer`, `synthetic-demand` X-01) are requested by those specs; CR-13 is consumed only.
- `web-shell-agent` (shared paths, serialized merge): the `comparison` namespace values in `en-US.json` and `es-MX.json` for every key of design "Message_Catalog `comparison` namespace" and every quoted requirement string; the `evaluation` namespace in `FEATURE_NAMESPACES` with every key of design "Message_Catalog `evaluation` namespace" (G-12, `es-MX` of `label` and `inProgress` pending user confirmation, A-20); the Banned_Wording_List phrases of the requirements glossary in `shared/i18n/banned-wording.ts` and an exported `findBannedPhrases` (G-05); the route `/projects/:projectId/comparisons/*` (G-03); removal or shell ownership of the Scenarios tab (G-04, SC-7); the `src/features/**/*.browser.test.tsx` glob in `vitest.browser.config.ts`.
- `ai-evaluation-agent`: the `EvaluationRequestView` fixtures under `packages/contracts/fixtures/evaluation/` (X-02, CR-13), consumed by tasks 14 and 16.6.
- `integration-owner`: cross-service E2E flows under `tests/e2e/**`. Open requirements amendments (G-10: A-03/A-09 for SC-3, A-10, A-15, the Banned_Wording_List glossary path) are for the spec owner; this plan does not edit `requirements.md`.

No task deploys anything, starts a watch process or a dev server. Every command is single-shot, as listed in `.kiro/steering/tech.md`.

## Tasks

- [x] 1. `services/comparison` skeleton, purity lint, ports and in-memory fakes
  - [x] 1.1 Configure `@simtj/comparison` and the contract prerequisite test
    - `services/comparison/package.json` (private, `@simtj/comparison`): dependencies `@simtj/contracts` (`workspace:*`), `@aws-sdk/client-s3`, `@aws-sdk/client-dynamodb`, `@aws-sdk/lib-dynamodb` (`catalog:`); dev dependencies `vitest`, `fast-check` (`catalog:`); scripts `build`, `test: vitest run`, `test:integration: vitest run --config vitest.integration.config.ts`, `typecheck`, `lint`. `tsconfig.json` extends `tsconfig.base.json` (strict). `vitest.config.ts` with the root `vitest.setup.ts` in `setupFiles`, `environment: node`, `watch: false`, excluding `*.integration.test.ts`.
    - Create the directories of design "Package layout" with an empty `README.md` naming `comparison-agent`.
    - `src/contract-prerequisites.test.ts` imports every name the service needs from `@simtj/contracts` (`ComparisonResult` with `comparisonKind`, `disclosures`, `limitations`, `provenance`, `demandTotals`, delta `betterDirection`/`outcome`; `CreateComparisonRequest`, `ComparisonSummary`, `ComparisonListResponse`, `BETTER_DIRECTION`, `COMPARISON_ALGORITHM_VERSION`, `COMPARISON_KINDS`, `DEMAND_COMPARABILITY_FIELDS`, `DISCLOSURE_CODES`, `LIMITATION_CODES`, `MAX_COMPARISON_RUNS`, `MAX_COMPARISON_LIST_PAGE`, `MAX_LINEAGE_DEPTH`, `MAX_REQUEST_BODY_BYTES`, the four new `FIELD_ERROR_CODES`, `ResultManifest.routability`, `DemandPointer`, `DemandRevisionManifest`, `ScenarioVersion`, `RunMetrics`, `METRIC_UNITS`, `D02_METRICS`, `COMPARABILITY_FIELDS`, `ERROR_CODE_TABLE`, `PERMISSION_MATRIX`, `authorize`, `AUTHZ_REASON_ERROR_CODE`, `canonicalJson`, `sha256Hex`, `ID_PATTERNS`, `comparisonResultKey`, `demandManifestKey`, `projectItemsPartitionValue`, `PROJECT_ITEMS_PK_ATTRIBUTE`) and fails naming each missing one with its gap ID (CR-01 to CR-13, G-01, G-08). It must pass before task 2 starts.
    - Verify: `pnpm install --frozen-lockfile` and `pnpm --filter @simtj/comparison test` exit 0.
    - _Requirements: 1.1, 5.5, 6.1, 16.10; design CR-01 to CR-13, R-03_

  - [x] 1.2 Add the purity lint and its fixture test
    - `services/comparison/eslint.config.js`: root config plus, for `src/{engine,identity,access,eligibility,listing,request}/**` except tests, `no-restricted-imports` for `../app/**`, `../adapters/**`, `@aws-sdk/*`, `node:fs`, `fs`, and `no-restricted-syntax` for `NewExpression[callee.name='Date']` and `MemberExpression[object.name='Date']`. Ignore `eslint-fixtures/` in the normal lint run.
    - `eslint-fixtures/imports-sdk.ts`, `uses-date.ts` and `imports-app.ts`; `src/purity-lint.test.ts` runs the ESLint Node API with the package config on each and asserts the rule IDs; one clean fixture asserts zero messages.
    - _Requirements: 5.9, 16.15; design "Module dependencies"_

  - [x] 1.3 Define `app/ports.ts`
    - `MetaStore` (`get` with `consistent`, `putPointerIfProjectActive` returning `'written' | 'exists' | 'projectGone' | 'existsAndProjectGone'`, `queryGsi1`), `BlobStore` (`get` returning `null` on missing, `putIfAbsent` returning `'written' | 'exists'`, `deleteWritten`), `Clock` (fixed-width `nowIso`), `IdSource`, `Logger`, and `StoreUnavailableError`. No scan, update or delete method on `MetaStore`.
    - _Requirements: 6.3, 6.4, 6.7, 6.8_

  - [x] 1.4 Build the labeled in-memory fakes and the arbitraries
    - `src/testing/in-memory-meta.ts`: a labeled fake of both tables with conditional `Put`, the pointer transaction with the project `ConditionCheck` (`attribute_exists(PK)` and not `deleting = true`) evaluated in item order `[pointer, project]`, GSI1 ordering on `GSI1SK`, `Limit`/`LastEvaluatedKey`, a `setDeleting(projectId)` hook, a call log, a byte-stable `snapshot()` and fault injection (`StoreUnavailableError` per call).
    - `src/testing/in-memory-blob.ts`: a labeled fake with `If-None-Match` semantics, injectable `412` and `409` outcomes (both mapped to `'exists'`), a call log of `get` keys, `snapshot()` and fault injection.
    - `src/testing/arbitraries.ts`: Run_Snapshot generators built on `@simtj/contracts/testing` that draw each Comparability_Fields member, `interventionsChecksum`, `scenarioId`, `scenarioVersionId` and `routability` independently equal to the baseline or different, metric values from 0 to `MAX_METRIC_VALUE` with forced zeros at a 10% rate; Demand_Snapshot, Input_Set and byte-level defect injection generators.
    - Example tests for each fake: conditional put twice gives `'exists'`, a deleting project gives `'projectGone'`, injected 409 gives `'exists'`, injected fault throws `StoreUnavailableError`.
    - _Requirements: 6.12, 15.1, 15.2; design "Testing Strategy" layers_

- [x] 2. Envelopes, caller, access, request validation and run item checks
  - [x] 2.1 Implement `http/envelope.ts`
    - `toErrorEnvelope(code, message, correlationId, fieldErrors?)` with status and `retryable` from `ERROR_CODE_TABLE` and a fixed message table (`"Not found."` for every 404), and `httpResponse(status, body, correlationId)` setting the `X-Correlation-Id` header. No exception message, stack, S3 key, table name, ARN or AWS request ID reaches a body.
    - _Requirements: 1.10, 12.1, 12.3_

  - [x] 2.2 Implement the pure caller and correlation functions in `http/pipeline.ts`
    - `resolveCorrelationId(header, ids)` (contract UUID format or a fresh ID from `IdSource`), `parseGroups(claim)` (array or the API Gateway `"[a b]"` string form), `parseCaller(claims)` (`sub` UUID or `UNAUTHENTICATED`; `role` through `resolveRole`, `null` kept for step 2). Nothing reads headers, query or body for identity or role.
    - _Requirements: 1.9, 12.2, 15.3_

  - [x] 2.3 Write property test for error envelopes
    - **Property 24: Error envelopes follow the table and leak nothing**
    - **Validates: Requirements 1.10, 12.1**

  - [x] 2.4 Write property test for correlation IDs
    - **Property 25: The correlation ID is reused only when valid**
    - **Validates: Requirements 12.2**

  - [x] 2.5 Implement `http/endpoints.ts` and `access/decide-access.ts`
    - `COMPARISON_ENDPOINT_PERMISSIONS` as in design, the single exported map that the access tests import. `decideAccess` returns `FORBIDDEN` for a null role, `NOT_FOUND` when the target does not exist, and otherwise delegates to `authorize` with `isRunCreator: false`, mapping `reason` through `AUTHZ_REASON_ERROR_CODE`, so a non-member always gets `NOT_FOUND`.
    - Example tests: 3D Player member on `POST /comparisons` gets `FORBIDDEN`; non-member Scenario Runner gets `NOT_FOUND`; Admin non-member is allowed.
    - _Requirements: 1.6, 1.11, 1.12, 6.13, 13.3, 13.4, 15.3, 15.4_

  - [x] 2.6 Implement `request/validate-create.ts`
    - `validateCreateRequest(body)`: strict `parseContract('CreateComparisonRequest')` (undeclared keys at their path, `/comparisonRunIds` count bounds), then `DUPLICATE` at `/comparisonRunIds/<k>` for each repeat or baseline entry in request order, then `kind = comparisonKind ?? 'STREET_CHANGE'` and `sortedCandidateIds` in UTF-16 code unit order after validation succeeds.
    - _Requirements: 1.2, 1.3, 1.4, 16.22_

  - [x] 2.7 Write property test for invalid create bodies
    - **Property 15: Invalid create bodies fail at the right path**
    - **Validates: Requirements 1.2, 1.3, 1.4**

  - [x] 2.8 Implement `eligibility/run-items.ts`
    - `checkRunItems` with the three ordered rules of design "Run eligibility": missing or non-visible run → `NOT_FOUND` with no field error; another visible project → `RUN_PROJECT_MISMATCH` at each request path; non-`SUCCEEDED` → `RUN_NOT_SUCCEEDED` with `"Run status is <status>."`. Candidates are returned in sorted order.
    - _Requirements: 1.7, 1.8, 2.1_

  - [x] 2.9 Write property test for run item checks
    - **Property 16: Run item checks hide foreign runs and name visible problems**
    - **Validates: Requirements 1.7, 1.8, 2.1**

- [x] 3. Artifact and demand manifest verification
  - [x] 3.1 Implement `eligibility/run-artifacts.ts`
    - `verifyRunArtifacts` over bytes, checks in the `RunArtifactCheckName` order (`MANIFEST_MISSING`, `MANIFEST_CHECKSUM` when `resultManifestChecksum` is set (SC-5), `MANIFEST_CONTRACT`, `MANIFEST_RUN_FIELDS`, `METRICS_KEY`, `METRICS_MISSING`, `METRICS_CHECKSUM`, `METRICS_CONTRACT`, `METRICS_RUN_ID`), stopping at the first failure. Metric values leave only through `VerifiedRun.metrics`.
    - _Requirements: 2.2, 2.3, 2.4, 2.5, 2.6, 2.7_

  - [x] 3.2 Write property test for run artifact verification
    - **Property 17: Artifact verification reports the first failed check**
    - **Validates: Requirements 2.2, 2.3, 2.4, 2.5, 2.6**

  - [x] 3.3 Implement `eligibility/demand-manifest.ts`
    - `verifyDemandManifest` with checks in `DemandCheckName` order: pointer exists and is `READY` with `manifestS3Key` equal to `demandManifestKey(...)`, bytes exist and hash to `DemandPointer.manifestChecksum`, `parseContract('DemandRevisionManifest')` passes, manifest `demandRevisionId` and `networkRevisionId` equal the run values.
    - _Requirements: 16.11, 16.12_

  - [x] 3.4 Write property test for demand manifest verification
    - **Property 18: Demand manifest verification reports the first failed check**
    - **Validates: Requirements 16.11, 16.12**

- [x] 4. Input_Set and comparison ID
  - [x] 4.1 Implement `identity/comparison-id.ts`
    - `buildInputSet` (sorted candidates, defaulted kind, `COMPARISON_ALGORITHM_VERSION`, no `requireComparable`) and `deriveComparisonId` = `cmp-` + first 26 characters of `sha256Hex(utf8(canonicalJson(s)))`, using the shared helpers only.
    - _Requirements: 6.1, 16.10_

  - [x] 4.2 Write property test for comparison IDs
    - **Property 14: comparisonId depends only on the Input_Set**
    - **Validates: Requirements 6.1**

- [x] 5. Comparison_Engine and Kind_Classifier
  - [x] 5.1 Implement `engine/deltas.ts`
    - `computeDeltaEntry`: `delta = normalizeZero(candidate − baseline)`, `deltaPercent = baseline === 0 ? null : normalizeZero((delta / baseline) * 100)` in the RF-06 operation order, `unit` from `METRIC_UNITS`, `betterDirection` from `BETTER_DIRECTION`, values unrounded. `outcomeOf` by exact sign: `UNCHANGED` for 0, `IMPROVED` when the sign matches the direction, `REGRESSED` otherwise, no tolerance band (A-08).
    - Example tests: baseline 0 for each metric gives `null`; equal values give `UNCHANGED` with `delta` `0`, not `-0`, in the canonical JSON.
    - _Requirements: 5.2, 5.3, 5.4, 5.5, 5.6, 5.7_

  - [x] 5.2 Implement `engine/classify-kind.ts`
    - `differingFields` over `DEMAND_COMPARABILITY_FIELDS` (`sumoVersion` from the manifest, `interventionsChecksum` from the version, the rest from the `Run`) and `classifyComparisonKind` with the three rows of design "Kind_Classifier".
    - _Requirements: 16.1, 16.2, 16.3_

  - [x] 5.3 Write property test for the Kind_Classifier
    - **Property 8: The Kind_Classifier follows the D-14 rule**
    - **Validates: Requirements 16.4, 16.1, 16.2, 16.3**

  - [x] 5.4 Implement `engine/disclosures.ts`
    - `buildDisclosures`: per sorted candidate, `SAME_SCENARIO_VERSION` then `UNROUTABLE_TRIPS_DIFFER` with both runs' `Trips` from `routability`. `buildLimitations`: one `SINGLE_SEED` with the seed when every compared run shares it.
    - _Requirements: 4.1, 4.2, 4.3, 8.2_

  - [x] 5.5 Implement `engine/provenance.ts`
    - `buildProvenance` (baseline `BASELINE` first, then sorted candidates `CANDIDATE`, every field of design "Disclosures, limitations, provenance") and `buildDemandTotals` (same run order, `odTotalsByVehicleClass` copied unchanged, manifest key and checksum from the Demand_Snapshot).
    - _Requirements: 7.1, 7.2, 16.13_

  - [x] 5.6 Implement `engine/compare-runs.ts`
    - `compareRuns(baseline, candidates, options)` with the eight steps of design "Comparison_Engine": sort candidates by `runId`, field values, `STREET_CHANGE` mismatches in `COMPARABILITY_FIELDS` order and `comparable = mismatches.length === 0`, `DEMAND` classification with `INCOMPARABLE_RUNS` before `DEMAND_REVISION_NOT_DIFFERENT` (SC-6), deltas only when comparable in candidate then `D02_METRICS` order, disclosures, limitations, provenance, demand totals only for `DEMAND`, `comparisonKind` = requested kind. No mutation of inputs.
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 5.1, 16.5, 16.6, 16.7, 16.8, 16.10_

  - [x] 5.7 Write property test for the comparability gate
    - **Property 1: The comparability gate is exact**
    - **Validates: Requirements 3.7, 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 16.5**

  - [x] 5.8 Write property test for incomparable inputs
    - **Property 2: Incomparable inputs produce no deltas**
    - **Validates: Requirements 3.8, 3.5**

  - [x] 5.9 Write property test for delta antisymmetry
    - **Property 3: Swapping baseline and candidate negates every delta**
    - **Validates: Requirements 5.8**

  - [x] 5.10 Write property test for engine determinism
    - **Property 4: The engine is deterministic and ignores candidate order**
    - **Validates: Requirements 5.9**

  - [x] 5.11 Write property test for demand determinism
    - **Property 9: Demand comparisons are deterministic and ignore candidate order**
    - **Validates: Requirements 16.15, 16.14**

  - [x] 5.12 Write property test for delta entries
    - **Property 10: Delta entries follow the formula and the outcome rule**
    - **Validates: Requirements 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 2.7**

  - [x] 5.13 Write property test for disclosures and limitations
    - **Property 11: Disclosures and limitations are exact and change nothing else**
    - **Validates: Requirements 4.1, 4.2, 4.3, 8.2**

  - [x] 5.14 Write property test for provenance
    - **Property 12: Provenance covers every run in order**
    - **Validates: Requirements 7.1, 7.2, 8.1, 16.13**

  - [x] 5.15 Write the algorithm snapshot and engine example tests
    - `src/engine/algorithm.snapshot.json` with `COMPARISON_ALGORITHM_VERSION`, `BETTER_DIRECTION`, `DISCLOSURE_CODES`, `LIMITATION_CODES` and `compareRuns` output on 3 fixed inputs; `algorithm-drift.test.ts` fails when any of them changes while the version is unchanged (R-05).
    - Examples: `demandRevisionId` differs under `STREET_CHANGE` → mismatch; same input under `DEMAND` → deltas; `interventionsChecksum` differs under `DEMAND` → `INCOMPARABLE_RUNS` rejection.
    - _Requirements: 3.4, 16.5, 16.6, 16.7; design R-05_

- [x] 6. List sort key, page tokens and the request log
  - [x] 6.1 Implement `listing/sort-key.ts`
    - `tieKey` (hex nibble complement `c → 15 − c` over the `comparisonId` hex part) and `pointerSortKey(createdAt, comparisonId)` = `${createdAt}#${tieKey(id)}`, so a descending query gives `createdAt` descending and `comparisonId` ascending.
    - _Requirements: 13.1_

  - [x] 6.2 Implement `listing/page-token.ts`
    - `encodePageToken` = unsigned `base64url(canonicalJson({ v: 1, projectId, lastKey }))` (SC-8); `decodePageToken(token, projectId)` returns the key, or `INVALID` when decoding fails, `projectId` differs or `lastKey.GSI1PK` names another partition. Tokens are at most 2,048 characters.
    - _Requirements: 13.2, 13.5_

  - [x] 6.3 Write property test for page tokens
    - **Property 23: Page tokens round-trip and reject everything else**
    - **Validates: Requirements 13.5**

  - [x] 6.4 Implement `app/log.ts`
    - `RequestLog`, `ComparisonFailureCategory`, `hashSubject(sub)` = `'sha256:'` + 16 hex characters, and `buildRequestLog` as an allowlist that drops every key outside `RequestLog`.
    - _Requirements: 2.6, 12.3, 12.4, 12.5, 16.12_

  - [x] 6.5 Write property test for log lines
    - **Property 26: Log lines carry only allowlisted fields**
    - **Validates: Requirements 12.5**

- [x] 7. Checkpoint: pure core
  - Run `pnpm --filter @simtj/comparison test`, `typecheck` and `lint`, and confirm the purity lint fixtures fail as asserted. Ensure all tests pass, ask the user if questions arise.

- [x] 8. App orchestration
  - [x] 8.1 Implement `app/pointer.ts`
    - Strict `ComparisonPointerItem` Zod schema from contract primitives, `pointerKey(comparisonId)` (`COMPARISON#<id>` / `META`), `buildPointerItem` (the only builder; `GSI1PK = PROJECT#<projectId>#COMPARISONS`, `GSI1SK = pointerSortKey(...)`, `ProjectItemsPK` under `PROJECT_ITEMS_PK_ATTRIBUTE` = `projectItemsPartitionValue(projectId)`, `createdBy` = Caller_Subject, `resultS3Key`, `resultChecksum`) and `toSummary` with exactly the `ComparisonSummary` keys.
    - Unit test: `buildPointerItem` sets `ProjectItemsPK` (geo X-16); `toSummary` drops `createdBy` and `resultS3Key`.
    - _Requirements: 6.4, 6.14, 13.1, 13.6, 16.10_

  - [x] 8.2 Implement `runPipeline`, `readBody` and `loadVisibility` in `http/pipeline.ts`
    - Steps 1 to 6 of design "Http_Pipeline" in order: correlation ID, caller (401, null role → 403 before any read), raw body length after base64 decoding > `MAX_REQUEST_BODY_BYTES` → 413 before `JSON.parse`, path, query and body schemas → 400, `loadVisibility` (`PROJECT#<p>/META`, `MEMBER#<sub>` for non-Admin, `deleting = true` counts as absent) → 404 `"Not found."`, `decideAccess` with the endpoint permission → 403. The pipeline never reads `createdBy` for access.
    - _Requirements: 1.5, 1.6, 1.9, 1.11, 1.12, 6.14, 12.2, 13.3, 13.4, 15.3_

  - [x] 8.3 Implement `app/create-comparison.ts`
    - Steps 1 to 9 of design "Create service": run items in parallel `GetItem` and `checkRunItems`; `deriveComparisonId` and a consistent pointer read; replay path with SC-4 (`requireComparable` on a stored incomparable result → 409); artifact, scenario version (`VERSION` check) and, for `DEMAND`, demand manifest verification after Requirements 1 and 2; `compareRuns` and the 3.9, 16.7, 16.8 gates with `COMPARABILITY_MISMATCH` or `DEMAND_REVISION_NOT_DIFFERENT` at request paths; assembly with `labels` `[SIMULATED, SYNTHETIC_DEMAND]`, `correlationId`, `createdAt` and `parseContract('ComparisonResult')`; `utf8(canonicalJson(result))` to `putIfAbsent` first; on `'exists'` read, verify and adopt the existing bytes; then `putPointerIfProjectActive` with the `'written'`, `'exists'`, `'projectGone'` (delete only an object this request wrote, log a failed delete as `STORE_UNAVAILABLE`, still 404) and `'existsAndProjectGone'` branches; `StoreUnavailableError` → 503.
    - _Requirements: 1.1, 2.2, 2.6, 3.9, 3.10, 6.2, 6.3, 6.4, 6.5, 6.6, 6.7, 6.14, 6.15, 8.1, 12.3, 16.7, 16.8, 16.9, 16.10, 16.11, 16.12, 16.13, 16.14_

  - [x] 8.4 Write property test for the demand gate
    - **Property 13: The demand gate accepts only pure demand differences**
    - **Validates: Requirements 16.6, 16.7, 16.8**

  - [x] 8.5 Write example tests for `createComparison`
    - Duplicate request from another user returns 200 with the original `createdBy`; S3 412 path and S3 409 path adopt the existing object; pointer condition failure returns the winner's result with 200; project `ConditionCheck` cancellation deletes only an object this request wrote; each `RunArtifactCheckName` appears once in a log assertion with the `runId` and no metric value; huge `deltaPercent` gives 500 `RESULT_CONTRACT_INVALID` until CR-04 (R-07).
    - _Requirements: 2.6, 6.2, 6.5, 6.6, 6.15, 12.4, 12.5_

  - [x] 8.6 Implement `app/get-comparison.ts`
    - `checkStoredResult` (pure: `MISSING`, `CHECKSUM` against `resultChecksum`, `CONTRACT`, `IDENTITY` for `comparisonId` and `projectId`) and `getComparison`: missing pointer → the same 404 as a non-visible project; visibility and `comparison.view` with the pointer's `projectId` before any `GetObject`; any failed check → 500 with no partial body and log category `COMPARISON_ARTIFACT_INVALID`.
    - _Requirements: 6.9, 6.10, 6.11, 6.13_

  - [x] 8.7 Write property test for stored result integrity
    - **Property 21: Stored results are returned only when intact**
    - **Validates: Requirements 6.9, 6.11**

  - [x] 8.8 Implement `app/list-comparisons.ts`
    - `listComparisons`: `queryGsi1` with `GSI1PK = PROJECT#<projectId>#COMPARISONS`, `forward: false`, `limit: MAX_COMPARISON_LIST_PAGE`, `startKey` from `decodePageToken` (`INVALID` → 400 at `/nextToken`); `nextToken` exactly when `lastKey` is returned; items through `toSummary`; response through `parseContract('ComparisonListResponse')`.
    - Examples: 51 pointers give two pages; a `createdAt` tie orders by `comparisonId` ascending; a token from another project gives `VALIDATION_ERROR` at `/nextToken`.
    - _Requirements: 13.1, 13.2, 13.5, 13.6_

- [x] 9. AWS adapters
  - [x] 9.1 Implement `adapters/dynamodb.ts`
    - `MetaStore` over `@aws-sdk/lib-dynamodb`: `GetItem` (consistent option), `putPointerIfProjectActive` as one `TransactWriteItems` of the pointer `Put` (`attribute_not_exists(PK)`) and the `ConditionCheck` on `PROJECT#<projectId>/META` (`attribute_exists(PK) AND (attribute_not_exists(deleting) OR deleting <> :true)`), reading `CancellationReasons` in item order `[pointer, project]`; `Query` on `GSI1`. No `BatchGetItem`, `UpdateItem`, `DeleteItem` or `Scan`. Default SDK retries only; every call takes the handler's `AbortSignal`; any other SDK error throws `StoreUnavailableError`. Depends on the G-02 and G-11 Request_Register rows for dev wiring only.
    - _Requirements: 6.4, 6.7, 12.6, 13.1_

  - [x] 9.2 Implement `adapters/s3.ts`
    - `BlobStore` over `@aws-sdk/client-s3`: `GetObject` (`NoSuchKey` → `null`), `PutObject` with `IfNoneMatch: '*'` (412 and 409 `ConditionalRequestConflict` → `'exists'`), and `deleteWritten` that refuses any key not matching the `comparisonResultKey` pattern. Same signal and error mapping as 9.1.
    - _Requirements: 6.3, 6.6, 6.7, 12.6_

  - [x] 9.3 Write adapter unit tests
    - With an injected SDK `send` stub: transaction cancellation reasons map to each of the four `putPointerIfProjectActive` outcomes; 412 and 409 map to `'exists'`; throttling and 5xx throw `StoreUnavailableError`; `deleteWritten` rejects a run output key.
    - _Requirements: 6.3, 6.4, 6.7_

  - [x] 9.4 Write the credential-free integration test
    - `services/comparison/test/local/compose.yaml` with DynamoDB Local and an S3-compatible endpoint, both pinned by digest; `tables.ts` creating the Projects_Table and Simulations_Table key schemas with `GSI1`. `vitest.integration.config.ts` runs only `*.integration.test.ts` and starts with an `If-None-Match` self-test that marks the suite skipped with a stated reason when the endpoint does not honour it (R-09).
    - `create.integration.test.ts`: 6.3, 6.4 and 6.6 through the real adapters with fixture runs from `services/comparison/fixtures/` (derived from `fixtures/zona-rio/` and `simulation-lifecycle` fixture outputs, read only).
    - Run with `docker compose -f services/comparison/test/local/compose.yaml up -d --wait`, `pnpm --filter @simtj/comparison test:integration`, then `docker compose -f services/comparison/test/local/compose.yaml down`. The CI service containers are an `infra-agent` request.
    - _Requirements: 6.3, 6.4, 6.6, 12.7_

- [x] 10. Handler and handler-level properties
  - [x] 10.1 Implement `handler.ts`
    - Route dispatch for the three endpoints of `COMPARISON_ENDPOINT_PERMISSIONS` only; adapters, `Clock` and `IdSource` built from the environment once per container; an `AbortSignal` of remaining time minus 1 s; one `buildRequestLog` line per request with `durationMs`, status and failure category; the Lambda request ID as `requestId` and never in an envelope.
    - _Requirements: 6.8, 12.1, 12.3, 12.4_

  - [x] 10.2 Write the structure tests
    - `routes.test.ts` enumerates the handler route table and fails on any `PUT`, `PATCH` or `DELETE` (6.8); `endpoints.test.ts` asserts the access tests import `COMPARISON_ENDPOINT_PERMISSIONS` and that no other file declares a permission string for these routes (15.4).
    - _Requirements: 6.8, 15.4_

  - [x] 10.3 Write property test for endpoint access
    - **Property 6: Endpoint access follows visibility first, then the Permission_Matrix**
    - **Validates: Requirements 15.1, 1.6, 1.9, 1.11, 1.12, 6.10, 13.3, 13.4, 15.3, 16.9**

  - [x] 10.4 Write property test for denied requests
    - **Property 7: Denied requests change nothing and read no run output**
    - **Validates: Requirements 15.2, 1.1**

  - [x] 10.5 Write property test for single storage per comparison
    - **Property 5: One stored object and one pointer per comparisonId**
    - **Validates: Requirements 6.12, 6.5, 6.14, 6.15, 16.10**

  - [x] 10.6 Write property test for requireComparable
    - **Property 19: requireComparable decides between a stored disclosure and a rejection**
    - **Validates: Requirements 3.9, 3.10**

  - [x] 10.7 Write property test for retries
    - **Property 20: Retries complete a half-written comparison**
    - **Validates: Requirements 6.6, 6.7**

  - [x] 10.8 Write property test for the comparison list
    - **Property 22: The comparison list is complete, ordered and minimal**
    - **Validates: Requirements 13.1, 13.2, 13.6**

  - [x] 10.9 Write property test for deleting projects
    - **Property 42: A deleting project gets no comparison**
    - **Validates: Requirements 1.6, 6.3, 6.4**

  - [x] 10.10 Write the handler fixture example tests
    - `APIGatewayProxyEventV2` fixtures: body exactly at `MAX_REQUEST_BODY_BYTES` and one byte over with invalid JSON (413 proves no parse); 3D Player member `POST` → 403; non-member Scenario Runner → 404; spoofed `X-User-Role` header and body `role` ignored; missing `sub` → 401; unrecognized `cognito:groups` → 403 with no store call; `GET` by ID happy path and missing ID; list happy path; a timeout from a slow fake → 503 with `retryable: true`.
    - _Requirements: 1.2, 1.5, 1.9, 1.11, 6.9, 6.10, 12.1, 13.1, 15.3_

- [x] 11. Checkpoint: comparison service
  - Run `pnpm --filter @simtj/comparison test`, `typecheck` and `lint`. Confirm Properties 1 to 26 and 42 ran. Ensure all tests pass, ask the user if questions arise.

- [x] 12. Feature skeleton and endpoints
  - [x] 12.1 Create the feature skeleton and the contract prerequisite test
    - Replace the repo-scaffold placeholder in `apps/web/src/features/comparison/` with `index.tsx` (default export `ComparisonFeature(props: FeatureEntryProps)`; `entry: 'scenarios'` renders the shell Not_Found_Page, SC-7), `views/ComparisonRoutes.tsx` with empty nested routes `comparisons` and `comparisons/:comparisonId`, and a README naming `comparison-agent`. Create the directories of design "Web feature".
    - `contract-prerequisites.test.ts` imports every contract name of task 1.1 plus `EvaluationReportSummary`, `EvaluationReportList`, `EvaluationRequestView`, `EvaluationRequestAccepted`, `CreateEvaluationRequest`, `EvaluationReport`, `MAX_EVALUATION_REPORTS_PAGE`, and the shell names `useCurrentRole`, `useCan`, `claimSimulatedLabel`, `announce`, `useT`, `defineEndpoint`, `ErrorMessage`, `formatNumber`, `formatDateTime`, `BANNED_WORDING`, failing with the gap ID of each missing one (G-01, G-03, G-05, G-12, CR-13).
    - _Requirements: 9.2, 13.7, 17.2_

  - [x] 12.2 Implement `api/endpoints.ts`
    - `defineEndpoint` for `comparisons.create` (`POST /comparisons`), `comparisons.get`, `comparisons.list` (with `nextToken`), `runs.listByScenario` (`GET /scenarios/{scenarioId}/runs`), `scenarios.list` and `versions.get`, each with request and response contracts. Only `GET` and `POST`.
    - _Requirements: 6.8, 9.1, 9.2, 10.1, 13.7_

  - [x] 12.3 Implement `report-panel/endpoints.ts`
    - `evaluation.list` (`?comparisonId=` → `EvaluationReportList`), `evaluation.get` (`EvaluationRequestView`), `evaluation.create` (`CreateEvaluationRequest` → `EvaluationRequestAccepted`, `Idempotency-Key` header). `requestId` parsed with the contract `req-` pattern.
    - _Requirements: 17.2, 17.3, 17.4, 17.13_

- [x] 13. Comparison_View pure models
  - [x] 13.1 Implement `model/format.ts`
    - `formatMetric`, `formatDelta`, `formatDeltaPercent` and `outcomeLabelKey` over the shell `formatNumber`: seconds 1 decimal, vehicles integer, stops 2 decimals, percent 1 decimal with "%", `null` → `percentNotAvailable`, `signDisplay: 'exceptZero'` for delta and percent, unit from `comparison.units.<unit>.one|other` with `Intl.PluralRules`.
    - _Requirements: 9.5, 9.6, 11.2, 17.5_

  - [x] 13.2 Implement `model/table-model.ts`
    - `buildComparisonTable` returns `null` when `comparable` is false; otherwise 5 rows in `D02_METRICS` order, a baseline column and per-candidate value, delta, percent and outcome cells in `comparisonRunIds` order, each copied from a delta entry with `sourceRunIds` and `unrounded`; caption "Comparison against baseline {baselineRunId}" or the `DEMAND` caption.
    - _Requirements: 7.3, 8.6, 9.3, 9.4, 9.5, 9.6, 11.1, 11.2, 16.17_

  - [x] 13.3 Write property test for the Comparison_Table model
    - **Property 29: The Comparison_Table copies and formats stored values**
    - **Validates: Requirements 9.3, 9.4, 9.5, 9.6, 11.2, 7.3, 8.6, 16.17**

  - [x] 13.4 Implement `model/controls.ts`
    - `deriveComparisonControls(canCreate)` with `runSelection`, `compare`, `compareDemand`, `roleNotice` and the literal `editOrDelete: false`.
    - _Requirements: 14.1, 14.2, 14.4, 14.6, 16.22_

  - [x] 13.5 Write property test for comparison controls
    - **Property 27: Comparison controls follow comparison.create**
    - **Validates: Requirements 14.1, 14.2, 16.22**

  - [x] 13.6 Implement `model/selection.ts`
    - `selectionReducer` (only `SUCCEEDED` runs, baseline never a candidate, at most `MAX_COMPARISON_RUNS` candidates), `defaultBaseline` (newest `SUCCEEDED` run of `v000001`, A-05) and `canSubmit`.
    - _Requirements: 9.1, 9.2_

  - [x] 13.7 Write property test for run selection
    - **Property 28: Run selection stays valid**
    - **Validates: Requirements 9.1, 9.2**

  - [x] 13.8 Implement `model/not-compared.ts`
    - `FIELD_LABEL_KEYS` for the five Comparability_Fields and `buildMismatchLines` with one `mismatchLine` per entry in order, durations as "{n} seconds".
    - _Requirements: 8.5_

  - [x] 13.9 Write property test for not-compared lines
    - **Property 31: Not-compared lines name every mismatch**
    - **Validates: Requirements 8.5**

  - [x] 13.10 Implement `model/notices.ts`
    - `buildNotices` in the fixed order `DEMAND_BANNER`, `SINGLE_SEED`, then per candidate `UNROUTABLE` (with `n` and `m` from the stored disclosure) and `SAME_VERSION`. No dismiss state.
    - _Requirements: 4.4, 8.4, 16.16_

  - [x] 13.11 Write property test for notices
    - **Property 32: Notices match the result**
    - **Validates: Requirements 4.4, 8.4, 16.16**

  - [x] 13.12 Implement `model/demand-totals.ts` (P1)
    - `buildDemandTotalsTable`: `null` unless `DEMAND`; columns in `provenance` order with `demandRevisionId` and source details; rows in `VEHICLE_CLASSES` order for classes non-zero in at least one entry; cells "{n} trips" or "Not in this demand revision" for 0 (SC-9). No arithmetic.
    - _Requirements: 16.18, 16.19, 16.20_

  - [x] 13.13 Write property test for the Demand_Totals_Table model
    - **Property 33: The Demand_Totals_Table copies stored totals**
    - **Validates: Requirements 16.18, 16.20**

  - [x] 13.14 Implement `model/lineage.ts` (P1)
    - `walkLineage(read, scenarioId, start, MAX_LINEAGE_DEPTH)` following `parentVersionId` to `v000001`, stopping on a failed read or the depth limit with `complete: false`, through an injected cached `VersionReader`; `nearestSharedAncestor` for candidates in the baseline's scenario.
    - _Requirements: 10.1, 10.3, 10.4_

  - [x] 13.15 Write property test for lineage chains
    - **Property 34: Lineage chains are complete or marked incomplete**
    - **Validates: Requirements 10.1, 10.3, 10.4**

  - [x] 13.16 Implement `model/list-model.ts`
    - `buildListRows(page, projectId)` with `comparisonId`, `createdAt`, baseline runId, candidate count, "Compared" or "Not compared", "Demand comparison" for `DEMAND`, and the detail link.
    - _Requirements: 13.7, 13.8, 16.21_

  - [x] 13.17 Write property test for list rows
    - **Property 35: List rows show the stored summary**
    - **Validates: Requirements 13.7, 16.21**

  - [x] 13.18 Implement `model/sentence.ts` and `model/announce-message.ts`
    - `differenceSentence(entry, t, locale)` with the `sentence.higher`/`sentence.lower` keys and the formatted absolute delta, `null` for `delta === 0`; `loadedAnnouncement(result, t)` with `announce.loaded` (`n = comparisonRunIds.length`) or `announce.notCompared` (`k = mismatches.length`).
    - _Requirements: 11.5, 11.7, 11.9_

  - [x] 13.19 Write property test for sentences and announcements
    - **Property 36: Sentences and announcements use the stored numbers**
    - **Validates: Requirements 11.5, 11.7**

  - [x] 13.20 Implement `model/banned-phrases.ts`
    - Re-export the shell `findBannedPhrases` when `shared/i18n` exports it (G-05); otherwise a local pure `containsBannedPhrase(text, phrases)` matching case-insensitively. The phrase list is always `BANNED_WORDING` imported from `apps/web/src/shared/i18n/banned-wording.ts`, split by locale; no phrase is declared in the feature.
    - _Requirements: 11.8, 16.23_

  - [x] 13.21 Write property test for banned phrase matching
    - **Property 30: Banned phrases are always found**
    - **Validates: Requirements 11.8**

- [x] 14. Report_Panel pure models
  - [x] 14.1 Implement `report-panel/panel-state.ts`
    - `PanelInput`, `ReportPanelState`, `REPORT_POLL_INTERVAL_MS = 2000` and `deriveReportPanelState` with the five ordered rules of design "State": controls from `canRequest` only, `FORBIDDEN` `POST` → `requestNotAllowed`, loading and empty lists, displayed `requestId` (selection, first summary or the `POST` result), status mapping (`QUEUED`/`RUNNING` → `inProgress`, `FAILED`, `INSUFFICIENT_DATA`, `SUCCEEDED` → `report` via `buildReportView`). Also `panelReducer` and `shouldPoll(state)`. Never reads `comparison` beyond `comparisonId`.
    - _Requirements: 17.1, 17.3, 17.4, 17.10, 17.11, 17.12, 17.14, 17.15, 17.16, 17.17_

  - [x] 14.2 Write property test for Report_Panel controls
    - **Property 37: Report_Panel controls follow evaluation.request**
    - **Validates: Requirements 17.12, 17.14, 17.15, 17.16, 17.17, 17.20**

  - [x] 14.3 Write property test for panel state by status
    - **Property 38: Panel state follows the displayed request status**
    - **Validates: Requirements 17.1, 17.10, 17.11**

  - [x] 14.4 Implement `report-panel/report-view.ts`
    - `buildReportView` (Findings in report order in one list through `model/format.ts` and `outcomeLabelKey`, evidence links `#run-<runId>` for each `evidenceRunIds` entry, candidates with `scenarioVersionIds`, `limitations`, `caveats`, `recommendation`, `demandKind`; `comparable: false` → no Findings and every `comparabilityNotes` entry) and `buildSummaryRows` (returned order, goal label or "No goal", locale name, `formatDateTime` in `America/Tijuana`).
    - _Requirements: 17.3, 17.5, 17.6, 17.7, 17.8, 17.9, 17.18_

  - [x] 14.5 Write property test for summary rows
    - **Property 39: Summaries keep their order and select the first**
    - **Validates: Requirements 17.3, 17.4**

  - [x] 14.6 Write property test for the report view
    - **Property 40: The report view copies Finding values and report fields**
    - **Validates: Requirements 17.5, 17.7, 17.8, 17.9, 17.18**

  - [x] 14.7 Implement `report-panel/request-body.ts`
    - `buildEvaluationRequest` (`comparisonId`, `locale`, `goal` only when non-null, parsed with `CreateEvaluationRequest`) and `createActivation(newKey)` returning one `Idempotency-Key` per activation (`crypto.randomUUID()` injected) that every Api_Client retry of that activation reuses.
    - _Requirements: 17.13_

  - [x] 14.8 Write property test for evaluation request bodies
    - **Property 41: Evaluation request bodies hold only the chosen fields**
    - **Validates: Requirements 17.13**

- [x] 15. Comparison_View and Report_Panel views
  - [x] 15.1 Implement `views/SourceDisclosure.tsx`
    - A `button` "Source" with `aria-expanded` and `aria-controls` toggling a details region with `runId`, `scenarioVersionId`, `resultManifestS3Key`, `metricsChecksum` and the unrounded value per source run; Enter and Space toggle, Escape closes and returns focus. Reused for demand column sources.
    - Tests: keyboard toggle, Escape focus return, details content from provenance.
    - _Requirements: 7.3, 11.4, 16.19; design R-04_

  - [x] 15.2 Implement `views/ComparisonTable.tsx`
    - HTML `table` from `buildComparisonTable` with `caption`, `th scope="col"`, `th scope="row"`, a Source control on every numeric cell, `differenceSentence` as `aria-describedby` of each outcome cell, one cell class for every outcome, and `id="run-<runId>"` with `tabIndex={-1}` on the baseline and candidate headers (SC-14). No sort, filter, collapse or hide control; `UNROUTABLE` notices inside the candidate's header group.
    - Tests: caption text, scope attributes, "312.4 seconds" style text, no filter control, "Better" and "Worse" with the same class.
    - _Requirements: 4.4, 7.3, 9.3, 9.6, 9.7, 11.1, 11.2, 11.3, 11.7, 16.17_

  - [x] 15.3 Implement `views/RunPicker.tsx`
    - Scenario `select` from `scenarios.list`, run table from `runs.listByScenario` with "Load more", baseline radio group and candidate checkboxes enabled only for `SUCCEEDED` rows, rendered only when `deriveComparisonControls(useCan('comparison.create'))` allows, otherwise the role notice. "Compare" sends `STREET_CHANGE`, "Compare demand revisions" sends `DEMAND`; on 200 or 201 navigate to `/projects/{projectId}/comparisons/{comparisonId}` with the result in router state; on an error `ErrorMessage` with `correlationId`, `INCOMPARABLE_RUNS` field errors as lines from `FIELD_LABEL_KEYS`.
    - Tests: `POST` body for both buttons, navigation, `FORBIDDEN` shows no result, `INCOMPARABLE_RUNS` lines.
    - _Requirements: 3.9, 9.1, 9.2, 9.8, 14.1, 14.2, 14.5, 16.22_

  - [x] 15.4 Implement `views/ComparisonList.tsx`
    - Rows from `buildListRows` linking to the detail route, "Demand comparison" next to "Compared", `list.empty` for an empty first page, "Load more" with `nextToken`, an empty last page handled.
    - Tests: empty list text, `DEMAND` label, link targets.
    - _Requirements: 13.7, 13.8, 16.21_

  - [x] 15.5 Implement `views/DemandTotalsTable.tsx` (P1)
    - HTML `table` from `buildDemandTotalsTable` with `caption`, `th scope="col"` headed by `demandRevisionId` with a Source disclosure (`demandRevisionId`, `zoneSetRevisionId`, manifest S3 key, manifest checksum), `th scope="row"` per Vehicle_Class.
    - _Requirements: 16.18, 16.19, 16.20_

  - [x] 15.6 Implement `views/LineagePanel.tsx` (P1)
    - One `LineageChain` ordered list per provenance entry from `walkLineage` with a per-view version cache through `versions.get`, focusable version links, "AI-suggested, approved by user" for `createdBy.kind === 'AI_APPROVED'`, the nearest shared version named, "Lineage incomplete" on a failed read or depth limit. Rendered independently of the table.
    - Tests: AI mark, incomplete chain keeps the table rendered.
    - _Requirements: 10.1, 10.2, 10.3, 10.4, 11.4_

  - [x] 15.7 Implement the Report_Panel views
    - `report-panel/ReportPanel.tsx` (lazy export with `ReportPanelProps`, a local error boundary, `panelReducer` over the three endpoints, polling of `evaluation.get` every `REPORT_POLL_INTERVAL_MS` while `shouldPoll`, stopped on terminal status, unmount and selection change, one summary refetch on `SUCCEEDED`, `announce(t('evaluation.inProgress'))` once per transition into `inProgress`), `SummaryList.tsx` (buttons with `aria-pressed`), `ReportView.tsx` (`evaluation.label` above the narrative, Findings in one list with one class, evidence `a` links to `#run-<runId>` that move focus to the column header, comparability notes, limitations, caveats, recommendation), `RequestControls.tsx` (native `button` disabled while in flight, labeled locale and goal `select`s, rendered only with `evaluation.request`).
    - Tests: list URL, `POST` body and `Idempotency-Key`, polling with fake timers stops on `SUCCEEDED`, one `announce` call, `FAILED` and `INSUFFICIENT_DATA` message and `correlationId`, `FORBIDDEN` shows `evaluation.requestNotAllowed`, evidence link focus.
    - _Requirements: 17.2, 17.3, 17.4, 17.6, 17.7, 17.8, 17.9, 17.10, 17.11, 17.12, 17.13, 17.14, 17.15, 17.16, 17.18_

  - [x] 15.8 Implement `views/ComparisonDetail.tsx` and `views/ReportPanelSlot.tsx`
    - Detail: result from router state or `comparisons.get`; header with `comparisonId` and `createdAt` (`formatDateTime`, `America/Tijuana`); `claimSimulatedLabel('comparison')` on mount and release on unmount; notices from `buildNotices` above the table; either `ComparisonTable` and `DemandTotalsTable` or the "Not compared" heading with `buildMismatchLines` and no table, delta or per-run metric value; Source details (IDs only) and `LineagePanel` in both states; `announce(loadedAnnouncement(...))` once on load; `ErrorMessage` for `NOT_FOUND`. Slot: `ReportPanel` beside the displayed comparison with `tableVisible`, the displayed `comparisonId` and a deep-frozen `comparison`.
    - Tests: Label_Bar shows "Simulated" and "Synthetic demand", header fields, "Not compared" renders no table, panel present in both states, comparison still rendered after a panel 403 and a panel render exception.
    - _Requirements: 7.4, 8.3, 8.4, 8.5, 8.6, 11.5, 16.16, 17.1, 17.11, 17.16_

- [x] 16. Catalog keys, copy check, wiring and accessibility
  - [x] 16.1 Write `catalog-keys.ts` and the catalog key test
    - `COMPARISON_MESSAGE_KEYS` and `EVALUATION_MESSAGE_KEYS` typed as `MessageKey[]`, listing every key the feature uses. `catalog-keys.test.ts` asserts each key exists with a non-empty value in both `en-US.json` and `es-MX.json`, equal placeholder sets per key, the `en-US` values of every quoted requirement string, and the fixed `es-MX` values of `roleNotice`, `demandBanner`, the sentence form and `evaluation.requestNotAllowed`. Missing keys and values go into the catalog request to `web-shell-agent`; this task writes no catalog value.
    - _Requirements: 4.4, 11.9, 14.2, 16.16, 16.23, 17.6, 17.15_

  - [x] 16.2 Write `copy-check.test.ts`
    - Fails when any `en-US` value in the `comparison` or `evaluation` namespace contains an `en-US` part phrase, or any `es-MX` value an `es-MX` part phrase, case-insensitively, through `model/banned-phrases.ts`; also scans string literals in non-test files under `features/comparison/` with the TypeScript compiler API. Includes a `DEMAND` banner check per locale.
    - _Requirements: 11.8, 16.23_

  - [x] 16.3 Wire `index.tsx` and `views/ComparisonRoutes.tsx`
    - `comparisons` renders `ComparisonList` and, when allowed, `RunPicker`; `comparisons/:comparisonId` renders `ComparisonDetail`. Routes assume the G-03 shell mount `/projects/:projectId/comparisons/*`.
    - _Requirements: 9.2, 13.7, 14.3_

  - [x] 16.4 Write the per-Role render tests
    - `roles.test.tsx` renders the Comparison_View and the Report_Panel once per Role from `PERMISSION_MATRIX`: fails if run selection, "Compare" or "Compare demand revisions" is present without `comparison.create` or absent with it, and if "Request evaluation" is present without `evaluation.request` or absent with it. Compares the read-only DOM of a 3D Player and a Scenario Runner on the same result (list, table, Source, lineage, notices) for equality, and asserts no edit, delete or re-run control for any Role.
    - _Requirements: 14.1, 14.3, 14.4, 14.8, 17.14, 17.20_

  - [x] 16.5 Write the feature static checks
    - `static.test.ts` under `features/comparison/` fails on: `fetch(` anywhere in the feature; a role read from route params, storage or a response body; a local grant table or `PERMISSION_MATRIX` copy; a declared banned phrase array; arithmetic operators applied to delta, metric, Finding or demand total values outside `model/format.ts`; a sibling feature import.
    - _Requirements: 9.4, 14.6, 16.20, 17.5, 17.17_

  - [x] 16.6 Write the browser accessibility and keyboard tests
    - `*.browser.test.tsx` under the feature: axe-core with WCAG 2.2 AA rules including `color-contrast` on run selection, comparable, not-compared and error states; the 3D Player read-only state and the Comparison_List in both locales; a `DEMAND` result in both locales; the six Report_Panel states (report, in-progress, failed, insufficient-data, not-comparable, request-not-allowed) in both locales with `EvaluationRequestView` fixtures. Keyboard-only paths with visible focus for run selection, "Compare", every Source control, the Lineage_Panel, the summary list, "Request evaluation", the selectors and evidence links. Zero violations.
    - Verify: `pnpm --filter @simtj/web test:browser` exits 0.
    - _Requirements: 11.4, 11.6, 14.7, 16.24, 17.18, 17.19_

- [x] 17. Evidence
  - [x] 17.1 Write `services/comparison/EVIDENCE.md` and the latency harness
    - `latency.integration.test.ts` runs at least 20 `POST /comparisons` with 1 baseline and `MAX_COMPARISON_RUNS` candidates from `services/comparison/fixtures/` against the local endpoints of task 9.4 and prints p50, p95 and the sample count. `EVIDENCE.md` has a row per measurement (date, environment, hardware, commit SHA, sample count, p50, p95, cold starts) with the 2,000 ms target labeled a hypothesis; the local row is labeled local. The `dev` row is filled by a human after an approved deploy, or the PR states it as a blocker.
    - _Requirements: 12.7; design R-08_

  - [x] 17.2 Write the `EVIDENCE.md` check
    - `evidence-doc.test.ts` fails when a target row has no measured value and is not labeled "hypothesis", or when a measured row lacks date, environment, commit SHA or sample count.
    - _Requirements: 12.7_

- [x] 18. G4 fixture tests
  - [x] 18.1 Write the service G4 test
    - `g4.test.ts` through the real `handler` with the in-memory stores seeded from committed run fixtures under `services/comparison/fixtures/` (run items, `manifest.json`, `metrics.json`, scenario versions derived from the Zona Río fixture runs): one comparable pair returns 201 with 5 deltas and `outcome` values; one pair with a different `seed` is stored with `comparable: false`, a `seed` mismatch and `deltas: []`; the same pair with `requireComparable: true` returns 409 and writes nothing. Both responses are committed as `fixtures/responses/*.json` and asserted byte-equal.
    - _Requirements: 3.5, 3.9, 3.10, 5.1, 6.4, 7.2, 8.1_

  - [x] 18.2 Write the web G4 test
    - `g4-flow.test.tsx` with `msw` fakes serving the 18.1 response fixtures: the comparable result shows the Comparison_Table with deltas and Source controls; the incomparable result shows "Not compared" with the "random seed differs" line and no table, delta or metric value; the Label_Bar shows "Simulated" and "Synthetic demand" in both.
    - _Requirements: 8.3, 8.5, 8.6, 9.3_

- [-] 19. Gate G4 checkpoint
  - On a clean clone, run `pnpm install --frozen-lockfile`, `pnpm build`, `pnpm test`, `pnpm lint`, `pnpm typecheck`, `pnpm --filter @simtj/comparison test` and `pnpm --filter @simtj/web test:browser`. Confirm in the PR that the G4 tests of tasks 18.1 and 18.2 passed against committed run fixtures and in-memory stores, with no deployment: two comparable runs show deltas, and incomparable runs are disclosed, not compared. Record the property count that ran (44, with Properties 43 and 44 of task 20), the axe violation counts and the `EVIDENCE.md` numbers as measured, and report the integration suite as run or skipped with its stated reason. List every open request (G-01 to G-05, G-08 to G-12, the steering ownership row) and report only what actually ran. Ensure all tests pass, ask the user if questions arise.

- [x] 20. Named runs, glance cards, charts and the modal Report_Viewer (Requirement 18, amended 17.1, A-21)
  - [x] 20.1 Implement the run labels
    - `model/run-labels.ts` (`parseVersionNumber`, `runLabelFor`, `buildRunLabels`, `unnamedRun`), `api/run-names.ts` (`createRunNameSource` over the new `scenarios.get` and `runs.get` endpoints, one cached read per ID, every failure → `null`) and `views/run-labels.tsx` (`RunLabelsProvider`, `useRunLabel`, `useComparisonRunLabels`, progressive `useRunRefs` and `useScenarioNames`). Labels in the detail title, run cards, table caption and headers, provenance, Lineage_Panel, Demand_Totals_Table, "Not compared" lines, Report_Viewer versions and Findings; the Comparison_List shows the baseline and first candidate by label ("{first} and {n} more").
    - Tests: list IDs first, then labels, one read per run and scenario; a failed run or scenario read keeps the ID; the Report_Viewer versions keep the runId form after a failed read.
    - _Requirements: 18.1, 18.2, 18.9_
  - [x] 20.2 Write property test for run labels
    - **Property 43: Run labels name the scenario and version, or keep the runId**
    - **Validates: Requirements 18.1, 18.2**
  - [x] 20.3 Implement the run cards, glance cards and charts
    - `views/RunCards.tsx`; `model/glance.ts` and `views/GlanceSection.tsx` (one outcome-text class, tone classes only add color); `views/charts/scale.ts`, `chart-model.ts` (`PERCENT_FLOOR = 1`, `null` percent → no bar, `null` charts when not comparable), `PercentChart.tsx` and `ValuesChart.tsx` (`figure`, `figcaption`, `aria-hidden` SVG, theme classes, no `style`). `ComparisonDetail` order: title, notices, run cards, glance, charts, full-width table, bottom row (provenance, demand totals, lineage | Report_Panel from `lg`).
    - Tests: two figures with captions and `aria-hidden` SVGs before the table; no figure and no glance section in the "Not compared" state; glance outcome texts in report order with one class.
    - _Requirements: 18.3, 18.4, 18.5, 18.6, 18.7, 18.8, 18.10_
  - [x] 20.4 Write property test for the charts
    - **Property 44: Charts draw every stored entry on a symmetric scale with a 1% floor**
    - **Validates: Requirements 18.5, 18.6, 18.7, 18.8**
    - Examples: the ±1% floor with -0.5% and +0.25% entries, a `null` percent draws no bar, two candidates with run labels in `comparisonRunIds` order, label truncation.
  - [x] 20.5 Implement the compact Source button
    - `SourceDisclosure` `label` prop: an info-icon `button` with `aria-label` and tooltip `comparison.source.buttonFor` ("Source: {metric}, {column}") on every Comparison_Table numeric cell; same details region and keyboard behavior.
    - Tests: 10 named Source buttons in the fixture table, names for a baseline and a candidate cell; browser keyboard test updated to the named buttons.
    - _Requirements: 7.3, 18.10_
  - [x] 20.6 Implement the modal Report_Viewer
    - `report-panel/ReportDialog.tsx` (native `<dialog>`, `showModal()`, title focus, `dialog-focus.ts` `wrapTab`, Escape and Close, scrolling body) and the Report_Panel "Open report" control; focus returns to "Open report" after close; an evidence link closes the viewer, then focuses `run-{runId}`; `ReportView` text-only narrative paragraphs (`paragraphsOf`), named versions, Findings table in D-02 order (`findingsInD02Order`) with display rounding only.
    - Tests: the panel holds no report body until "Open report"; dialog named "Evaluation report" opens with focus on its title; Tab and Shift+Tab wrap; Close and Escape return focus; evidence link closes and focuses the column header; HTML in the narrative stays text; the boundary test opens the viewer first; browser axe and keyboard tests cover the open viewer.
    - _Requirements: 17.1, 17.5, 17.6, 17.7, 17.8, 17.18, 17.19_
  - [x] 20.7 Replace the hand-built SVG charts with compact, animated Recharts charts (A-22)
    - Recharts 3.11.3 (MIT) imported only from `views/charts/`. `chart-model.ts` (pure): symmetric domain and five ticks, `labelText` with the outcome text, `OUTCOME_FILL` / `CANDIDATE_FILL` token classes with opacity steps, `PERCENT_LAYOUT` (150px Y axis, 14px bars, max(32, 28 × candidates) px rows), `wrapLabel`, legend entries, `VALUES_LAYOUT` (about 120px card charts). `chart-parts.tsx` (figure classes, `barRect` shape, guide lines, legend, `animationProps`), `use-reduced-motion.ts`. `PercentChart.tsx` (vertical `BarChart`, bar-end `LabelList`, `ReferenceLine` at 0) and `ValuesChart.tsx` (grid of cards). `accessibilityLayer={false}`, no Tooltip, plot and legend `aria-hidden`; no `style`, no hex. The old `divergingX`, `divergingBar`, `linearBar` and SVG layout are removed.
    - Tests: Property 44 updated to the domain, ticks, labels, classes and heights; `ComparisonDetail.test.tsx` checks figure and caption, the aria-hidden SVGs, no tabbable element, the 92px and 140px chart heights, Y-axis names, tick texts, outcome bar labels, token classes, the n/a label for a null percent, numbered labels and opacity steps with two candidates, and no chart when not compared; `use-reduced-motion.test.tsx` covers the query, its change event and the jsdom fallback; `roles.test.tsx` normalizes the Recharts clip-path counter.
    - _Requirements: 18.5, 18.6, 18.7, 18.8, 18.11_
  - Missing catalog keys: none. Every string uses keys already in `apps/web/src/shared/i18n/*.json` (added by `web-shell-agent` in `feat(web-shell): i18n keys for named comparison runs, charts and report viewer`).
  - Browser tests (`*.browser.test.tsx`) were updated but not run in this task; they run in CI (`pnpm --filter @simtj/web test:browser`).
## Notes

- Property-test sub-tasks are required, never optional. No sub-task in this plan is optional; example and render tests are part of the implementation tasks under the handler and copy checklists.
- Each task references specific criteria for traceability. Criteria 12.6 and the cloud part of 12.7 depend on Request_Register rows and a human-approved deploy, recorded in the PR, not automated.
- `http/pipeline.ts` is edited by tasks 2.2 and 8.2, and `views/ComparisonRoutes.tsx` and `index.tsx` by tasks 12.1 and 16.3; the dependency graph puts each pair in separate waves.
- Lineage_Panel (Requirement 10) and the Demand_Totals_Table and demand path (Requirement 16) are P1; their tasks are marked (P1) but kept in the plan, because Properties 8, 9, 13, 18, 33 and 34 depend on them.
- Code that imports pending contracts (CR-01 to CR-13) merges only after the `contracts-agent` PR merges and this branch rebases (R-03). Pure engine code may be written against the open PR's arbitraries in parallel.
- **Status of the former blockers.** (1) The Report_Panel (12.3, 14.x, 15.7, `ReportPanelSlot`, panel parts of 16.1, 16.4, 16.6) is built on the CR-13 contracts now on `main`. The Evaluation_API (`ai-evaluation-agent`) is not built yet, so every panel test uses a scripted fake served from `packages/contracts/fixtures/evaluation/valid`, labelled as such; no real evaluation has run. (2) `RunSource` is now the production `createApiRunSource` over `GET /projects/{projectId}/scenarios` (`services/api`) and `GET /scenarios/{scenarioId}/runs` (`services/simulation`), both answering `ScenarioPage` and `RunPage`; neither route is missing. (3) The nested routes stay `index` and `:comparisonId` (G-03 shell mount). (4) Gate G4 (19) stays open: `pnpm test` at the root exits 1 only because `apps/web/src/features/editor/contract-prerequisites.test.ts` (owner `map-editor-agent`) still asserts that `ScenarioPage` and `PlanningRequestAccepted` are unregistered, and both are now registered. Everything else of the gate passed (see the PR report). The `evaluation` namespace gained 13 additive keys (es-MX unreviewed). The cloud and `dev` latency rows of `EVIDENCE.md` stay hypotheses.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2", "1.3", "2.1", "12.1"] },
    { "id": 2, "tasks": ["1.4", "2.2", "2.5", "2.6", "2.8", "3.1", "3.3", "4.1", "5.1", "5.2", "6.1", "6.4", "12.2", "12.3", "13.1", "13.4", "13.6", "13.14", "13.16", "13.20", "14.7"] },
    { "id": 3, "tasks": ["2.3", "2.4", "2.7", "2.9", "3.2", "3.4", "4.2", "5.3", "5.4", "5.5", "6.2", "6.5", "13.2", "13.5", "13.7", "13.8", "13.10", "13.12", "13.15", "13.17", "13.18", "13.21", "14.4", "14.8"] },
    { "id": 4, "tasks": ["5.6", "6.3", "8.1", "13.3", "13.9", "13.11", "13.13", "13.19", "14.1", "14.5", "14.6", "15.1"] },
    { "id": 5, "tasks": ["5.7", "5.8", "5.9", "5.10", "5.11", "5.12", "5.13", "5.14", "5.15", "8.2", "14.2", "14.3", "15.2", "15.3", "15.4", "15.5", "15.6", "15.7"] },
    { "id": 6, "tasks": ["8.3", "8.6", "8.8", "15.8"] },
    { "id": 7, "tasks": ["8.4", "8.5", "8.7", "9.1", "9.2", "16.1", "16.3"] },
    { "id": 8, "tasks": ["9.3", "10.1", "16.2", "16.4", "16.5"] },
    { "id": 9, "tasks": ["9.4", "10.2", "10.3", "10.4", "10.5", "10.6", "10.7", "10.8", "10.9", "10.10", "16.6"] },
    { "id": 10, "tasks": ["17.1", "18.1"] },
    { "id": 11, "tasks": ["17.2", "18.2"] },
    { "id": 12, "tasks": ["20.1", "20.3", "20.5", "20.6"] },
    { "id": 13, "tasks": ["20.2", "20.4"] },
    { "id": 14, "tasks": ["20.7"] }
  ]
}
```
