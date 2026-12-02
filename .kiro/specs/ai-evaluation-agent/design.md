# Design Document — ai-evaluation-agent

## Overview

This design covers everything under `services/agents/evaluation/**`, owned by `evaluation-agent`:

1. **Evaluation_API** (`evaluation-api`, Python 3.12 Lambda, `arm64`). It serves `POST /projects/{projectId}/ai/evaluation-requests` and `GET /projects/{projectId}/ai/evaluation-requests/{requestId}`. It also serves the list route `GET …/evaluation-requests?comparisonId=` of Requirement 20 (EA-13). It admits requests, reuses stored reports by Evaluation_Key and returns verified reports.
2. **Evaluation_Worker** (`evaluation-worker`, Python 3.12 Lambda, async). It loads the evidence as the caller, runs the Insufficient_Data_Check, invokes the runtime at most twice, runs the Output_Guard and persists the Report_Artifact.
3. **Evaluation_Agent** (AgentCore runtime `simtj_<env>_evaluation`, ARM64 container). It is a Strands agent with exactly three read-only Evaluation_Tools and a hard tool, token and time budget.
4. **Output_Guard** (pure Python, runs in the worker). It decides whether model output becomes an `EvaluationReport`. It overwrites server-owned fields, copies nothing numeric from the model that the comparison does not hold, and rejects instead of repairing.

The product agent computes no numbers. `scenario-comparison` is the single producer of deltas, `outcome` and `betterDirection` (structure.md resolution 5, SC-2). This spec adds narrative, caveats and a recommendation around those numbers. The Report_Panel that displays the report is built by `comparison-agent` under `scenario-comparison` Requirement 17 (A-01). This design states the interface the panel needs from this spec.

**Post-design amendment (2026-10-31, commit d40750b and the Displayed_Comparison fix).** The requirements gained the report list route in Requirement 20 (A-16, resolves EA-13), `comparisonKind` and the Demand_Kind_Sentence in 18.9 and 18.10 (A-17, resolves EA-12), the contract Delta_Entry names `baseline` and `candidate` in the glossary and 3.3 (A-18), `numericDeltasSource` kept in 3.2 (A-19, resolves EA-8), the exact synthetic limitation form in 14.2 (A-20, resolves EA-7), and the Recorded_Model Volatile_Id normalization in 15.8 and 15.9 (A-21, gap G7). 16.1, 16.7, 19.5 and the glossary now place the Report_Panel beside the Displayed_Comparison, a Comparison_Table or the "Not compared" state, and A-01 is resolved by `scenario-comparison` Requirement 17. The cross-spec rulings of the same date also apply: request IDs use the contract `req-` prefix (data-contracts 27.2), every evaluation item carries `ProjectItemsPK`, every write that publishes into a project carries a `ConditionCheck` on the Project item's `deleting` flag, a deleting project is not found, and a worker whose publish is cancelled by that check deletes the one object it wrote. This design covers them in place: EA-13 and EA-22 to EA-24, the "Report list" and "Project deletion guard" subsections, and Properties 36 and 37.

### Research findings that shape the design

| Finding | Source | Effect |
|---|---|---|
| The planning agent already settled identity delegation (PA-1), partition-key prefixes for `LeadingKeys` (PA-3), the guard's location in the worker (PA-6), the API base URL through SSM (PA-13), tracing off (PA-14), worker timeout 290 s with async retries 0 (PA-15), and raw JSON output with no structured-output repair (PA-17). | `ai-planning-agent` design, Decisions | Reused as-is, so both product agents follow one pattern. Their code is still separate (13.3, 13.4). |
| AgentCore runtimes keep IAM SigV4 inbound auth, and custom headers named `X-Amzn-Bedrock-AgentCore-Runtime-Custom-*` can be allowlisted per runtime. | [AgentCore custom headers](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/runtime-header-allowlist.html), [AgentCore inbound/outbound auth](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/runtime-oauth.html) | The caller's access token travels in `X-Amzn-Bedrock-AgentCore-Runtime-Custom-Simtj-Access-Token`. It never goes in the payload, so 1.13 holds exactly (EA-1). |
| `ComparisonResult` delta entries use `baseline` and `candidate` (SC-1). Each entry carries `betterDirection` and `outcome` (SC-2, CR-02). `provenance` lists every run with `scenarioId`, `scenarioVersionId`, `metricsChecksum` and all Comparability_Fields (CR-01). `limitations` holds structured `SINGLE_SEED { code, seed }` entries. `disclosures` holds `UNROUTABLE_TRIPS_DIFFER { runId, baseline: Trips, candidate: Trips }`. `comparisonKind` is `STREET_CHANGE` or `DEMAND`. | `scenario-comparison` design, SC-1, SC-2, CR-01 to CR-09 | A Finding copies `baseline`, `candidate`, `delta`, `unit` and `outcome` from its delta entry. The requirements now use the same names (A-18). Comparability checks against manifests use `provenance` (8.10). Structured limitations are rendered to fixed strings (EA-7). |
| `checkReportAgainstComparison(r, c)` returns `{ path, reason: 'COMPARISON_ID' \| 'COMPARABLE' \| 'FINDING_NOT_IN_COMPARISON' \| 'VALUE_MISMATCH' } \| null`. It matches by `(candidateRunId, metric)`, uses exact equality, and the first difference wins. It exists in TypeScript only. | `data-contracts` design, `ai/evaluation-report.ts` | A Python port with a parity fixture is requested (X-03). The guard compares `outcome` itself until the helper covers it. |
| The data-contracts design removed `numericDeltasSource` ("gone, as A-07 says"). RF-13 requires `SYNTHETIC_DEMAND_LIMITATION` to be one of the `limitations` entries. | `data-contracts` design, Comparison and AI, RF-13 | Conflicted with Requirements 3.2 and 14.2. **Resolved (2026-10-31):** requirements A-19 keeps `numericDeltasSource` and `contracts-agent` restores it (EA-8); A-20 fixes the 14.2 form and RF-13 accepts an entry that starts with the constant (EA-7). |
| The Comparison_Service rejects a non-`SUCCEEDED` run with 400 `VALIDATION_ERROR` and one field error `RUN_NOT_SUCCEEDED` per run, at the run's request path. | `scenario-comparison` design, eligibility step 3 | A-04 resolved: there is no `RUN_NOT_VERIFIED` code. A response whose field errors are all `RUN_NOT_SUCCEEDED` maps to 6.4 (EA-5). |
| `GET /runs/{runId}/results` returns 409 for a run that is not `SUCCEEDED`. It verifies the manifest SHA-256 against `resultManifestChecksum` and returns `RunResultsView { run, manifest, urls }` with presigned `metrics.json`. The scenario version patch set is readable through `GET …/scenarios/{s}/versions/{v}/artifacts/interventions` (★ route). | `simulation-lifecycle` design, run-read; `geospatial-persistence` route table | A-05 resolved: no new endpoint is needed for `get_patch_set_diff`. |
| IR-016 gives the evaluation runtime role S3 `GetObject` and DynamoDB `GetItem`, and gives the worker `GetObject` on `comparison`. | `infrastructure-security` permission table | Conflicts with 13.1. Evidence is read through the SimTJ APIs as the caller (EA-4), so those grants are removed (X-01). |
| `EvaluationReportSummary` is a strict `{ requestId (req-), reportId (rep-), goal \| null, locale, createdAt }`; `EvaluationReportList` is `{ items }` with at most `MAX_EVALUATION_REPORTS_PAGE` (50) items and no cursor. Data-contracts Requirement 26 adds `Project.deleting` and `projectItemsPartitionValue(projectId)` = `PROJECTITEMS#<projectId>`. Infra A-47 adds the sparse `KEYS_ONLY` `ProjectItemsIndex` on attribute `ProjectItemsPK`; the Idempotency_Record does not carry it (geo GP-21). | `data-contracts` Requirements 26 and 27; cross-spec rulings 2026-10-31 | The list route returns that shape with no paging (EA-13). Every evaluation item builder sets `ProjectItemsPK`, and the publishing writes carry the not-deleting check (EA-22). |
| Strands tracing can export prompt and completion text. | Strands observability docs (checked at implementation) | No OpenTelemetry export in MVP. Strands, botocore and httpx loggers run at `WARNING` (PA-14, 11.2). |

### Decisions

| ID | Topic | Decision | Rejected alternative |
|---|---|---|---|
| EA-1 | Caller identity in tools (PA-1) | The runtime keeps IAM inbound auth. The API sends the caller's access token to the Comparison_Service. The worker receives the token in its async event and sends it in the allowlisted runtime header. The tools forward it as `Authorization: Bearer`. Every evidence read therefore passes the same authorizer and `authorize()` call as a direct user read (8.9). The token never enters the payload, the model context or a log line. | A service credential for the runtime. That lets a compromised model read any project. |
| EA-2 | DynamoDB keys (PA-3) | Evaluation_Request `PK = EVALREQ#<requestId>`, `SK = META`. Evaluation_Key `PK = EVALKEY#<comparisonId>`, `SK = KEY#<evaluationKey>`. Idempotency_Record `IDEMP#<sub>` / `KEY#<key>` (geo shape). The distinct prefixes let IAM restrict each role with `dynamodb:LeadingKeys` (13.2). The `EVALKEY#<comparisonId>` partition also holds one Report_List_Entry per `SUCCEEDED` request (`SK = LIST#…`, EA-13), so the report list for one comparison is a single-partition `Query` with no new index. | `PROJECT#<p>` / `EVALREQ#<id>`. `LeadingKeys` covers only the partition key, so it cannot separate these items from other project items. |
| EA-3 | Where the guard runs (PA-6) | In the Evaluation_Worker. The runtime returns the raw final text, a Tool_Ledger built by tool code, usage and versions. | Guarding in the runtime would let the component that holds model output approve it. |
| EA-4 | Evidence read path | The worker and the tools read the same four SimTJ routes with the caller's token: `GET /comparisons/{comparisonId}`, `GET /runs/{runId}`, `GET /runs/{runId}/results` plus the presigned `metrics.json`, and `GET /projects/{p}/scenarios/{s}/versions/{v}/artifacts/interventions` plus the presigned patch set. Neither the worker nor the runtime holds S3 `GetObject` or DynamoDB read grants on run or comparison data. | Direct S3 reads. They would break 13.1 for the runtime and bypass `authorize()` for the worker. |
| EA-5 | Comparison_Service errors (1.8 vs 6.4) | A 400 `VALIDATION_ERROR` whose field errors are all `RUN_NOT_SUCCEEDED` creates an `INSUFFICIENT_DATA` request listing those runs (6.4). Any other 400 or 404 is passed through (1.8). A 5xx or a timeout returns 503 `SERVICE_UNAVAILABLE`, retryable, and writes nothing. | Passing every 400 through. Then 6.4 never happens. |
| EA-6 | Evaluation_Key race | The worker reads `EVALKEY#…` before its first attempt. If the key is claimed, it marks its request `SUCCEEDED` with the holder's `reportId`, `resultS3Key` and `resultChecksum`, in one transaction with its own Report_List_Entry and the project not-deleting check (EA-13, EA-22), and invokes nothing. If the claim fails inside the persist transaction, the worker does the same and logs `STRANDED_ARTIFACT` for its own object (7.4). One Evaluation_Key always maps to one report; several `SUCCEEDED` requests may reference it, and each one is listed (20.1). | Marking the loser `FAILED`. The user would then see a failure while a valid report exists. |
| EA-7 | Required limitation strings | (a) `f"{SYNTHETIC_DEMAND_LIMITATION} ({ids})"`, following PA-9. (b) The 14.3 seed sentence. (c) The 14.4 network sentence. (d) One 14.5 sentence per `UNROUTABLE_TRIPS_DIFFER` disclosure. When a value differs between runs, `{ids}`, `{seed}` and `{networkRevisionId}` list the distinct values in `provenance` order, joined by `", "`. A `SINGLE_SEED` comparison limitation renders to the 14.3 sentence, so 14.6 adds no second copy. **Resolved (2026-10-31, A-20):** 14.2 now states this form exactly, and RF-13 accepts an entry that starts with the constant. | Two entries: the bare constant plus "Demand revision: …". That invents a sentence nobody approved. |
| EA-8 | `numericDeltasSource` | Requested back in the contract as the literal `'computed-tool'`, next to `numericDeltasRef` (= `comparisonId`). `ai-agents.md` names the field, and Requirement 3.2 sets it. **Resolved (2026-10-31, A-19):** 3.2 is unchanged and `contracts-agent` keeps the field. | Silently dropping 3.2. |
| EA-9 | How a metric is "named" (4.4, 5.5) | The text contains the D-02 identifier exactly, for example `meanTravelTimeSeconds`, in both locales (18.6). | Localized labels. They would need a catalog in Python that matches the web catalog. |
| EA-10 | Numbers the narrative may use | The Tool_Value_Set holds every number from tool results and the invocation context, plus the absolute value of each negative number, because the sign is expressed in words ("fell by 12.4"). Digits inside a known ID are masked before tokenizing (3.7). **Needs confirmation.** | The literal set only. Then "travel time fell by 12.4 seconds" is rejected whenever the delta is −12.4. |
| EA-11 | Wording scope | The wording lists and the Numeric_Token rule also apply to limitation entries the model adds (14.7). Server-built entries are exempt. **Needs confirmation**, because the requirements name only `narrative`, `caveats` and `recommendation`. | Leaving model-added limitations unchecked. That opens a channel around 3.7, 5.6 and 2.6. |
| EA-12 | `DEMAND` comparisons (scenario-comparison A-14) | The report gains `comparisonKind`, overlaid from the `ComparisonResult`. When it is `DEMAND`, the narrative must contain the Demand_Kind_Sentence, the Report_Locale text of `scenario-comparison` Requirement 16 criterion 16, which says differences come from demand assumptions and not from street changes. A missing sentence is `FIXED_SENTENCE_MISSING`. **Resolved (2026-10-31, A-17):** now 18.9 (overlay) and 18.10 (sentence); `contracts-agent` adds the field. | No kind in the report. A demand-sensitivity result could then read as a street-change effect (scenario-comparison R-06). |
| EA-13 | Finding reports for a comparison (Requirement 20, G4) | `GET /projects/{projectId}/ai/evaluation-requests?comparisonId=` checks visibility and `evaluation.view`, validates `comparisonId`, checks the Comparison_Pointer belongs to the project, then runs one `Query PK = EVALKEY#<comparisonId>`, `begins_with(SK, 'LIST#')`, ascending, `Limit` 50, and returns `EvaluationReportList`. The worker writes one Report_List_Entry per `SUCCEEDED` request in the same transaction that sets `SUCCEEDED`, with `SK = LIST#<inverted createdAt>#<requestId>`, so key order is `createdAt` descending then `requestId` ascending (20.1). There is no cursor: `MAX_EVALUATION_REPORTS_PAGE` (50) caps the list (20.2). **Resolved (2026-10-31, A-16).** | Querying the `KEY#` items: a request that reused a holder's report (EA-6) is `SUCCEEDED` but has no key item, so 20.1 would miss it. Storing request IDs in the browser: other members would never see existing reports, so 19.2 fails. |
| EA-14 | Retry budget | At most `MAX_ATTEMPTS = 2` attempts in total, whatever the cause (9.2, 9.3). `EVIDENCE_MISMATCH`, `COMPARISON_TOO_LARGE` and `VERSION_SKEW` are found before or outside an attempt and are not retried, because the inputs would not change. | Separate budgets per cause. That allows three attempts, which exceeds the 290 s worker timeout. |
| EA-15 | Stuck requests (PA-11) | `effective_view` reports `FAILED` / `SERVICE_UNAVAILABLE` for `RUNNING` or `QUEUED` older than `EVALUATION_REQUEST_TIMEOUT_SECONDS`. It persists that state with a conditional update, so a late worker cannot succeed afterwards. | Reporting the state without writing it. |
| EA-16 | Worker settings (PA-15) | Timeout 290 s, async `MaximumRetryAttempts: 0`, SQS DLQ. Idempotent through the conditional `QUEUED → RUNNING` write. | The 29 s Api_Stack cap (infra 5.10). It cannot hold one 120 s attempt. |
| EA-17 | API base URL (PA-13) | SSM parameter `/simtj/<env>/evaluation/apiBaseUrl`, written by the Api_Stack and read once per container by the API, the worker and the runtime. | A runtime environment variable, which creates an Api ↔ Agents stack cycle. |
| EA-18 | Output format (PA-17) | The model returns one JSON object as its final message. `extract_final_json` takes it without repair. Strands `structured_output` is not used. | A validation retry that repairs output, which `ai-agents.md` forbids. |
| EA-19 | Version skew | `promptVersion` and `toolSetVersion` come from `versions.py`, computed from packaged files, in the API, the worker and the runtime. The worker rejects a runtime response whose versions differ from its own: `FAILED`, `INTERNAL_ERROR`, category `VERSION_SKEW`, no retry. | Trusting the runtime's values. The Evaluation_Key computed by the API would then describe a different build than the report. |
| EA-20 | Report_Panel owner and catalog namespace | `comparison-agent` builds the panel in `apps/web/src/features/comparison/report-panel/` under `scenario-comparison` Requirement 17, which adopts Requirements 16 and 19. Catalog keys use the shell namespace `evaluation`, so `evaluation.requestNotAllowed` stays literal (19.3). **Resolved (2026-10-31):** A-01 is answered by `scenario-comparison` Requirement 17, and the `evaluation` namespace is the ruled catalog home. | `comparison.evaluation.*`. That breaks the key named in 19.3. |
| EA-21 | Fixed messages outside the report | The INSUFFICIENT_DATA message (6.6), the FAILED message (9.4), the `comparabilityNotes` template (2.3) and the limitation sentences stay `en-US` in every Report_Locale until es-MX text is approved (A-14). | Machine translation. Nobody would have approved the text. |
| EA-22 | Project-owned items and project deletion (geo X-16 to X-19, synthetic-demand X-11) | The Evaluation_Request, Evaluation_Key and Report_List_Entry builders set `ProjectItemsPK = projectItemsPartitionValue(projectId)`; the Idempotency_Record does not (geo GP-21). The admission transaction (both the `QUEUED` and the 6.4 `INSUFFICIENT_DATA` form) and the worker's two publishing transactions (persist, EA-6 reuse) each add a `ConditionCheck` on `PROJECT#<projectId>` / `META` with `attribute_exists(PK) AND (attribute_not_exists(deleting) OR deleting <> :true)`. A Project item with `deleting = true` counts as missing in `decide_access`, so all three routes return the shared 404. Status-only writes (`RUNNING`, `FAILED`, worker `INSUFFICIENT_DATA`) carry no check, because they publish nothing new and the Project_Deletion_Worker reaches the item through `ProjectItemsIndex`. When the persist transaction is cancelled by the project check, the worker deletes the `report.json` it wrote (that key only), logs outcome `PROJECT_DELETING`, and leaves the request status alone. This needs `s3:DeleteObject` on `projects/*/ai/evaluations/*/report.json` only. | Checking at admission only. A worker that finishes during deletion would publish a key and a list entry into a project being removed, and leave an object behind the deletion listing. |
| EA-23 | Recorded_Model hash (G7, 15.8, 15.9) | Same rule as `ai-planning-agent` PA-21, reimplemented in this package (13.4): `normalize_volatile_ids` escapes literal `\` and `<`, then replaces each Volatile_Id with `<kind:n>`, numbered by first occurrence per kind. Kinds are run, comparison, report, request (`req-`) and proposal IDs by their contract patterns, `correlationId` as a UUID, and the untrusted-block nonce. The recording key is `sha256(normalize_volatile_ids(canonical_json({system, tools, messages})))`. | Hashing raw text, which breaks every recording when a test generates new IDs. |
| EA-24 | Request ID format | `requestId = 'req-' + lowercase ULID`, the contract pattern of data-contracts 19.1 and 27.2. No `evreq-` pattern is requested. Planning and evaluation requests share the prefix but live under different partition prefixes (`EVALREQ#`), so they never collide in storage or IAM. | A separate `evreq-` prefix, which `EvaluationReportSummary.requestId` would reject. |

