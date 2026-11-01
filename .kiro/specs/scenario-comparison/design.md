# Design Document: scenario-comparison

## Overview

`scenario-comparison` is the only producer of comparability decisions and metric deltas in SimTJ City. It has two parts.

1. **`services/comparison`** (TypeScript, `nodejs24.x`, `arm64`, one Lambda function named `comparison` per `infrastructure-security` IR-014). It serves `POST /comparisons`, `GET /comparisons/{comparisonId}` and `GET /projects/{projectId}/comparisons`. A pure Comparison_Engine (`compareRuns`) and a pure Kind_Classifier (`classifyComparisonKind`) make every decision. Thin I/O code around them reads verified run outputs, writes the `ComparisonResult` to S3 first and then writes an idempotent Comparison_Pointer.
2. **`apps/web/src/features/comparison`** (React 18, TypeScript strict). It is the `comparison` Feature_Module hosted by `web-shell-auth`. It covers run selection, the Comparison_List, the Comparison_Table with "Source" controls, labels, disclosures and limitations, the Lineage_Panel (P1), the Demand_Totals_Table (P1) and the mount point for the evaluation Report_Panel (`ai-evaluation-agent` A-01).

The UI and the evaluation product agent read the stored `ComparisonResult` and never recompute a number. The design applies four rules throughout:

- **Pure core, thin I/O.** Every rule a requirement states as a decision is a pure function with no clock, no I/O and no environment reads: comparability, kind classification, deltas, disclosures, ID derivation, access decisions, artifact checks, list ordering, page tokens, UI table models and control visibility. Property tests target these functions directly (`testing.md`).
- **Contracts are imported, never redeclared.** Every shared shape and constant comes from `@simtj/contracts`. Where a shape this spec needs is missing, the design lists it as a contract request (CR-nn) for `contracts-agent`. It is not declared locally.
- **Order-independent output.** The service sorts `comparisonRunIds` ascending before anything else. Results, IDs and serialized bytes therefore do not depend on the order the user picked candidates in.
- **One `comparable` flag** (requirements A-02). One mismatched candidate blocks deltas for all candidates, because data-contracts RF-05 forbids deltas when `comparable` is `false`.

### Upstream facts this design builds on

| Fact | Source | Effect on this design |
|---|---|---|
| `ComparisonResult` today holds `schemaVersion`, `comparisonId` (`cmp-`), `projectId`, `baselineRunId`, `comparisonRunIds` 1..4, `comparable`, `mismatches[{ runId, field, baselineValue, candidateValue }]`, `deltas[{ candidateRunId, metric, unit, baseline, candidate, delta, deltaPercent \| null }]`, `labels`, `correlationId`, `createdAt`. RF-05 couples `comparable` with `mismatches` and `deltas`. RF-06 checks delta arithmetic within `DELTA_RELATIVE_TOLERANCE` (1e-9). | `data-contracts` design, "Comparison and AI", RF-05, RF-06 | The engine uses the contract field names `baseline` and `candidate` on a delta entry (SC-1). It computes `delta / baseline × 100` in that operation order, so RF-06 sees the same IEEE result. |
| **`comparisonKind` does not exist yet.** `disclosures`, `limitations`, `provenance`, `demandTotals`, `betterDirection`, `outcome`, `CreateComparisonRequest`, `ComparisonListResponse`, `MAX_LINEAGE_DEPTH`, the better-direction map, `COMPARISON_ALGORITHM_VERSION`, Demand_Comparability_Fields and `DEMAND_REVISION_NOT_DIFFERENT` are listed as open requests in the data-contracts "Cross-spec gaps" table. A required `comparisonKind` should land before 1.0.0. | `data-contracts` design, "Cross-spec gaps" | This design requests them as CR-01 to CR-12 (Data Models). Implementation blocks until that contracts PR merges (requirements R-03). |
| `canonicalJson` (RFC 8785 JCS) and `sha256Hex` live in `canonical-json.ts`. `computeRunFingerprint` uses the same JCS. | `data-contracts` design, package layout, research | `deriveComparisonId` hashes `canonicalJson(Input_Set)` with the shared helper. No second canonicalizer exists. |
| `ID_PATTERNS.cmp` is `^cmp-[a-z0-9][a-z0-9-]{0,47}$`. `comparisonResultKey` builds `projects/{projectId}/comparisons/{comparisonId}/result.json`. `demandManifestKey` builds `projects/{projectId}/demand/{demandRevisionId}/manifest.json`. | `data-contracts` design, primitives, Key_Builder | `cmp-` plus 26 lowercase hex characters matches the pattern. A-04 is already resolved. |
| Error code table: `VALIDATION_ERROR` 400, `PAYLOAD_TOO_LARGE` 413, `UNAUTHENTICATED` 401, `FORBIDDEN` 403, `NOT_FOUND` 404, `INCOMPARABLE_RUNS` 409, `SERVICE_UNAVAILABLE` 503 retryable, `INTERNAL_ERROR` 500. | `data-contracts` design, "Error code table" | Every status and `retryable` value is read from `ERROR_CODE_TABLE` (1.10). |
| `authorize` checks a null role, then membership (Admin skips it), then the grant. `AUTHZ_REASON_ERROR_CODE` maps `NOT_A_MEMBER` to `NOT_FOUND`. `comparison.create` is allowed for admin, scenario-admin and scenario-runner. `comparison.view` is allowed for all four roles. | `data-contracts` design, "Access control" | `decideAccess` delegates to `authorize`, so 404-before-403 (1.12) follows from the order inside `authorize`. |
| `METRIC_UNITS`, `D02_METRICS`, `COMPARABILITY_FIELDS`, `DATA_LABELS`, `VEHICLE_CLASSES` are exported constants. `PerClassCounts` is a strict object with all eight Vehicle_Class keys required. | `data-contracts` design, Data Models | Units come from `METRIC_UNITS`. `odTotalsByVehicleClass` always has all eight keys (see SC-9). |
| SL-7: all five D-02 metrics cover every vehicle that arrived, transit buses included. `ResultManifest.routability` (requested, routed and unroutable trips, demand vehicles only, buses never counted) is a `simulation-lifecycle` contract addition. SL-9: the `Run` item carries `resultManifestChecksum`. | `simulation-lifecycle` design, SL-7, SL-9, "Contract additions requested" | The engine reads `routability` for disclosures. The service checks the manifest bytes against `resultManifestChecksum` before parsing (SC-5). The UI notes that routability counts exclude buses while metrics include them (SC-10). |
| `GET /scenarios/{scenarioId}/runs` (`project.view`) returns `Run` items newest first, 50 per page, with an opaque continuation token. `GET /runs/{runId}/results` returns `RunResultsView`. | `simulation-lifecycle` design, Run_Api | The run picker uses the list route. The comparison service never calls the simulation API: it reads run items and outputs directly under IR-014. |
| Request pipeline order elsewhere: correlation ID, caller (`sub` → 401, role → 403), body size → 413 before `JSON.parse`, parse → 400, resolve project → 404, visibility → 404 with the same message `"Not found."`, `authorize` → 403. | `geospatial-persistence` and `simulation-lifecycle` designs | The comparison pipeline uses the same order and the same `"Not found."` message, so callers see one behaviour across services. |
| `MAX_REQUEST_BODY_BYTES` is proposed at 2,097,152 (geo X-04). | `geospatial-persistence` design | The comparison body is under 1 KB. The same constant applies. |
| Demand_Pointer: `PROJECT#<projectId>` / `DEMAND#<demandRevisionId>` in the Projects_Table, with `manifestS3Key` and `manifestChecksum` when `READY`. | `geospatial-persistence` GP-4, `synthetic-demand` design | Resolves requirements A-15: the service verifies the demand manifest bytes against `DemandPointer.manifestChecksum`. |
| ScenarioVersion item: `SCENARIO#<scenarioId>` / `VERSION#<versionId>`. Read route `GET /projects/{projectId}/scenarios/{scenarioId}/versions/{versionId}` needs `project.view`. Scenario list `GET /projects/{projectId}/scenarios`. Lists return `Page<T> = { items, nextCursor }`. | `geospatial-persistence` design, Data Models and route table | The service reads versions with `GetItem`. The Lineage_Panel uses the read route (A-07 holds). |
| IR-014 grants `comparison`: DynamoDB `GetItem`, `Query` on projects and simulations; `PutItem` on **projects**; S3 `GetObject` on run `manifest.json`, `metrics.json`, `demand/*/manifest.json` and `comparison`; S3 `PutObject` on `comparison`. The comparison list index is **BLOCKED**: no new table or index (infra 9.10). Infra G-10 suggests reusing `GSI1` with a per-project comparisons partition. | `infrastructure-security` design, IR-014, G-10 | The Comparison_Pointer lives in the Projects_Table, not the Simulations_Table of requirements A-03, and the list reuses `GSI1` (SC-3). |
| WS-6: the Banned_Wording_List moves to `apps/web/src/shared/i18n/banned-wording.ts`. WS-7: `/projects/:projectId/scenarios` mounts a `scenarios` entry of the comparison module. The shell route for this module is `/projects/:projectId/comparison` (`comparison.view`). `FeatureEntryProps = { projectId, runId?, entry?: 'scenarios' }`. `useCurrentRole()`, `useCan()`, `claimSimulatedLabel()`, `announce()`, `useT()`, `defineEndpoint` and `ErrorMessage` are the read APIs. Message_Catalog files are `shared/i18n/en-US.json` and `es-MX.json` with a `comparison` namespace. | `web-shell-auth` design, WS-5 to WS-8, feature hosting, session, I18n | The feature imports `BANNED_WORDING` from `shared/i18n`. Session_Role is `useCurrentRole()`, so requirements A-10 is resolved. The `scenarios` entry is declined (SC-7). The route path needs a shell change (G-03). |
| `ai-evaluation-agent` A-01 places the Report_Panel in `apps/web/src/features/comparison/`. Its requirements 16 and 19 are the panel's interface. A Finding copies `baseline`, `candidate`, `delta`, `unit` and `outcome` from the matching delta entry. | `ai-evaluation-agent` requirements | This design defines the mount point and props (Report_Panel interface). Building the panel needs requirements in this spec first (G-06). |