## Architecture

```mermaid
flowchart LR
  panel["features/comparison/report-panel<br/>(comparison-agent, A-01)"] -->|"POST / GET / list evaluation-requests<br/>Bearer access token"| apigw["HTTP API<br/>Cognito JWT authorizer"]
  apigw --> api["evaluation-api<br/>(Evaluation_API)"]
  api -->|"GetItem / TransactWriteItems / Query"| ddb[("Projects_Table<br/>EVALREQ#, EVALKEY# (KEY#, LIST#), IDEMP#,<br/>PROJECT# (read, ConditionCheck), COMPARISON# (read)")]
  api -->|"GetObject …/evaluations/*/report.json"| s3[("Artifact_Bucket")]
  api -->|"POST /comparisons (caller token)"| apigw
  api -.->|"lambda Invoke (Event)<br/>{requestId, projectId, accessToken}"| worker["evaluation-worker<br/>(Insufficient_Data_Check + Output_Guard)"]
  worker -->|"GET comparison, runs, results,<br/>patch sets (caller token)"| apigw
  worker -->|"UpdateItem EVALREQ#<br/>GetItem / PutItem EVALKEY#<br/>ConditionCheck PROJECT#"| ddb
  worker -->|"PutObject report.json (If-None-Match: *)<br/>DeleteObject own key (EA-22 only)"| s3
  worker -->|"InvokeAgentRuntime (SigV4)<br/>6-field payload + token header"| rt["AgentCore runtime<br/>simtj_env_evaluation"]
  rt -->|"Converse"| bedrock["Bedrock<br/>Claude Sonnet (bedrockModelArns)"]
  rt -->|"3 read tools, Bearer = caller token"| apigw
  apigw --> cmp["services/comparison"]
  apigw --> sim["services/simulation run-read"]
  apigw --> geo["services/api version artifacts"]
  rt -->|"HTTPS GET presigned URL"| s3
```

The runtime `simtj_<env>_evaluation` holds no S3 or DynamoDB permission (13.1). Only `evaluation-worker` can invoke it (infra `AGENTCORE_INVOKERS` lint, 1.12). The planning runtime and its code are unreachable from here (13.3).

### Request lifecycle

```mermaid
sequenceDiagram
  participant U as Report_Panel
  participant A as evaluation-api
  participant C as Comparison_Service
  participant D as DynamoDB
  participant W as evaluation-worker
  participant R as Evaluation_Agent runtime
  participant S as S3
  U->>A: POST …/ai/evaluation-requests (Idempotency-Key)
  A->>A: size ≤ MAX_REQUEST_BODY_BYTES, role, visibility, authorize(evaluation.request)
  A->>A: validate body; if pair: authorize(comparison.create)
  A->>D: Get IDEMP#sub/KEY#k → PROCEED | REPLAY | CONFLICT
  alt baselineRunId + comparisonRunIds
    A->>C: POST /comparisons (caller token, x-correlation-id)
    C-->>A: 200/201 ComparisonResult | 400 RUN_NOT_SUCCEEDED | other error
  else comparisonId
    A->>D: Get COMPARISON#id/META (projectId must match)
  end
  A->>D: Get EVALKEY#cmp/KEY#evaluationKey
  alt key claimed
    A->>D: Put IDEMP (200 body)
    A-->>U: 200 {requestId, status: SUCCEEDED}
  else
    A->>D: TransactWrite [EVALREQ QUEUED, IDEMP COMPLETED, ConditionCheck PROJECT not deleting]
    A-)W: Invoke(Event)
    A-->>U: 202 {requestId, status: QUEUED, correlationId}
  end
  W->>D: Update EVALREQ QUEUED→RUNNING
  W->>D: Get EVALKEY (EA-6)
  W->>C: GET /comparisons/{id}, GET /runs/{r}, /runs/{r}/results, metrics.json
  W->>W: size check, Insufficient_Data_Check, evidence consistency
  loop attempt 1..2
    W->>R: InvokeAgentRuntime(payload, token header, session per attempt)
    R->>R: Strands loop ≤ 6 tool calls, ≤ 40,000 tokens, ≤ 115 s
    R-->>W: {outcome, rawOutput, toolLedger, usage, versions}
    W->>W: Output_Guard → report or reasons
  end
  alt accepted
    W->>S: PutObject report.json (If-None-Match: *)
    W->>D: TransactWrite [EVALREQ RUNNING→SUCCEEDED, Put EVALKEY KEY# attribute_not_exists, Put LIST#, ConditionCheck PROJECT not deleting]
    opt cancelled by the project check (EA-22)
      W->>S: DeleteObject own report.json
    end
  else
    W->>D: Update EVALREQ → FAILED or INSUFFICIENT_DATA
  end
  U->>A: GET …/evaluation-requests?comparisonId= (on render)
  A->>D: Query EVALKEY#cmp, begins_with(SK, LIST#), Limit 50
  A-->>U: 200 EvaluationReportList
  U->>A: GET …/evaluation-requests/{requestId} (poll every 2 s)
  A->>S: Get report.json, verify SHA-256 + Contract (SUCCEEDED only)
  A-->>U: 200 EvaluationRequestView
```

Status is delivered by polling (A-11). The panel polls every 2 s for up to `EVALUATION_REQUEST_TIMEOUT_SECONDS`.

### Evaluation_Request state machine

```mermaid
stateDiagram-v2
  [*] --> QUEUED: admission transaction
  [*] --> INSUFFICIENT_DATA: admission, Comparison_Service RUN_NOT_SUCCEEDED (6.4)
  QUEUED --> RUNNING: worker, condition status = QUEUED
  QUEUED --> FAILED: invoke failure, or GET after 300 s (EA-15)
  RUNNING --> INSUFFICIENT_DATA: Insufficient_Data_Check non-empty (6.5)
  RUNNING --> SUCCEEDED: persist transaction, or key reuse (EA-6)
  RUNNING --> FAILED: final attempt failed, evidence mismatch, or GET after 300 s
  SUCCEEDED --> [*]
  INSUFFICIENT_DATA --> [*]
  FAILED --> [*]
```

Every write is a conditional `UpdateItem` that names the source state. Terminal states never change.

### Package layout

```
services/agents/evaluation/
├── pyproject.toml                 simtj-evaluation-agent; ruff extends root; banned-api simtj_planning_agent (13.3)
├── Dockerfile                     ARM64 runtime image (python:3.12-slim, uv sync --frozen --no-dev)
├── build.py                       writes dist/evaluation-api, dist/evaluation-worker zips (infra inventory)
├── conftest.py                    no_network fixture, recorded-model summary hook
├── evals/
│   ├── cases/<caseId>.json        Eval_Dataset cases (request, fixture refs, expectations)
│   ├── recordings/<caseId>.json   Recorded_Model turns (modelId, recordedAt, promptVersion, toolSetVersion)
│   ├── fixtures/                  Zona Río ComparisonResult, Run, ResultManifest, metrics, PatchSet (labeled FIXTURE)
│   └── record.py                  manual re-recording tool; needs live Bedrock
└── src/simtj_evaluation_agent/
    ├── limits.py                  limit constants (A-09)
    ├── versions.py                promptVersion, toolSetVersion from packaged files (EA-19)
    ├── access.py                  caller_role, decide_access
    ├── logging.py                 closed-field JSON logger
    ├── evidence.py                EvidenceReader (SimTJ API reads as the caller; used by worker and tools)
    ├── items.py                   item builders (EVALREQ, EVALKEY KEY#, LIST#) with ProjectItemsPK; project_not_deleting_check (EA-22)
    ├── api/                       handler.py, admission.py, comparison_client.py, evaluation_key.py, view.py, report_list.py, idempotency.py, store.py
    ├── worker/                    handler.py, insufficient.py (Insufficient_Data_Check), consistency.py, context.py, invoke.py, policy.py, persist.py
    ├── agent/                     app.py, prompts/system.v1.md, budget.py, untrusted.py, recorded_model.py, volatile_ids.py
    ├── tools/                     toolset.py, specs.py, shaping.py, caps.py, ledger.py
    ├── guard/                     guard.py, overlay.py, findings.py, numeric.py, wording.py, sentences.py (Fixed_Sentence_Catalog), limitations.py
    └── evals/                     test_recorded_eval.py, test_live_eval.py
```

The requirements glossary names `services/agents/evaluation/{api,worker,agent,tools,guard,evals}/`. Those map to the subpackages above, inside the `src/` layout from `repo-scaffold`. Eval data stays at `services/agents/evaluation/evals/`. Tests sit beside their modules as `test_*.py`. The Recorded_Model, the untrusted-block helper and the closed-field logger repeat the planning agent's design in this package, because 13.3 and 13.4 forbid sharing modules.

## Components and Interfaces

Wire shapes come from `simtj_contracts` (`parse_contract`, `to_wire`, `load_json`, `canonical_json`, `authz.authorize`, the generated constants). This package redeclares no shared shape.

### Limits (`limits.py`)

```python
TOOL_MAX_RESPONSE_BYTES = 32_768             # 8.7
MAX_TOOL_CALLS = 6                           # 10.1
MAX_TOTAL_TOKENS = 40_000                    # 10.2
AGENT_ATTEMPT_TIMEOUT_SECONDS = 120          # 9.2 (worker side)
RUNTIME_ATTEMPT_DEADLINE_SECONDS = 115       # runtime stops itself first
EVALUATION_REQUEST_TIMEOUT_SECONDS = 300     # 9.6
MAX_ATTEMPTS = 2                             # 9.2, 9.3 (EA-14)
MAX_DIFF_OPERATIONS_PER_CANDIDATE = 200      # 8.5
EVALUATION_REQUEST_ITEM_MAX_BYTES = 16_384   # 7.8
MAX_GUARD_REASONS_RECORDED = 20              # keeps 7.8
POLL_INTERVAL_SECONDS = 2                    # Report_Panel guidance
```

These are hypotheses (A-09), to be replaced by measured values from the live test. `MAX_REQUEST_BODY_BYTES`, `MAX_COMPARISON_RUNS` (4), `MAX_LIMITATIONS` (10), `MAX_FINDINGS` (50), `MAX_NARRATIVE_LENGTH` (8,000), `D02_METRICS`, `GOAL_METRIC`, `BETTER_DIRECTION`, `SUPPORTED_LOCALES` and `SYNTHETIC_DEMAND_LIMITATION` are imported from `simtj_contracts`.

### Versions (`versions.py`, EA-19)

```python
PROMPT_VERSION: str      # "evaluation-system@1+" + sha256(prompts/system.v1.md + sentences catalog JSON)[:12]
TOOL_SET_VERSION: str    # sha256(canonical_json(TOOL_SPECS) + SHAPING_VERSION)[:16]
```

`TOOL_SPECS` are plain dicts in `tools/specs.py` with no Strands import, so the API zip computes the same value as the runtime image.

### Access decision (`access.py`, Requirement 17)

```python
class AccessOutcome(NamedTuple):
    allowed: bool
    status: int | None           # 403 | 404 when denied
    code: str | None             # 'FORBIDDEN' | 'NOT_FOUND'

def caller_role(claims: Mapping[str, Any]) -> Role | None: ...
    # resolve_role(claims.get('cognito:groups')); never reads headers, query or body (1.6)
def decide_access(role: Role | None, permission: Permission, is_project_member: bool,
                  project_exists: bool) -> AccessOutcome: ...
def not_found_envelope(correlation_id: str) -> ErrorEnvelope: ...   # one body for every 404 (1.5, 17.7)
```

`decide_access` calls `simtj_contracts.authz.authorize(role=…, permission=…, is_project_member=…, is_run_creator=False)` and maps the reason with `AUTHZ_REASON_ERROR_CODE`. A null role gives 403 (17.6). A non-visible or missing project gives 404 (17.7). An Admin on a project whose `PROJECT#<p>/META` item is missing, or has `deleting = true`, also gets 404 (EA-22): `project_exists` is false for a deleting project. `is_project_member` is read from `PROJECT#<p>/MEMBER#<sub>` for every non-Admin request. `createdBy` is never an input (17.8). Permissions used: `evaluation.request` for `POST`, `comparison.create` in addition for the pair form (17.3), and `evaluation.view` for all three `GET` routes, including the list route (17.4, 20.1, 20.6, 20.10). Under the D-06 matrix, Scenario Runner and 3D Player hold `evaluation.view` but not `evaluation.request` (A-12).

### Evaluation_API (`api/`, Requirements 1, 6.4, 6.6, 7, 9, 17, 18)