Content about S3 conditional writes was rephrased for compliance with licensing restrictions. Sources: [Amazon S3 conditional writes](https://docs.aws.amazon.com/AmazonS3/latest/userguide/conditional-writes.html) and [PutObject API](https://docs.aws.amazon.com/AmazonS3/latest/API/API_PutObject.html). A `PutObject` with `If-None-Match: *` fails with `412 Precondition Failed` when the key already exists. Concurrent conditional writes to one key can also return `409 ConditionalRequestConflict`. The writer then treats the key as existing and reads it.

### Design decisions that need confirmation

| ID | Decision | Default in this design | Alternative and trade-off |
|---|---|---|---|
| SC-1 | Delta entry value field names | **Contract names `baseline` and `candidate`.** The requirements glossary (Delta_Entry) and `ai-evaluation-agent` 6.3 say `baselineValue` and `candidateValue`. The approved contract and `checkReportAgainstComparison` already use `baseline` and `candidate`. Requirement text maps one to one. | Rename in the contract. That breaks the EvaluationReport finding parity that data-contracts has already designed. **Glossary amendment in this spec and in `ai-evaluation-agent`.** |
| SC-2 | Where the delta `outcome` and `betterDirection` live | **On each delta entry** (CR-02), so the UI and the evaluation product agent copy them and never derive them. | Derive in each consumer from `BETTER_DIRECTION`. Two consumers would then compute the same thing, which the "one producer" rule forbids. |
| SC-3 | Comparison_Pointer table and list index | **Projects_Table**, `PK = COMPARISON#<comparisonId>`, `SK = META`, with `GSI1PK = PROJECT#<projectId>#COMPARISONS` and `GSI1SK = <createdAt>#<tieKey>`. IR-014 grants `PutItem` on projects only, and no new index may be added. Needs IR-014 to add `Query` on `projects/index/GSI1`. Requirements A-03 and A-09 need a one-line amendment. | Simulations_Table as in A-03. That needs `PutItem` on simulations and a GSI1 `Query` there, so IR-014 changes either way. The Projects_Table keeps project-scoped metadata together. |
| SC-4 | `requireComparable: true` when the Input_Set already has a stored incomparable result | **Respond `INCOMPARABLE_RUNS`** with field errors built from the stored `mismatches`, and write nothing. This keeps 3.9 true on a replay. 6.5 then holds for every request that 3.9 does not reject. | Return the stored result with 200 (literal 6.5). A client that set `requireComparable` would then receive a non-comparable result, which is what it asked to avoid. |
| SC-5 | Result manifest byte check | **When the `Run` item has `resultManifestChecksum` (SL-9), the manifest bytes must hash to it** before the 2.2 Contract check. The check is named `MANIFEST_CHECKSUM` in the 2.6 log. | Skip it. Requirement 2 does not list it, but without it a changed unchecked manifest field (for example `routability`) passes every other check, as SL-9 argues. |
| SC-6 | Precedence between 16.7 and 16.8 for a `DEMAND` request with mixed candidates | **`INCOMPARABLE_RUNS` first.** If any candidate classifies `INCOMPARABLE`, respond 409 with every such field error. Only if none does and any candidate classifies `STREET_CHANGE`, respond `VALIDATION_ERROR` with `DEMAND_REVISION_NOT_DIFFERENT`. | The reverse order. A request with an incomparable candidate is the more serious problem, so it should be reported first. |
| SC-7 | WS-7 `scenarios` entry | **Declined in this spec.** No approved requirement covers a scenarios page, and Requirement 10 scopes lineage to a displayed comparison. The comparison module renders the Not_Found_Page for `entry: 'scenarios'` until a requirement exists. `web-shell-agent` either removes the Scenarios tab or owns the page. If the user wants the page here, a new requirement (scenario list with lineage per scenario) is added first and the `LineageChain` component is reused. | Build it now. That is UI with no acceptance criteria, which the YAGNI rule forbids. |
| SC-8 | Page tokens for `GET /projects/{projectId}/comparisons` | **Unsigned** `base64url(JCS({ v: 1, projectId, lastKey }))`. The decoder requires `projectId` equal to the path value and `lastKey.GSI1PK` equal to that project's partition. A forged token can only move inside a partition the caller is already allowed to read. | HMAC-signed as in `simulation-lifecycle`. That needs a signing key that IR-014 does not provide, and it protects nothing extra here. |
| SC-9 | Classes "absent" from `demandTotals` (16.18) | `PerClassCounts` requires all eight keys, so a class is never missing. **A class with total 0 in every compared entry gets no row.** A cell is "Not in this demand revision" when its value is 0 and another entry has a non-zero value for that class. | Show all eight rows always. That is simpler but shows rows of zeros for classes no one modelled. **Needs a one-line amendment to 16.18.** |
| SC-10 | Routability scope note | The `UNROUTABLE_TRIPS_DIFFER` line keeps the exact 4.4 text. Per SL-7, metrics include transit buses and routability counts exclude them, so "Metrics cover routed trips only" is slightly loose. **Propose amending 4.4** to "…Metrics cover routed trips and transit buses only." | Keep the literal text. It is shorter but not exact. |
| SC-11 | Pointer `createdBy` after recovery | When 6.6 recovers a pointer from an existing object, `createdBy` is the Caller_Subject of the recovering request, because `ComparisonResult` carries no creator. | Add `createdBy` to `ComparisonResult`. It would put a user ID into a document that every project member can read. |

## Architecture

```mermaid
flowchart LR
  subgraph web["apps/web (browser)"]
    shell["web-shell-auth<br/>Api_Client, Label_Bar,<br/>announce, I18n, useCan"]
    cmpui["features/comparison<br/>Run_Picker, Comparison_List,<br/>Comparison_Detail, Lineage_Panel,<br/>Report_Panel slot"]
    cmpui --> shell
  end
  shell -->|"JWT, X-Correlation-Id"| apigw["API Gateway HTTP API<br/>Cognito authorizer (Api_Stack)"]
  apigw --> fn["Lambda comparison<br/>services/comparison"]
  subgraph fnin["comparison function"]
    pipe["Http_Pipeline"] --> acc["decideAccess (pure)"]
    acc --> svc["Create / Get / List services"]
    svc --> eng["compareRuns, classifyComparisonKind,<br/>deriveComparisonId (pure)"]
  end
  fn --- fnin
  svc -->|"GetItem RUN#…"| sim[("Simulations_Table")]
  svc -->|"GetItem project, member,<br/>version, demand pointer;<br/>Put/Get/Query pointer"| proj[("Projects_Table")]
  svc -->|"Get manifest.json, metrics.json,<br/>demand manifest; Put/Get result.json"| s3[("Artifact_Bucket")]
  shell -->|"GET /scenarios/{id}/runs"| simapi["simulation-lifecycle Run_Api"]
  shell -->|"GET scenarios, versions"| geoapi["geospatial-persistence API"]
  eval["ai-evaluation-agent"] -->|"GET /comparisons/{id}"| apigw
```

### `POST /comparisons` sequence

```mermaid
sequenceDiagram
  participant C as Client
  participant P as Http_Pipeline
  participant A as Access
  participant D as Projects/Simulations tables
  participant S as Artifact_Bucket
  participant E as Engine (pure)
  C->>P: POST /comparisons
  P->>P: 1 correlationId; 2 caller (sub 401, role 403); 3 size 413; 4 parse + structure 400
  P->>A: 5 visibility(projectId) → 404; 6 authorize(comparison.create) → 403
  A->>D: GetItem RUN#… for baseline and candidates (parallel)
  A->>A: 7 checkRunItems → 404 / RUN_PROJECT_MISMATCH / RUN_NOT_SUCCEEDED
  P->>P: 8 sort ids, deriveComparisonId(Input_Set)
  P->>D: 9 GetItem COMPARISON#id (consistent)
  alt pointer exists
    D-->>P: pointer
    P->>S: GetObject result.json, verify checksum + Contract
    P-->>C: 200 stored result (or 409 under SC-4)
  else no pointer
    P->>S: 10 GetObject manifest.json, metrics.json per run
    P->>P: verifyRunArtifacts → 500 RUN_ARTIFACT_INVALID
    P->>D: GetItem SCENARIO#s/VERSION#v per run
    opt comparisonKind DEMAND
      P->>D: GetItem PROJECT#p/DEMAND#d per distinct demand revision
      P->>S: GetObject demand manifest → verifyDemandManifest
    end
    P->>E: 11 compareRuns(baseline, candidates, { kind, demand })
    E-->>P: core result or demand rejection
    P->>P: 12 gates 3.9, 16.7, 16.8; assemble; parseContract('ComparisonResult')
    P->>S: 13 PutObject If-None-Match * (412/409 → read existing)
    P->>D: 14 PutItem pointer attribute_not_exists(PK)
    P-->>C: 201 ComparisonResult
  end
```

Steps 1 to 7 read no run output (1.1). Steps 1 to 6 match the `simulation-lifecycle` and `geospatial-persistence` pipelines. Step 8 happens before any S3 read, so a replay costs one `GetItem` and one `GetObject`.

### Module dependencies

```mermaid
flowchart TB
  contracts["@simtj/contracts<br/>(schemas, constants, authorize,<br/>canonicalJson, Key_Builder)"]
  subgraph service["services/comparison/src"]
    engine["engine/*"]; identity["identity/*"]; access["access/*"]
    elig["eligibility/*"]; list["listing/*"]; http["http/*"]
    app["app/* (orchestration, ports)"]; adapters["adapters/* (AWS SDK)"]
  end
  contracts --> engine & identity & access & elig & list & http
  engine & identity & access & elig & list --> app
  http --> app
  app --> adapters
  subgraph ui["apps/web/src/features/comparison"]
    model["model/* (pure)"]; views["views/*.tsx"]; api["api/endpoints.ts"]
  end
  contracts --> model & api
  sharedweb["apps/web/src/shared (read APIs)"] --> views & api & model
  model --> views
  api --> views
```

`engine/`, `identity/`, `access/`, `eligibility/` and `listing/` import nothing from `app/` or `adapters/`. An ESLint `no-restricted-imports` rule in `services/comparison/eslint.config.js` enforces that, and also forbids `@aws-sdk/*`, `node:fs` and `Date` in those folders (`no-restricted-globals` for `Date` is not possible, so `no-restricted-syntax` flags `NewExpression[callee.name='Date']` and `MemberExpression[object.name='Date']`).

## Components and Interfaces

### Package layout

```
services/comparison/
├── package.json                 @simtj/comparison-service; scripts build, test, lint, typecheck
├── tsconfig.json                extends tsconfig.base.json, strict
├── eslint.config.js             root config + purity rules above
├── EVIDENCE.md                  measured p95 latency (12.7), observed only
└── src/
    ├── handler.ts               Lambda entry; route dispatch; builds ports from env
    ├── http/
    │   ├── pipeline.ts          runPipeline (steps 1–6), parseCaller, readBody
    │   ├── endpoints.ts         COMPARISON_ENDPOINT_PERMISSIONS (15.4)
    │   └── envelope.ts          toErrorEnvelope, httpResponse
    ├── access/decide-access.ts  decideAccess (pure)
    ├── request/validate-create.ts validateCreateRequest (pure)
    ├── eligibility/
    │   ├── run-items.ts         checkRunItems (pure)
    │   ├── run-artifacts.ts     verifyRunArtifacts (pure over bytes)
    │   └── demand-manifest.ts   verifyDemandManifest (pure over bytes)
    ├── identity/comparison-id.ts buildInputSet, deriveComparisonId (pure)
    ├── engine/
    │   ├── compare-runs.ts      compareRuns (pure)
    │   ├── classify-kind.ts     classifyComparisonKind (pure)
    │   ├── deltas.ts            computeDeltaEntry, outcomeOf (pure)
    │   ├── disclosures.ts       buildDisclosures, buildLimitations (pure)
    │   └── provenance.ts        buildProvenance, buildDemandTotals (pure)
    ├── listing/
    │   ├── sort-key.ts          pointerSortKey, tieKey (pure)
    │   └── page-token.ts        encodePageToken, decodePageToken (pure)
    ├── app/
    │   ├── ports.ts             MetaStore, BlobStore, Clock, IdSource, Logger
    │   ├── create-comparison.ts createComparison
    │   ├── get-comparison.ts    getComparison, readStoredResult
    │   ├── list-comparisons.ts  listComparisons
    │   ├── pointer.ts           ComparisonPointerItem schema, pointerKey, toSummary
    │   └── log.ts               buildRequestLog, hashSubject (pure)
    ├── adapters/
    │   ├── dynamodb.ts          MetaStore over @aws-sdk/lib-dynamodb
    │   └── s3.ts                BlobStore over @aws-sdk/client-s3
    └── testing/
        ├── in-memory-meta.ts    MetaStore model: conditional put, GSI1 query, fault injection
        ├── in-memory-blob.ts    BlobStore model: If-None-Match, 412/409, fault injection
        └── arbitraries.ts       Run_Snapshot generators built on @simtj/contracts/testing
```

Tests sit beside their units as `*.test.ts`. The two in-memory models are labeled fakes (`testing.md`). Runtime dependencies: `@simtj/contracts` (`workspace:*`), `@aws-sdk/client-s3`, `@aws-sdk/client-dynamodb`, `@aws-sdk/lib-dynamodb` (versions pinned at implementation through the pnpm catalog by `infra-agent`). Dev: `vitest`, `fast-check`. The central fast-check configuration (100 runs) comes from the repo-scaffold `vitest.setup.ts`.

### Ports (`app/ports.ts`)

```ts
export interface MetaStore {
  get(table: 'projects' | 'simulations', key: { PK: string; SK: string }, opts?: { consistent?: boolean }): Promise<Item | null>;
  putIfAbsent(table: 'projects', item: Item): Promise<'written' | 'exists'>;   // attribute_not_exists(PK)
  queryGsi1(table: 'projects', q: { pk: string; forward: false; limit: number; startKey?: Key }):
    Promise<{ items: Item[]; lastKey?: Key }>;
}
export interface BlobStore {
  get(key: string): Promise<Uint8Array | null>;                  // null on NoSuchKey
  putIfAbsent(key: string, body: Uint8Array, meta: { correlationId: string }):
    Promise<'written' | 'exists'>;                               // If-None-Match: *; 412 or 409 → 'exists'
}
export interface Clock { nowIso(): string }                      // fixed-width YYYY-MM-DDTHH:mm:ss.sssZ
export interface Logger { info(line: RequestLog): void; error(line: RequestLog): void }
```

Any other SDK error is thrown as `StoreUnavailableError` and maps to `SERVICE_UNAVAILABLE`. Adapters apply the AWS SDK default retry policy (standard mode, 3 attempts) and nothing more.

### Http_Pipeline (`http/pipeline.ts`)

Every route runs these steps in order. The first failing step returns its `ErrorEnvelope`.

| # | Step | Failure | Criteria |
|---|---|---|---|
| 1 | `correlationId` = `X-Correlation-Id` when it passes the contract UUID format, else `crypto.randomUUID()` | — | 12.2 |
| 2 | Caller from `requestContext.authorizer.jwt.claims` only: `sub` must be a UUID (else 401 `UNAUTHENTICATED`); `role = resolveRole(parseGroups(claims['cognito:groups']))`, `null` → 403 `FORBIDDEN` before any read | 401 / 403 | 1.9, 15.3 |
| 3 | `POST`: raw body length (after base64 decoding when `isBase64Encoded`) > `MAX_REQUEST_BODY_BYTES` → 413 before `JSON.parse` | 413 | 1.5 |
| 4 | Path parameters through `ID_PATTERNS` schemas; query through the list query schema; `POST` body through `validateCreateRequest` | 400 | 1.2–1.4, 13.5 |
| 5 | Visibility of the target project (below) | 404 `"Not found."` | 1.6, 6.10, 13.3 |
| 6 | `authorize({ role, permission, isProjectMember, isRunCreator: false })` with the endpoint permission | 403 | 1.11, 6.13, 13.4 |
| 7 | Route logic | per route | — |

`parseGroups` accepts the claim as an array of strings or as the API Gateway string form `"[a b]"`. Nothing in the headers, query or body is read for identity or role (1.9). The pipeline never reads `createdBy` for an access decision (6.14).

**Visibility (step 5).** `loadVisibility(projectId, caller)` does two `GetItem` reads on the Projects_Table, `PROJECT#<p>/META` and, for non-Admin callers, `PROJECT#<p>/MEMBER#<sub>`. It returns `{ projectExists, isProjectMember }`. For `GET /comparisons/{comparisonId}` the project comes from the Comparison_Pointer. A missing pointer gives the same 404 as a non-visible project (6.10).

```ts
// http/endpoints.ts (15.4)
export type ComparisonEndpoint = 'POST /comparisons' | 'GET /comparisons/{comparisonId}' | 'GET /projects/{projectId}/comparisons';
export const COMPARISON_ENDPOINT_PERMISSIONS: Readonly<Record<ComparisonEndpoint, Permission>> = {
  'POST /comparisons': 'comparison.create',
  'GET /comparisons/{comparisonId}': 'comparison.view',
  'GET /projects/{projectId}/comparisons': 'comparison.view',
};

// access/decide-access.ts (pure)
export type AccessDecision = { allow: true } | { allow: false; code: 'NOT_FOUND' | 'FORBIDDEN' };
export function decideAccess(i: { endpoint: ComparisonEndpoint; role: Role | null; targetExists: boolean;
  isProjectMember: boolean }): AccessDecision;
```

`decideAccess` returns `FORBIDDEN` when `role` is null (15.3). It returns `NOT_FOUND` when `targetExists` is false. Otherwise it returns the result of `authorize`, mapping `reason` through `AUTHZ_REASON_ERROR_CODE`. Because `authorize` checks membership before the grant, a non-member always gets `NOT_FOUND`, even for a permission the role lacks (1.12). `targetExists` covers a missing project, and for the `GET` by ID route also a missing pointer.

### Request validation (`request/validate-create.ts`)

```ts
export type CreateValidation =
  | { ok: true; request: CreateComparisonRequest; kind: ComparisonKind; sortedCandidateIds: RunId[] }
  | { ok: false; envelope: Omit<ErrorEnvelope, 'correlationId'> };
export function validateCreateRequest(body: unknown): CreateValidation;   // pure
```

1. `parseContract('CreateComparisonRequest', body)` (CR-03, strict). An undeclared field such as `deltas`, `comparable`, `ownerId`, `createdBy` or `role` fails at its path with `UNDECLARED_PROPERTY` (1.2). The array bound `1..MAX_COMPARISON_RUNS` fails at `/comparisonRunIds` (1.3).
2. Duplicates: for each index k whose runId already appears at an earlier index, or equals `baselineRunId`, add `{ path: /comparisonRunIds/k, code: 'DUPLICATE' }` (1.4). `DUPLICATE` already exists as a field code (RF-03).
3. `kind = request.comparisonKind ?? 'STREET_CHANGE'`. `sortedCandidateIds` = `comparisonRunIds` sorted by UTF-16 code unit order.

The response keeps the request order of field errors. Sorting happens only after validation succeeds, so a `fieldErrors` path always names the index the user sent.

### Run eligibility (`eligibility/run-items.ts`, `eligibility/run-artifacts.ts`)

```ts
export type RunItemCheck =
  | { ok: true; runs: { baseline: Run; candidates: Run[] } }           // candidates in sorted order
  | { ok: false; code: 'NOT_FOUND' }
  | { ok: false; code: 'VALIDATION_ERROR'; fieldErrors: FieldError[] };
export function checkRunItems(i: { requestProjectId: ProjectId; requested: { path: string; runId: RunId }[];
  items: ReadonlyMap<RunId, Run | null>; visibleProjectIds: ReadonlySet<ProjectId> }): RunItemCheck;
```

The service reads all run items in parallel with `GetItem RUN#<runId>/META` (no `BatchGetItem`, which IR-014 does not grant) and parses each with `parseContract('Run')`. For runs whose `projectId` differs from the request, it checks visibility of that other project. `checkRunItems` then applies three rules in order. The first rule that fires decides the response.

1. Any runId with no item, or with an item whose `projectId` is not in `visibleProjectIds` → `NOT_FOUND` for the whole request, with the same message as step 5 and no field error (1.7).
2. Any run with `projectId` ≠ the request `projectId` → `VALIDATION_ERROR`, one field error `RUN_PROJECT_MISMATCH` per such run at its request path (1.8).
3. Any run with `status` ≠ `SUCCEEDED` → `VALIDATION_ERROR`, one field error `RUN_NOT_SUCCEEDED` per such run at its request path, with message `"Run status is <status>."` (2.1).

```ts
export type RunArtifactCheckName = 'MANIFEST_MISSING' | 'MANIFEST_CHECKSUM' | 'MANIFEST_CONTRACT'
  | 'MANIFEST_RUN_FIELDS' | 'METRICS_KEY' | 'METRICS_MISSING' | 'METRICS_CHECKSUM' | 'METRICS_CONTRACT' | 'METRICS_RUN_ID';
export type VerifiedRun = { run: Run; manifest: ResultManifest; metrics: RunMetrics; metricsChecksum: Sha256Checksum };
export function verifyRunArtifacts(i: { run: Run; manifestBytes: Uint8Array | null; metricsBytes: Uint8Array | null }):
  { ok: true; verified: VerifiedRun } | { ok: false; failedCheck: RunArtifactCheckName };   // pure
```

The checks run in the order of the type above and stop at the first failure:

1. `MANIFEST_MISSING`: the bytes at `run.resultManifestS3Key` exist.
2. `MANIFEST_CHECKSUM` (SC-5): when `run.resultManifestChecksum` is set, `sha256(manifestBytes)` equals it.
3. `MANIFEST_CONTRACT`: `parseContract('ResultManifest', …)` passes (2.2).
4. `MANIFEST_RUN_FIELDS`: manifest `runId`, `scenarioVersionId`, `networkRevisionId`, `demandRevisionId`, `seed` and `durationSeconds` equal the `Run` item (2.3).
5. `METRICS_KEY`: `metricsKey` is set and has exactly one `artifactChecksums` entry.
6. `METRICS_MISSING`: the bytes at `metricsKey` exist.
7. `METRICS_CHECKSUM`: `sha256(metricsBytes)` equals that entry (2.4).
8. `METRICS_CONTRACT` and `METRICS_RUN_ID`: `parseContract('RunMetrics', …)` passes and `runId` equals the run (2.5).

The service reads `metricsBytes` only after checks 1 to 5 pass for that run. Any failure → 500 `INTERNAL_ERROR`, a log line with category `RUN_ARTIFACT_INVALID`, the `runId` and `failedCheck`, and no write (2.6). Metric values enter the engine only through `VerifiedRun.metrics` (2.7). The `Run` item has no metric fields, the request contract has none, and the service has no MQTT client.

### Input_Set and `comparisonId` (`identity/comparison-id.ts`)

```ts
export type InputSet = { projectId: ProjectId; baselineRunId: RunId; comparisonRunIds: RunId[];   // ascending
  comparisonKind: ComparisonKind; algorithmVersion: typeof COMPARISON_ALGORITHM_VERSION };
export function buildInputSet(r: CreateComparisonRequest): InputSet;     // sorts, defaults kind
export function deriveComparisonId(s: InputSet): ComparisonId;           // pure
// 'cmp-' + sha256Hex(utf8(canonicalJson(s))).slice(0, 26)
```

`sha256Hex` returns lowercase hex, so the ID matches `ID_PATTERNS.cmp`. `requireComparable` is not part of the Input_Set: it changes whether a result is returned, not what the result is (SC-4). 26 hex characters are 104 bits, so a collision needs about 2^52 comparisons.

### Comparison_Engine (`engine/compare-runs.ts`)

```ts
export type RunSnapshot = { run: Run; manifest: ResultManifest; metrics: RunMetrics; metricsChecksum: Sha256Checksum;
  version: ScenarioVersion };
export type DemandSnapshot = { manifest: DemandRevisionManifest; manifestS3Key: string; manifestChecksum: Sha256Checksum };
export type EngineOptions = { kind?: ComparisonKind; demand?: ReadonlyMap<DemandRevisionId, DemandSnapshot> };
export type ComparisonCore = Pick<ComparisonResult, 'baselineRunId' | 'comparisonRunIds' | 'comparisonKind' | 'comparable'
  | 'mismatches' | 'disclosures' | 'limitations' | 'deltas' | 'provenance' | 'demandTotals'>;
export type DemandRejection =
  | { rejected: 'INCOMPARABLE_RUNS'; fieldErrors: { candidateRunId: RunId; field: DemandComparabilityField }[] }
  | { rejected: 'DEMAND_REVISION_NOT_DIFFERENT'; candidateRunIds: RunId[] };
export function compareRuns(baseline: RunSnapshot, candidates: readonly RunSnapshot[], options?: EngineOptions):
  ComparisonCore | DemandRejection;                                       // pure
```

`compareRuns` does no I/O and reads no clock. It never mutates its inputs. Steps:

1. **Order.** `candidates` are sorted by `run.runId` ascending. `comparisonRunIds` in the output is that order. Everything below iterates in it.
2. **Field values.** `fieldValue(s, f)` returns `s.manifest.sumoVersion` for `sumoVersion` and `s.run[f]` for the other Comparability_Fields (3.1). `interventionsChecksum` comes from `s.version` and is used only by the Kind_Classifier.
3. **Kind `STREET_CHANGE`** (default). For each candidate, then each field in `COMPARABILITY_FIELDS` order, a differing value adds `{ runId, field, baselineValue, candidateValue }` (3.4). `scenarioId`, `scenarioVersionId` and the patch set are never compared (3.2). `networkRevisionId` is compared as an ID, and candidate networks built from patch sets are not inputs (3.3). `comparable = mismatches.length === 0` (3.5, 3.6). Requirement 3 applies unchanged, so a different `demandRevisionId` is a mismatch here (16.5).
4. **Kind `DEMAND`.** `classifyComparisonKind(baseline, c)` runs for every candidate. If any returns `INCOMPARABLE`, the result is a `DemandRejection` `INCOMPARABLE_RUNS` that lists, for each such candidate, each differing Demand_Comparability_Fields member other than `demandRevisionId`, in that list's order (16.7). Else, if any returns `STREET_CHANGE`, it is a `DemandRejection` `DEMAND_REVISION_NOT_DIFFERENT` with those candidates (16.8, SC-6). Else `comparable = true` and `mismatches = []` (16.6).
5. **Deltas.** When `comparable`, for each candidate and then each metric in `D02_METRICS` order, append `computeDeltaEntry(c.run.runId, metric, baseline.metrics[metric], c.metrics[metric])` (5.1). When not comparable, `deltas = []` (3.5).
6. **Disclosures** and **limitations** (below). Neither changes `comparable` or `deltas` (4.2).
7. **Provenance** for the baseline, then each candidate (7.1, 7.2). For `DEMAND`, **`demandTotals`** for the baseline, then each candidate (16.13). For `STREET_CHANGE`, `demandTotals` is omitted.
8. `comparisonKind` = the requested kind (16.10).

### Kind_Classifier (`engine/classify-kind.ts`)

```ts
export type KindClass = 'STREET_CHANGE' | 'DEMAND' | 'INCOMPARABLE';
export function differingFields(b: RunSnapshot, c: RunSnapshot): DemandComparabilityField[];   // in DEMAND_COMPARABILITY_FIELDS order
export function classifyComparisonKind(baseline: RunSnapshot, candidate: RunSnapshot): KindClass;   // pure
```

With `d = differingFields(baseline, candidate)` over `DEMAND_COMPARABILITY_FIELDS` (`networkRevisionId`, `interventionsChecksum`, `demandRevisionId`, `seed`, `durationSeconds`, `sumoVersion`):

| Condition | Result | Criterion |
|---|---|---|
| `d` contains no Comparability_Fields member (it is empty or only `interventionsChecksum`) | `STREET_CHANGE` | 16.1 |
| `d` equals `['demandRevisionId']` | `DEMAND` | 16.2 |
| anything else | `INCOMPARABLE` | 16.3 |

The first two rows cannot both hold, because the first requires `demandRevisionId` to be equal. A `DEMAND` result therefore requires an equal Patch_Set_Checksum (`interventionsChecksum`), which is how "same street plan" is checked.

### Delta math (`engine/deltas.ts`)

```ts
export function computeDeltaEntry(candidateRunId: RunId, metric: D02Metric, baseline: number, candidate: number): DeltaEntry;
export function outcomeOf(delta: number, direction: BetterDirection): DeltaOutcome;   // pure
```

- `delta = normalizeZero(candidate − baseline)`, where `normalizeZero(x) = x === 0 ? 0 : x` turns `−0` into `0` (5.2). IEEE subtraction under round-to-nearest gives `a − b = −(b − a)` exactly, so swapping baseline and candidate negates `delta` exactly (5.8).
- `deltaPercent = baseline === 0 ? null : normalizeZero((delta / baseline) * 100)` (5.3, 5.4). The operation order matches RF-06.
- `unit = METRIC_UNITS[metric]`. `betterDirection = BETTER_DIRECTION[metric]` (5.5).
- `outcomeOf`: `UNCHANGED` when `delta === 0`; `IMPROVED` when `delta < 0` and the direction is `LOWER`, or `delta > 0` and it is `HIGHER`; `REGRESSED` otherwise (5.6). No tolerance band (A-08).
- Values are stored unrounded (5.7).

`BETTER_DIRECTION` (CR-05) is `{ meanTravelTimeSeconds: 'LOWER', meanWaitingTimeSeconds: 'LOWER', totalDelaySeconds: 'LOWER', throughputVehicles: 'HIGHER', meanStopCount: 'LOWER' }`.

`deltaPercent` can exceed `MAX_METRIC_VALUE` when the baseline is tiny but not 0, for example a `meanStopCount` baseline of 1e-12. The Contract check before writing (6.2) then fails with `INTERNAL_ERROR`. CR-04 asks contracts to bound `deltaPercent` as a finite number only (R-07).

### Disclosures, limitations, provenance (`engine/disclosures.ts`, `engine/provenance.ts`)

- For each candidate in order: `SAME_SCENARIO_VERSION { code, runId }` when `c.run.scenarioVersionId === baseline.run.scenarioVersionId` (4.3), then `UNROUTABLE_TRIPS_DIFFER { code, runId, baseline: Trips, candidate: Trips }` when `manifest.routability.unroutableTrips` differs (4.1). `Trips` is `{ requestedTrips, routedTrips, unroutableTrips }` copied from each manifest's `routability`.
- `limitations`: one `SINGLE_SEED { code, seed }` entry when every compared run has the same `seed` (8.2), otherwise none.
- `provenance[k] = { runId, role: 'BASELINE' | 'CANDIDATE', scenarioId, scenarioVersionId, resultManifestS3Key, metricsKey, metricsChecksum, runFingerprint, networkRevisionId, demandRevisionId, seed, durationSeconds, sumoVersion }` (7.1). Entries exist for every run, also when `comparable` is false (7.2).
- `demandTotals[k] = { runId, demandRevisionId, zoneSetRevisionId, manifestS3Key, manifestChecksum, odTotalsByVehicleClass }`, with the map copied unchanged from `manifest.assumptions.odTotalsByVehicleClass` (16.13).

### Demand manifest verification (`eligibility/demand-manifest.ts`)

```ts
export type DemandCheckName = 'POINTER_MISSING' | 'POINTER_NOT_READY' | 'MANIFEST_MISSING' | 'MANIFEST_CHECKSUM'
  | 'MANIFEST_CONTRACT' | 'MANIFEST_IDS';
export function verifyDemandManifest(i: { projectId: ProjectId; demandRevisionId: DemandRevisionId;
  networkRevisionId: NetworkRevisionId; pointer: DemandPointer | null; bytes: Uint8Array | null }):
  { ok: true; snapshot: DemandSnapshot } | { ok: false; failedCheck: DemandCheckName };   // pure
```

For each distinct `demandRevisionId` among the compared runs, the service reads the Demand_Pointer (`PROJECT#<p>/DEMAND#<d>`) and then the object at `demandManifestKey({ projectId, demandRevisionId })`. The pointer's `manifestS3Key` must equal that key. Checks run in type order: the pointer exists and is `READY`, the bytes exist and hash to `manifestChecksum` (requirements A-15), `parseContract('DemandRevisionManifest')` passes, and the manifest `demandRevisionId` and `networkRevisionId` equal the run values (16.11). Any failure → 500 `INTERNAL_ERROR`, log category `DEMAND_ARTIFACT_INVALID` with `demandRevisionId` and `failedCheck`, and no write (16.12). These reads happen only for `DEMAND` requests, after Requirements 1 and 2 have passed (16.9).

### Create service (`app/create-comparison.ts`)

```ts
export async function createComparison(deps: { meta: MetaStore; blobs: BlobStore; clock: Clock; log: Logger },
  i: { caller: Caller; request: CreateComparisonRequest; correlationId: string }):
  Promise<{ status: 200 | 201; body: ComparisonResult } | { status: number; envelope: ErrorEnvelope }>;
```

After pipeline steps 1 to 6:

1. Read run items and run `checkRunItems`.
2. `id = deriveComparisonId(buildInputSet(request))`. `GetItem COMPARISON#<id>/META` with a consistent read.
3. **Pointer found** → `readStoredResult(pointer)` (below). If `requireComparable` and the stored result has `comparable: false`, respond 409 `INCOMPARABLE_RUNS` with field errors from its `mismatches` (SC-4). Otherwise respond 200 with the stored bytes, parsed (6.5). `createdBy` is untouched (6.15).
4. **No pointer** → verify run artifacts (all runs in parallel), read each `ScenarioVersion` (`SCENARIO#<s>/VERSION#<v>`, parsed with `parseContract('ScenarioVersion')`, which must match the run's `scenarioVersionId` and `projectId`, otherwise `RUN_ARTIFACT_INVALID` with check `VERSION`), and for `DEMAND` verify demand manifests.
5. `core = compareRuns(...)`. A `DemandRejection` maps to 409 `INCOMPARABLE_RUNS` (one field error per entry at `/comparisonRunIds/<request index>`, code `COMPARABILITY_MISMATCH`, message `"<field> differs from the baseline."`), whatever `requireComparable` says (16.7), or to 400 `VALIDATION_ERROR` with `DEMAND_REVISION_NOT_DIFFERENT` at each candidate's request path (16.8).
6. `STREET_CHANGE` with `requireComparable` and `!core.comparable` → 409 `INCOMPARABLE_RUNS`, one field error per mismatch at the candidate's request path, code `COMPARABILITY_MISMATCH`, message naming the field (3.9). Nothing is written.
7. `result = { schemaVersion: CURRENT_SCHEMA_VERSION.ComparisonResult, comparisonId: id, projectId, ...core, labels: [SIMULATED, SYNTHETIC_DEMAND], correlationId, createdAt: clock.nowIso() }` (8.1, 12.3, 16.14). `parseContract('ComparisonResult', result)` must pass, otherwise 500 `INTERNAL_ERROR` and nothing is written (6.2).
8. `bytes = utf8(canonicalJson(result))`, `checksum = sha256(bytes)`. `blobs.putIfAbsent(comparisonResultKey({ projectId, comparisonId }), bytes)` (6.3).
   - `'exists'`: read the existing object, verify it parses as `ComparisonResult` with the same `comparisonId` and `projectId`, and continue with **its** bytes and checksum. This is the recovery path of 6.6 and the concurrent-duplicate path of 6.12.
9. `meta.putIfAbsent('projects', pointerItem)` (6.4, 6.14).
   - `'written'` → 201 with the result.
   - `'exists'` → another request won the race. Read that pointer and its object and respond 200 with the stored result.
   - `StoreUnavailableError` → 503 `SERVICE_UNAVAILABLE`, retryable. A retry with the same Input_Set finds no pointer, gets `'exists'` from S3 in step 8 and completes the pointer without a second object (6.7).

No route updates or deletes a result or pointer (6.8). The function has no `DeleteObject`, `UpdateItem` or `DeleteItem` grant. A test enumerates the handler's route table and fails on any `PUT`, `PATCH` or `DELETE`.

### Get service (`app/get-comparison.ts`)

```ts
export function checkStoredResult(i: { bytes: Uint8Array | null; pointer: ComparisonPointerItem }):
  { ok: true; result: ComparisonResult } | { ok: false; failedCheck: 'MISSING' | 'CHECKSUM' | 'CONTRACT' | 'IDENTITY' };   // pure
```

`GET /comparisons/{comparisonId}`: validate the ID, `GetItem COMPARISON#<id>/META`. A missing pointer → the same 404 as a non-visible project (6.10). Then steps 5 and 6 with the pointer's `projectId` and `comparison.view` (6.9, 6.13). Only after access passes does the service `GetObject` the `resultS3Key`. `checkStoredResult` requires the bytes to exist, `sha256(bytes)` to equal `resultChecksum`, the Contract to pass and `comparisonId` and `projectId` to equal the pointer. Any failure → 500 `INTERNAL_ERROR`, no partial body, log category `COMPARISON_ARTIFACT_INVALID` (6.11).

### List service (`app/list-comparisons.ts`, `listing/*`)

```ts
export function tieKey(comparisonId: ComparisonId): string;      // hex nibble complement: c → (15 − c)
export function pointerSortKey(createdAt: string, comparisonId: ComparisonId): string;   // `${createdAt}#${tieKey(id)}`
export function encodePageToken(t: { projectId: ProjectId; lastKey: Gsi1Key }): string;
export function decodePageToken(token: string, projectId: ProjectId): Gsi1Key | { error: 'INVALID' };   // pure
export function toSummary(p: ComparisonPointerItem): ComparisonSummary;   // 13.1 fields only
```

`GET /projects/{projectId}/comparisons?nextToken=` runs steps 1 to 6 with `comparison.view` and then `Query GSI1` with `GSI1PK = PROJECT#<projectId>#COMPARISONS`, `ScanIndexForward: false` and `Limit = MAX_COMPARISON_LIST_PAGE` (13.1, 13.2). A descending sort on `<createdAt>#<tieKey>` gives `createdAt` descending. Complementing each hex nibble reverses the order of IDs inside one `createdAt`, so ties come out `comparisonId` ascending. `createdAt` is fixed width (`Clock` contract), so string order equals time order. `nextToken` is present exactly when DynamoDB returns `LastEvaluatedKey`. A token that does not decode, has another `projectId` or names another partition → 400 `VALIDATION_ERROR` at `/nextToken` (13.5, SC-8). The response goes through `parseContract('ComparisonListResponse')` and contains only summary fields, never `createdBy` or `resultS3Key` (13.6).

DynamoDB can return a page with a `LastEvaluatedKey` whose next page is empty. The client handles an empty last page.

### Logging (`app/log.ts`)

```ts
export type RequestLog = { requestId: string; correlationId: string; route: ComparisonEndpoint; projectId?: ProjectId;
  comparisonId?: ComparisonId; baselineRunId?: RunId; comparisonRunIds?: RunId[]; comparable?: boolean;
  comparisonKind?: ComparisonKind; durationMs: number; status: number; failureCategory?: ComparisonFailureCategory;
  failedCheck?: string; failedRunId?: RunId; failedDemandRevisionId?: DemandRevisionId;
  callerSubjectHash: string; callerRole: Role | null };
export type ComparisonFailureCategory = 'RUN_ARTIFACT_INVALID' | 'DEMAND_ARTIFACT_INVALID' | 'COMPARISON_ARTIFACT_INVALID'
  | 'STORE_UNAVAILABLE' | 'RESULT_CONTRACT_INVALID' | 'ACCESS_DENIED' | 'REQUEST_INVALID';
export function hashSubject(sub: string): string;     // 'sha256:' + first 16 hex chars of sha256(sub)
export function buildRequestLog(i: RequestLogInput): RequestLog;   // pure; drops every field not in RequestLog
```

One JSON line per request (12.4). The builder is an allowlist, so a token, a claim other than the hashed subject and the role, the body or a metric value cannot reach a log line (12.5). These categories are service-local log values. They are not the run `FAILURE_CATEGORIES` of the contracts. The `requestId` is the Lambda request ID. The API Gateway request ID is never put into an `ErrorEnvelope` (12.1).

### Web feature (`apps/web/src/features/comparison/`)

```
features/comparison/
├── index.tsx                   default export ComparisonFeature(props: FeatureEntryProps)
├── api/endpoints.ts            defineEndpoint: comparisons.create/get/list, runs.listByScenario,
│                               scenarios.list, versions.get
├── model/                      pure, property-tested
│   ├── controls.ts             deriveComparisonControls
│   ├── selection.ts            selectionReducer, defaultBaseline, canSubmit
│   ├── format.ts               formatMetric, formatDelta, formatDeltaPercent, outcomeLabelKey
│   ├── table-model.ts          buildComparisonTable
│   ├── not-compared.ts         buildMismatchLines, FIELD_LABEL_KEYS
│   ├── notices.ts              buildNotices (disclosures, limitation, demand banner)
│   ├── demand-totals.ts        buildDemandTotalsTable
│   ├── lineage.ts              walkLineage, nearestSharedAncestor
│   ├── list-model.ts           buildListRows
│   ├── sentence.ts             differenceSentence
│   └── announce-message.ts     loadedAnnouncement
├── views/
│   ├── ComparisonRoutes.tsx    nested routes: list + new, detail
│   ├── RunPicker.tsx           scenario select, run table, baseline radios, candidate checkboxes
│   ├── ComparisonList.tsx
│   ├── ComparisonDetail.tsx    header (comparisonId, createdAt), notices, table or not-compared
│   ├── ComparisonTable.tsx
│   ├── SourceDisclosure.tsx    "Source" button + details region
│   ├── DemandTotalsTable.tsx
│   ├── LineagePanel.tsx        LineageChain per provenance entry
│   └── ReportPanelSlot.tsx     mount point for the evaluation Report_Panel
├── copy-check.test.ts          11.8 scan
└── *.test.ts(x)                colocated unit, property and render tests
```

Strings come from the `comparison` namespace through `useT()` (11.9). The feature declares its endpoints with `defineEndpoint`, so adding them needs no shared-file PR. Catalog entries are a shared-file PR serialized by `web-shell-agent` (WS-5).

**Routing.** `ComparisonFeature` renders nested routes under the shell's mount: `comparisons` (Comparison_List, plus the Run_Picker when allowed) and `comparisons/:comparisonId` (Comparison_Detail). The requirements use `/projects/{projectId}/comparisons` and `/projects/{projectId}/comparisons/{comparisonId}`, while the shell mounts `/projects/:projectId/comparison`. This needs the shell route to become `/projects/:projectId/comparisons/*` (G-03). For `entry: 'scenarios'` the feature renders the shell Not_Found_Page (SC-7).

**Labels.** The detail, list and picker views call `claimSimulatedLabel('comparison')` on mount and release it on unmount. The shell shows `SYNTHETIC_DEMAND` whenever the user is signed in, so the Label_Bar shows both "Simulated" and "Synthetic demand" while the view is mounted (8.3).

**Controls by role (`model/controls.ts`).**

```ts
export type ComparisonControls = { runSelection: boolean; compare: boolean; compareDemand: boolean; roleNotice: boolean;
  editOrDelete: false };
export function deriveComparisonControls(canCreate: boolean): ComparisonControls;   // pure
```

The views call `deriveComparisonControls(useCan('comparison.create'))`. With `canCreate` false: no run selection, no "Compare", no "Compare demand revisions", and the role notice "Your role can't create comparisons. You can open existing comparisons below." (14.1, 14.2, 16.22). `editOrDelete` is the literal `false` type, so no view can render such a control (14.4). Every read-only element (list, table, Source, lineage, notices) renders the same for every role holding `comparison.view` (14.3). The shell route guard already blocks roles without `comparison.view`. The Session_Role only hides controls. The server decides access (14.6).

**Run_Picker (`model/selection.ts`).**

```ts
export type Selection = { scenarioId: ScenarioId | null; baselineRunId: RunId | null; candidateRunIds: RunId[] };
export type SelectionAction = { type: 'scenario'; scenarioId: ScenarioId } | { type: 'baseline'; runId: RunId }
  | { type: 'toggleCandidate'; runId: RunId } | { type: 'runsLoaded'; runs: Run[] };
export function selectionReducer(s: Selection, a: SelectionAction): Selection;   // pure
export function defaultBaseline(runs: readonly Run[]): RunId | null;   // newest SUCCEEDED run of v000001 (A-05)
export function canSubmit(s: Selection): boolean;   // baseline set and 1..MAX_COMPARISON_RUNS candidates
```

The picker lists scenarios from `GET /projects/{projectId}/scenarios` and runs from `GET /scenarios/{scenarioId}/runs`, with "Load more" for further pages (9.1). Each run row shows `runId`, `scenarioVersionId`, `demandRevisionId`, `seed`, `createdAt` and `status` as text. Only `SUCCEEDED` rows have enabled inputs. Baseline is a radio group and candidates are checkboxes. The reducer never lets the baseline also be a candidate, and never accepts more than `MAX_COMPARISON_RUNS` candidates. "Compare" sends `comparisonKind: 'STREET_CHANGE'`. "Compare demand revisions" sends `'DEMAND'` (16.22). On 200 or 201 the view navigates to `/projects/{projectId}/comparisons/{comparisonId}` and passes the result in router state, so the detail view does not fetch it again (9.2). On an error it shows `ErrorMessage` with the `correlationId` and no metric value (9.8, 14.5).

**Comparison_Table (`model/table-model.ts`).**

```ts
export type CellText = { text: Translated; sourceRunIds: RunId[]; unrounded?: number };
export type TableModel = { captionKey: MessageKey; captionParams: Record<string, string>;
  columns: { candidateRunId: RunId; headers: ['value', 'delta', 'deltaPercent', 'outcome'] }[];
  rows: { metric: D02Metric; header: Translated; baseline: CellText; perCandidate: CellText[][] }[] };
export function buildComparisonTable(r: ComparisonResult, t: Translator, locale: Locale): TableModel | null;   // pure
```

The function returns `null` when `comparable` is false, so the view has no table to render (8.6). Otherwise it returns one row per D-02 metric in `D02_METRICS` order, one baseline column and, per candidate in `comparisonRunIds` order, the value, delta, `deltaPercent` and outcome (9.3). Every cell is copied from a delta entry, and the only arithmetic is display rounding (9.4).

- Seconds have 1 decimal, vehicles are integers, stops have 2 decimals, and `deltaPercent` has 1 decimal followed by "%". A `null` percent shows "n/a (baseline is 0)" (9.5). Numbers go through the shell's `formatNumber` (`Intl.NumberFormat`). Delta and percent use `signDisplay: 'exceptZero'`.
- Each number is text with its unit from catalog keys `comparison.units.<unit>.one|other`, chosen with `Intl.PluralRules`, for example "312.4 seconds" or "1,204 vehicles" (11.2).
- Outcome text is "Better", "Worse" or "No change" (9.6). The cell class is the same for all three. The table CSS sets one font size and weight, and no rule selects on outcome. An icon, if added later, sits next to the text and is `aria-hidden`.
- `sourceRunIds` is `[baselineRunId]` for a baseline value, `[candidateRunId]` for a candidate value and both for delta, percent and outcome. `unrounded` holds the stored value, shown inside "Source" (R-04).
- The caption is "Comparison against baseline {baselineRunId}", or for `DEMAND` "Demand comparison against baseline {baselineRunId}" (11.1, 16.17).

The view renders an HTML `table` with `caption`, `th scope="col"` for column headers and `th scope="row"` for metric names (11.1). It has no sort, filter, collapse or hide control (9.7).

**Source control (`SourceDisclosure.tsx`).** Each numeric cell has a `button` labeled "Source" with `aria-expanded` and `aria-controls`. It toggles a details region listing, for each run in `sourceRunIds`, the provenance `runId`, `scenarioVersionId`, `resultManifestS3Key` and `metricsChecksum`, plus the unrounded value (7.3). Enter and Space toggle it. Escape closes it and returns focus to the button. It is a disclosure, not a popover, so it needs no focus trap. The detail header shows `comparisonId` and `createdAt`, the latter through `formatDateTime` in `America/Tijuana` (7.4).

**Notices (`model/notices.ts`, `model/not-compared.ts`).**

```ts
export type Notice = { kind: 'DEMAND_BANNER' | 'SINGLE_SEED' | 'UNROUTABLE' | 'SAME_VERSION'; runId?: RunId;
  key: MessageKey; params: Record<string, string> };
export function buildNotices(r: ComparisonResult): Notice[];   // pure, fixed order
export function buildMismatchLines(r: ComparisonResult): { key: MessageKey; params: Record<string, string> }[];
export const FIELD_LABEL_KEYS: Readonly<Record<ComparabilityField, MessageKey>>;
```

- Order above the table: the `DEMAND` banner (16.16), then `SINGLE_SEED` (8.4), then per candidate `UNROUTABLE` (4.4) and `SAME_VERSION`. The `UNROUTABLE` line renders inside that candidate's column header group, so it sits next to the column. None has a dismiss control.
- Not compared (8.5): heading "Not compared", then one line per mismatch, "{field label} differs: baseline {baselineValue}, candidate {candidateValue}". Field labels are "road network revision", "demand revision", "random seed", "simulated duration" and "SUMO version". `durationSeconds` values are shown as "{n} seconds". The view then renders no table, no delta and no per-run metric value (8.6). Provenance, Source details (IDs only), lineage and notices stay available.
- Every notice is text. Color is an addition (11.3).

**Difference sentence (`model/sentence.ts`, 11.7, 11.9).** `differenceSentence(entry, t, locale)` returns "In this simulation, {metric} was {value} {higher|lower} than the baseline" (es-MX "En esta simulación, {metric} fue {value} {mayor|menor} que la línea base"), where `value` is the formatted absolute `delta` with its unit. It returns `null` for `delta === 0`, where the outcome cell already says "No change". The sentence is the accessible description (`aria-describedby`) of each candidate's outcome cell, so screen reader users hear it with the cell.

**Demand_Totals_Table (`model/demand-totals.ts`).**

```ts
export function buildDemandTotalsTable(r: ComparisonResult, t: Translator, locale: Locale):
  { columns: { runId: RunId; demandRevisionId: DemandRevisionId; source: DemandSourceDetails }[];
    rows: { vehicleClass: VehicleClass; cells: Translated[] }[] } | null;   // pure; null unless DEMAND
```

Columns are in `provenance` order (baseline first, then `comparisonRunIds`). Rows follow `VEHICLE_CLASSES` order, keeping classes that are non-zero in at least one entry (SC-9). A cell is "{n} trips" from the stored integer, or "Not in this demand revision" (16.18). No arithmetic is done (16.20). The view is an HTML `table` with `caption`, `th scope="col"` and `th scope="row"`. Each column header has a "Source" disclosure with `demandRevisionId`, `zoneSetRevisionId`, manifest S3 key and manifest checksum (16.19).

**Lineage_Panel (`model/lineage.ts`, P1).**

```ts
export type VersionReader = (scenarioId: ScenarioId, versionId: VersionId) => Promise<ScenarioVersion | null>;
export type LineageChain = { start: VersionId; versions: ScenarioVersion[]; complete: boolean };
export async function walkLineage(read: VersionReader, scenarioId: ScenarioId, start: VersionId,
  maxDepth: number): Promise<LineageChain>;   // follows parentVersionId; stops at v000001, failure or maxDepth
export function nearestSharedAncestor(a: LineageChain, b: LineageChain): VersionId | null;   // pure
```

For each provenance entry, `walkLineage` reads versions through `GET /projects/{projectId}/scenarios/{scenarioId}/versions/{versionId}` with a per-view cache, so shared ancestors are read once (10.1). A chain is `complete` when it reaches `v000001`. A read failure, or reaching `MAX_LINEAGE_DEPTH` versions first, gives `complete: false`, and the panel shows the versions read so far with "Lineage incomplete" (10.4). The Comparison_Table renders independently of the panel, so a lineage failure cannot hide it. A version with `createdBy.kind === 'AI_APPROVED'` carries "AI-suggested, approved by user" (10.2). For each candidate whose `scenarioId` equals the baseline's, `nearestSharedAncestor` returns the first version in the candidate's chain (self included) that is also in the baseline's chain, and the panel names it (10.3). Versions in different scenarios share no ancestor. The panel is a list of ordered lists with focusable version links, operable by keyboard (11.4).

**Comparison_List (`model/list-model.ts`).** `buildListRows(page)` maps each summary to `comparisonId`, `createdAt`, baseline runId, candidate count, "Compared" or "Not compared", and "Demand comparison" when `comparisonKind` is `DEMAND` (13.7, 16.21). Each row links to the detail route. An empty first page shows "No comparisons yet in this project." (13.8). "Load more" sends `nextToken`.

**Announcement (`model/announce-message.ts`).** When a result finishes loading, the detail view calls `announce(t(...))` with "Comparison loaded: {n} candidates compared" or "Runs not compared: {k} input differences" (11.5). `n = comparisonRunIds.length` and `k = mismatches.length`.

**Copy check (`copy-check.test.ts`, 11.8).** It imports `BANNED_WORDING` from `apps/web/src/shared/i18n/banned-wording.ts` (WS-6) and fails the run when any `en-US` value in the `comparison` namespace contains an `en-US` phrase or any `es-MX` value contains an `es-MX` phrase, case-insensitively. It also scans string literals in non-test files under `features/comparison/` with the TypeScript compiler API. The shell's `react/jsx-no-literals` rule already keeps copy out of JSX. The scan uses the shell's pure `findBannedPhrases(text, phrases)` if exported, or a local pure matcher `containsBannedPhrase(text, phrases)` otherwise (Property 30).

### Report_Panel interface (`views/ReportPanelSlot.tsx`, `ai-evaluation-agent` A-01)

The comparison detail view owns where the panel sits and what it receives. The panel's behaviour is `ai-evaluation-agent` Requirements 16 and 19.

```ts
export interface ReportPanelProps {
  projectId: ProjectId;
  comparison: ComparisonResult;           // the stored result already shown; the panel reads numbers only from it
  tableVisible: boolean;                  // true exactly when a Comparison_Table is rendered
  locale: Locale;
}
export const ReportPanel: LazyExoticComponent<ComponentType<ReportPanelProps>>;   // features/comparison/report-panel/
```

- `ComparisonDetail` renders `<ReportPanelSlot>` beside the table region and passes `tableVisible`. The slot renders the panel only when the result has loaded, so the panel never appears without the computed comparison (evaluation 16.1).
- The panel decides its controls with `useCan('evaluation.request')` and `useCan('evaluation.view')`. These are the same shell helpers this feature uses (evaluation 19.4).
- Endpoints are declared in `report-panel/endpoints.ts`: `POST /projects/{projectId}/ai/evaluation-requests` and `GET /projects/{projectId}/ai/evaluation-requests/{requestId}`.
- The panel imports nothing from `views/ComparisonTable.tsx` and computes no number. It renders Findings, which `checkReportAgainstComparison` guarantees equal the delta entries.
- Status polling, the "Evaluation in progress" live text and error handling belong to the panel.

Before the panel can be built here, three things must be resolved (G-06): this spec needs requirements for it; there must be a way to find existing reports for a `comparisonId`; and `ai-evaluation-agent` 16.1 must be reconciled with 16.5. Until then the slot renders nothing, and this spec's tasks include only the slot and its props test.

## Data Models

### Contract requests for `data-contracts` (one serialized contracts PR before implementation)

| ID | Contract or constant | Addition | Criteria |
|---|---|---|---|
| CR-01 | `ComparisonResult` | Required `comparisonKind: COMPARISON_KINDS` (`STREET_CHANGE`, `DEMAND`). Required `disclosures ≤ MAX_DISCLOSURES`, `limitations ≤ MAX_COMPARISON_LIMITATIONS`, `provenance` 2..`MAX_COMPARISON_RUNS + 1`. Optional `demandTotals` 2..`MAX_COMPARISON_RUNS + 1`, present exactly when `comparisonKind` is `DEMAND` (new RF). Lands before 1.0.0 because `comparisonKind` is required. | 4, 7, 8, 16 (A-01, A-13) |
| CR-02 | `ComparisonResult.deltas[]` | `betterDirection: 'LOWER' \| 'HIGHER'` (must equal `BETTER_DIRECTION[metric]`) and `outcome: 'IMPROVED' \| 'REGRESSED' \| 'UNCHANGED'` (must equal `outcomeOf(delta, betterDirection)` exactly). Both checks join RF-06. | 5.5, 5.6 (SC-2) |
| CR-03 | `CreateComparisonRequest` (request) | Strict `{ projectId, baselineRunId, comparisonRunIds: RunId[1..MAX_COMPARISON_RUNS], requireComparable?: boolean, comparisonKind?: ComparisonKind }` | 1.1–1.3, 16.22 |
| CR-04 | `deltaPercent` bound | Finite number with no `MAX_METRIC_VALUE` bound, or a separate `MAX_DELTA_PERCENT` of 1e15 | 5.3 (R-07) |
| CR-05 | Constants | `BETTER_DIRECTION` (above), `COMPARISON_ALGORITHM_VERSION = '1'`, `COMPARISON_KINDS`, `DEMAND_COMPARABILITY_FIELDS` (order of the glossary), `DISCLOSURE_CODES = ['SAME_SCENARIO_VERSION', 'UNROUTABLE_TRIPS_DIFFER']`, `LIMITATION_CODES = ['SINGLE_SEED']`, `MAX_LINEAGE_DEPTH = 50`, `MAX_COMPARISON_LIST_PAGE = 50`, `MAX_DISCLOSURES = 2 × MAX_COMPARISON_RUNS`, `MAX_COMPARISON_LIMITATIONS = 1`. Exported to Python through `_generated/constants.py`, so the evaluation product agent reads the same `BETTER_DIRECTION`. | A-01, A-09 |
| CR-06 | `ComparisonSummary`, `ComparisonListResponse` (views) | `ComparisonSummary = { comparisonId, baselineRunId, comparisonRunIds, comparisonKind, comparable, createdAt }`; `ComparisonListResponse = { items: ComparisonSummary[≤ MAX_COMPARISON_LIST_PAGE], nextToken: string(≤ 2,048) \| null }` | 13.1, 13.2, 13.6 |
| CR-07 | `FIELD_ERROR_CODES` | `RUN_PROJECT_MISMATCH`, `RUN_NOT_SUCCEEDED`, `DEMAND_REVISION_NOT_DIFFERENT`, `COMPARABILITY_MISMATCH` | 1.8, 2.1, 3.9, 16.7, 16.8 |
| CR-08 | `MAX_REQUEST_BODY_BYTES` | Shared with geo X-04 (2,097,152) | 1.5 |
| CR-09 | Shapes inside `ComparisonResult` | `Disclosure` union on `code`; `Trips = { requestedTrips, routedTrips, unroutableTrips }` (bounded by `MAX_TRIP_COUNT`); `Limitation = { code: 'SINGLE_SEED', seed }`; `ProvenanceEntry` (fields in "Disclosures, limitations, provenance"); `DemandTotalsEntry` with `odTotalsByVehicleClass: PerClassCounts<int>` | 4, 7, 16.13 |
| CR-10 | New refinement (RF) | `provenance` lists `baselineRunId` first with role `BASELINE`, then each `comparisonRunIds` entry in order with `CANDIDATE`; `demandTotals` follows the same run order; `comparisonKind: DEMAND` ⇒ `comparable` true | 7.2, 16.6 |
| CR-11 | `ResultManifest.routability` | Required by Requirement 4. Already requested by `simulation-lifecycle` A-03. This spec depends on it landing. | 4.1 |
| CR-12 | `DemandPointer` | Already requested by `synthetic-demand` X-01. The service parses it. | 16.11 |

Until CR-01 to CR-12 merge, no `services/comparison` or `features/comparison` code compiles against these names. That is requirements R-03.

### `ComparisonResult` as this service writes it (after CR-01 to CR-10)

```json
{
  "schemaVersion": "1.0.0",
  "comparisonId": "cmp-3f9c0a7d2b1e4c5f6a7b8c9d0e",
  "projectId": "prj-…",
  "comparisonKind": "STREET_CHANGE",
  "baselineRunId": "run-01a…",
  "comparisonRunIds": ["run-01b…", "run-01c…"],
  "comparable": true,
  "mismatches": [],
  "disclosures": [
    { "code": "UNROUTABLE_TRIPS_DIFFER", "runId": "run-01c…",
      "baseline": { "requestedTrips": 4200, "routedTrips": 4200, "unroutableTrips": 0 },
      "candidate": { "requestedTrips": 4200, "routedTrips": 4188, "unroutableTrips": 12 } }
  ],
  "limitations": [{ "code": "SINGLE_SEED", "seed": 42 }],
  "deltas": [
    { "candidateRunId": "run-01b…", "metric": "meanTravelTimeSeconds", "unit": "seconds",
      "baseline": 312.4, "candidate": 298.1, "delta": -14.3, "deltaPercent": -4.577464788732394,
      "betterDirection": "LOWER", "outcome": "IMPROVED" }
  ],
  "provenance": [
    { "runId": "run-01a…", "role": "BASELINE", "scenarioId": "scn-…", "scenarioVersionId": "v000001",
      "resultManifestS3Key": "projects/prj-…/runs/run-01a…/outputs/manifest.json",
      "metricsKey": "projects/prj-…/runs/run-01a…/outputs/metrics.json", "metricsChecksum": "sha256:…",
      "runFingerprint": "sha256:…", "networkRevisionId": "net-…", "demandRevisionId": "demand-…",
      "seed": 42, "durationSeconds": 3600, "sumoVersion": "1.24.0" }
  ],
  "labels": ["SIMULATED", "SYNTHETIC_DEMAND"],
  "correlationId": "4b0e…",
  "createdAt": "2026-11-12T18:04:11.532Z"
}
```

(Arrays are shortened. A real result has 5 delta entries per candidate and one provenance entry per run.) The stored bytes are `canonicalJson(result)`, so key order is fixed and the checksum is reproducible. `correlationId` and `createdAt` are those of the request that created the object. A replay returns the stored values. The replay's own `correlationId` goes into its log line and response header (12.3).

### Comparison_Pointer item (Projects_Table, SC-3)

| Attribute | Value |
|---|---|
| `PK` / `SK` | `COMPARISON#<comparisonId>` / `META` |
| `GSI1PK` / `GSI1SK` | `PROJECT#<projectId>#COMPARISONS` / `<createdAt>#<tieKey(comparisonId)>` |
| `comparisonId`, `projectId`, `baselineRunId`, `comparisonRunIds`, `comparisonKind`, `comparable`, `createdAt` | copied from the stored result |
| `resultS3Key`, `resultChecksum` | `comparisonResultKey(...)`, `sha256:` + hex of the stored bytes |
| `createdBy` | Caller_Subject (UUID), audit only (6.14, SC-11) |

`ComparisonPointerItem` is a strict Zod schema in `app/pointer.ts`, built from contract primitives (`ID_PATTERNS`, `Sha256Checksum`, `UtcTimestamp`). It is a service-internal storage shape: only this function reads or writes it, and it is never returned. Its public projection is the `ComparisonSummary` contract (CR-06). Every read goes through the schema, so a corrupted item gives 500, never a malformed response. The item is under 1 KB, far below the 32 KB `MAX_METADATA_ITEM_BYTES`.

### Keys read and written

| Resource | Key | Access | Grant |
|---|---|---|---|
| Run item | Simulations_Table `RUN#<runId>` / `META` | GetItem | IR-014 |
| Project, membership | Projects_Table `PROJECT#<p>` / `META`, `MEMBER#<sub>` | GetItem | IR-014 |
| Scenario version | Projects_Table `SCENARIO#<s>` / `VERSION#<v>` | GetItem | IR-014 |
| Demand_Pointer | Projects_Table `PROJECT#<p>` / `DEMAND#<d>` | GetItem | IR-014 |
| Comparison_Pointer | Projects_Table `COMPARISON#<id>` / `META`; `GSI1` | GetItem, PutItem, Query GSI1 | IR-014 + **amendment: Query on `projects/index/GSI1`** |
| Result manifest, metrics | `runResultManifestKey`, `runMetricsKey` | GetObject | IR-014 |
| Demand manifest | `demandManifestKey` | GetObject | IR-014 (A-15) |
| Comparison result | `comparisonResultKey` | GetObject, PutObject (If-None-Match) | IR-014 |

### Message_Catalog `comparison` namespace (excerpt)

Every quoted string in the requirements is a key with both locales (11.9). Keys named here are the ones tests assert on.

| Key | en-US | es-MX |
|---|---|---|
| `roleNotice` | Your role can't create comparisons. You can open existing comparisons below. | Tu rol no puede crear comparaciones. Puedes abrir las comparaciones existentes abajo. |
| `demandBanner` | Demand comparison: the two runs use different synthetic demand. Differences come from the demand assumptions, not from street changes. | Comparación de demanda: las dos corridas usan demanda sintética distinta. Las diferencias vienen de los supuestos de demanda, no de cambios viales. |
| `singleSeed` | Each run used one random seed ({seed}). Differences may include random variation and are not statistically tested. | Cada corrida usó una sola semilla aleatoria ({seed}). Las diferencias pueden incluir variación aleatoria y no se probaron estadísticamente. |
| `unroutable` | Trips that could not be routed: baseline {n}, candidate {m}. Metrics cover routed trips only. | Viajes que no se pudieron enrutar: línea base {n}, candidata {m}. Las métricas cubren solo los viajes enrutados. |
| `notCompared` / `mismatchLine` | Not compared / {field} differs: baseline {baselineValue}, candidate {candidateValue} | No comparadas / {field} es distinto: línea base {baselineValue}, candidata {candidateValue} |
| `fields.networkRevisionId` … `fields.sumoVersion` | road network revision, demand revision, random seed, simulated duration, SUMO version | revisión de la red vial, revisión de demanda, semilla aleatoria, duración simulada, versión de SUMO |
| `outcome.IMPROVED/REGRESSED/UNCHANGED` | Better / Worse / No change | Mejor / Peor / Sin cambio |
| `percentNotAvailable` | n/a (baseline is 0) | n/d (la línea base es 0) |
| `sentence.higher/lower` | In this simulation, {metric} was {value} higher/lower than the baseline | En esta simulación, {metric} fue {value} mayor/menor que la línea base |
| `announce.loaded` / `announce.notCompared` | Comparison loaded: {n} candidates compared / Runs not compared: {k} input differences | Comparación cargada: {n} candidatas comparadas / Corridas no comparadas: {k} diferencias de entrada |
| `list.empty` | No comparisons yet in this project. | Todavía no hay comparaciones en este proyecto. |
| `lineage.aiApproved` / `lineage.incomplete` | AI-suggested, approved by user / Lineage incomplete | Sugerida por IA, aprobada por el usuario / Linaje incompleto |

The es-MX values not fixed by the requirements (all except `roleNotice`, `demandBanner` and the sentence form) are proposals for review in the catalog PR. Catalog values never use "edge" or "junction" (shell rule).

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system-essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

Properties 1 to 9 are the nine `FOR ALL` criteria of the requirements, one property each (`testing.md`). Properties 10 to 36 come from the prework and cover the other testable criteria through the pure function each names. Generators come from `@simtj/contracts/testing` and `services/comparison/src/testing/arbitraries.ts`. They are bounded by Contract_Constants, so no generated document fails the contract for size alone. Run_Snapshot generators draw each Comparability_Fields member, `interventionsChecksum`, `scenarioId`, `scenarioVersionId` and `routability` independently "equal to the baseline" or "different", with metric values from 0 to `MAX_METRIC_VALUE` and forced zeros at a 10% rate.

### Property 1: The comparability gate is exact

*For any* generated baseline and 1 to `MAX_COMPARISON_RUNS` candidate Run_Snapshots compared as `STREET_CHANGE`, `compareRuns` returns `comparable: true` exactly when every Comparability_Fields member (with `sumoVersion` from the manifest and the others from the `Run` item) is equal for every candidate. `mismatches` is exactly the list of differing `(runId, field)` pairs, ordered by sorted candidate runId and then `COMPARABILITY_FIELDS` order, with the baseline and candidate values. Differences in `scenarioId`, `scenarioVersionId`, `interventionsChecksum` or `Run` fields outside Comparability_Fields add no entry, and a different `demandRevisionId` does add one.

**Validates: Requirements 3.7, 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 16.5**

### Property 2: Incomparable inputs produce no deltas

*For any* generated `STREET_CHANGE` input where at least one Comparability_Fields member differs for at least one candidate, `compareRuns` returns `comparable: false` and `deltas` equal to `[]`, and the result passes `parseContract('ComparisonResult')` once assembled.

**Validates: Requirements 3.8, 3.5**

### Property 3: Swapping baseline and candidate negates every delta

*For any* generated comparable pair of one baseline and one candidate, comparing (candidate as baseline, baseline as candidate) gives, per metric, `delta` equal to the exact negation of the original with zero normalized to `+0` (`Object.is` after normalization), `IMPROVED` and `REGRESSED` exchanged, `UNCHANGED` kept, and `deltaPercent` `null` exactly when the new baseline value is 0.

**Validates: Requirements 5.8**

### Property 4: The engine is deterministic and ignores candidate order

*For any* generated input and any permutation of its candidates, two calls of `compareRuns` and a call with the permuted candidates return byte-identical `canonicalJson` of `comparable`, `mismatches`, `disclosures`, `limitations` and `deltas`.

**Validates: Requirements 5.9**

### Property 5: One stored object and one pointer per comparisonId

*For any* generated sequence of 1 to 30 create requests over 1 to 5 generated Input_Sets, from 1 to 3 callers, with duplicates interleaved and run concurrently through `Promise.all` batches against the in-memory MetaStore and BlobStore models, `createComparison` leaves at most one S3 object and one Comparison_Pointer per `comparisonId`. Every successful response for one `comparisonId` has the same body bytes. The first response is 201 and the rest are 200. The pointer's `createdBy` is the caller of the request whose pointer write succeeded and never changes later. The pointer's `comparisonKind` equals the result's `comparisonKind`, which equals the request's kind.

**Validates: Requirements 6.12, 6.5, 6.14, 6.15, 16.10**

### Property 6: Endpoint access follows visibility first, then the Permission_Matrix

*For all* generated combinations of Role (the four D-06 roles plus an unrecognized or empty `cognito:groups`), Project_Membership present or absent, project existing or missing, comparison pointer existing or missing (for the `GET` by ID route), and endpoint in `COMPARISON_ENDPOINT_PERMISSIONS`, with spoofed role and user values in headers, query and body, the handler responds `FORBIDDEN` for an unrecognized role before any project read, `NOT_FOUND` when the target is not visible (with identical status, code and message for missing and non-visible), `FORBIDDEN` when the target is visible and `PERMISSION_MATRIX` denies the endpoint permission, and a success status otherwise. The expected response comes from a reference oracle written in the test from `docs/ACCESS_CONTROL.md`, not from `decideAccess`.

**Validates: Requirements 15.1, 1.6, 1.9, 1.11, 1.12, 6.10, 13.3, 13.4, 15.3, 16.9**

### Property 7: Denied requests change nothing and read no run output

*For all* generated Property 6 cases that respond `NOT_FOUND` or `FORBIDDEN`, the in-memory MetaStore and BlobStore models are byte-identical before and after the request, and the BlobStore call log has no `get` for any run output key.

**Validates: Requirements 15.2, 1.1**

### Property 8: The Kind_Classifier follows the D-14 rule

*For any* generated baseline and candidate Run_Snapshot pair, with each Demand_Comparability_Fields member independently equal or different, `classifyComparisonKind` returns `DEMAND` exactly when `demandRevisionId` is the only differing member, `STREET_CHANGE` exactly when no Comparability_Fields member differs (whatever `interventionsChecksum` does), and `INCOMPARABLE` otherwise.

**Validates: Requirements 16.4, 16.1, 16.2, 16.3**

### Property 9: Demand comparisons are deterministic and ignore candidate order

*For any* generated `DEMAND` input (candidates that differ from the baseline only in `demandRevisionId`, with generated Demand_Snapshots) and any permutation of its candidates, two calls of `compareRuns` and a call with the permuted candidates return byte-identical `canonicalJson` of `comparisonKind`, `comparable`, `mismatches`, `disclosures`, `limitations`, `deltas` and `demandTotals`. The assembled result has `labels` `[SIMULATED, SYNTHETIC_DEMAND]`.

**Validates: Requirements 16.15, 16.14**

### Property 10: Delta entries follow the formula and the outcome rule

*For any* generated comparable input, `deltas` has exactly `candidates × 5` entries, ordered by sorted candidate runId and then `D02_METRICS` order. Each entry's `baseline` and `candidate` are the exact `metrics.json` values of those runs, `delta` is `candidate − baseline`, `deltaPercent` is `null` exactly when `baseline` is 0 and `(delta / baseline) × 100` otherwise, `unit` is `METRIC_UNITS[metric]`, `betterDirection` is `BETTER_DIRECTION[metric]`, and `outcome` equals a reference oracle (`UNCHANGED` for 0, `IMPROVED` when the sign matches the direction, `REGRESSED` otherwise). No value is rounded, and every entry passes RF-06.

**Validates: Requirements 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 2.7**

### Property 11: Disclosures and limitations are exact and change nothing else

*For any* generated input, `disclosures` holds one `SAME_SCENARIO_VERSION` entry for each candidate with the baseline's `scenarioVersionId`, and one `UNROUTABLE_TRIPS_DIFFER` entry with both runs' trip counts for each candidate whose `unroutableTrips` differs, in candidate order and then `DISCLOSURE_CODES` order. `limitations` holds one `SINGLE_SEED` entry with the seed exactly when all compared runs share a seed. *For any* such input, changing only the candidates' `routability` leaves `comparable` and `deltas` byte-identical.

**Validates: Requirements 4.1, 4.2, 4.3, 8.2**

### Property 12: Provenance covers every run in order

*For any* generated input, comparable or not, `provenance` has one entry per run: the baseline first with role `BASELINE`, then each sorted candidate with role `CANDIDATE`. Each entry's IDs, keys, `metricsChecksum`, `runFingerprint` and Comparability_Fields values equal the snapshot's. For `DEMAND` inputs, `demandTotals` follows the same run order and each `odTotalsByVehicleClass` is deep-equal to the matching manifest's `assumptions.odTotalsByVehicleClass`. For `STREET_CHANGE` inputs, `demandTotals` is absent.

**Validates: Requirements 7.1, 7.2, 8.1, 16.13**

### Property 13: The demand gate accepts only pure demand differences

*For any* generated `DEMAND` request input, `compareRuns` returns a `DemandRejection` `INCOMPARABLE_RUNS` listing exactly the differing non-demand Demand_Comparability_Fields members of each `INCOMPARABLE` candidate when any candidate classifies `INCOMPARABLE`; otherwise `DEMAND_REVISION_NOT_DIFFERENT` naming exactly the `STREET_CHANGE` candidates when any exists; otherwise a core with `comparable: true`, no `demandRevisionId` mismatch and Property 10 deltas. Through `createComparison`, both rejections write nothing for every value of `requireComparable`.

**Validates: Requirements 16.6, 16.7, 16.8**

### Property 14: comparisonId depends only on the Input_Set

*For any* generated valid `CreateComparisonRequest`, `deriveComparisonId(buildInputSet(r))` matches `^cmp-[0-9a-f]{26}$` and `ID_PATTERNS.cmp`. It equals `cmp-` plus the first 26 characters of a reference SHA-256 over `canonicalJson`. It is the same for every permutation of `comparisonRunIds` and for any value of `requireComparable`. It changes when `projectId`, `baselineRunId`, the set of candidates, `comparisonKind` or `COMPARISON_ALGORITHM_VERSION` changes.

**Validates: Requirements 6.1**

### Property 15: Invalid create bodies fail at the right path

*For any* generated valid `CreateComparisonRequest` with one injected defect (an undeclared key from a list including `deltas`, `comparable`, `ownerId`, `createdBy` and `role`, a wrong type, 0 or `MAX_COMPARISON_RUNS + 1` candidates, a repeated candidate, or the baseline among the candidates), `validateCreateRequest` returns `VALIDATION_ERROR` with a `fieldErrors` path equal to the injected defect's path, and index-based paths name the index of the repeat. The unmodified request is accepted.

**Validates: Requirements 1.2, 1.3, 1.4**

### Property 16: Run item checks hide foreign runs and name visible problems

*For any* generated request and run item map (items missing, in a non-visible project, in another visible project, or in the request project, with any `RunStatus`), `checkRunItems` returns `NOT_FOUND` with no field errors when any run is missing or not visible. Otherwise it returns `RUN_PROJECT_MISMATCH` errors at exactly the paths of runs from another project when any exists. Otherwise it returns `RUN_NOT_SUCCEEDED` errors at exactly the paths of non-`SUCCEEDED` runs, each message naming the status. Otherwise it returns `ok`.

**Validates: Requirements 1.7, 1.8, 2.1**

### Property 17: Artifact verification reports the first failed check

*For any* generated valid run with matching manifest and metrics bytes, `verifyRunArtifacts` returns `ok` with metrics deep-equal to the parsed bytes. *For any* single injected defect (missing manifest, flipped manifest byte with `resultManifestChecksum` set, contract break, a manifest field that differs from the `Run`, missing `metricsKey` checksum entry, missing metrics, flipped metrics byte, metrics contract break, wrong metrics `runId`), it returns `failedCheck` equal to that defect's check name.

**Validates: Requirements 2.2, 2.3, 2.4, 2.5, 2.6**

### Property 18: Demand manifest verification reports the first failed check

*For any* generated valid Demand_Pointer and manifest bytes, `verifyDemandManifest` returns a snapshot whose checksum is the SHA-256 of the bytes. *For any* single injected defect (missing pointer, pointer not `READY`, missing bytes, flipped byte, contract break, a `demandRevisionId` or `networkRevisionId` that differs from the run), it returns that defect's check name.

**Validates: Requirements 16.11, 16.12**

### Property 19: requireComparable decides between a stored disclosure and a rejection

*For any* generated incomparable `STREET_CHANGE` input run through `createComparison` against the in-memory models, `requireComparable: true` responds `INCOMPARABLE_RUNS` with one field error per mismatch at the candidate's request path, and the stores stay unchanged. `requireComparable` absent or `false` stores and returns a result with those `mismatches` and `deltas: []`. A later `requireComparable: true` request for the same Input_Set responds `INCOMPARABLE_RUNS` and still writes nothing (SC-4).

**Validates: Requirements 3.9, 3.10**

### Property 20: Retries complete a half-written comparison

*For any* generated Input_Set and any injected fault in the create path (S3 `putIfAbsent` succeeds and the pointer `putIfAbsent` throws `StoreUnavailableError`; or an object already exists with no pointer), the faulty attempt responds 503 `SERVICE_UNAVAILABLE` with `retryable: true` or completes the pointer from the existing object. A following retry with the same Input_Set responds 200 or 201 with the stored object's bytes. The BlobStore then holds exactly one object for the `comparisonId`, and the pointer's `resultChecksum` equals that object's SHA-256.

**Validates: Requirements 6.6, 6.7**

### Property 21: Stored results are returned only when intact

*For any* generated stored `ComparisonResult` and pointer, `checkStoredResult` returns the parsed result when the bytes match. *For any* single flipped byte, truncation, contract break, or pointer with another `comparisonId` or `projectId`, it returns the matching failed check, and `getComparison` responds 500 `INTERNAL_ERROR` with no result fields in the body.

**Validates: Requirements 6.9, 6.11**

### Property 22: The comparison list is complete, ordered and minimal

*For any* generated set of 0 to 200 pointers across 1 to 3 projects, with `createdAt` values drawn from a small pool so ties are common, reading all pages of one project through `listComparisons` against the in-memory GSI1 model returns every pointer of that project exactly once, ordered by `createdAt` descending and then `comparisonId` ascending. No page has more than `MAX_COMPARISON_LIST_PAGE` items. `nextToken` is absent on the last page. Every item has exactly the `ComparisonSummary` keys, and the response passes `ComparisonListResponse`.

**Validates: Requirements 13.1, 13.2, 13.6**

### Property 23: Page tokens round-trip and reject everything else

*For any* generated `projectId` and GSI1 key, `decodePageToken(encodePageToken(t), projectId)` returns the key. *For any* generated string that is not such a token, any token issued for another `projectId`, and any token whose key names another partition, `decodePageToken` returns `INVALID`, and the route responds `VALIDATION_ERROR` at `/nextToken`.

**Validates: Requirements 13.5**

### Property 24: Error envelopes follow the table and leak nothing

*For all* `ErrorCode` values and *for any* generated internal error carrying stack traces, S3 keys, table names, ARNs and AWS request IDs in its message, `toErrorEnvelope` returns an envelope that passes the `ErrorEnvelope` contract, has `retryable` and HTTP status equal to `ERROR_CODE_TABLE[code]`, uses the request `correlationId`, and contains none of the injected strings.

**Validates: Requirements 1.10, 12.1**

### Property 25: The correlation ID is reused only when valid

*For any* generated `X-Correlation-Id` header value (absent, valid UUID, near-miss strings, overlong strings), `resolveCorrelationId` returns the header value exactly when it passes the contract UUID format, and otherwise a fresh UUID from the injected ID source.

**Validates: Requirements 12.2**

### Property 26: Log lines carry only allowlisted fields

*For any* generated `RequestLogInput` that also carries access tokens, raw JWT claims, the request body, metric values and email-shaped strings, `buildRequestLog` returns exactly the `RequestLog` keys. The subject appears only as `hashSubject(sub)`, and none of the injected values appears in the serialized line.

**Validates: Requirements 12.5**

### Property 27: Comparison controls follow comparison.create

*For all* five Current_Role values (four Roles and `null`) with project membership true or false, `deriveComparisonControls(checkPermission(…, 'comparison.create'))` shows run selection, "Compare" and "Compare demand revisions" exactly when the reference oracle from `docs/ACCESS_CONTROL.md` grants `comparison.create`, shows the role notice exactly when it does not, and never shows an edit or delete control.

**Validates: Requirements 14.1, 14.2, 16.22**

### Property 28: Run selection stays valid

*For any* generated run list (any statuses and versions) and sequence of selection actions, `selectionReducer` never selects a non-`SUCCEEDED` run, never holds the baseline among the candidates, and never holds more than `MAX_COMPARISON_RUNS` candidates. `canSubmit` is true exactly when a baseline is set and 1 to `MAX_COMPARISON_RUNS` candidates are selected. `defaultBaseline` returns the newest `SUCCEEDED` run of `v000001`, or `null` when none exists.

**Validates: Requirements 9.1, 9.2**

### Property 29: The Comparison_Table copies and formats stored values

*For any* generated valid `ComparisonResult` and Supported_Locale, `buildComparisonTable` returns `null` exactly when `comparable` is false. Otherwise it returns 5 rows in `D02_METRICS` order and per-candidate cells in `comparisonRunIds` order. Each cell's text equals the reference formatting of the stored value: seconds to 1 decimal, vehicles as integers, stops to 2 decimals, `deltaPercent` to 1 decimal with "%" or the `percentNotAvailable` text for `null`, each with its catalog unit. Outcome text is the `outcome.*` value. `sourceRunIds` names the baseline for baseline cells, the candidate for candidate cells and both for delta cells. `unrounded` is the stored number. The caption contains "Demand comparison" exactly when `comparisonKind` is `DEMAND`.

**Validates: Requirements 9.3, 9.4, 9.5, 9.6, 11.2, 7.3, 8.6, 16.17**

### Property 30: Banned phrases are always found

*For any* generated catalog value built from safe words, `containsBannedPhrase` returns false. *For any* such value with one phrase of the matching `BANNED_WORDING` locale part inserted at any position in random letter case, it returns true. A phrase from the other locale's part does not trigger the check for this locale.

**Validates: Requirements 11.8**

### Property 31: Not-compared lines name every mismatch

*For any* generated incomparable `ComparisonResult`, `buildMismatchLines` returns one line per `mismatches` entry in order, with `FIELD_LABEL_KEYS[field]` and the stored baseline and candidate values (durations as "{n} seconds").

**Validates: Requirements 8.5**

### Property 32: Notices match the result

*For any* generated `ComparisonResult`, `buildNotices` returns the `DEMAND_BANNER` notice exactly when `comparisonKind` is `DEMAND`, one `SINGLE_SEED` notice with the seed exactly when that limitation exists, and one `UNROUTABLE` notice per `UNROUTABLE_TRIPS_DIFFER` disclosure with that candidate's `runId` and the stored unroutable counts as `n` and `m`, in the fixed order of Components and Interfaces.

**Validates: Requirements 4.4, 8.4, 16.16**

### Property 33: The Demand_Totals_Table copies stored totals

*For any* generated `DEMAND` `ComparisonResult`, `buildDemandTotalsTable` returns columns in `provenance` order headed by each `demandRevisionId`, rows in `VEHICLE_CLASSES` order for exactly the classes non-zero in at least one entry, and cells equal to the stored integer formatted with "trips", or "Not in this demand revision" when the value is 0. It returns `null` for `STREET_CHANGE`.

**Validates: Requirements 16.18, 16.20**

### Property 34: Lineage chains are complete or marked incomplete

*For any* generated version tree in one scenario (1 to 80 versions, `parentVersionId` pointing to an earlier version, root `v000001`), set of start versions and set of versions whose reads fail, `walkLineage` returns, per start, the versions from start up the parent chain. It has `complete: true` exactly when it reached `v000001` without a failed read within `MAX_LINEAGE_DEPTH` versions, and otherwise it holds the versions read before the stop. `nearestSharedAncestor` equals a reference oracle: the first version of the candidate chain (self included) that is in the baseline chain, or `null`.

**Validates: Requirements 10.1, 10.3, 10.4**

### Property 35: List rows show the stored summary

*For any* generated `ComparisonListResponse`, `buildListRows` returns one row per item in order, with `comparisonId`, `createdAt`, baseline runId, `comparisonRunIds.length`, "Compared" exactly when `comparable`, "Demand comparison" exactly when `comparisonKind` is `DEMAND`, and the link `/projects/{projectId}/comparisons/{comparisonId}`.

**Validates: Requirements 13.7, 16.21**

### Property 36: Sentences and announcements use the stored numbers

*For any* generated delta entry and Supported_Locale, `differenceSentence` returns `null` exactly when `delta` is 0, and otherwise the catalog sentence with the metric name, the formatted absolute delta with its unit, and "higher" or "lower" (es-MX "mayor" or "menor") by the sign of `delta`. *For any* generated `ComparisonResult`, `loadedAnnouncement` returns the `announce.loaded` text with `n = comparisonRunIds.length` when comparable, and the `announce.notCompared` text with `k = mismatches.length` otherwise.

**Validates: Requirements 11.5, 11.7**

## Error Handling

### Service error table

Every response error is an `ErrorEnvelope` from `toErrorEnvelope(code, message, correlationId, fieldErrors?)`, with HTTP status and `retryable` from `ERROR_CODE_TABLE` (1.10). Messages are fixed strings or templates over contract enum values. They never carry an exception message, stack, S3 key, table name or AWS request ID (12.1).

| Condition | Code | HTTP | Retryable | Writes | Log category |
|---|---|---|---|---|---|
| No valid `sub` | `UNAUTHENTICATED` | 401 | no | none | `ACCESS_DENIED` |
| No recognized role in `cognito:groups` | `FORBIDDEN` | 403 | no | none, no reads | `ACCESS_DENIED` |
| Body > `MAX_REQUEST_BODY_BYTES` | `PAYLOAD_TOO_LARGE` | 413 | no | none | `REQUEST_INVALID` |
| Contract failure, undeclared field, count bounds, duplicates | `VALIDATION_ERROR` + `fieldErrors` | 400 | no | none | `REQUEST_INVALID` |
| Project missing or not visible; pointer missing; any run missing or not visible | `NOT_FOUND`, message `"Not found."` | 404 | no | none | `ACCESS_DENIED` |
| Visible, permission denied | `FORBIDDEN` | 403 | no | none | `ACCESS_DENIED` |
| Run from another visible project | `VALIDATION_ERROR`, `RUN_PROJECT_MISMATCH` | 400 | no | none | `REQUEST_INVALID` |
| Run not `SUCCEEDED` | `VALIDATION_ERROR`, `RUN_NOT_SUCCEEDED` | 400 | no | none | `REQUEST_INVALID` |
| `requireComparable` and incomparable; `DEMAND` with an `INCOMPARABLE` candidate | `INCOMPARABLE_RUNS`, `COMPARABILITY_MISMATCH` per field | 409 | no | none | — |
| `DEMAND` with an unchanged demand revision | `VALIDATION_ERROR`, `DEMAND_REVISION_NOT_DIFFERENT` | 400 | no | none | `REQUEST_INVALID` |
| Run artifact or scenario version check fails | `INTERNAL_ERROR` | 500 | no | none | `RUN_ARTIFACT_INVALID` + `failedCheck`, `failedRunId` |
| Demand pointer or manifest check fails | `INTERNAL_ERROR` | 500 | no | none | `DEMAND_ARTIFACT_INVALID` + `failedCheck`, `failedDemandRevisionId` |
| Assembled result fails its Contract | `INTERNAL_ERROR` | 500 | no | none | `RESULT_CONTRACT_INVALID` |
| Stored result or pointer corrupted on read | `INTERNAL_ERROR` | 500 | no | none | `COMPARISON_ARTIFACT_INVALID` |
| `nextToken` invalid | `VALIDATION_ERROR` at `/nextToken` | 400 | no | none | `REQUEST_INVALID` |
| DynamoDB or S3 throttling, timeout or 5xx after SDK retries | `SERVICE_UNAVAILABLE` | 503 | yes | possibly a result object without a pointer, completed by retry (6.7) | `STORE_UNAVAILABLE` |
| Unexpected exception | `INTERNAL_ERROR` | 500 | no | none before step 8; after it, at most a result object without a pointer, adopted by the next request (6.6) | the failing step's category |

**Stranded objects.** The only partial state is a result object with no pointer, after a 503 at step 9. It is correct, immutable and addressed by its deterministic `comparisonId`, so the next request with the same Input_Set adopts it (6.6). No sweeper is needed. A sweeper would also need `DeleteObject`, which this design avoids granting.

**Timeouts.** The function timeout is set by `infra-agent`. The handler passes an `AbortSignal` with the remaining time minus 1 s to every SDK call, so a slow store gives a clean 503 instead of a Lambda timeout with no envelope.

### Web error handling

| Situation | Behaviour | Criteria |
|---|---|---|
| Any `ErrorEnvelope` from the Api_Client | `ErrorMessage` (Error_Presenter) with "Reference: {correlationId}". No metric value is rendered. The run selection stays as it was. | 9.8 |
| `FORBIDDEN` from `POST /comparisons` | Same, plus no result is shown. | 14.5 |
| `INCOMPARABLE_RUNS` with field errors | Error_Presenter copy, then one line per field error built from `FIELD_LABEL_KEYS` and the candidate's runId. The user deselects that candidate. | 3.9, A-02 |
| Detail load `NOT_FOUND` | Error_Presenter copy for `NOT_FOUND`. The same view handles a missing ID and a non-visible project. | 6.10 |
| Lineage read failure | The chain shows the versions read so far and "Lineage incomplete". The table stays. | 10.4 |
| Feature chunk load failure | Shell `FeatureBoundary` ("This view failed to load." and "Retry"). | shell 4.6 |

## Testing Strategy

### Approach

Both property tests and example tests are used. The property tests check the universal rules above against the pure functions. The example and integration tests check concrete cases, wiring, rendering and accessibility. Per `testing.md`, every requirement gets one happy path, one invalid input asserting the documented code, and one fixture-based boundary integration test.

| Layer | Tool | What runs |
|---|---|---|
| Service pure units and properties | Vitest + fast-check, `pnpm --filter @simtj/comparison-service test` | `compareRuns`, `classifyComparisonKind`, `computeDeltaEntry`, `outcomeOf`, disclosures, provenance, `deriveComparisonId`, `validateCreateRequest`, `checkRunItems`, `verifyRunArtifacts`, `verifyDemandManifest`, `checkStoredResult`, `decideAccess`, `pointerSortKey`, page tokens, `toErrorEnvelope`, `resolveCorrelationId`, `buildRequestLog` (Properties 1–4, 8–18, 21, 23–26) |
| Service orchestration against models | Vitest + fast-check with `testing/in-memory-meta.ts` and `in-memory-blob.ts` (labeled fakes with conditional writes, GSI1 ordering, 412/409 and fault injection) | Properties 5, 6, 7, 19, 20, 22 through the real `handler` with API Gateway v2 event fixtures |
| Service integration (credential-free) | Vitest with DynamoDB Local and an S3-compatible local endpoint that honours `If-None-Match` (verified by a startup self-test, which marks the suite as skipped with a stated reason if the endpoint does not honour it) | 6.3, 6.4 and 6.6 against real SDK calls; Zona Río fixture runs from `fixtures/zona-rio/` (read-only, `geo-agent`) and `simulation-lifecycle` fixture outputs |
| Environment-dependent | `dev` stage after a human-approved deploy | 12.7 latency: 20+ `POST /comparisons` with 1 baseline and `MAX_COMPARISON_RUNS` candidates; p50, p95, cold-start count recorded in `services/comparison/EVIDENCE.md` against the 2,000 ms hypothesis. If no deploy happens, the PR states it as a blocker and records the local-model timing labeled as local. |
| Web pure models and properties | Vitest + fast-check (jsdom), `pnpm --filter @simtj/web test` | Properties 27–36 against `model/*` |
| Web render and interaction | Vitest + Testing Library + `msw` (jsdom) | 9.2 navigation, 9.7 no filter controls, 9.8 / 14.5 error states, 7.3 Source keyboard toggle, 7.4 header, 8.3 Label_Bar claim, 10.2 AI mark, 13.8 empty list, 14.3 player vs runner read-only equality, 14.4, 14.8 one render per Role, 16.19, 16.22 request body, 16.23 banner per locale, Report_Panel slot props |
| Accessibility | Vitest browser mode with axe-core, `pnpm --filter @simtj/web test:browser` (WS-8) | 11.6 (selection, comparable, not-compared, error), 14.7 (player read-only and list, both locales), 16.24 (`DEMAND`, both locales); keyboard paths of 11.4 with visible focus checks |
| Copy | `copy-check.test.ts` in `pnpm test` | 11.8 real scan of the `comparison` namespace and feature string literals; 11.9 presence of every requirement key in both locales |
| Structure | Vitest | 6.8 route table has no `PUT`/`PATCH`/`DELETE`; 15.4 the access test imports `COMPARISON_ENDPOINT_PERMISSIONS`; ESLint purity rules on `engine/`, `identity/`, `access/`, `eligibility/`, `listing/` via fixture files that must fail lint |
| Algorithm drift (R-05) | Vitest snapshot `src/engine/algorithm.snapshot.json` | Holds `COMPARISON_ALGORITHM_VERSION`, `BETTER_DIRECTION`, `DISCLOSURE_CODES`, `LIMITATION_CODES` and the output of `compareRuns` on 3 fixed inputs. The test fails when any of those changes while the version is unchanged. |

### Property test configuration

- Library: `fast-check` (TypeScript only; this spec has no Python code). Runs: 100 per property from the central repo-scaffold `vitest.setup.ts`. Property 5 and Property 22 keep 100 runs with bounded sequence lengths. No property raises the budget.
- One test per property, named `Property N: <title>` with `Validates: Requirements X.Y` in its description, and a comment tag `Feature: scenario-comparison, Property N: <property text>`.
- Property 6 and Property 27 enumerate their finite domains exhaustively in addition to the random spoofing inputs.
- Generators come from `@simtj/contracts/testing` for every shared shape and are bounded by Contract_Constants.
- A failing property reports its seed and shrunk counterexample. The fixed counterexample is committed as an example test.
- Clocks and ID sources are injected. No test reads wall-clock time or calls the network.

### Example and edge cases required per requirement

- 1: body at `MAX_REQUEST_BODY_BYTES` and one byte over (with invalid JSON, to prove no parse); 3D Player member gets 403; non-member Scenario Runner gets 404; spoofed `X-User-Role` header ignored.
- 2: each named failed check appears once in a log assertion; the log line has the runId and no metric value.
- 3, 16: `demandRevisionId` differs under `STREET_CHANGE` → mismatch; same under `DEMAND` → deltas; `interventionsChecksum` differs under `DEMAND` → 409.
- 5: baseline 0 for each metric; equal values → `UNCHANGED` with `delta` `0` (not `-0`) in the stored JSON; huge `deltaPercent` → 500 until CR-04 (R-07).
- 6: duplicate request from another user returns 200 with the original `createdBy`; S3 412 path; S3 409 path; pointer `ConditionalCheckFailed` path.
- 13: 51 pointers give two pages; tie on `createdAt`; token from another project.

### G4 evidence

`pnpm test`, `pnpm --filter @simtj/web test:browser`, `pnpm lint` and `pnpm typecheck` exit 0. On the Zona Río fixture runs, one comparable pair shows deltas and one pair with a different seed is stored as not compared, with both responses committed as example fixtures. Measured latency is recorded as observed, or reported as a blocker. Nothing is claimed for a cloud run that did not happen.

## Cross-spec gaps found

| ID | Owner | Gap | Proposed resolution |
|---|---|---|---|
| G-01 | `data-contracts` | CR-01 to CR-10. `comparisonKind` does not exist yet, and it is required. | One contracts PR before 1.0.0. Batch it with the other Wave 4 requests (data-contracts R-04). |
| G-02 | `infrastructure-security` (IR-014) | Pointer table is projects, not simulations (SC-3). The comparison list needs `Query` on `projects/index/GSI1`. The index is reused, so infra 9.10 is not violated and IR-014's BLOCKED part can close. | Amend IR-014 with the GSI1 `Query` and `GSI1PK = PROJECT#<projectId>#COMPARISONS`. Amend requirements A-03 and A-09. |
| G-03 | `web-shell-auth` | The shell mounts `/projects/:projectId/comparison`. Requirements 9.2 and 13.7 use `/projects/{projectId}/comparisons` and `/…/comparisons/{comparisonId}`. | Change the route to `/projects/:projectId/comparisons/*` (tab "Compare"), with nested routes inside the feature. |
| G-04 | `web-shell-auth` | WS-7 `scenarios` entry declined (SC-7). | Remove the Scenarios tab or make it shell-owned. If the user wants it here, add a requirement to this spec first. |
| G-05 | `web-shell-auth` | WS-6 is adopted. The glossary entry for Banned_Wording_List in this spec still says `features/comparison/`. The shell should export its pure phrase matcher so both checks share one implementation. | Amend this spec's glossary. Export `findBannedPhrases` from `shared/i18n`. |
| G-06 | `ai-evaluation-agent`, this spec | The Report_Panel (A-01) has no requirement in this spec. No route lists evaluation requests for a `comparisonId`. Evaluation 16.1 (only beside a visible Comparison_Table) contradicts 16.5 (show `comparabilityNotes` when `comparable` is false), because 8.6 renders no table then. The `evaluation.*` catalog namespace is not in `FEATURE_NAMESPACES`. | Add a Report_Panel requirement here that adopts evaluation 16 and 19. Add `GET /projects/{projectId}/ai/evaluation-requests?comparisonId=` to evaluation. Amend 16.1 to "beside the displayed comparison". Put the keys under `comparison.evaluation.*`, or add an `evaluation` namespace in the shell. |
| G-07 | `ai-evaluation-agent` | Glossary uses `baselineValue` / `candidateValue` (SC-1). A-14 (DEMAND wording) needs confirmation. | Rename to the contract names. Confirm A-14. |
| G-08 | `simulation-lifecycle` | `ResultManifest.routability` (CR-11) is required here. The run list page contract name is not fixed. Routability excludes buses, while SL-7 metrics include them (SC-10). | Land A-03 with the contracts PR. Name the run page contract (for example `RunPage = { items: Run[], nextToken }`). Amend 4.4 here. |
| G-09 | `geospatial-persistence` | Page fields are `{ items, nextCursor }` and query `cursor`. Requirement 13.2 uses `nextToken`. | Keep `nextToken` here as approved, or rename both to one term in the contracts PR (`Page<T>`). The user picks one. |
| G-10 | this spec | Requirements text to amend: glossary Delta_Entry (SC-1), A-03/A-09 table (SC-3), A-10 resolved by `useCurrentRole()`, A-15 resolved by `DemandPointer.manifestChecksum`, 16.18 zero-total classes (SC-9), 4.4 bus wording (SC-10), Banned_Wording_List path (WS-6). | One requirements amendment PR before tasks. |

## Risks and Mitigations

| ID | Risk | Mitigation |
|---|---|---|
| R-01 | Single-seed noise read as an effect | `SINGLE_SEED` notice, non-causal sentence form, copy check (requirements R-01). |
| R-02 | Dropped trips distort deltas | `UNROUTABLE_TRIPS_DIFFER` disclosure next to the column. A blocking threshold is decided after measured fixture runs. |
| R-03 | Contract lag blocks Wave 4 | CR list is complete in one table. Pure engine code can be written against `@simtj/contracts/testing` arbitraries once the PR is open, but it merges only after it. |
| R-04 | "0.0%" shown next to "Worse" after rounding | The Source disclosure shows the unrounded `delta` and percent. |
| R-05 | The algorithm changes without a `COMPARISON_ALGORITHM_VERSION` bump | Algorithm snapshot test. The version is part of the Input_Set, so a bump gives new IDs and never overwrites old results. |
| R-06 | A demand comparison is read as a street-change result | Persistent banner, caption text, list label, `comparisonKind` on every result and summary. |
| R-07 | `deltaPercent` above `MAX_METRIC_VALUE` for a tiny non-zero baseline gives a 500 | CR-04. Until it lands, the 500 is logged as `RESULT_CONTRACT_INVALID` and an example test documents it. |
| R-08 | The 2,000 ms p95 target is a hypothesis: about 16 parallel reads per create, plus Lambda cold starts | Parallel reads, the pointer check before artifact reads, and measured numbers recorded in `EVIDENCE.md`. Memory size is tuned by `infra-agent` from the measurement. |
| R-09 | A local S3 emulator ignores `If-None-Match`, so the integration test passes falsely | Startup self-test of the emulator. The in-memory model is the property-test oracle. Real S3 behaviour is checked once in `dev`. |
| R-10 | Floating point: `deltaPercent` from IEEE division drifts from a decimal reference | RF-06 uses a relative tolerance. The engine uses exactly the RF-06 operation order, so it passes with zero error. |