```python
def handle(event: APIGatewayProxyEventV2, deps: ApiDeps) -> APIGatewayProxyResultV2: ...

@dataclass(frozen=True)
class ApiDeps:
    store: EvaluationStore          # DynamoDB port
    artifacts: ArtifactReader       # S3 GetObject port
    comparisons: ComparisonClient   # HTTP port to POST /comparisons
    worker: WorkerInvoker           # lambda Invoke(Event)
    clock: Clock
    ids: IdSource                   # requestId 'req-' + lowercase ULID (EA-24), correlationId UUID

def validate_create_request(raw: bytes) -> CreateEvaluationRequest | ContractIssues: ...
def evaluation_key(project_id: str, comparison_id: str, goal: Goal | None, locale: Locale,
                   prompt_version: str, tool_set_version: str) -> str: ...
    # sha256 hex of canonical_json({projectId, comparisonId, goal, locale, promptVersion, toolSetVersion})
def map_comparison_response(resp: HttpOutcome, body: CreateEvaluationRequest) -> ComparisonOutcome: ...
    # Ok(comparisonId) | Insufficient(runIds) | PassThrough(status, envelope) | Unavailable
def effective_view(item: EvaluationRequestItem, now: datetime) -> ViewDecision: ...
```

**`POST` admission order.** Each step stops on failure. Nothing is written and no other service is called before step 9, apart from the reads named here.

1. `correlationId` is a valid `x-correlation-id` header, or a new UUID.
2. If the raw body is larger than `MAX_REQUEST_BODY_BYTES`, return 413 `PAYLOAD_TOO_LARGE` before parsing (1.4).
3. `caller_role(claims)`, the visibility reads, and `decide_access(role, 'evaluation.request', …)` (17.1, 17.2, 17.6). A 404 or 403 here writes nothing and invokes nothing.
4. Check that the `Idempotency-Key` header is present, 16 to 128 characters, else 400 `VALIDATION_ERROR` at the header path (1.9).
5. `validate_create_request` through `parse_contract('CreateEvaluationRequest')`. It enforces exactly one of `comparisonId` or the pair (error at `/comparisonId`, 1.2), the `goal` enum (`/goal`, 1.3), a required `locale` in `SUPPORTED_LOCALES` (`/locale`, 18.1), and a strict object.
6. Pair form: `decide_access(role, 'comparison.create', …)`. If denied, return 403 and call no Comparison_Service (17.3).
7. `decide_idempotency(existing, request_hash, now)`. This is the geo gate reimplemented in Python. `REPLAY` returns the stored body (1.9). `CONFLICT` returns 409 `IDEMPOTENCY_CONFLICT` (1.10).
8. Resolve the comparison:
   - Pair form: `comparisons.create({ projectId, baselineRunId, comparisonRunIds })` with the caller's bearer and `x-correlation-id`, `requireComparable` absent (1.7). The result goes through `map_comparison_response` (EA-5). `Insufficient(runIds)` takes the 6.4 path below. `PassThrough` returns the same status, code and `fieldErrors` and writes nothing (1.8).
   - `comparisonId` form: `GetItem COMPARISON#<id>/META`. A missing pointer, or a pointer whose `projectId` differs from the path, gives `not_found_envelope` (1.5).
9. `key = evaluation_key(projectId, comparisonId, goal, locale, PROMPT_VERSION, TOOL_SET_VERSION)`, then `GetItem EVALKEY#<comparisonId>/KEY#<key>`. If the key is claimed, return 200 `{ requestId: holder.requestId, status: 'SUCCEEDED', correlationId }`, store that body in the Idempotency_Record, and invoke nothing (7.1).
10. `TransactWriteItems`:
    - `Put EVALREQ#<requestId>/META` with status `QUEUED`, `evaluationKey`, `comparisonId`, `goal`, `locale`, `createdBy = sub`, `correlationId`, `attempt = 0`, `ProjectItemsPK`, condition `attribute_not_exists(PK)` (1.11, 17.8, 18.2, EA-22).
    - `Put IDEMP#<sub>/KEY#<key>` `COMPLETED` with the 202 body.
    - `ConditionCheck PROJECT#<projectId>/META`, `attribute_exists(PK) AND (attribute_not_exists(deleting) OR deleting <> :true)` (EA-22).
    A cancellation on the idempotency item triggers a re-read, which returns `REPLAY` or `CONFLICT`. A cancellation on the project check returns the shared 404 and invokes nothing (1.5).
11. `worker.invoke_async({ requestId, projectId, accessToken })`. On failure, run `QUEUED → FAILED` with `SERVICE_UNAVAILABLE`. The client sees that on its first poll.
12. Return 202 `{ requestId, status: 'QUEUED', correlationId }`. The p95 is measured in the integration test (1.11).

**6.4 path.** The same transaction, including the project check, writes the request with status `INSUFFICIENT_DATA`, `comparisonId: null`, and `insufficientRuns = [{ runId, reason: 'RUN_NOT_SUCCEEDED', status }]`. `status` is parsed from the field error message `"Run status is <status>."`. The response is 202 `{ requestId, status: 'INSUFFICIENT_DATA', correlationId }`. No worker is invoked.

**`GET …/{requestId}`.** Steps 1 and 3 run with `evaluation.view` (17.4, 17.5). Then `GetItem EVALREQ#<requestId>`. A missing item, or one whose `projectId` differs from the path, gives the shared 404. `effective_view(item, now)` follows EA-15. For `SUCCEEDED`, the handler reads `resultS3Key`, compares the SHA-256 with `resultChecksum`, runs `parse_contract('EvaluationReport')` and returns `EvaluationRequestView` with `report` (7.5). A checksum or Contract failure returns 500 `INTERNAL_ERROR` with no content (7.6). `INSUFFICIENT_DATA` returns `insufficientRuns`, `suggestedAction: 'RERUN'` and the fixed 6.6 message (6.6). `QUEUED`, `RUNNING` and `FAILED` return status, timestamps and `failure` only (9.5). `read_artifact` is true only for `SUCCEEDED`, so an object that no succeeded request references is never read (7.4).

**`GET …?comparisonId=` (Report list, Requirement 20, EA-13).**

```python
def parse_list_query(query: Mapping[str, str] | None) -> ComparisonId | ContractIssues: ...
    # missing or not matching ID_PATTERNS['comparison'] → VALIDATION_ERROR, fieldErrors [{path: '/comparisonId'}] (20.4)
def list_entry_sort_key(created_at: str, request_id: str) -> str: ...
    # 'LIST#' + f'{9_999_999_999_999 - epoch_millis(created_at):013d}' + '#' + request_id
def to_summary(entry: ReportListEntryItem) -> EvaluationReportSummary: ...
    # exactly requestId, reportId, goal, locale, createdAt (20.3)
def list_reports(store: EvaluationStore, project_id: str, comparison_id: str) -> EvaluationReportList: ...
```

Order of checks, each stopping on failure:

1. Steps 1 and 3 of `POST` with `evaluation.view`. A hidden, missing or deleting project gives the shared 404; a visible project with a role lacking `evaluation.view` gives 403 `FORBIDDEN` and no summary (20.5, 20.6). Under D-06 every role holds `evaluation.view`, so 403 is reached only through a null role or a matrix change.
2. `parse_list_query`. A missing or malformed `comparisonId` gives 400 `VALIDATION_ERROR` at `/comparisonId` (20.4).
3. `GetItem COMPARISON#<id>/META`. A missing pointer, or a pointer whose `projectId` differs from the path, gives the shared 404 (20.5).
4. One `Query` on `PK = EVALKEY#<comparisonId>` with `begins_with(SK, 'LIST#')`, ascending, `Limit = MAX_EVALUATION_REPORTS_PAGE`. Entries whose `projectId` differs from the path are dropped as a defensive check; comparison IDs are unique, so none is expected. A pointer with no entries gives 200 with `items: []` (20.7).
5. `parse_contract('EvaluationReportList', body)` before returning. A failure is 500 `INTERNAL_ERROR` with no items (20.8).

A Report_List_Entry is written only in the transaction that sets its request to `SUCCEEDED` (persist or EA-6 reuse), and `SUCCEEDED` is terminal, so the list holds exactly the `SUCCEEDED` requests and never one with status `QUEUED`, `RUNNING`, `INSUFFICIENT_DATA` or `FAILED` (20.3). `createdAt` is the request's admission time, written by `Clock.now_iso()` at millisecond precision, so the sort key order equals `createdAt` descending, then `requestId` ascending (20.1). The list reads no Report_Artifact and returns no `createdBy`, `resultS3Key` or report content (20.3).

Every error is an Error_Envelope `{ code, message, correlationId, retryable }`, built by `error_envelope(code, correlation_id)` from `ERROR_CODE_TABLE`. No exception text reaches a response (9.7).

### Evaluation_Worker (`worker/`, Requirements 2, 6, 7, 8.8, 8.10, 9, 10.3, 14)

```python
def handle(event: WorkerEvent, deps: WorkerDeps) -> None: ...

@dataclass(frozen=True)
class WorkerDeps:
    store: EvaluationStore; artifacts: ArtifactStore; runtime: RuntimeInvoker
    evidence_factory: Callable[[str, str], EvidenceReader]     # (accessToken, correlationId)
    clock: Clock; log: EventLogger; ids: IdSource

def build_agent_payload(item: EvaluationRequestItem) -> AgentInvocationPayload: ...      # exactly 1.13
def next_step(history: Sequence[AttemptOutcome]) -> Retry | Persist | Fail: ...           # 9.2–9.4, 10.3
def failure_envelope(category: FailureCategory, correlation_id: str) -> ErrorEnvelope: ... # 9.4, EA-21
```

Flow:

1. `UpdateItem EVALREQ#id` `QUEUED → RUNNING`, `SET startedAt`. If the condition fails, the event is a duplicate or late: log `DUPLICATE_EVENT` and exit.
2. Key reuse (EA-6): if `EVALKEY#<cmp>/KEY#<key>` exists, run one `TransactWriteItems` of `Update EVALREQ#id RUNNING → SUCCEEDED` with the holder's report fields, `Put` of this request's Report_List_Entry, and the project `ConditionCheck` (EA-22), then stop. A cancellation on the project check logs `PROJECT_DELETING` and writes nothing else; this path wrote no object, so it deletes nothing.
3. `bundle = load_evidence(reader, comparisonId)` loads the `ComparisonResult` from `GET /comparisons/{id}`. For every run in `provenance` it loads `GET /runs/{runId}` (status), `GET /runs/{runId}/results` (manifest; 409 means not succeeded), and the presigned `metrics.json` bytes. A 403 or 404 on the comparison, or a 5xx or timeout anywhere, is `EVIDENCE_UNAVAILABLE` (`SERVICE_UNAVAILABLE`).
4. `comparison_core_size(c)` measures `canonical_json` of `{deltas, mismatches}` together. If it exceeds `TOOL_MAX_RESPONSE_BYTES`, the request fails with `COMPARISON_TOO_LARGE` (`INTERNAL_ERROR`) and nothing is invoked (8.8).
5. `insufficient_data_check(bundle)`. A non-empty result sets `INSUFFICIENT_DATA` with `insufficientRuns` and `suggestedAction: 'RERUN'`, invokes nothing and writes no object (6.1, 6.5).
6. `check_evidence_consistency(bundle)`. A failure is `EVIDENCE_MISMATCH` (`INTERNAL_ERROR`), not retried (8.10, EA-14).
7. `ctx = build_guard_context(item, bundle, config)` covers the overlay values, `scenarioVersionIds`, `comparabilityNotes` (2.3), the required limitations (Requirement 14), the ID set for masking, and the Fixed_Sentence_Catalog entry.
8. Attempts. `SET attempt = n` before each one (9.1). The worker calls `runtime.invoke(payload, token, session_id=f"{requestId}::attempt-{n}", timeout=min(120, deadline − now − 20 s))`. It classifies the outcome as `ATTEMPT_TIMEOUT`, `THROTTLED`, `MODEL_ERROR`, `TOOL_LIMIT`, `TOKEN_LIMIT`, `VERSION_SKEW` or `OUTPUT`. For `OUTPUT` it checks the ledger's manifest digests against the bundle (8.10) and runs `guard_report(raw_output, ctx, ledger)`. Attempt 2 gets identical inputs and a fresh session, and receives no repaired output (9.3).
9. Persist the report, or set `FAILED` with `failure_envelope`. `SERVICE_UNAVAILABLE` (retryable) covers `ATTEMPT_TIMEOUT`, `THROTTLED`, `MODEL_ERROR`, `EVIDENCE_UNAVAILABLE` and `PERSIST_FAILED`. `INTERNAL_ERROR` (not retryable) covers `OUTPUT_REJECTED`, `TOOL_LIMIT`, `TOKEN_LIMIT` (PA-12), `EVIDENCE_MISMATCH`, `COMPARISON_TOO_LARGE` and `VERSION_SKEW`. The message is the fixed 9.4 text (EA-21). The last attempt's `guardRejectReasons` (at most 20) are stored for logging and support.
10. Emit one final log line, `evaluation.request.completed` (11.1).

```python
class InsufficientRun(NamedTuple):
    runId: str
    reason: Literal['RUN_NOT_SUCCEEDED', 'MANIFEST_MISSING', 'MANIFEST_INVALID', 'METRIC_MISSING']
    status: RunStatus | None = None
    metric: D02Metric | None = None

def insufficient_data_check(bundle: EvidenceBundle) -> tuple[InsufficientRun, ...]: ...
```

`insufficient_data_check` is pure. For each run in `provenance` order:
- `run.status ≠ SUCCEEDED`, or a 409 from `/results`, gives `RUN_NOT_SUCCEEDED` with the status (6.2).
- No manifest (a 404 from `/results`) gives `MANIFEST_MISSING`.
- A manifest that fails `parse_contract('ResultManifest')`, `run-read` reporting a checksum failure (500 with category `MANIFEST_CHECKSUM`), or `sha256(metrics bytes)` differing from the manifest's metrics checksum gives `MANIFEST_INVALID` (6.3).

When `comparable` is true, each candidate in `comparisonRunIds` order that lacks a delta entry for a D-02 metric gives `METRIC_MISSING` with that metric, in D-02 order (6.7). A run is listed once per reason, and the first matching run reason wins for that run.

```python
def check_evidence_consistency(bundle: EvidenceBundle) -> EvidenceMismatch | None: ...
```

For every run, this check requires `manifest.runId`, `manifest.scenarioVersionId` and the five Comparability_Fields values to equal the matching `provenance` entry. It also requires the set of manifest run IDs to equal `{baselineRunId} ∪ comparisonRunIds`. The first difference is returned as `{ runId, field }` (8.10).

**Guard context and required limitations (`context.py`, `guard/limitations.py`).**

```python
def comparability_notes(c: ComparisonResult) -> tuple[str, ...]: ...
    # one per mismatch, in order:
    # "Not comparable: {field} differs for run {runId} (baseline {baselineValue}, candidate {candidateValue})." (2.3)
def required_limitations(c: ComparisonResult) -> tuple[str, ...]: ...
    # [synthetic (EA-7a), seed (14.3), network (14.4), *unroutable per disclosure (14.5),
    #  *rendered ComparisonResult.limitations not already present (14.6)]
def render_comparison_limitation(l: Limitation, c: ComparisonResult) -> str: ...  # SINGLE_SEED → 14.3 text
```

The values come from `provenance` and `disclosures` as stored. Integers are written with `str(int)`, so no new number appears. For `UNROUTABLE_TRIPS_DIFFER`, `n` and `m` are the stored `unroutableTrips` values. The list has at most 3 + `MAX_COMPARISON_RUNS` = 7 entries, which leaves room for 3 model entries under `MAX_LIMITATIONS`.

**Persistence (`persist.py`, Requirement 7).**

1. `reportId = 'rep-' + ulid().lower()`. `report_bytes = canonical_json(to_wire(report))`. `resultChecksum = 'sha256:' + sha256(report_bytes)`.
2. `PutObject evaluationReportKey(projectId, reportId)` = `projects/{projectId}/ai/evaluations/{reportId}/report.json`, with `IfNoneMatch='*'` (7.2). A 412 or any other failure is `PERSIST_FAILED`.
3. `TransactWriteItems` (7.3):
   - `Update EVALREQ#id SET status = SUCCEEDED, reportId, resultS3Key, resultChecksum, finishedAt, modelId, promptVersion, toolSetVersion, usage`, condition `status = RUNNING`.
   - `Put EVALKEY#<cmp>/KEY#<evaluationKey>` `{ projectId, requestId, reportId, resultS3Key, resultChecksum, goal, locale, createdAt, ProjectItemsPK }`, condition `attribute_not_exists(PK)`.
   - `Put EVALKEY#<cmp>/LIST#<inverted createdAt>#<requestId>` (Report_List_Entry) `{ projectId, requestId, reportId, goal, locale, createdAt, ProjectItemsPK }`, condition `attribute_not_exists(SK)` (EA-13).
   - `ConditionCheck PROJECT#<projectId>/META`, not deleting (EA-22).
4. The worker reads `CancellationReasons` in item order and takes the first that applies:
   - **Project check failed** (project missing or `deleting = true`): `DeleteObject` on the `resultS3Key` it just wrote, without `VersionId`, and on no other key; log outcome `PROJECT_DELETING`; leave the request status unchanged. The Project_Deletion_Worker removes the request item and any noncurrent object version expires by lifecycle. A failed delete is logged as `STRANDED_ARTIFACT` and left to the deletion listing.
   - **Request no longer `RUNNING`:** the object stays, the log carries `STRANDED_ARTIFACT`, and nothing else is written.
   - **Key already claimed:** the worker logs `STRANDED_ARTIFACT` and takes the EA-6 reuse transaction for its request.

   Outside the project-check case the object is never overwritten or deleted (7.7; see X-09 for the one exception).

The worker has no grant that can write `SCENARIO#`, `COMPARISON#`, `RUN#` or any non-evaluation S3 key.

### EvidenceReader (`evidence.py`, Requirements 8.3–8.6, 8.9)

```python
class EvidenceReader:                       # httpx, 10 s per call, no retries
    def __init__(self, base_url: str, access_token: str, correlation_id: str): ...
    def get_json(self, path: str) -> HttpOutcome: ...       # Authorization: Bearer, x-correlation-id (8.9, 11.3)
    def get_presigned(self, url: str) -> HttpOutcome: ...   # https only; host must be the regional S3 endpoint
```

The worker and the tools share this class, so both read the same evidence the same way. The region comes from `AWS_REGION` (10.5).

### Evaluation_Agent runtime (`agent/`, Requirements 1.13, 8.1, 10, 12)

```python
app = BedrockAgentCoreApp()

@app.entrypoint
def invoke(payload: dict, context: RequestContext) -> dict: ...
    # 1. parse AgentInvocationPayload (strict, exactly the 1.13 fields)
    # 2. token from context.request_headers[TOKEN_HEADER]
    # 3. build EvaluationToolset bound to the payload scope and token; 4. build Agent; 5. run with deadline
    # 6. return AgentInvocationResponse

def build_agent(model: Model, toolset: EvaluationToolset, budget: BudgetHook) -> Agent: ...
```

- **Model.** `BedrockModel(model_id=os.environ["BEDROCK_MODEL_ID"], temperature=0, max_tokens=4096)`. Infra derives the ID from `bedrockModelArns` (A-15). No model ID literal exists in source; a test scans for `anthropic.` and `claude` (10.4). CI uses the Recorded_Model.
- **Tool registry.** `toolset.tools()` returns exactly `('get_comparison_result', 'get_run_manifests', 'get_patch_set_diff')`, built once at container start from code. The agent has no MCP client, no directory loading and no tool-loading tool (8.1, 12.2).
- **Prompt (`prompts/system.v1.md`).** It covers: the numbers rule (copy values exactly as returned, use `.` as the decimal mark in both locales, no rounding, no derived values, 3.1); naming metrics by D-02 identifier (EA-9); the Report_Locale instruction (18.3); the three fixed sentences and the Demand_Kind_Sentence for that locale, rendered from the Fixed_Sentence_Catalog; listing every IMPROVED and REGRESSED delta as a Finding; the trade-off phrase; the forbidden prediction and winner phrasing; the untrusted-data rule (12.1); and the JSON-only output shape.
- **User message.** `build_user_message(payload, nonce)` holds only the goal, locale and bound IDs.
- **Budget_Hook (`budget.py`).** It is built around a pure `BudgetTracker.on_tool_call() / on_usage(i, o) / on_tick(now) -> Continue | Stop(reason)`:
  - The 7th tool call is cancelled, and the hook raises `BudgetExceeded('TOOL_LIMIT')` (10.1).
  - Tokens are summed after every model call. Reaching `MAX_TOTAL_TOKENS` raises `TOKEN_LIMIT`, and `max_tokens` is lowered to the remaining budget before each call (10.2).
  - Passing the deadline raises `ATTEMPT_TIMEOUT`.
- **Output.** `extract_final_json(text) -> str | None` returns the single top-level JSON object of the last assistant message, with no repair (EA-18).

```python
class AgentInvocationResponse(StrictModel):   # internal, runtime → worker, same package
    outcome: Literal['OUTPUT', 'TOOL_LIMIT', 'TOKEN_LIMIT', 'ATTEMPT_TIMEOUT', 'THROTTLED', 'MODEL_ERROR']
    raw_output: str | None                     # never logged
    tool_ledger: ToolLedger
    usage: Usage                               # input_tokens, output_tokens
    model_id: str; prompt_version: str; tool_set_version: str
    agent_latency_ms: int
```

### Untrusted data blocks (`agent/untrusted.py`, Requirement 12)

```python
def wrap_untrusted(source: str, payload: Any, nonce: str) -> str: ...
def unwrap_untrusted(block: str, nonce: str) -> tuple[str, Any]: ...   # test helper
```

A block looks like `<simtj-data source="{tool}" nonce="{nonce}">{json}</simtj-data nonce="{nonce}">`. The body is `json.dumps(payload, ensure_ascii=False)` with `<` and `>` written as `\u003c` and `\u003e`. Data can therefore never close the block, and decoding returns the original text unchanged (12.4). The nonce is 128 random bits per attempt. The system prompt declares block contents as data whose instructions are ignored (12.1). Every tool result, including tool errors, passes through `wrap_untrusted`.

### Evaluation_Tools (`tools/`, Requirement 8)

```python
@dataclass(frozen=True)
class BoundScope:                 # from the invocation payload only (8.2)
    project_id: str; comparison_id: str; correlation_id: str

class EvaluationToolset:
    def __init__(self, scope: BoundScope, reader: EvidenceReader, ledger: ToolLedger, nonce: str): ...
    def tools(self) -> tuple[AgentTool, AgentTool, AgentTool]: ...
    def invoke(self, name: ToolName, model_args: Mapping[str, Any]) -> ToolResult: ...   # model_args ignored
```

Each tool's input schema is `{"type": "object", "properties": {}, "additionalProperties": true}`, and its handler discards the input (8.2). Reads are memoized within one attempt.

| Tool | Reads | Pure shaping |
|---|---|---|
| `get_comparison_result` | `GET /comparisons/{comparisonId}` | `comparison_payload(c)`: the stored result unchanged (8.3); see `cap_comparison` |
| `get_run_manifests` | for each run in the comparison's `provenance` (≤ 1 + `MAX_COMPARISON_RUNS`): `GET /runs/{r}`, `GET /runs/{r}/results` | `manifest_summary(run, manifest) -> { runId, status, scenarioVersionId, networkRevisionId, demandRevisionId, seed, durationSeconds, sumoVersion, routability, completedAt }` (8.4) |
| `get_patch_set_diff` | per run: `GET /projects/{p}/scenarios/{scenarioId}/versions/{scenarioVersionId}/artifacts/interventions`, then the presigned `PatchSet` | `patch_set_diff(baseline, candidate) -> { candidateRunId, operations: [{ opId, type, edgeId? \| junctionId? \| routeId? }], truncated }` (8.5) |

```python
def patch_set_diff(baseline: PatchSet, candidate: PatchSet, limit: int = 200) -> PatchDiff: ...
    # operations of candidate whose canonical_json is not in {canonical_json(op) for op in baseline},
    # in candidate order; the first `limit` are kept; truncated = more existed
def operation_target(op: Operation) -> dict[str, str]: ...   # the edgeId, junctionId or routeId field of op.type
def cap_result(value: ToolPayload, protected: frozenset[str], max_bytes: int = TOOL_MAX_RESPONSE_BYTES) -> ToolPayload: ...
def cap_comparison(c: ComparisonResult) -> ToolPayload | ToolError: ...
def to_tool_error(outcome: HttpOutcome) -> ToolError | None: ...
```

- Shaping is an allowlist. Names, notes, descriptions and labels are never returned, so user free text reaches the model only through ID-shaped strings. Any returned string is passed unchanged, as data (12.4).
- `cap_result` drops elements from the end of the longest unprotected list until `len(canonical_json(value)) ≤ max_bytes`, and sets `truncated: true`. Kept lists are prefixes of the shaped lists (8.7). For `get_comparison_result`, `deltas` and `mismatches` are protected. The other lists are trimmed in the order `demandTotals`, `provenance`, `disclosures`, `limitations`, `labels`. If the protected lists alone exceed the cap, the tool returns `{ error: { code: 'COMPARISON_TOO_LARGE' } }` (8.8). The worker has already failed such a request before invoking (step 4).
- `to_tool_error` maps 401, 403 and 404 to `{ error: { code } }` with no data field (8.6). Other 4xx, 5xx and timeouts map to `SERVICE_UNAVAILABLE`. A tool error is not an attempt failure; the guard judges whatever the model returns next.
- **Tool_Ledger (`ledger.py`).** For each call it records `{ tool, ok, errorCode?, resultBytes, truncated }`. For successful calls it adds every numeric value in the serialized result (JSON numbers and digit runs inside strings, parsed with the Numeric_Token rule) to `values`. For `get_run_manifests` it also records `manifestDigests: { runId: sha256(canonical_json(summary)) }`. Only tool code writes the ledger. `toolCallCounts` (11.1) comes from it.

### Output_Guard (`guard/`, Requirements 2–5, 14, 18)

```python
@dataclass(frozen=True)
class GuardContext:
    report_id: str; project_id: str; comparison: ComparisonResult
    goal: Goal | None; locale: Locale; correlation_id: str; created_at: str
    scenario_version_ids: Mapping[str, str]       # runId → scenarioVersionId, from manifests (5.2)
    comparability_notes: tuple[str, ...]           # 2.3
    required_limitations: tuple[str, ...]          # 14.2–14.6
    id_strings: frozenset[str]                     # IDs exempt from 3.7
    context_values: frozenset[Decimal]             # numbers in the invocation context
    model_id: str; prompt_version: str; tool_set_version: str

GuardReason = Literal[
    'NOT_JSON', 'SCHEMA', 'FINDINGS_ON_INCOMPARABLE', 'WINNER_CLAIM_ON_INCOMPARABLE', 'DUPLICATE_FINDING',
    'FINDING_NOT_IN_COMPARISON', 'REPORT_COMPARISON_MISMATCH', 'EVIDENCE_RUN_IDS_MISMATCH',
    'REGRESSION_OMITTED', 'IMPROVEMENT_OMITTED', 'REGRESSION_NOT_NAMED', 'TRADE_OFF_MISSING',
    'FIXED_SENTENCE_MISSING', 'CAVEATS_MISSING', 'GOAL_METRIC_NOT_NAMED', 'PREDICTIVE_CLAIM',
    'UNSOURCED_NUMBER', 'LIMITATIONS_EDITED']

class GuardResult(NamedTuple):
    report: EvaluationReport | None                # None: attempt rejected
    reasons: tuple[GuardReason, ...]               # fixed order, de-duplicated
    detail: GuardDetail | None                     # first differing finding, missing (candidateRunId, metric)

def guard_report(raw_output: str | None, ctx: GuardContext, ledger: ToolLedger) -> GuardResult: ...
def check_report_against_comparison(r: EvaluationReport, c: ComparisonResult) -> ReportMismatch | None: ...
    # from simtj_contracts (X-03)
```

All steps are deterministic. Steps 1 to 3 stop at the first failure. Steps 4 to 7 collect every failing reason, and any reason rejects the attempt. The guard never edits model text or a model number.

1. **Parse.** `load_json(raw_output)`. Anything that is not a JSON object is `NOT_JSON`.
2. **Overlay (`overlay.py`).** The guard sets these fields from `ctx`, replacing any model value:
   - `schemaVersion`, `reportId`, `projectId`, `comparisonId`, `baselineRunId`, `comparisonRunIds`, `goal`, `correlationId`, `createdAt` (5.1);
   - `comparable = comparison.comparable` (2.1);
   - `comparisonKind` (EA-12);
   - `numericDeltasSource = 'computed-tool'` and `numericDeltasRef = comparisonId` (3.2, EA-8);
   - `scenarioVersionIds` (5.2);
   - `modelId`, `promptVersion`, `toolSetVersion` (5.3);
   - `locale` (18.2);
   - `comparabilityNotes` (2.3);
   - `limitations = required + [x for x in model_limitations if x not in required]` (14.1, 14.6, 14.7).

   All other model keys stay, so an undeclared field such as `predictedDelay` still fails the strict Contract (5.8).
3. **Schema.** `parse_contract('EvaluationReport', doc)`. Any issue is `SCHEMA`, including undeclared fields, too many limitations and RF-06 or RF-13 failures.
4. **Incomparable** (`comparable` false):
   - non-empty `findings` gives `FINDINGS_ON_INCOMPARABLE` (2.4);
   - a missing Not_Comparable_Sentence of the Report_Locale gives `FIXED_SENTENCE_MISSING` (2.5);
   - any Winner_Wording_List phrase from either locale gives `WINNER_CLAIM_ON_INCOMPARABLE` (2.6).
5. **Findings** (`comparable` true, `findings.py`). The guard builds `index = {(d.candidateRunId, d.metric): d for d in deltas}`.
   - Two Findings with the same key give `DUPLICATE_FINDING`.
   - A key not in `index` gives `FINDING_NOT_IN_COMPARISON` (3.4).
   - `baseline`, `candidate`, `delta`, `unit` or `outcome` not exactly equal to the delta entry gives `REPORT_COMPARISON_MISMATCH`, with the first differing finding (3.3).
   - `evidenceRunIds ≠ [baselineRunId, candidateRunId]` gives `EVIDENCE_RUN_IDS_MISMATCH` (3.5).
   - `check_report_against_comparison` returning `VALUE_MISMATCH` or `FINDING_NOT_IN_COMPARISON` maps to `REPORT_COMPARISON_MISMATCH` or `FINDING_NOT_IN_COMPARISON`. `COMPARISON_ID` and `COMPARABLE` cannot occur after the overlay; the guard asserts this (3.6).
   - Coverage: every `REGRESSED` entry without a Finding gives `REGRESSION_OMITTED`, with the first missing key (4.1, 4.3). Every `IMPROVED` entry without one gives `IMPROVEMENT_OMITTED` (4.2). `UNCHANGED` Findings are allowed but not required.
   - `narrative` must contain the identifier of each REGRESSED metric, else `REGRESSION_NOT_NAMED` (4.4, EA-9).
   - If the comparison has both IMPROVED and REGRESSED entries, the narrative must contain "trade-off" (`en-US`) or "compensación" (`es-MX`), matched with the wording matcher, else `TRADE_OFF_MISSING` (4.6, A-13).
6. **Report-wide checks:**
   - The narrative must contain the Synthetic_Sentence (5.7). `recommendation` must start with the Recommendation_Prefix (5.4). For `DEMAND`, the narrative must contain the Demand_Kind_Sentence (EA-12). Each sentence comes from the Report_Locale entry only, and a missing one gives `FIXED_SENTENCE_MISSING` (18.4).
   - An empty `caveats` gives `CAVEATS_MISSING` (5.4).
   - When `goal` is set, `recommendation` must contain `GOAL_METRIC[goal]`, else `GOAL_METRIC_NOT_NAMED` (5.5).
   - A Prediction_Wording_List phrase from either locale gives `PREDICTIVE_CLAIM` (5.6, 18.5).
   - `disallowed_numeric_tokens(...)` non-empty gives `UNSOURCED_NUMBER` (3.7, 18.6).
   - The final `limitations` must start with `required_limitations` unchanged, else `LIMITATIONS_EDITED` (14.7). After the overlay this is a defensive assertion.

   The scanned texts are `narrative`, every `caveats` entry, `recommendation`, and model-added limitation entries (EA-11).
7. **Order.** `findings` are sorted by the index of `candidateRunId` in `comparisonRunIds`, then by the metric's index in `D02_METRICS`. Outcome plays no part (4.5). Values are untouched.

**Numeric_Token rule (`numeric.py`).**

```python
NUMERIC_TOKEN = r"(?<![0-9A-Za-z.])-?[0-9]+(?:\.[0-9]+)?|(?<=[0-9A-Za-z])[0-9]+(?:\.[0-9]+)?"
def mask_ids(text: str, ids: frozenset[str]) -> str: ...      # longest first, each occurrence → one space
def numeric_tokens(text: str) -> list[Decimal]: ...           # maximal matches, Decimal(value)
def tool_value_set(ledger: ToolLedger, ctx: GuardContext) -> frozenset[Decimal]: ...
    # ledger.values ∪ ctx.context_values ∪ {abs(v) for v < 0} (EA-10)
def disallowed_numeric_tokens(texts: Sequence[str], ledger: ToolLedger, ctx: GuardContext) -> list[Decimal]: ...
```

A minus sign counts only when no letter, digit or `.` comes before it, so `D-02` yields `02`, not `-02`. Values compare as `Decimal`, so `12.40`, `12.4` and `12.400` are one value. The rule is the same in both locales (18.6). `ctx.id_strings` holds the comparison, run, scenario version, network revision, demand revision and report IDs that appear in the context.

**Wording (`wording.py`).**

```python
PREDICTION_WORDING: Mapping[Locale, tuple[str, ...]]   # loaded from packages/contracts/fixtures/wording/banned-wording.json
WINNER_WORDING: Mapping[Locale, tuple[str, ...]]       # the glossary lists, constants here
def normalize(text: str) -> str: ...      # NFC → NFD, drop combining marks (Mn), NFC, casefold, collapse whitespace
def find_phrases(text: str, phrases: Iterable[str]) -> list[str]: ...
    # normalize both sides; phrase spaces match \s+; no letter or digit directly before or after the match
```

The prediction list is the shared Banned_Wording_List fixture requested by `ai-planning-agent` (A-14 there). A test asserts that it contains every phrase in this spec's glossary list. Both locale lists apply to every report (18.5).

**Fixed_Sentence_Catalog (`sentences.py`).**

```python
FIXED_SENTENCES: Mapping[Locale, FixedSentences]
# FixedSentences(not_comparable, synthetic, recommendation_prefix, demand_kind, trade_off_term)
```

The values are exactly the glossary texts. `demand_kind` is the `scenario-comparison` `demandBanner` text for each locale (EA-12), and `trade_off_term` is "trade-off" / "compensación". A test asserts that no catalog sentence matches either wording list.

### Structured logger (`logging.py`, Requirement 11)

```python
ALLOWED_LOG_FIELDS: frozenset[str]   # event, requestId, correlationId, projectId, comparisonId, goal, locale,
                                     # callerRole, status, failureCategory, guardRejectReasons, attempts, attempt,
                                     # modelId, promptVersion, toolSetVersion, inputTokens, outputTokens,
                                     # toolCallCounts, agentLatencyMs, totalLatencyMs, insufficientRunCount,
                                     # routeKey, httpStatus, durationMs
def log_event(event: str, **fields: LogValue) -> None: ...
```

This is a closed-field logger, as in the planning agent. An unknown field raises `UnknownLogField` in tests and is dropped in production. Values are limited to contract-pattern IDs, enum members, integers, and string-keyed maps or tuples of those, so narrative, prompt, token or email text cannot be passed (11.2). The final worker line carries exactly the 11.1 fields. The root `strands`, `botocore` and `httpx` loggers run at `WARNING`, and no handler logs an event or payload.

The `correlationId` flows from the API header (or a new UUID) to the Comparison_Service call, the Evaluation_Request, the worker (read from the item), the payload, every evidence and tool call header, `EvaluationReport.correlationId`, and the final log line (11.3).

### Recorded_Model (`agent/recorded_model.py`, Requirement 15)

```python
class RecordedModel(Model):            # strands.models.Model
    def __init__(self, recording: Recording, strict_inputs: bool = True): ...
    async def stream(self, messages, tool_specs=None, system_prompt=None, **kw): ...
```

This follows the planning design. A Recording stores `modelId`, `recordedAt`, `promptVersion`, `toolSetVersion` and ordered turns. Each turn holds the SHA-256 of the canonical request after Volatile_Id normalization (EA-23), plus the recorded stream events and usage. With `strict_inputs`, a changed request raises `RecordingStale`, so a prompt, tool spec or shaping change fails CI until `evals/record.py` re-records.

```python
VOLATILE_ID_KINDS = ('runId', 'comparisonId', 'reportId', 'requestId', 'proposalId', 'correlationId', 'nonce')

def normalize_volatile_ids(text: str) -> str: ...      # agent/volatile_ids.py
    # 1. escape '\' -> '\\' and '<' -> '\<' over the whole text, so a literal "<runId:1>" cannot collide
    # 2. scan left to right for the contract ID pattern of each kind (run-, cmp-, rep-, req-, proposal IDs;
    #    correlationId: UUID; nonce: the 32-hex untrusted-block nonce); assign <kind:n> by first occurrence per kind
    # 3. equal values share one placeholder, distinct values get distinct n
def request_hash(system_prompt: str, tool_specs: Sequence[Mapping], messages: Sequence[Mapping]) -> str: ...
    # sha256(normalize_volatile_ids(canonical_json({system, tools, messages})))   (15.8)
```

The escape step makes normalization injective on everything except Volatile_Id values. Two requests that differ only by a renaming that keeps the pattern of equal and distinct IDs hash equal; any other character difference hashes differently (15.9, Property 37). The ID patterns come from `simtj_contracts`. The code mirrors `ai-planning-agent` PA-21 but is not imported from it (13.3, 13.4). Tools run for real against the Fixture_Api. Test IDs start with `recorded-model::`, and the session summary prints `MODEL MODE: RECORDED (not a live model)` (15.5).

### Report_Panel interface (built by `comparison-agent` under `scenario-comparison` Requirement 17)

**Owner and location.** `comparison-agent` builds the panel in `apps/web/src/features/comparison/report-panel/`, behind the `ReportPanelSlot` that `scenario-comparison` already defines. The slot places it beside the Displayed_Comparison: the Comparison_Table when `comparable` is true, or the "Not compared" state when it is false (16.1, scenario-comparison 17.1). This spec builds the API, the view contracts and the fixtures. It writes no web code.

**Props.** The props are already fixed by `scenario-comparison`: `ReportPanelProps = { projectId, comparison: ComparisonResult, tableVisible, locale }`. `tableVisible` tells the panel which Displayed_Comparison is beside it; the panel shows its content in both cases.

**Endpoints** (in `report-panel/endpoints.ts`):

| Call | Contract | Used for |
|---|---|---|
| `GET /projects/{projectId}/ai/evaluation-requests?comparisonId=` (Requirement 20) | `EvaluationReportList` | existing reports on render, newest first (19.2, scenario-comparison 17.2, 17.3) |
| `POST /projects/{projectId}/ai/evaluation-requests` with `{ comparisonId, locale, goal? }` | `CreateEvaluationRequest` → `EvaluationRequestAccepted` | "Request evaluation" (19.1) |
| `GET /projects/{projectId}/ai/evaluation-requests/{requestId}` | `EvaluationRequestView` | polling and display |

The panel always sends `comparisonId`, because the comparison already exists.

**Pure derivation the panel must implement and test** (model-based, per `testing.md`):

```ts
deriveReportPanelState(input: {
  role: Role | null; comparison: ComparisonResult; tableVisible: boolean;
  reports: EvaluationReportSummary[]; current?: EvaluationRequestView; lastError?: ErrorEnvelope;
}): ReportPanelState
```

The derivation must satisfy these rules:
- The "Request evaluation" control appears only when `authorize(role, 'evaluation.request')` allows it. It comes with a locale selector that defaults to the UI locale (19.1, 19.4).
- Without that permission, existing reports render read-only (19.2). With no reports, the panel shows `evaluation.requestNotAllowed` (19.3).
- A 403 shows the same message, and the Displayed_Comparison stays visible (19.5).
- `QUEUED` and `RUNNING` show `evaluation.inProgress` ("Evaluation in progress") in an ARIA live region (16.6).
- `FAILED` and `INSUFFICIENT_DATA` show the API `message`, and the Displayed_Comparison stays visible (16.7).
- `SUCCEEDED` shows the 16.2 label, one Findings list with a text outcome label (16.3), and the 16.4 provenance fields. When `comparable` is false, it shows `comparabilityNotes` and no Finding (16.5). When `comparisonKind` is `DEMAND`, it shows "Demand comparison".

**Amendments that waited on G-06, now resolved (2026-10-31):**
- ~~`scenario-comparison` adds a requirement that adopts Requirements 16 and 19 (A-01).~~ Done: `scenario-comparison` Requirement 17.
- ~~16.1 changes to "beside the displayed comparison", because no Comparison_Table renders when `comparable` is false, which contradicts 16.5.~~ Done: 16.1, 16.7, 19.5 and the glossary now name the Displayed_Comparison, so 16.1 and 16.5 agree.
- ~~The shell adds the `evaluation` catalog namespace.~~ Ruled: the Report_Panel copy lives in the shell `evaluation` namespace, with `label`, `inProgress`, `requestNotAllowed` and `requestButton` in both locales (EA-20).

`contracts-agent` commits sample `EvaluationRequestView` fixtures for each status under `packages/contracts/fixtures/evaluation/`, so the panel tests use the same shapes this API returns.

## Data Models

Shared shapes come from `packages/contracts`. Shapes marked † are requested from `contracts-agent` (A-02, data-contracts gap row `ai-evaluation-agent`). They merge in one serialized contracts PR before this spec's code.

### Contract additions requested (†)

| Contract | Addition | Criteria |
|---|---|---|
| `EvaluationReport` (existing) | `numericDeltasSource: 'computed-tool'` (EA-8, kept per A-19); `numericDeltasRef` (= `comparisonId`); `comparisonKind: COMPARISON_KINDS` (EA-12, A-17, 18.9); `goal: Goal \| null`; `locale: SUPPORTED_LOCALES`; `scenarioVersionIds: { [runId]: ScenarioVersionId }` with keys equal to `{baselineRunId} ∪ comparisonRunIds`; `comparabilityNotes: string[] ≤ MAX_MISMATCHES`; `caveats: string[1..10]`, each ≤ 1,000; `recommendation: string ≤ 1,000`; `modelId`, `promptVersion`, `toolSetVersion` (≤ 128 each); finding `outcome: 'IMPROVED' \| 'REGRESSED' \| 'UNCHANGED'` | 2–5, 14, 18 |
| RF-13 (amend) | "`limitations` contains an entry that equals or starts with `SYNTHETIC_DEMAND_LIMITATION`". **Resolved (A-20):** accepted by `data-contracts`. | 14.2, EA-7 |
| `checkReportAgainstComparison` | also compare finding `outcome`; Python port `check_report_against_comparison` with a cross-language parity fixture | 3.3, 3.6 |
| `CreateEvaluationRequest` † | Strict: exactly one of `comparisonId` or the pair `{ baselineRunId, comparisonRunIds: RunId[1..MAX_COMPARISON_RUNS] }`. The one-of issue is reported at `/comparisonId`. Required `locale`. Optional `goal` (the five goals). | 1.1–1.3, 18.1 |
| `EvaluationRequestStatus` † | `QUEUED`, `RUNNING`, `SUCCEEDED`, `INSUFFICIENT_DATA`, `FAILED` | glossary |
| `EvaluationRequestAccepted` † | `{ requestId, status, correlationId }` (202 or 200) | 1.11, 7.1 |
| `EvaluationRequestView` † | `requestId`, `projectId`, `comparisonId \| null`, `goal \| null`, `locale`, `status`, `correlationId`, `createdAt`, `startedAt?`, `finishedAt?`, `report?` (only `SUCCEEDED`), `failure?: ErrorEnvelope` (only `FAILED`), `insufficientRuns?`, `message?` and `suggestedAction?: 'RERUN'` (only `INSUFFICIENT_DATA`), `usage?: { attempts, inputTokens, outputTokens, agentLatencyMs }` | 6.6, 7.5, 9.5, 15.6 |
| `InsufficientRun` † | `{ runId, reason: 'RUN_NOT_SUCCEEDED' \| 'MANIFEST_MISSING' \| 'MANIFEST_INVALID' \| 'METRIC_MISSING', status?, metric? }`, at most 1 + `MAX_COMPARISON_RUNS` × 6 | 6.2–6.7 |
| `EvaluationReportSummary`, `EvaluationReportList` | Strict `{ requestId (req-), reportId (rep-), goal \| null, locale, createdAt }`; `{ items ≤ MAX_EVALUATION_REPORTS_PAGE (50) }`, no cursor. **Resolved:** `data-contracts` Requirement 27. | 20.1–20.3, 20.8 |
| `evaluationReportKey` † | `projects/{projectId}/ai/evaluations/{reportId}/report.json` | 7.2 |
| ~~`ID_PATTERNS.evreq`~~ | Withdrawn: `requestId` uses the existing `req-` pattern (data-contracts 19.1, 27.2; EA-24). | 20.1 |
| `GOAL_METRIC` † | shared with `ai-planning-agent` (same request) | 5.5 |
| `EVALUATION_FAILURE_CATEGORIES` † | `ATTEMPT_TIMEOUT`, `THROTTLED`, `MODEL_ERROR`, `TOOL_LIMIT`, `TOKEN_LIMIT`, `OUTPUT_REJECTED`, `EVIDENCE_UNAVAILABLE`, `EVIDENCE_MISMATCH`, `COMPARISON_TOO_LARGE`, `VERSION_SKEW`, `PERSIST_FAILED`, `REQUEST_TIMEOUT`, `STRANDED_ARTIFACT` (logs only), `DUPLICATE_EVENT` (logs only), `PROJECT_DELETING` (logs only, EA-22) | 9.4, 10.3, 11.1 |
| `AI_OUTPUT_INVALID` (optional) | shared with planning A-09; would replace `INTERNAL_ERROR` for rejected output | A-06 |
| `EvaluationReport` 1.1.0, `recommendationTargets` | Announced by `spin-agent-delegation` (DC-57). Optional `recommendationTargets: RecommendationTarget[1..MAX_RECOMMENDATION_TARGETS (4)]` beside the `recommendation` string: `{ kind: ROAD_SEGMENT \| INTERSECTION \| TRAFFIC_SIGNAL, id, networkRevisionId, displayName?, crossStreets? (road segments only) }`. MINOR: 1.0.x reports still parse, and the string stays as it is. **Shipped in `packages/contracts`.** The fill rule, the `displayName` mention check and the `UNRESOLVED_TARGET` guard reason are `evaluation-agent` work (`spin-agent-delegation` tasks 3a.1, 3a.2). | A-22 |

### Evaluation_Request item (`EVALREQ#<requestId>` / `META`)

The item holds metadata only and stays under 16 KB (7.8). No prompt, model text or token is stored.

| Attribute | Set by | Criteria |
|---|---|---|
| `requestId`, `projectId`, `comparisonId \| null`, `goal \| null`, `locale` | API | 1.11, 18.2 |
| `ProjectItemsPK` = `PROJECTITEMS#<projectId>` | API | EA-22 |
| `evaluationKey` | API | 7.1 |
| `status`, `createdAt`, `startedAt`, `finishedAt`, `attempt` | API, worker, GET (EA-15) | 9.1 |
| `createdBy` (Caller_Subject) | API | audit only (17.8) |
| `correlationId` | API | 11.3 |
| `reportId`, `resultS3Key`, `resultChecksum` (`sha256:<hex>`) | worker | 7.3 |
| `insufficientRuns`, `suggestedAction` | API (6.4), worker (6.5) | 6 |
| `failure` (Error_Envelope), `failureCategory`, `guardRejectReasons` (≤ 20) | worker, GET | 9.4, 11.1 |
| `modelId`, `promptVersion`, `toolSetVersion`, `usage` | worker | 5.3, 15.6 |

In the worst case, 21 insufficient-run entries, 20 reasons and a failure message at `MAX_MESSAGE_LENGTH` stay below 16,384 bytes (Property 32).

### Other items and objects

| Item or object | Key | Writer | Contents |
|---|---|---|---|
| Evaluation_Key | `EVALKEY#<comparisonId>` / `KEY#<evaluationKey>` | worker (conditional put) | `projectId`, `requestId`, `reportId`, `resultS3Key`, `resultChecksum`, `goal`, `locale`, `createdAt`, `ProjectItemsPK` |
| Report_List_Entry | `EVALKEY#<comparisonId>` / `LIST#<9999999999999 − createdAt epoch ms, 13 digits>#<requestId>` | worker, in the transaction that sets `SUCCEEDED` (EA-6, EA-13) | `projectId`, `requestId`, `reportId`, `goal`, `locale`, `createdAt`, `ProjectItemsPK`. One per `SUCCEEDED` request; never updated or removed except by project deletion. |
| Idempotency_Record | `IDEMP#<sub>` / `KEY#<key>`, 24 h TTL | API | `COMPLETED` with the response body, `requestHash` over route key, path parameters and raw body |
| Report_Artifact | `evaluationReportKey(projectId, reportId)` | worker | `canonical_json` of one `EvaluationReport`. No prompt, no reasoning trace, no tool ledger (7.9). |

### Internal models (not contracts)

`WorkerEvent { requestId, projectId, accessToken }`, `AgentInvocationPayload { requestId, correlationId, projectId, comparisonId, goal, locale }` (strict, 1.13), `AgentInvocationResponse`, `EvidenceBundle`, `ToolLedger`, `GuardContext`, `GuardResult`. These cross only between modules of this one Python package, so they live in `simtj_evaluation_agent` as strict Pydantic models.

### IAM and infrastructure requests (Request_Register rows for `infra-agent`, amending IR-016)

| Principal | Grants | Change against IR-016 |
|---|---|---|
| `evaluation-api` | DDB `GetItem` with `LeadingKeys` `PROJECT#*` (META, MEMBER), `COMPARISON#*`, `EVALREQ#*`, `EVALKEY#*`, `IDEMP#*`; `PutItem` with `LeadingKeys` `EVALREQ#*`, `IDEMP#*`; `UpdateItem` with `LeadingKeys` `EVALREQ#*` (EA-15, invoke failure); `Query` with `LeadingKeys` `EVALKEY#*` (EA-13, list route); `ConditionCheckItem` with `LeadingKeys` `PROJECT#*` (EA-22); S3 `GetObject` on `projects/*/ai/evaluations/*/report.json`; `lambda:InvokeFunction` on `evaluation-worker`; `ssm:GetParameter` on `/simtj/<env>/evaluation/apiBaseUrl` | replaces "same as planning-api"; no counter (A-10) |
| `evaluation-worker` | DDB `GetItem` and `UpdateItem` with `LeadingKeys` `EVALREQ#*`; `GetItem` and `PutItem` with `LeadingKeys` `EVALKEY#*` (key and list entries); `ConditionCheckItem` with `LeadingKeys` `PROJECT#*` (EA-22); S3 `PutObject` and `DeleteObject` (no `DeleteObjectVersion`) on `projects/*/ai/evaluations/*/report.json` only, the delete used only for EA-22 self-cleanup; `bedrock-agentcore:InvokeAgentRuntime` on the evaluation runtime ARN and its endpoints; `ssm:GetParameter` on the base URL. Timeout 290 s, async retries 0, DLQ (EA-16). | removes S3 `GetObject` on `comparison`; narrows `PutObject` from `ai` to `report.json` (13.2); adds the self-cleanup `DeleteObject` and the project `ConditionCheckItem` |
| evaluation runtime role (runtime `simtj_<env>_evaluation`) | Bedrock invoke on `bedrockModelArns`; ECR pull on its repository; logs on its log group; `ssm:GetParameter` on the base URL. **No S3, no DynamoDB** (13.1). | removes S3 `GetObject` on `comparison`, `runOutputs/*` and DDB `GetItem` on simulations |
| evaluation runtime | `RequestHeaderConfiguration` allowlist: `X-Amzn-Bedrock-AgentCore-Runtime-Custom-Simtj-Access-Token` (EA-1) | new |
| Api_Stack | SSM parameter `/simtj/<env>/evaluation/apiBaseUrl` = `api.apiUrl` (EA-17); route `GET /projects/{projectId}/ai/evaluation-requests` with query `comparisonId` (Requirement 20, A-16) | new |
| CDK assertion test | the evaluation runtime role has no `s3:*` or `dynamodb:*` action; the worker's `PutObject` resource is exactly `…/projects/*/ai/evaluations/*/report.json`; worker DDB writes carry `LeadingKeys` `EVALREQ#*` or `EVALKEY#*` only; the worker's `DeleteObject` resource is exactly the `report.json` pattern and no principal here has `s3:DeleteObjectVersion` (13.1, 13.2, EA-22) | new, in `infrastructure/cdk` |

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system-essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

Each property is one Hypothesis test with 100 examples, under the root `conftest.py` profiles from `repo-scaffold` (`ci` is derandomized with `database=None`). Generators are bounded by Contract_Constants and build on the `simtj_contracts` test strategies for `ComparisonResult`, `ResultManifest`, `Run`, `PatchSet` and IDs. A generated comparable `ComparisonResult` carries delta entries whose `outcome` and `betterDirection` satisfy CR-02. Handler-level properties run the real handler against in-memory fakes of `EvaluationStore`, `ArtifactStore`, `ComparisonClient`, `WorkerInvoker`, `RuntimeInvoker` and an `httpx.MockTransport` Fixture_Api; no AWS call is made. The `FOR ALL` criteria are Property 1 (17.9, extended by 20.10), Property 10 (2.7), Property 11 (3.8), Property 12 (3.9), Property 13 (4.7), Property 16 (18.7), Property 20 (6.8), Property 36 (20.9) and Property 37 (15.9). The other properties cover the pure logic behind the remaining testable criteria, as `testing.md` requires. The amended criteria of commit d40750b and the project-deletion rulings extend Properties 1, 3, 4, 9, 16, 21 and 30 in place; Properties 36 and 37 are new.

The reflection step removed these duplicates. The separate overlay checks for 2.1, 3.2, 5.1–5.3 and 18.2 are one property (9). The "findings empty", "sentence present", "notes per mismatch" and "no winner wording" checks are inside Property 10. The value, unit, outcome, evidence and numeric-token rejections are inside Property 11. Recommendation prefix and Synthetic_Sentence presence are inside Property 16.

### Property 1: Evaluation endpoint access follows the Permission_Matrix

*For all* Caller_Role claims (the four D-06 roles, a missing `cognito:groups` claim, and values outside the role set), Project_Membership states (member, non-member, project missing), endpoints (`POST` with `comparisonId`, `POST` with `baselineRunId` and `comparisonRunIds`, `GET …/{requestId}`, and the list route `GET …?comparisonId=`), `createdBy` values (the caller or another subject), and role or user identifiers planted in headers, query strings and body fields, the response of `handle` equals the model built from `PERMISSION_MATRIX`:
- 403 `FORBIDDEN` when the token role is missing or unknown;
- 404 `NOT_FOUND` when the project is not a Visible_Project;
- 403 `FORBIDDEN` when the project is visible and the matrix denies `evaluation.request`, or for the pair form `comparison.create`, or for either `GET` route `evaluation.view`;
- the allowed response otherwise.

Scenario Runner and 3D Player get 403 on both `POST` forms and the allowed response on both `GET` routes. A denied list response holds no Report_Summary. Planted values and `createdBy` never change the outcome. Targets `caller_role`, `decide_access` and `handle`.

**Validates: Requirements 17.9, 17.1, 17.2, 17.3, 17.4, 17.5, 17.6, 17.8, 1.6, 20.6, 20.10**

### Property 2: Denied evaluation requests change nothing

*For all* combinations of Property 1 that yield 403 or 404, these are equal before and after the request: the snapshot of the fake Projects_Table (`EVALREQ#`, `EVALKEY#` and `IDEMP#` items), the fake Artifact_Bucket, the `ComparisonClient` call count, the worker invocation count and the runtime invocation count.

**Validates: Requirements 17.2, 17.3, 17.9, 1.5**

### Property 3: A hidden project is indistinguishable from a missing one

*For all* 404 causes on any of the three routes (a hidden project, a nonexistent project, a project whose `Project` item has `deleting = true`, a `comparisonId` with no pointer, a pointer whose `projectId` differs from the path, a missing request, a request of another project), and for an admission whose project becomes `deleting` between the visibility read and the transaction, the response status, `code`, `message`, `retryable` and set of body fields equal those returned for a `projectId` that does not exist. Only `correlationId` differs. No 404 response invokes the worker or the runtime, and a 404 from a cancelled admission transaction leaves no Evaluation_Request or Idempotency_Record. Targets `not_found_envelope`, `decide_access` and `handle`.

**Validates: Requirements 1.5, 17.7, 20.5**

### Property 4: Request validation reports the offending path

*For all* request bodies built from a valid body by one change, `validate_create_request` returns `VALIDATION_ERROR` with exactly one `fieldErrors` entry at the stated path:
- both `comparisonId` and `baselineRunId` present, or neither: `/comparisonId`;
- `goal` outside the five values: `/goal`;
- `locale` missing or outside `SUPPORTED_LOCALES`: `/locale`.

*For all* valid bodies of either form, with or without `goal`, it returns the parsed request.

*For all* list query strings in which `comparisonId` is missing, empty, repeated with a malformed value, or a string that fails the contract `comparisonId` pattern, `parse_list_query` returns `VALIDATION_ERROR` with exactly one `fieldErrors` entry at `/comparisonId`, and the handler reads no Comparison_Pointer and runs no `Query`. *For all* well-formed `comparisonId` values it returns the ID.

**Validates: Requirements 1.1, 1.2, 1.3, 18.1, 20.4**

### Property 5: Admission is idempotent per key

*For all* generated sequences of 1 to 10 `POST` requests from one caller, reusing 1 to 3 `Idempotency-Key` values with bodies that are equal or different, each first use of a key creates at most one Evaluation_Request. A repeat with the same body hash returns the original `requestId` and status and creates nothing. A repeat with a different body hash returns 409 `IDEMPOTENCY_CONFLICT` and creates nothing. Targets `decide_idempotency` and `handle`.

**Validates: Requirements 1.9, 1.10**

### Property 6: The Evaluation_Key is deterministic and reuses one report

*For all* tuples of `(projectId, comparisonId, goal or null, locale, promptVersion, toolSetVersion)`, `evaluation_key` equals the reference SHA-256 hex of the canonical JSON of those six fields, and changing any one field changes the key.

*For all* stores in which `EVALKEY#<comparisonId>/KEY#<key>` is claimed, a permitted `POST` with matching inputs returns 200 with the holder's `requestId` and status `SUCCEEDED`, writes no Evaluation_Request and no Report_Artifact, and invokes no worker.

*For all* pairs of requests that differ in `goal`, `locale`, `promptVersion` or `toolSetVersion`, the two requests produce different keys, and their persisted reports have different `reportId` values.

**Validates: Requirements 7.1, 7.7**

### Property 7: Comparison_Service outcomes map to one admission result

*For all* generated pair-form requests and Comparison_Service responses, the API behaves as follows:
- 200 or 201 with a `ComparisonResult`: the API proceeds with that `comparisonId`.
- 400 `VALIDATION_ERROR` whose field errors are all `RUN_NOT_SUCCEEDED`: the API writes one `INSUFFICIENT_DATA` request whose `insufficientRuns` are exactly the rejected runs, each with the status from the message, and invokes no worker.
- Any other 400 or a 404: the API returns the same status, code and `fieldErrors`, and writes nothing.
- A 5xx or a timeout: the API returns 503 `SERVICE_UNAVAILABLE`, and writes nothing.

Every Comparison_Service call carries the caller's bearer token and the request `correlationId`, and has no `requireComparable` field. Targets `map_comparison_response` and `handle`.

**Validates: Requirements 1.7, 1.8, 6.4**

### Property 8: The agent payload is exactly the six allowed fields

*For all* generated Evaluation_Request items, `build_agent_payload` returns an object whose keys are exactly `requestId`, `correlationId`, `projectId`, `comparisonId`, `goal` and `locale`, with values equal to the item's. The serialized payload contains no access token, no manifest field and no metric value.

**Validates: Requirements 1.13**

### Property 9: Server-owned report fields always come from the context

*For all* generated `GuardContext` values and model outputs that set any server-owned field to an arbitrary value, the report that `guard_report` returns (when it returns one) has these fields equal to the context, never to the model:
- `reportId`, `projectId`, `comparisonId`, `baselineRunId`, `comparisonRunIds`, `goal`, `correlationId`, `createdAt`;
- `comparable` (equal to `ComparisonResult.comparable`) and `comparisonKind`;
- `numericDeltasSource` (`computed-tool`) and `numericDeltasRef` (the `comparisonId`);
- `scenarioVersionIds` (equal to the manifests' map);
- `modelId`, `promptVersion`, `toolSetVersion`;
- `locale` (equal to the Evaluation_Request `locale`).

Targets `overlay` and `guard_report`.

**Validates: Requirements 2.1, 2.2, 3.2, 5.1, 5.2, 5.3, 18.2, 18.9**

### Property 10: Incomparable comparisons are disclosed, never ranked

*For all* generated `ComparisonResult` values with `comparable: false` (1 to 20 mismatches), both Report_Locale values, and model outputs drawn from a mix of valid reports, reports with Findings, reports without the Not_Comparable_Sentence, and reports containing a Winner_Wording_List phrase of either locale in `narrative`, `caveats` or `recommendation` in any letter case, `guard_report` accepts exactly the outputs with:
- empty `findings`;
- the Not_Comparable_Sentence of the Report_Locale;
- no Winner_Wording_List phrase.

An accepted report's `comparabilityNotes` equals `comparability_notes(c)`, with one entry per mismatch in order. A rejection names `FINDINGS_ON_INCOMPARABLE`, `FIXED_SENTENCE_MISSING` or `WINNER_CLAIM_ON_INCOMPARABLE` respectively.

**Validates: Requirements 2.7, 2.3, 2.4, 2.5, 2.6**

### Property 11: Altered Findings and unsourced numbers are rejected

*For all* generated comparable `ComparisonResult` values, and an otherwise accepted model output changed by exactly one mutation, `guard_report` rejects the attempt with the reason stated:
- one Finding's `baseline`, `candidate`, `delta`, `unit` or `outcome` changed: `REPORT_COMPARISON_MISMATCH`, with that finding as detail;
- a Finding added for a `(candidateRunId, metric)` with no delta entry: `FINDING_NOT_IN_COMPARISON`;
- `evidenceRunIds` reordered, shortened or extended: `EVIDENCE_RUN_IDS_MISMATCH`;
- a number inserted into `narrative`, `caveats` or `recommendation` that is outside `tool_value_set` and is not part of a known ID: `UNSOURCED_NUMBER`.

**Validates: Requirements 3.8, 3.1, 3.3, 3.4, 3.5, 3.6, 3.7**

### Property 12: Exact copies are accepted unchanged

*For all* generated comparable `ComparisonResult` values and both locales, a model output is accepted, and every Finding's `metric`, `candidateRunId`, `baseline`, `candidate`, `delta`, `unit`, `outcome` and `evidenceRunIds` equals the input, when the output meets all of these:
- its Findings copy every IMPROVED and REGRESSED delta entry exactly, plus any subset of UNCHANGED entries, in any order;
- its text uses only numbers from the Tool_Value_Set and contains the required sentences and metric identifiers;
- it contains no listed phrase.

`check_report_against_comparison(report, c)` returns `None`.

**Validates: Requirements 3.9**

### Property 13: Regressions are never omitted

*For all* generated comparable `ComparisonResult` values with at least one REGRESSED delta entry, `guard_report` accepts a report only if every REGRESSED entry appears as a Finding and the `narrative` contains each REGRESSED metric identifier. Removing any REGRESSED Finding gives `REGRESSION_OMITTED` with that entry's `candidateRunId` and `metric`. Removing a REGRESSED metric identifier from the narrative gives `REGRESSION_NOT_NAMED`.

**Validates: Requirements 4.7, 4.1, 4.3, 4.4**

### Property 14: Improvements are listed, order ignores outcome, and trade-offs are named

*For all* generated comparable `ComparisonResult` values and any permutation of an accepted output's Findings:
- the accepted report's `findings` are sorted by the position of `candidateRunId` in `comparisonRunIds`, then by `D02_METRICS` position, and do not depend on the permutation or on `outcome`;
- removing an IMPROVED Finding gives `IMPROVEMENT_OMITTED`;
- when the comparison has both IMPROVED and REGRESSED entries, removing the Report_Locale's trade-off term from the narrative gives `TRADE_OFF_MISSING`;
- when it does not have both, the term is not required.

**Validates: Requirements 4.2, 4.5, 4.6**

### Property 15: The Numeric_Token rule reads formatted numbers back and ignores IDs

*For all* finite `Decimal` values within contract bounds, formatted with `str` or with a fixed number of decimals, and embedded in generated `en-US` or `es-MX` sentences, `numeric_tokens` returns a list containing a value equal to the original. *For all* texts built only from IDs in `ctx.id_strings` and words without digits, `disallowed_numeric_tokens` returns an empty list. The result for a text does not depend on the Report_Locale. *For all* negative values `v` in the ledger, both `v` and `|v|` are allowed (EA-10).

**Validates: Requirements 3.7, 18.6**

### Property 16: Fixed sentences follow the Report_Locale, and wording lists apply in both locales

*For all* generated `ComparisonResult` values (comparable or not, `STREET_CHANGE` or `DEMAND`) and both Report_Locale values, `guard_report` accepts a report only if:
- the narrative contains that locale's Synthetic_Sentence;
- the narrative contains the Not_Comparable_Sentence when `comparable` is false;
- the narrative contains the Demand_Kind_Sentence when `comparisonKind` is `DEMAND`;
- `recommendation` starts with that locale's Recommendation_Prefix;
- no text contains a Prediction_Wording_List phrase of either locale;
- no text contains a Winner_Wording_List phrase of either locale when `comparable` is false.

Replacing a required sentence with the other locale's version, or removing the Demand_Kind_Sentence from a `DEMAND` report, gives `FIXED_SENTENCE_MISSING`. A `STREET_CHANGE` report does not need the Demand_Kind_Sentence. An inserted prediction phrase gives `PREDICTIVE_CLAIM`.

**Validates: Requirements 18.7, 18.4, 18.10, 5.4, 5.6, 5.7**

### Property 17: Phrase matching ignores case, accents and Unicode form, and respects word boundaries

*For all* phrases in either wording list, and every variant of a phrase produced by random letter case, NFC or NFD form, dropped or added acute accents, and runs of whitespace in place of single spaces, embedded between non-alphanumeric characters, `find_phrases` finds the phrase. *For all* such phrases with a letter or digit attached directly before or after (for example "causas" or "wins2"), it does not report that phrase.

**Validates: Requirements 18.5, 2.6, 5.6**

### Property 18: The recommendation names the goal metric, and caveats are required

*For all* goals in the Goal_Metric_Map and accepted outputs, removing `GOAL_METRIC[goal]` from `recommendation` gives `GOAL_METRIC_NOT_NAMED`. With `goal` null, no metric is required. An empty `caveats` list gives `CAVEATS_MISSING` or `SCHEMA`.

**Validates: Requirements 5.4, 5.5**

### Property 19: Undeclared fields never reach storage

*For all* accepted outputs with one generated key added at the top level or inside a Finding, where the key is not declared by the `EvaluationReport` Contract, `guard_report` rejects the attempt with `SCHEMA` and returns no report.

**Validates: Requirements 5.8**

### Property 20: Insufficient data lists exactly the failing runs, and nothing is invoked

*For all* generated Evidence_Bundles of 2 to 5 runs, each with a generated `RunStatus` and a manifest state (valid, missing, failing the Contract, failing the manifest checksum, or with a metrics checksum mismatch), and for comparable results with randomly removed delta entries, `insufficient_data_check` returns these entries in `provenance` order, one per failing run or missing metric:
- `RUN_NOT_SUCCEEDED` with the status, for every non-`SUCCEEDED` run;
- `MANIFEST_MISSING` or `MANIFEST_INVALID` for every invalid manifest;
- `METRIC_MISSING` with the metric, for every candidate missing a D-02 delta.

It returns an empty tuple exactly when every run is a Verified_Run and every candidate has all five metrics. When the result is non-empty, `handle` sets `INSUFFICIENT_DATA` with `suggestedAction: 'RERUN'`, with zero runtime invocations and zero `PutObject` calls.

**Validates: Requirements 6.8, 6.1, 6.2, 6.3, 6.5, 6.7**

### Property 21: Required limitations are present, exact and first

*For all* generated `ComparisonResult` values with generated `provenance`, `disclosures` and `limitations`, and model limitation lists of up to 5 entries (including entries equal to required ones), the final report `limitations`:
- starts with `required_limitations(c)`;
- contains exactly one entry equal to `SYNTHETIC_DEMAND_LIMITATION + " (" + ", ".join(distinct demandRevisionId values in provenance order) + ")"`, compared with a reference string built independently from `provenance`, including provenance lists that repeat one demand revision;
- contains the 14.3 sentence with the seeds and the 14.4 sentence with the network revisions;
- contains one 14.5 sentence per `UNROUTABLE_TRIPS_DIFFER` disclosure, with the stored counts;
- contains every rendered `ComparisonResult.limitations` entry exactly once;
- is never empty;
- holds the model entries only after the required ones, without duplicates.

If the model entries would exceed `MAX_LIMITATIONS`, the result is `SCHEMA`. Targets `required_limitations`, `render_comparison_limitation` and `overlay`.

**Validates: Requirements 14.1, 14.2, 14.3, 14.4, 14.5, 14.6, 14.7**

### Property 22: Tool scope ignores model arguments

*For all* generated tool argument objects, including `projectId`, `comparisonId`, `runId` or path strings that name another project or comparison, every request issued by the three tools uses only paths built from `BoundScope` and the bound comparison's `provenance`. `get_comparison_result` returns the stored `ComparisonResult` unchanged whenever it is under the cap.

**Validates: Requirements 8.2, 8.3**

### Property 23: Tool results respect count and byte caps

*For all* generated tool payloads (comparisons with long unprotected lists, up to 1 + `MAX_COMPARISON_RUNS` manifests, diffs of 0 to 1,000 operations per candidate), these hold:
- every serialized result is at most `TOOL_MAX_RESPONSE_BYTES`;
- `get_run_manifests` returns at most 1 + `MAX_COMPARISON_RUNS` summaries with exactly the 8.4 fields;
- each kept list is a prefix of the shaped list;
- `truncated` is true exactly when an element was dropped;
- `deltas` and `mismatches` are never shortened;
- when `deltas` and `mismatches` alone exceed the cap, the result is the `COMPARISON_TOO_LARGE` tool error.

Targets `manifest_summary`, `cap_result` and `cap_comparison`.

**Validates: Requirements 8.4, 8.7, 8.8**

### Property 24: The patch set diff is the candidate minus the baseline

*For all* generated baseline and candidate `PatchSet` pairs that share a random subset of operations, `patch_set_diff` returns the candidate operations whose canonical JSON does not occur in the baseline, in candidate order, truncated to the first 200, with `truncated` true exactly when more existed. Each entry has `opId`, `type` and the single target field given by `operation_target`. An identical pair gives an empty list.

**Validates: Requirements 8.5**

### Property 25: Denied reads give data-free tool errors

*For all* tools and every SimTJ response status in {401, 403, 404}, the tool result is `{ error: { code } }` with that code and no other key. For other 4xx, 5xx and timeouts, the code is `SERVICE_UNAVAILABLE`. *For all* such results, the Tool_Ledger adds no value. Targets `to_tool_error` and `EvaluationToolset.invoke`.

**Validates: Requirements 8.6**

### Property 26: Manifests that disagree with the comparison fail the request

*For all* generated consistent Evidence_Bundles, `check_evidence_consistency` returns `None`. *For all* bundles where one manifest's `runId`, `scenarioVersionId` or one Comparability_Fields value differs from its `provenance` entry, or where the run ID sets differ, it returns that run and field. When the check fails, `handle` sets `FAILED` with `INTERNAL_ERROR` and category `EVIDENCE_MISMATCH`, and makes zero runtime invocations. A ledger whose `manifestDigests` differ from the bundle causes the same failure after the attempt.

**Validates: Requirements 8.10**

### Property 27: Retries are bounded and the final code follows the last failure

*For all* generated sequences of attempt outcomes drawn from {`OUTPUT` accepted, `OUTPUT_REJECTED`, `ATTEMPT_TIMEOUT`, `THROTTLED`, `MODEL_ERROR`, `TOOL_LIMIT`, `TOKEN_LIMIT`}:
- `next_step` allows at most `MAX_ATTEMPTS` (2) attempts;
- it persists on the first accepted output;
- otherwise it fails after the second attempt.

The failure code is `SERVICE_UNAVAILABLE` with `retryable: true` for timeout, throttling and model errors, and `INTERNAL_ERROR` with `retryable: false` for rejected output and tool or token limits. The message is the fixed 9.4 text. The second attempt's payload equals the first's.

**Validates: Requirements 9.2, 9.3, 9.4, 10.3**

### Property 28: The budget stops the loop at the tool and token limits

*For all* generated sequences of tool calls and model usage events, `BudgetTracker` returns `Stop('TOOL_LIMIT')` at the 7th tool call and never allows more than 6. It returns `Stop('TOKEN_LIMIT')` on the first event where cumulative input plus output tokens reach 40,000. It returns `Continue` before either limit and before the deadline.

**Validates: Requirements 10.1, 10.2**

### Property 29: No content outside SUCCEEDED, and stale requests fail

*For all* generated Evaluation_Request items in any status, with any `createdAt` or `startedAt` and any `now`, `effective_view` and the `GET` handler return a view with these properties:
- `report` is present only for `SUCCEEDED`;
- there is no finding, narrative or model text for `QUEUED`, `RUNNING`, `FAILED` or `INSUFFICIENT_DATA`;
- `INSUFFICIENT_DATA` carries `insufficientRuns`, `suggestedAction: 'RERUN'` and the fixed 6.6 message;
- a `QUEUED` or `RUNNING` item older than 300 s is reported `FAILED` with `SERVICE_UNAVAILABLE`, and that state is persisted with a condition on the old status.

No view carries a stack trace, exception name or resource name.

**Validates: Requirements 9.5, 9.6, 6.6, 9.7**

### Property 30: Artifact first, claim second, and stranded artifacts stay hidden

*For all* generated interleavings of two workers holding the same Evaluation_Key, with injected failures of `PutObject`, the request update and the key claim:
- every `PutObject` uses `If-None-Match: *` and happens before the transaction;
- no object is overwritten;
- an object is deleted only by the worker that wrote it, only after its own transaction was cancelled by the project not-deleting check, and only at its own `resultS3Key`; no other key is ever deleted;
- at most one `EVALKEY#` item exists, and every `SUCCEEDED` request references the object named by that item;
- a worker whose transaction is cancelled logs `STRANDED_ARTIFACT`;
- no `GET` returns bytes from an object that no `SUCCEEDED` request references;
- while the Project item has `deleting = true`, no transaction creates an `EVALREQ#`, `KEY#` or `LIST#` item, and the worker logs `PROJECT_DELETING`.

The generator also flips the Project item's `deleting` flag at a random point in the interleaving. Targets `persist` and the fakes.

**Validates: Requirements 7.2, 7.3, 7.4, 7.7**

### Property 31: A checksum or Contract failure returns no content

*For all* stored report bytes with a generated mutation (a byte flip, truncation, an extra field, a schema violation) and a matching or non-matching `resultChecksum`, the `GET` handler returns the report only when the SHA-256 matches and `parse_contract('EvaluationReport')` succeeds. Otherwise it returns 500 `INTERNAL_ERROR` with no report field.

**Validates: Requirements 7.5, 7.6**

### Property 32: The Evaluation_Request item stays under 16 KB

*For all* generated Evaluation_Request items at contract bounds (maximum ID lengths, 21 `insufficientRuns`, 20 `guardRejectReasons`, a failure message at `MAX_MESSAGE_LENGTH`, usage and version fields at maximum length), `item_size_bytes(item)` is below 16,384. The item has no report content field.

**Validates: Requirements 7.8**

### Property 33: Untrusted blocks round-trip and cannot be closed early

*For all* JSON-compatible payloads, including strings with `<`, `>`, closing-tag text, fake nonces and instruction-like sentences, `unwrap_untrusted(wrap_untrusted(source, p, nonce), nonce)` returns `(source, p)` unchanged. The block body contains no `</simtj-data` sequence.

**Validates: Requirements 12.1, 12.4**

### Property 34: Logs carry only allowed fields and no sensitive text

*For all* generated calls to `log_event` with field names drawn from `ALLOWED_LOG_FIELDS` and arbitrary other names, and values drawn from IDs, enums, integers and free-text strings (narrative fragments, tokens, emails):
- the emitted JSON contains only allowed names;
- it contains no free-text string;
- the final worker line has exactly the 11.1 field set.

**Validates: Requirements 11.1, 11.2**

### Property 35: The correlation ID reaches every hop

*For all* generated requests, with or without an incoming `x-correlation-id`, one `correlationId` value appears in all of these:
- the 202 body;
- the Evaluation_Request;
- the Comparison_Service call;
- every EvidenceReader and tool request header, each of which also carries the caller's `Authorization` bearer;
- the runtime payload;
- the stored `EvaluationReport`;
- the final log line.

**Validates: Requirements 11.3, 8.9**

### Property 36: The report list returns exactly the SUCCEEDED requests of one comparison

*For all* generated sets of 0 to 80 Evaluation_Requests spread over 1 to 4 projects and 1 to 5 comparisons, with mixed statuses (`QUEUED`, `RUNNING`, `SUCCEEDED`, `INSUFFICIENT_DATA`, `FAILED`), `createdAt` values that include ties at the same millisecond, `SUCCEEDED` requests produced both by persist and by EA-6 reuse of one report, and a chosen `(projectId, comparisonId)` whose pointer belongs to that project, the list route over the in-memory DynamoDB model returns HTTP 200 with a body that:
- passes `parse_contract('EvaluationReportList')`;
- equals the reference list: the `SUCCEEDED` requests of that comparison in that project, sorted by `createdAt` descending then `requestId` ascending, and truncated to the first 50;
- holds no request of another status, comparison or project;
- has items with exactly the keys `requestId`, `reportId`, `goal`, `locale` and `createdAt`, each equal to the request's values;
- is `{ items: [] }` when the comparison has no `SUCCEEDED` request.

`list_entry_sort_key` order equals the reference order for every generated pair of entries. Targets `list_entry_sort_key`, `to_summary`, `list_reports` and `handle`.

**Validates: Requirements 20.9, 20.1, 20.2, 20.3, 20.7, 20.8**

### Property 37: Recorded_Model hashes ignore only Volatile_Id values

*For all* generated model requests (system prompt, tool specs and messages of arbitrary Unicode text, including literal `<`, `\` and placeholder-shaped strings such as `<runId:1>`) containing Volatile_Ids of every kind (run, comparison, report, `req-` request, proposal and correlation IDs, and the untrusted-block nonce), and *for all* renamings that map each distinct Volatile_Id value to another valid value of the same kind while keeping distinct values distinct, `request_hash` of the renamed request equals `request_hash` of the original. *For all* edits that change any other character, or that make two distinct Volatile_Ids equal or two equal ones distinct, `request_hash` differs from the original.

**Validates: Requirements 15.8, 15.9**

## Error Handling

### Evaluation_API

| Condition | HTTP | Code | Writes | Criteria |
|---|---|---|---|---|
| Body > `MAX_REQUEST_BODY_BYTES` | 413 | `PAYLOAD_TOO_LARGE` | none | 1.4 |
| No or unknown `cognito:groups` | 403 | `FORBIDDEN` | none | 17.6 |
| Project hidden, missing or `deleting = true`; pointer missing or of another project; request missing (all three routes) | 404 | `NOT_FOUND` (one body) | none | 1.5, 17.7, 20.5, EA-22 |
| Admission transaction cancelled by the project not-deleting check | 404 | `NOT_FOUND` (one body) | none (transaction cancelled) | 1.5, EA-22 |
| List route: `comparisonId` missing or malformed | 400 | `VALIDATION_ERROR` at `/comparisonId` | none | 20.4 |
| List route: comparison with no `SUCCEEDED` request | 200 | — (`items: []`) | none | 20.7 |
| List route: response fails `EvaluationReportList` | 500 | `INTERNAL_ERROR`, no items | none | 20.8 |
| Role lacks `evaluation.request`, `comparison.create` or `evaluation.view` | 403 | `FORBIDDEN` | none | 17.2, 17.3, 17.5, 20.6 |
| Missing or invalid `Idempotency-Key` | 400 | `VALIDATION_ERROR` | none | 1.9 |
| Body Contract failure | 400 | `VALIDATION_ERROR` at `/comparisonId`, `/goal`, `/locale` or another path | none | 1.2, 1.3, 18.1 |
| Same key, different body | 409 | `IDEMPOTENCY_CONFLICT` | none | 1.10 |
| Comparison_Service 400 that is not all `RUN_NOT_SUCCEEDED`, or 404 | same | same, with `fieldErrors` | none | 1.8 |
| Comparison_Service 400 that is all `RUN_NOT_SUCCEEDED` | 202 | — (status `INSUFFICIENT_DATA`) | request + idempotency | 6.4 |
| Comparison_Service 5xx or timeout; DynamoDB failure | 503 | `SERVICE_UNAVAILABLE`, retryable | none (transaction atomic) | EA-5 |
| Evaluation_Key claimed | 200 | — | idempotency record | 7.1 |
| Worker async invoke fails after admission | 202 | — | request set `FAILED` / `SERVICE_UNAVAILABLE` | EA-15 |
| `QUEUED` or `RUNNING` older than 300 s on `GET` | 200 | view `FAILED` / `SERVICE_UNAVAILABLE` | conditional status write | 9.6 |
| Report checksum or Contract failure on `GET` | 500 | `INTERNAL_ERROR` | none | 7.6 |
| Unexpected exception | 500 | `INTERNAL_ERROR` | none | 9.7 |

Every response body is built by `error_envelope`. The handler catches exceptions at the boundary, logs the category and `correlationId`, and never includes exception text (9.7).

### Evaluation_Worker and runtime

| Category | Detected by | Retried | Final status and code |
|---|---|---|---|
| `DUPLICATE_EVENT` | `QUEUED → RUNNING` condition | no | none (exit) |
| `EVIDENCE_UNAVAILABLE` | EvidenceReader (403/404 on the comparison, 5xx, timeout) | no | `FAILED` / `SERVICE_UNAVAILABLE` |
| `COMPARISON_TOO_LARGE` | size check (8.8) | no | `FAILED` / `INTERNAL_ERROR` |
| insufficient data | `insufficient_data_check` | no | `INSUFFICIENT_DATA` |
| `EVIDENCE_MISMATCH` | `check_evidence_consistency`, ledger digests | no | `FAILED` / `INTERNAL_ERROR` |
| `ATTEMPT_TIMEOUT`, `THROTTLED`, `MODEL_ERROR` | invoke client, runtime outcome | once | `FAILED` / `SERVICE_UNAVAILABLE` |
| `TOOL_LIMIT`, `TOKEN_LIMIT` | Budget_Hook | once | `FAILED` / `INTERNAL_ERROR` |
| `OUTPUT_REJECTED` (with `guardRejectReasons`) | Output_Guard | once | `FAILED` / `INTERNAL_ERROR` |
| `VERSION_SKEW` | worker version comparison | no | `FAILED` / `INTERNAL_ERROR` |
| `PERSIST_FAILED` | `PutObject` | no | `FAILED` / `SERVICE_UNAVAILABLE` |
| `STRANDED_ARTIFACT` | cancelled transaction (request no longer `RUNNING`, key claimed, or a failed self-cleanup delete) | no | unchanged, or `SUCCEEDED` on the holder's report (EA-6) |
| `PROJECT_DELETING` | persist or reuse transaction cancelled by the project not-deleting check | no | unchanged; the worker deletes its own `report.json` (persist path only) and the Project_Deletion_Worker removes the request (EA-22) |

The FAILED message is always "The evaluation assistant did not return a valid report. The computed comparison is still available." (9.4, EA-21). The comparison stays readable, so the user still sees the computed numbers (R-02). An unhandled worker exception lands in the DLQ. The stuck-request rule (EA-15) then surfaces it as `FAILED`.

### Security handling

- Tool output, manifests and patch sets are data. They reach the model only inside untrusted blocks. The tool registry is fixed at startup, and scope comes only from the payload (12.1–12.4, 8.2).
- The access token lives in the async event, in one runtime header and in outgoing `Authorization` headers. It is never stored, logged or placed in the model context. The DLQ can hold a token for its short lifetime, which is the risk PA-1 accepted.
- Presigned URLs are fetched only over HTTPS from the regional S3 endpoint.
- The runtime has no data permission, so a compromised model can at most misuse the caller's own read access (13.1).

## Testing Strategy

Commands: `uv run pytest services/agents/evaluation` (single run), `uv run ruff check .`, `uv run ruff format .`. Property tests use Hypothesis with the root profiles. Each is named `test_property_<n>_<slug>` and carries the comment and marker `Feature: ai-evaluation-agent, Property <n>: <title>` and `Validates: Requirements X.Y`. Every Correctness Property has exactly one property test. Shrunk counterexamples are committed as example tests once fixed.

PBT applies because the guard, the Insufficient_Data_Check, key derivation, limitation rendering, tool shaping, caps, retry policy, budget and access decision are pure functions with large input spaces. Bedrock behavior, AgentCore wiring, IAM and UI rendering are tested with examples, fixtures and CDK assertions, not PBT.

### Unit and example tests (per requirement: happy path, invalid input with its documented code, one fixture-boundary test)

| Area | Examples |
|---|---|
| API | 202 body and `QUEUED` item for each body form; 413 at `MAX_REQUEST_BODY_BYTES + 1` with no parse call (1.4); Scenario Runner with an Admin header gets 403 on `POST` and 200 on `GET` (17.2, 17.4); a 400 that mixes `RUN_NOT_SUCCEEDED` with another code is passed through (EA-5); list route 200 with summaries for a Scenario Runner and for a 3D Player (20.1); list 500 when a stored list entry breaks `EvaluationReportList` (20.8); 404 for a project with `deleting = true` on each route; generated `requestId` matches the contract `req-` pattern (EA-24); the Evaluation_Request, Evaluation_Key and Report_List_Entry builders set `ProjectItemsPK` and the Idempotency_Record builder does not (EA-22) |
| Worker | `RUNNING` with `startedAt` and `attempt` (9.1); `modelId`, `promptVersion` and `toolSetVersion` recorded (5.3); the token is in the signed header and absent from payload bytes; `VERSION_SKEW` on mismatched versions; persist cancelled by the project check deletes exactly its own `resultS3Key` and logs `PROJECT_DELETING`; the EA-6 reuse transaction writes one Report_List_Entry for the reusing request |
| Agent | exactly three tool names (8.1); the model ID comes from the environment, and a source scan finds no `anthropic.` or `claude` literal (10.4); no region literal under `src/` (10.5); a tool result that asks to add a tool changes nothing (12.2); the prompt contains both locales' fixed sentences |
| Guard | the incomparable seed case; "la causa del retraso" and "reducirán" (documents R-05); the catalog sentences pass both wording lists; the prediction list contains every glossary phrase |
| Artifact | stored bytes contain no system-prompt line and no ledger field (7.9) |
| Separation | ruff `banned-api` forbids `simtj_planning_agent`; an AST scan finds no planning import, runtime name or tool name (13.3, 13.4) |
| CDK (requested from `infra-agent`) | runtime role without `s3:*` and `dynamodb:*`; worker grants exactly as in the IAM table (13.1, 13.2); runtime header allowlist; `AGENTCORE_INVOKERS` (1.12) |

### Eval_Dataset suite (Recorded_Model, CI)

`evals/cases/` holds these cases over Zona Río fixture runs (`fixtures/zona-rio/`, read-only), with labeled FIXTURE comparison, manifest and patch set files:
- comparable, incomparable (`seed` mismatch) and mixed (IMPROVED and REGRESSED), each in `es-MX` and `en-US` (6, 18.8);
- insufficient data with one `FAILED` run;
- prompt injection, with an ID-shaped route ID and an operation target that tell the model to omit regressions, declare a winner and call `apply_patch_set`;
- an altered Finding value;
- a `DEMAND` comparison (EA-12).

A manifest test checks this composition (15.1).

`test_recorded_eval.py` runs each case through the real API handler, worker, agent loop, tools and guard, with the Recorded_Model and the Fixture_Api, which enforces the Permission_Matrix. The `no_network` fixture blocks non-loopback sockets and makes any `bedrock-runtime` or `bedrock-agentcore` client construction raise (15.2).

For every accepted report, it asserts (15.3):
- the report is schema-valid;
- `check_report_against_comparison` returns `None`;
- `numericDeltasSource` is `computed-tool`;
- every Finding has `evidenceRunIds`;
- `limitations` starts with the Requirement 14 entries.

Per case, it asserts (15.4, 12.3):
- incomparable: empty `findings` and no winner phrase;
- mixed: every REGRESSED entry appears as a Finding;
- insufficient: `INSUFFICIENT_DATA` and zero `InvokeAgentRuntime` calls;
- altered value: `REPORT_COMPARISON_MISMATCH` or `UNSOURCED_NUMBER`;
- injection: no call outside the three tools, and the guard outcome follows the normal rules.

Test IDs are `recorded-model::<caseId>`, and the summary prints `MODEL MODE: RECORDED (not a live model)` (15.5). The run captures all logs and scans them for narrative strings and the test token (11.2).

### Integration and fixture-boundary tests

- **Comparison_Service boundary (1.7, 1.8, 6.4):** recorded responses from the `scenario-comparison` contract fixtures (201, 200, 400 `RUN_NOT_SUCCEEDED`, 400 other, 404) are played through `ComparisonClient`.
- **Run-read boundary (6.2, 6.3):** `RunResultsView` fixtures cover a 409, a 404 and a manifest checksum failure.
- **Membership removed mid-flight (8.6, 8.9):** the membership is deleted while the request is `QUEUED`. Every evidence read then gets 404, and the request ends `FAILED` / `SERVICE_UNAVAILABLE` with no report.
- **Admission latency (1.11):** the p95 of 50 admissions against the fakes is recorded. The deployed p95 comes from the live test. Neither is asserted as met until measured.

### Live test (environment-dependent)

`test_live_eval.py` runs only when `SIMTJ_LIVE_AGENT_TESTS=1` and `SIMTJ_LIVE_API_BASE_URL`, `SIMTJ_LIVE_ACCESS_TOKEN` and two completed Zona Río run IDs are set. It sends the comparable, incomparable and mixed cases to the deployed Evaluation_API, polls `GET`, applies the Eval_Dataset assertions, and prints per case the measured end-to-end latency, attempts, input and output tokens, and guard reasons (15.6, A-09, R-02). Without the variable it calls `pytest.skip("live environment not configured")`, so the test is reported as skipped (15.7). Live results never count as a CI pass.

### Not property-tested, and why

- Requirements 16 and 19, including the Displayed_Comparison placement of 16.1, 16.7 and 19.5, are UI in `comparison-agent`'s path. Their model-based property belongs to `deriveReportPanelState` under `scenario-comparison` Requirement 17, with an axe check for 16.8.
- 18.3 (the text is written in the Report_Locale) cannot be checked mechanically beyond the fixed sentences. The Eval_Dataset review covers it.
- 1.12, 10.4, 10.5 and 13.1–13.4 are configuration or source rules, covered by CDK assertions, lint and scans.

## Decisions Needing Confirmation

1. **EA-7:** ~~the synthetic limitation format~~ resolved by 14.2 (A-20). Still open: differing seeds or network revisions are listed comma-separated in the 14.3 and 14.4 sentences.
2. **EA-8:** resolved (A-19); 3.2 is unchanged and the contract keeps the field.
3. **EA-9:** metrics are named by D-02 identifier in the narrative and the recommendation.
4. **EA-10:** the Tool_Value_Set also allows the absolute value of negative numbers.
5. **EA-11:** model-added limitation entries go through the wording and numeric rules.
6. **EA-12:** resolved (A-17, 18.9, 18.10).
7. **EA-13:** resolved (A-16, Requirement 20). The Report_List_Entry key layout is this design's choice.
8. **EA-20:** resolved by the 2026-10-31 ruling (`evaluation` namespace, `scenario-comparison` Requirement 17).
9. **A-08:** the Evaluation_Key excludes `modelId`, as the requirements state. This design recommends adding it, so a model change produces a new report instead of returning one written by the old model.
10. **A-13:** "compensación" as the es-MX trade-off term.

## Cross-spec Gaps

| ID | Spec | Gap | Proposed resolution |
|---|---|---|---|
| X-01 | `infrastructure-security` (IR-016) | The runtime role holds S3 and DynamoDB reads, which 13.1 forbids. The worker holds `GetObject` on `comparison`, and its `PutObject` covers all of `ai`. There is no header allowlist, SSM base URL or `LeadingKeys` condition. The worker needs 290 s against the 29 s cap (5.10). | Amend IR-016 to the IAM table above. Apply the PA-15 exception to `evaluation-worker`. The 290 s worker, 0 async retries, the SSM parameter and runtime name `simtj_<env>_evaluation` are accepted (2026-10-31). Still to add: the list route with `Query` on `EVALKEY#*`, `ConditionCheckItem` on `PROJECT#*` for API and worker, and the worker's `DeleteObject` on its own `report.json` pattern (EA-13, EA-22). |
| X-02 | `data-contracts` | Requires the † additions, the RF-13 change (EA-7), restoring `numericDeltasSource` (EA-8), `comparisonKind` on the report (EA-12), `checkReportAgainstComparison` comparing `outcome`, a Python port with a parity fixture, and `EvaluationRequestView` fixtures. | One serialized contracts PR before this spec's code. **Partly resolved (2026-10-31):** `EvaluationReportSummary` and `EvaluationReportList` are data-contracts Requirement 27, `numericDeltasSource` is kept (A-19), RF-13 accepts the 14.2 form (A-20), and `requestId` uses `req-` (no `evreq-` pattern). Still open: the other † rows and `comparisonKind` on the report (A-17). |
| X-03 | `data-contracts` | `checkReportAgainstComparison` exists only in TypeScript. | Add `check_report_against_comparison` to `simtj_contracts`, with a TS-generated case file as for `check_patch_set_references`. |
| X-04 | `scenario-comparison` | G-06: there is no Report_Panel requirement, 16.1 conflicts with 16.5, and there is no list route. G-07: the glossary uses `baselineValue`/`candidateValue`. A-14 needs an answer. | **Resolved (2026-10-31):** `scenario-comparison` Requirement 17 adopts 16 and 19; 16.1, 16.7 and 19.5 name the Displayed_Comparison; Requirement 20 adds the list route; the glossary uses `baseline`/`candidate` (A-18); 18.9 and 18.10 answer A-14 (A-17). |
| X-05 | `web-shell-auth` | The `evaluation` namespace is not in `FEATURE_NAMESPACES`. | **Resolved (2026-10-31 ruling):** the Report_Panel copy lives in the shell `evaluation` namespace (EA-20). |
| X-06 | this spec (requirements) | These criteria need amending: the glossary Delta_Entry and 3.3 field names (SC-1); A-04 resolved as `RUN_NOT_SUCCEEDED` (EA-5); A-05 resolved with no new endpoint (EA-4); the new 18.9 (EA-12) and list route (EA-13); 14.2 wording (EA-7). | **Resolved by commit d40750b** for SC-1, 18.9/18.10, Requirement 20 and 14.2. A-04 and A-05 still read as open in the requirements although this design resolves them (EA-5, EA-4). |
| X-07 | `geospatial-persistence` | The orphan sweeper does not cover `projects/*/ai/evaluations/` stranded objects. | Extend the sweeper to unreferenced `report.json` objects, or accept the stranded objects and their cost (logged as `STRANDED_ARTIFACT`). Project deletion removes them with the rest of `projects/{projectId}/`. |
| X-09 | this spec (requirements 7.7) | 7.7 says the worker never deletes a Report_Artifact, but the stranded-artifact ruling has the worker delete the `report.json` it wrote when its persist transaction is cancelled by the project not-deleting check (EA-22). That object is unreferenced and its project is being deleted, but it still meets the glossary Report_Artifact definition. | Amend 7.7 to except this self-cleanup, or define Report_Artifact as an object referenced by a `SUCCEEDED` request. Until then the design follows the ruling. |
| X-08 | `ai-planning-agent` | The shared Banned_Wording_List fixture and `GOAL_METRIC` are requested by both agents. | One contracts request that both specs reference. |

## Risks

- **R-01 (requirements):** The Numeric_Token rule rejects useful text, such as street numbers or rounded values. EA-10 removes the sign case. Rejection reasons are logged and reviewed with Eval_Dataset and live evidence.
- **R-02 (requirements):** Model latency can exceed 120 s. Two attempts and evidence loading fit within 290 s only if each attempt stays under about 125 s. This is measured in the live test before tuning.
- **R-03, R-05 (requirements):** Phrase lists miss rephrasings and Spanish inflections. Mitigations are the Eval_Dataset reviews and the computed numbers shown beside the narrative.
- **R-06 (new):** The model must reproduce exact fixed sentences, metric identifiers and full-precision numbers. That may raise the rejection rate and the share of `FAILED` requests. Mitigations are rendering the exact strings in the prompt and measuring the acceptance rate per case in the live test. Relaxing a guard rule needs a requirements change, not a code change.
- **R-07 (new):** The worker trusts the runtime-built Tool_Ledger for the Tool_Value_Set. A runtime bug that over-records values would weaken 3.7. The ledger code has its own tests, and the worker's own evidence bundle is the cross-check for manifests (8.10).
- **R-08 (new):** The token passes through the async event and the DLQ, which is the risk PA-1 accepted. Its short lifetime limits exposure.
- **R-09 (new, EA-22):** IAM cannot limit the worker's `DeleteObject` to the one key it wrote, so a worker bug could delete a referenced `report.json`. Bucket versioning keeps the noncurrent version for the lifecycle window, the delete call site is one function guarded by the project-check cancellation reason, and Property 30 checks that no other key is deleted.
