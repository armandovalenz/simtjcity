# Design Document — ai-planning-agent

## Overview

`ai-planning-agent` delivers the planning product agent under `services/agents/planning/**` (owner `planning-agent`). A user who holds `proposal.request` asks for candidate patch sets toward one of five goals on one scenario version. The request runs asynchronously. The response is an immutable `PlanningProposal` that changes nothing. A candidate becomes a scenario version only through the Approval_Endpoint of `geospatial-persistence`, which checks `proposal.approve` and runs `validatePatchSet`.

The design has four deployable parts and one pure core:

| Part | Runtime | Component ID (infra inventory) | Role |
|---|---|---|---|
| Planning_API | Lambda `python3.12`, `arm64`, behind the HTTP API JWT authorizer | `planning-api` | Admission (`POST`) and status/preview (`GET`) |
| Planning_Worker | Lambda `python3.12`, `arm64`, invoked asynchronously | `planning-worker` | Status transitions, `InvokeAgentRuntime`, Output_Guard, persistence |
| Planning_Agent | Strands agent in an ARM64 container on the AgentCore runtime `simtj_<env>_planning` | `agentRuntime: planning` | Model loop with Claude Sonnet and the four Planning_Tools |
| Eval suite | pytest | — | Recorded_Model CI suite and the environment-dependent live test |
| Pure core | Python modules with no I/O | — | Request validation, access decision, idempotency and rate decisions, tool shaping and caps, Output_Guard, retry policy, status view, log field filter |

Every rule that can be stated as "for all inputs" lives in the pure core and is tested with Hypothesis. AWS, Bedrock and HTTP calls sit behind small ports with in-memory fakes, so handler logic is also property-tested against fakes (`testing.md`).

**Post-design amendment (2026-10-31, commit d40750b).** The requirements gained `scenarioId` in 1.1, 1.4, 1.5 and 1.10 (A-18, resolves PA-2), the exact Synthetic_Demand_Assumption form and its numeric exemption in 3.5 and 3.7 (A-19, resolves PA-9), the `NOTE_ECHO` guard in 10.7 (A-20, resolves PA-18), the approval merge in 4.5 and Requirement 16 (A-21, gap G1), and the Recorded_Model ID normalization in 13.8 and 13.9 (A-22, gap G7). The cross-spec rulings of the same date also apply: the Proposal_Pointer key of PA-4 is accepted, every project-owned item carries `ProjectItemsPK`, writes that publish into a project carry a `ConditionCheck` on the Project item's `deleting` flag, a project with `deleting = true` is treated as not found, the Planning_Tools return canonical edge IDs only (2d-editor ED-1, G-12), and the worker settings of PA-15 and the SSM parameter of PA-13 are accepted by `infrastructure-security`. This design covers them in place: PA-19 to PA-22, the "Approval merge" and "Project deletion guard" subsections, and Property 30.

### Research findings that shape the design

| Finding | Source | Consequence |
|---|---|---|
| AgentCore runtimes take either IAM SigV4 or a custom JWT authorizer for inbound calls. The `Authorization` header can be propagated only when a JWT authorizer is configured. Other custom headers can be allowlisted per runtime (up to 20, each value at most 4 KB), and `X-Amzn-Bedrock-AgentCore-Runtime-Custom-*` names stay supported. | [AgentCore inbound/outbound auth](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/runtime-oauth.html), [AgentCore custom headers](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/runtime-header-allowlist.html) | Resolves G-08 (PA-1): IAM inbound stays (infra 13.7). The caller's access token travels in one allowlisted custom header, not as the inbound bearer and not in the payload. |
| Calls that carry `X-Amzn-Bedrock-AgentCore-Runtime-User-Id` also need `InvokeAgentRuntimeForUser`. | [InvokeAgentRuntime API](https://docs.aws.amazon.com/bedrock-agentcore/latest/APIReference/API_InvokeAgentRuntime.html) | The worker does not send that header. It needs only `InvokeAgentRuntime` (12.2). |
| The agent code reads propagated headers from the runtime request context of the `bedrock-agentcore` SDK. | [bedrock-agentcore-sdk-python `runtime/context.py`](https://github.com/aws/bedrock-agentcore-sdk-python/blob/main/src/bedrock_agentcore/runtime/context.py) | The entrypoint reads the token from the context, never from the payload. The attribute name is checked against the pinned SDK version at implementation. |
| Strands hooks expose `BeforeToolCallEvent`, whose `cancel_tool` stops a tool body from running, and model-call events that report usage. | [Strands: control your agent with hooks](https://strandsagents.com/docs/learning/control-your-agent-with-hooks/), [Strands interrupts](https://strandsagents.com/docs/user-guide/sdk/interrupts/) | Requirement 8 is enforced by one Budget_Hook, not by prompting. |
| Strands emits OpenTelemetry spans whose attributes can carry prompt and completion content when tracing is exported. | Strands observability docs (checked at implementation) | Tracing export stays off in MVP (PA-14), because 7.2 forbids prompt and model text in telemetry. |
| Lambda asynchronous invocation retries a failed event twice by default. | AWS Lambda async invocation docs | The worker sets `MaximumRetryAttempts: 0` and is idempotent through a conditional `QUEUED → RUNNING` write (PA-15). |

Versions of `strands-agents`, `bedrock-agentcore`, `boto3`, `httpx`, `pydantic` and `hypothesis` are pinned at implementation in `uv.lock`.

### Decisions

| ID | Decision | Choice | Rejected alternative |
|---|---|---|---|
| PA-1 | Delegating the caller's identity to the tools (infra G-08, requirements A-08, R-03) | The runtime keeps IAM SigV4 inbound auth. The Planning_Worker sends the caller's Cognito access token in the allowlisted header `X-Amzn-Bedrock-AgentCore-Runtime-Custom-Simtj-Access-Token`. The Planning_Tools send it as `Authorization: Bearer` to the SimTJ read APIs, so every read passes the same JWT authorizer, `authorize()` and Project_Membership read as a direct user call (2.2, 15.6). The token never enters the payload (1.10 stays exact), the model context or a log line. | A JWT inbound authorizer contradicts infra 13.7 and lets a browser-held token invoke the runtime. A scoped service path gives the runtime a service credential, which 2.2 forbids. A signed delegation needs a new credential type, a signing secret and a second authorizer in every `services/api` read route. |
| PA-2 | Scenario version identity | The request body carries a required `scenarioId`, and the payload of 1.10 gains `scenarioId`. Version IDs are `v000001` per scenario (D-05), so `sourceScenarioVersionId` alone does not name a version, the baseline runs are listed per scenario (`GET /scenarios/{scenarioId}/runs`) and the GP-16 pointer needs `scenarioId`. **Resolved (2026-10-31, A-18):** 1.1, 1.4, 1.5 and 1.10 now carry `scenarioId`; a scenario outside `areaId` is reported at `/scenarioId`. | Searching every scenario of the area for a matching version ID is ambiguous, and Requirement 17.2 of geo forbids scans. |
| PA-3 | DynamoDB keys owned by this spec | Planning_Request `PK = PLANREQ#<requestId>`, `SK = META`. Rate counter `PK = AIRATE#<sub>`, `SK = DAY#<yyyy-mm-dd>`. Distinct partition-key prefixes let IAM restrict each role with `dynamodb:LeadingKeys`, which is the only way to meet 12.2 ("`UpdateItem` only on Planning_Request items"). | `PROJECT#<projectId>` / `PLANREQ#<id>` cannot be separated from other project items in IAM, because `LeadingKeys` covers the partition key only. |
| PA-4 | Proposal pointer (geo GP-16) | Written by the worker in the same `TransactWriteItems` that sets `SUCCEEDED`, so a pointer exists exactly when a request succeeded. Proposed key `PK = PROPOSAL#<proposalId>`, `SK = META`, attributes `projectId`, `scenarioId`, `requestId`, `resultS3Key`, `resultChecksum`, plus `ProjectItemsPK` (PA-20). **Resolved (2026-10-31, G1 ruling):** the Approval_Endpoint of `geospatial-persistence` reads the pointer at this key, and the planning worker writes it in the transaction that marks the request `SUCCEEDED`. The fallback is withdrawn. | A pointer written at admission would point at requests that later fail or strand an artifact. |
| PA-5 | Read path of the Planning_Tools | Existing routes only: `GET /projects/{p}/areas/{a}`, `GET …/revisions/{net}/artifacts/{role}` for `roads` and `networkIdIndex`, `GET /scenarios/{scenarioId}/runs`, `GET /runs/{runId}/results`. Artifacts are fetched through the returned presigned URLs. The three new read endpoints asked for in A-08 are not needed. | New `network-summary`, `signal-programs` and `transit-routes` endpoints would add `geo-agent` work for data that `roads.geojson` (geo X-06 and 2d-editor ED-4) already carries. |
| PA-6 | Where the Output_Guard runs | In the Planning_Worker. The runtime returns the raw model text plus a Tool_Ledger built by tool code (never by the model). | Guarding inside the runtime would give the component that holds model output the authority to bless it. |
| PA-7 | Network_Id_Index for the reference check | The worker reads `network-id-index.json` with `s3:GetObject`. The planning runtime role loses the S3 grants in infra's permission table, so 12.1 holds. **Resolved (2026-10-31):** the runtime role holds no S3 or DynamoDB permission. | Reading it through the user's token from the worker works, but couples the guard's correctness to the user's session. |
| PA-8 | Granularity of schema rejection | Issues located under `/candidates/{c}/…` remove candidate `c` with reason `SCHEMA`. Any other issue rejects the attempt. 4.4 ("no candidate remains after schema … checks") implies per-candidate schema rejection. | Rejecting the whole proposal for one bad candidate discards valid candidates and doubles the retry rate. |
| PA-9 | Synthetic_Demand_Assumption text and the numeric-token rule | The required entry is the exact string `"<locale text> (<demandRevisionId>)"`, for example `Demand is synthetic, not observed. (demand-01JD…)`. The digits of `demandRevisionId` inside that exact entry are exempt from 3.7, because the server defines the text and the ID is not a quantity. **Resolved (2026-10-31, A-19):** now 3.5 and 3.7. | Without the exemption, 3.5 and 3.7 contradict each other for any `demandRevisionId` that contains a digit. |
| PA-10 | Failure message | One localized message for every `FAILED` request: the 6.4 and 14.7 texts. The code (`SERVICE_UNAVAILABLE` or `INTERNAL_ERROR`) and `retryable` carry the difference. | Per-cause messages add translation surface without changing what the user can do. |
| PA-11 | Stuck requests | `effective_view` reports `FAILED` / `SERVICE_UNAVAILABLE` for `RUNNING` older than `PLANNING_REQUEST_TIMEOUT_SECONDS` (6.6) and also for `QUEUED` older than that (a lost worker invocation). The `GET` handler persists the derived state with a conditional update, so a late worker cannot then succeed. | Reporting only, without the write, would let a later worker flip a request the user already saw fail. |
| PA-12 | Final code for tool or token limits | `INTERNAL_ERROR`, as for rejected output, because a retry of the same request is not known to be safe. If `contracts-agent` adds `AI_OUTPUT_INVALID` (A-09), both map to it. | `SERVICE_UNAVAILABLE` is retryable and would invite blind client retries of a request that loops. |
| PA-13 | API base URL inside the runtime | SSM parameter `/simtj/<env>/planning/apiBaseUrl`, written by the Api_Stack and read once per runtime container (`ssm:GetParameter` on that one parameter). This breaks the Agents → Api stack cycle (the worker needs the runtime ARN, the runtime needs the API URL). **Resolved (2026-10-31):** adopted by `infrastructure-security`. | A runtime environment variable needs the Api_Stack output at Agents_Stack synth time, which is a cycle. |
| PA-14 | Agent tracing | No OpenTelemetry export from the runtime in MVP. Strands loggers run at `WARNING`. | Default tracing can record prompt and completion text (7.2). |
| PA-15 | Worker Lambda settings | Timeout 290 s, async `MaximumRetryAttempts: 0`, SQS DLQ kept (infra 10.6). **Resolved (2026-10-31):** accepted by `infrastructure-security` as an exception to its 29 s Api_Stack cap. | 29 s cannot hold one 120 s attempt. |
| PA-16 | Admission atomicity | One `TransactWriteItems`: counter `UpdateItem` (condition below the limit), Planning_Request `PutItem` (`attribute_not_exists`), Idempotency_Record `PutItem` in state `COMPLETED` with the 202 body. A cancelled transaction is inspected per item. | Separate writes leave a counted request with no item, or an item with no idempotency record. |
| PA-17 | Output format | The model returns one JSON object as its final message. The runtime extracts it without repair. Strands `structured_output` is not used, because its validation retry would repair output, which `ai-agents.md` ("an error, not something to repair silently") and 6.3 forbid. | Tool-forced structured output hides the raw text from the guard. |
| PA-18 | Keeping the note out of the artifact (10.5) | The note reaches the worker only in the async event and is passed to the guard in memory. A candidate whose text copies a 24-character window of the note is removed with reason `NOTE_ECHO`. **Resolved (2026-10-31, A-20):** now 10.7. | Not checking lets a model that repeats the note store it in an immutable artifact. |
| PA-19 | Approval merge (G1, Requirement 16) | The proposal stays a list of candidate operations as the model wrote them (16.5). The Approval_Endpoint of `geospatial-persistence` computes `mergeCandidateOperations(sourceOperations, candidate.operations)` from `packages/contracts` and validates and stores the result (4.5, 16.1 to 16.4). The system prompt tells the model that a candidate is added on top of the source version's saved operations and replaces a saved operation on the same edge, signal phase or transit route. | Merging in the worker would store a derived patch set in the immutable artifact and fork the merge rule between this spec and the review UI preview. |
| PA-20 | Project-owned items and project deletion (geo X-16 to X-19) | The Planning_Request and Proposal_Pointer builders set `ProjectItemsPK = projectItemsPartitionValue(projectId)`. The admission transaction and the worker's success transaction each add a `ConditionCheck` on `PROJECT#<projectId>` / `META` with `attribute_not_exists(deleting) OR deleting <> :true`. A Project item with `deleting = true` counts as missing in `decide_access`, so every planning route returns the shared 404. Status-only `UpdateItem` writes (`RUNNING`, `FAILED`) carry no check, because they publish nothing new and the Project_Deletion_Worker removes the item through `ProjectItemsIndex`. **Resolved (2026-10-31, stranded-artifact ruling):** when the success transaction is cancelled by the Project not-deleting `ConditionCheck`, the worker deletes the `result.json` object it wrote itself (that key only, same pattern as scenario-comparison SC-12), logs outcome `PROJECT_DELETING`, and leaves the request status alone. This needs `s3:DeleteObject` on the worker's own `projects/*/ai/*/result.json` key pattern only. | Checking only at admission lets a worker that finishes during deletion publish a pointer into a project that is being removed. |
| PA-21 | Recorded_Model hash (G7, 13.8, 13.9) | Recordings are keyed by the SHA-256 of the canonical request after `normalize_volatile_ids`, which escapes literal `\` and `<` in the request text and then replaces each Volatile_Id with `<kind:n>`, numbered by first occurrence per kind. Volatile_Ids are found by the contract ID patterns for run, comparison, report, request and proposal IDs and the UUID form of `correlationId`. The untrusted-block nonce is replaced by `<nonce:n>` in the same pass. | Matching turns by position only accepts any request; hashing raw text breaks every recording when a test generates new IDs. |
| PA-22 | Canonical edge IDs in tools (2d-editor ED-1, G-12) | Every edge ID a Planning_Tool returns is the canonical edge of its ED-1 twin pair (the ID without the leading `-`). `network_summary` lists canonical edges only; `transit_routes` maps a stop's `edgeId` to its canonical edge. The rule is `canonical_edge_id(edge_id, index)`, tested against the 2d-editor twin-pair fixture. | Returning both twins invites `REVERSE_DIRECTION` on a non-canonical edge, which `validatePatchSet` rejects with `INVALID_OPERATION_TARGET` at approval. |

## Architecture

```mermaid
flowchart LR
  web["apps/web editor<br/>(2d-editor proposal panel)"] -->|"POST / GET planning-requests<br/>Bearer access token"| apigw["HTTP API<br/>JWT authorizer, 1 rps route throttle"]
  apigw --> api["planning-api<br/>(Planning_API)"]
  api -->|"GetItem / TransactWriteItems"| ddb[("Projects_Table<br/>PLANREQ#, AIRATE#, IDEMP#")]
  api -->|"ssm:GetParameter"| ssm[("Limits_Parameters<br/>maxAiRequestsPerUserPerDay")]
  api -->|"GetObject ai/*/result.json"| s3[("Artifact_Bucket")]
  api -.->|"lambda:InvokeFunction (Event)<br/>{requestId, projectId, token}"| worker["planning-worker<br/>(Planning_Worker + Output_Guard)"]
  worker -->|"UpdateItem PLANREQ#<br/>PutItem PROPOSAL#"| ddb
  worker -->|"GetObject network-id-index.json<br/>PutObject ai/*/result.json"| s3
  worker -->|"InvokeAgentRuntime (SigV4)<br/>payload + token header"| rt["AgentCore runtime<br/>simtj_env_planning"]
  rt -->|"InvokeModel / Converse"| bedrock["Bedrock<br/>Claude Sonnet (bedrockModelArns)"]
  rt -->|"GET read APIs<br/>Bearer = caller token"| apigw
  apigw --> geo["services/api<br/>area, artifact-access"]
  apigw --> sim["services/simulation<br/>run-read"]
  rt -->|"HTTPS GET presigned URL"| s3
  web -->|"POST …/approve"| apigw
  apigw --> appr["services/api approval<br/>(geo REQ-23: mergeCandidateOperations,<br/>validatePatchSet)"]
```

The runtime holds no AWS data permission. It reads project data only through the SimTJ APIs, as the caller (PA-1, PA-5). Only the worker can invoke it (infra `AGENTCORE_INVOKERS` lint). Nothing in this spec can create a scenario version; the only path is the Approval_Endpoint (5.3).

### Request lifecycle

```mermaid
sequenceDiagram
  participant U as Browser
  participant A as planning-api
  participant D as DynamoDB
  participant W as planning-worker
  participant R as Planning_Agent runtime
  participant S as S3
  U->>A: POST /projects/{p}/ai/planning-requests (Idempotency-Key)
  A->>A: resolve role from token, authorize(proposal.request)
  A->>A: validate body (contract), look up area / scenario / version
  A->>D: Get IDEMP#sub/KEY#k → PROCEED | REPLAY | CONFLICT
  A->>A: read maxAiRequestsPerUserPerDay (SSM)
  A->>D: TransactWrite [AIRATE +1 (< max), PLANREQ QUEUED, IDEMP COMPLETED, ConditionCheck PROJECT not deleting]
  A-)W: Invoke(Event) {requestId, projectId, accessToken, note?}
  A-->>U: 202 {requestId, status: QUEUED, correlationId}
  W->>D: Update PLANREQ QUEUED→RUNNING (startedAt, attempt 1)
  W->>S: Get network-id-index.json
  loop attempt 1..2
    W->>R: InvokeAgentRuntime(payload, token header, session per attempt)
    R->>R: Strands loop ≤ 8 tool calls, ≤ 60,000 tokens, ≤ 115 s
    R-->>W: {outcome, rawOutput, toolLedger, usage, versions}
    W->>W: Output_Guard → kept candidates or rejection
  end
  alt at least one candidate kept
    W->>S: PutObject result.json (If-None-Match: *)
    W->>D: TransactWrite [PLANREQ RUNNING→SUCCEEDED + checksum, PROPOSAL# pointer, ConditionCheck PROJECT not deleting]
  else
    W->>D: Update PLANREQ RUNNING→FAILED (Error_Envelope in locale)
  end
  W->>W: one final structured log line
  U->>A: GET …/planning-requests/{requestId} (poll)
  A->>D: Get PLANREQ#id
  A->>S: Get result.json, verify SHA-256 (SUCCEEDED only)
  A-->>U: 200 PlanningRequestView
```

Status is delivered by polling (A-12). The 2d-editor panel polls every 2 s up to `PLANNING_REQUEST_TIMEOUT_SECONDS`.

### Planning_Request state machine

```mermaid
stateDiagram-v2
  [*] --> QUEUED: admission transaction
  QUEUED --> RUNNING: worker, condition status = QUEUED
  QUEUED --> FAILED: invoke failure, or GET after 300 s (PA-11)
  RUNNING --> SUCCEEDED: worker transaction, condition status = RUNNING
  RUNNING --> FAILED: worker after the final attempt, or GET after 300 s
  SUCCEEDED --> [*]
  FAILED --> [*]
```

Every write is an `UpdateItem` whose condition names the source state. Terminal states never change. A worker that loses the `RUNNING → SUCCEEDED` race leaves its object in place and logs `STRANDED_ARTIFACT` (10.3). A worker whose `RUNNING → SUCCEEDED` transaction is cancelled by the Project not-deleting check deletes its own `result.json`, logs outcome `PROJECT_DELETING`, and leaves the status unchanged (PA-20).

### Package layout

```
services/agents/planning/
├── pyproject.toml                 simtj-planning-agent; ruff extends root; banned-api simtj_evaluation_agent
├── Dockerfile                     ARM64 runtime image (python:3.12-slim, uv sync --frozen --no-dev)
├── build.py                       writes dist/planning-api, dist/planning-worker zips (infra inventory)
├── conftest.py                    no_network fixture, recorded-model summary hook
├── evals/
│   ├── cases/<caseId>.json        Eval_Dataset cases (request + expectations)
│   ├── recordings/<caseId>.json   Recorded_Model turns (modelId, recordedAt, promptVersion, toolSetVersion)
│   ├── fixtures/                  synthetic Verified_Run metrics for the Zona Río baseline (labeled FIXTURE)
│   └── record.py                  manual re-recording tool, needs live Bedrock
└── src/simtj_planning_agent/
    ├── limits.py                  planning limit constants (A-10)
    ├── access.py                  decide_access (Authorizer wrapper)
    ├── logging.py                 closed-field JSON logger
    ├── api/                       handler.py, admission.py, view.py, idempotency.py, rate_limit.py, store.py
    ├── worker/                    handler.py, invoke.py, policy.py, persist.py
    ├── agent/                     app.py (AgentCore entrypoint), prompts/system.v1.md, budget.py, untrusted.py, recorded_model.py
    ├── tools/                     toolset.py, shaping.py, caps.py, simtj_client.py, ledger.py
    ├── guard/                     guard.py, numeric.py, wording.py, references.py, assumptions.py
    └── evals/                     test_recorded_eval.py, test_live_eval.py
```

The requirements glossary names `services/agents/planning/{api,worker,agent,guard,evals}/`. They map to the subpackages above, inside the `src/` layout and `testpaths` fixed by `repo-scaffold`. Eval data stays at `services/agents/planning/evals/`. Tests sit beside their modules as `test_*.py`.

## Components and Interfaces

All Python follows `ai-agents.md`: wire names stay camelCase through the `simtj_contracts` models (`parse_contract`, `to_wire`, `load_json`, `canonical_json`), and no shared shape is redeclared here.

### Shared limits (`limits.py`)

```python
TOOL_MAX_RESPONSE_BYTES = 32_768          # 2.9
MAX_TOOL_CALLS = 8                        # 8.1
MAX_TOTAL_TOKENS = 60_000                 # 8.2
AGENT_ATTEMPT_TIMEOUT_SECONDS = 120       # 6.2 (worker side)
RUNTIME_ATTEMPT_DEADLINE_SECONDS = 115    # runtime stops itself first
PLANNING_REQUEST_TIMEOUT_SECONDS = 300    # 6.6
MAX_ATTEMPTS = 2                          # 6.2, 6.3, 6.4
MAX_NETWORK_EDGES, MAX_NETWORK_JUNCTIONS = 500, 300   # 2.4
MAX_SIGNAL_JUNCTIONS = 100                # 2.5
MAX_TRANSIT_ROUTES = 50                   # 2.6
MAX_UNRESOLVED_IDS_RECORDED = 10          # per rejected candidate, keeps 10.6
PLANNING_REQUEST_ITEM_MAX_BYTES = 16_384  # 10.6
```

These are hypotheses (A-10), replaced by measured values from the live test. `MAX_PLANNING_NOTE_LENGTH`, `SUPPORTED_LOCALES`, `D02_METRICS` and `GOAL_METRIC` come from `simtj_contracts` (requested, see Data Models).

### Access decision (`access.py`)

```python
class AccessOutcome(NamedTuple):
    allowed: bool
    status: int | None          # 403 or 404 when denied
    code: str | None            # 'FORBIDDEN' | 'NOT_FOUND'

def caller_role(claims: Mapping[str, Any]) -> Role | None: ...
    # resolve_role(claims.get('cognito:groups')); never reads headers, query or body (1.12, 15.5)

def decide_access(role: Role | None, permission: Permission, is_project_member: bool,
                  project_exists: bool) -> AccessOutcome: ...
```

`decide_access` calls `simtj_contracts.authz.authorize(role=…, permission=…, is_project_member=…, is_run_creator=False)` and maps the reason with `AUTHZ_REASON_ERROR_CODE`. It adds one rule on top: an allowed Admin on a project whose `META` item does not exist gets `NOT_FOUND`. `project_exists` is false both when the `META` item is absent and when it has `deleting = true` (PA-20), so a project under deletion returns the shared 404 on every planning route, like geo `loadProjectAccess`. `is_project_member` is read from `PROJECT#<p>/MEMBER#<sub>` for every non-Admin request (1.12). `createdBy` on a project or Planning_Request is never an input (1.13, 5.9). A null role (no `cognito:groups`, or no value equal to a Role) gives 403 `FORBIDDEN` (15.4), because `authorize` checks the role first.

The 404 envelope is built by one function, `not_found_envelope(correlation_id)`, used for a missing project, a hidden project, a missing area, scenario, version or request, and a request of another project, so the bodies are identical apart from `correlationId` (1.4, 5.7, 15.3).

### Planning_API (`api/`)

```python
def handle(event: APIGatewayProxyEventV2, deps: ApiDeps) -> APIGatewayProxyResultV2: ...
    # routes 'POST /projects/{projectId}/ai/planning-requests'
    #        'GET /projects/{projectId}/ai/planning-requests/{requestId}'

@dataclass(frozen=True)
class ApiDeps:
    store: PlanningStore         # DynamoDB port
    artifacts: ArtifactReader    # S3 GetObject port
    limits: LimitsReader         # SSM port, raises LimitsUnavailable
    worker: WorkerInvoker        # lambda Invoke(Event) port
    clock: Clock
    ids: IdSource                # requestId (contract pattern), correlationId (UUID)
```

**`POST` admission order** (each step stops on failure and writes nothing before step 7):

1. `correlationId` = valid `x-correlation-id` header or a new UUID.
2. Role from `cognito:groups` of the authorizer claims. `decide_access(role, 'proposal.request', member, project_exists)`. 404 or 403 here writes nothing, counts nothing and invokes nothing (1.4, 1.11, 15.2).
3. `Idempotency-Key` header present and valid (16 to 128 characters, data-contracts 19.5), else 400 `VALIDATION_ERROR` at the header path used by geo's Http_Pipeline.
4. `validate_create_request(raw_body) -> CreatePlanningRequest | ContractIssues` through `parse_contract('CreatePlanningRequest')`: goal enum (1.2), `note` length (1.3), `locale` enum and presence (14.1), strict object. Body size is checked against `MAX_REQUEST_BODY_BYTES` before parsing.
5. `resolve_source(store, projectId, body)`: `GetItem` area, scenario `scenarioId` and version `SCENARIO#<scenarioId>` / `VERSION#<sourceScenarioVersionId>`. A missing area, a missing scenario or a version absent from that scenario gives the shared 404 (1.4). A scenario whose `areaId` differs from the body's gives 400 at `/scenarioId` (1.5, A-18). The result carries `baseNetworkRevisionId = version.networkRevisionId` and `demandRevisionId = version.demandRevisionId`.
6. `decide_idempotency(existing, request_hash, now)`: the same decision function and record shape as geo's gate (`IDEMP#<sub>` / `KEY#<key>`, 24 h TTL), reimplemented in Python. `REPLAY` returns the stored 202 body with no new write and no counter change (1.7, 9.3). `CONFLICT` gives 409 `IDEMPOTENCY_CONFLICT` (1.8).
7. `limits.max_ai_requests_per_user_per_day()`. A failure gives 503 `SERVICE_UNAVAILABLE` and no write (9.4).
8. `admit(...)`: one `TransactWriteItems` (PA-16):
   - `Update AIRATE#<sub>/DAY#<utc date>` `ADD requestCount :1`, condition `attribute_not_exists(requestCount) OR requestCount < :max`, TTL 2 days (9.1, 9.5).
   - `Put PLANREQ#<requestId>/META` status `QUEUED` with `ProjectItemsPK = projectItemsPartitionValue(projectId)`, condition `attribute_not_exists(PK)` (1.6, PA-20).
   - `Put IDEMP#<sub>/KEY#<key>` `COMPLETED` with the 202 body, condition absent or expired.
   - `ConditionCheck PROJECT#<projectId>/META`, condition `attribute_exists(PK) AND (attribute_not_exists(deleting) OR deleting <> :true)` (PA-20).
   A cancellation on the counter gives 429 `RATE_LIMITED` (9.2). A cancellation on the idempotency item re-reads it and returns `REPLAY` or `CONFLICT`. A cancellation on the project check gives the shared 404, because deletion started after step 2.
9. `worker.invoke_async({ requestId, projectId, accessToken, note? })`. The note travels only in this event, because it is not stored on the Planning_Request (A-07). On failure the handler runs `QUEUED → FAILED` with `SERVICE_UNAVAILABLE` and still returns the 202 body, which the idempotency record already holds. The client sees `FAILED` on its first poll.
10. Return 202 `{ requestId, status: 'QUEUED', correlationId }`.

**`GET`**: steps 1 and 2 as above, then `GetItem PLANREQ#<requestId>`. A missing item or `item.projectId ≠ projectId` gives the shared 404 (5.7). Then `effective_view(item, now)` (PA-11). For `SUCCEEDED`, the handler reads `resultS3Key`, compares SHA-256 with `resultChecksum` (10.4), runs `parse_contract('PlanningProposal')` and returns the view with `proposal`. A checksum or parse failure gives 500 `INTERNAL_ERROR` with no content. Any requester holding `proposal.request` in a Visible_Project reads any request of that project (5.9, A-15).

```python
def effective_view(item: PlanningRequestItem, now: datetime) -> ViewDecision: ...
    # ViewDecision(status, failure: ErrorEnvelope | None, read_artifact: bool, persist_failed: bool)
```

`read_artifact` is true only for `SUCCEEDED`. No other status yields a candidate, rationale or model text (5.5). The handler never reads S3 for a non-`SUCCEEDED` request, so a stranded object is never returned (10.3).

The API holds no route or code path that writes `SCENARIO#…` items or `interventions.json` (5.2). Its IAM grants make that impossible (Data Models, IAM requests).

### Planning_Worker (`worker/`)

```python
def handle(event: WorkerEvent, deps: WorkerDeps) -> None: ...

@dataclass(frozen=True)
class WorkerDeps:
    store: PlanningStore; artifacts: ArtifactStore; runtime: RuntimeInvoker
    index_loader: NetworkIdIndexLoader; wording: CausalWordingList; clock: Clock; log: EventLogger

def build_agent_payload(item: PlanningRequestItem, note: str | None) -> AgentInvocationPayload: ...  # 1.10, 14.2
def next_step(history: Sequence[AttemptOutcome]) -> Retry | Persist | Fail: ...        # 6.2–6.4, 8.3
def failure_envelope(category: FailureCategory, locale: Locale, correlation_id: str) -> ErrorEnvelope: ...  # 6.4, 14.7
```

Flow:

1. `UpdateItem PLANREQ#id` `QUEUED → RUNNING`, `SET startedAt, attempt = 1`. A failed condition means a duplicate or late event; the worker logs `DUPLICATE_EVENT` and exits (6.1).
2. Load `network-id-index.json` with the Key_Builder key for `baseNetworkRevisionId` and parse it as `NetworkIdIndex`. A failure is category `INDEX_UNAVAILABLE` (code `SERVICE_UNAVAILABLE`).
3. For each attempt, `runtime.invoke(payload, access_token, session_id, timeout=min(AGENT_ATTEMPT_TIMEOUT_SECONDS, deadline − now − 20 s))`. `session_id = f"{requestId}::attempt-{n}"`, at least 33 characters, so attempt 2 shares no conversation with attempt 1 and receives the same inputs (6.3). The token is added in a botocore `before-sign` handler for `InvokeAgentRuntime` and is never part of the payload.
4. Classify: `ATTEMPT_TIMEOUT` (client read timeout or runtime deadline), `THROTTLED` (`ThrottlingException`, Bedrock throttling reported by the runtime), `MODEL_ERROR` (5xx, service errors), `TOOL_LIMIT`, `TOKEN_LIMIT`, or `OUTPUT`. For `OUTPUT`, run `guard_output(...)`. No kept candidate is `OUTPUT_REJECTED` (4.4).
5. `next_step` allows at most `MAX_ATTEMPTS` attempts in total. Attempt 2 updates `attempt = 2`.
6. Persist (below) or fail with `failure_envelope(category, locale)`: `SERVICE_UNAVAILABLE` for `ATTEMPT_TIMEOUT`, `THROTTLED`, `MODEL_ERROR`, `INDEX_UNAVAILABLE`, `PERSIST_FAILED`; `INTERNAL_ERROR` for `OUTPUT_REJECTED`, `TOOL_LIMIT`, `TOKEN_LIMIT` (6.4, PA-12). The message is the Planning_Locale text (PA-10, 14.7).
7. Emit the final log line (7.1).

**Persistence (`persist.py`, Requirement 10):**

1. `proposal_bytes = canonical_json(to_wire(proposal))`. `resultChecksum = 'sha256:' + sha256(proposal_bytes)`.
2. `PutObject aiResultKey(projectId, requestId)` with `IfNoneMatch='*'` (10.1). A 412 or other failure is `PERSIST_FAILED`.
3. `TransactWriteItems`: `Update PLANREQ#id` `SET status = SUCCEEDED, resultS3Key, resultChecksum, finishedAt, rejections, usage, modelId, promptVersion, toolSetVersion`, condition `status = RUNNING` (10.2); `Put PROPOSAL#<proposalId>/META` with `projectId`, `scenarioId`, `requestId`, `resultS3Key`, `resultChecksum` and `ProjectItemsPK`, condition `attribute_not_exists(PK)` (PA-4, PA-20); `ConditionCheck PROJECT#<projectId>/META` that the project exists and has no `deleting = true` (PA-20).
4. The cancellation reasons are read per item. If the transaction is cancelled because the request is no longer `RUNNING`, the object stays, the log line carries `failureCategory: STRANDED_ARTIFACT`, and nothing else is written (10.3). If the transaction is cancelled by the Project not-deleting check, the worker deletes the `result.json` it wrote, logs outcome `PROJECT_DELETING`, and leaves the status unchanged (PA-20). The orphan sweeper of `geospatial-persistence` does not cover `ai/` keys; see Cross-spec gaps.

The worker performs no merge with the source version's operations (16.5). The stored candidate operations are the guard's output, byte-identical to the model's after key normalization (4.3).

The worker exposes no operation that creates a scenario version and has no grant on `SCENARIO#*` or `scenarioVersion` keys (5.3).

### Planning_Agent runtime (`agent/`)

```python
app = BedrockAgentCoreApp()

@app.entrypoint
def invoke(payload: dict, context: RequestContext) -> dict: ...
    # 1. parse AgentInvocationPayload (strict); 2. token from context.request_headers[TOKEN_HEADER]
    # 3. build Toolset bound to payload scope + token; 4. build Agent; 5. run with deadline
    # 6. return AgentInvocationResponse

def build_agent(model: Model, toolset: PlanningToolset, budget: BudgetHook) -> Agent: ...
```

- **Model.** `BedrockModel(model_id=os.environ["BEDROCK_MODEL_ID"], temperature=0, max_tokens=4096)`. `BEDROCK_MODEL_ID` is the inference profile ID that the Agents_Stack derives from `bedrockModelArns` (infra 13.3). No model ID literal exists under `services/agents/planning/**`; a test greps for `anthropic.` and `claude` in source files and fails on a match (8.4). In CI, `model` is the Recorded_Model.
- **Tool registry.** `build_agent` passes `toolset.tools()`, a tuple of exactly four `AgentTool` instances created at container start from code (2.1, 11.2). The agent is built with no MCP client, no `load_tools_from_directory` and no tool-loading tool. A test asserts `agent.tool_names == ('get_network_summary', 'get_signal_programs', 'get_transit_routes', 'get_baseline_run_metrics')`.
- **Prompt.** `prompts/system.v1.md`. `promptVersion = "planning-system@1+" + sha256(file)[:12]`. It states the goal-to-metric map, the canonical-edge rule (2d-editor ED-1, PA-22), the merge rule of PA-19 (a candidate is applied on top of the source version's saved operations and replaces a saved operation on the same edge, signal phase or transit route), the operation types and bounds, the locale instruction (14.3), the required Synthetic_Demand_Assumption, the forbidden causal phrasing, the "no numbers that a tool did not return" rule, the JSON-only output shape and the untrusted-data rule (11.1).
- **User message.** Built by `build_user_message(payload, nonce)`: goal, locale, the bound IDs, and the note inside an untrusted block. The note is never echoed back in the response.
- **Budget_Hook (`budget.py`).** One `HookProvider`:
  - `BeforeToolCallEvent`: when `calls == MAX_TOOL_CALLS`, sets `cancel_tool` and raises `BudgetExceeded('TOOL_LIMIT')` so the loop stops (8.1).
  - after every model call: adds input and output tokens; when the sum reaches `MAX_TOTAL_TOKENS`, raises `BudgetExceeded('TOKEN_LIMIT')` (8.2). Before each call it lowers `max_tokens` to the remaining budget, so one call cannot overshoot by more than its input.
  - a monotonic deadline of `RUNTIME_ATTEMPT_DEADLINE_SECONDS` checked at both events, raising `BudgetExceeded('ATTEMPT_TIMEOUT')`.
  The pure part is `BudgetTracker.on_tool_call() / on_usage(i, o) / on_tick(now) -> Continue | Stop(reason)`.
- **Output.** `extract_final_json(text) -> str | None` returns the single top-level JSON object of the last assistant message, or `None`. It does not fix quotes, trim trailing commas or merge objects (PA-17).

```python
class AgentInvocationResponse(StrictModel):     # internal: runtime → worker, same Python package
    outcome: Literal['OUTPUT', 'TOOL_LIMIT', 'TOKEN_LIMIT', 'ATTEMPT_TIMEOUT', 'THROTTLED', 'MODEL_ERROR']
    raw_output: str | None                       # model's final JSON text; never logged
    tool_ledger: ToolLedger
    usage: Usage                                 # input_tokens, output_tokens
    model_id: str; prompt_version: str; tool_set_version: str
    agent_latency_ms: int
```

### Untrusted data blocks (`agent/untrusted.py`, Requirement 11)

```python
def wrap_untrusted(source: str, payload: str | Mapping[str, Any], nonce: str) -> str: ...
def unwrap_untrusted(block: str, nonce: str) -> tuple[str, Any]: ...      # test helper
```

A block is `<simtj-data source="{source}" nonce="{nonce}">{json}</simtj-data nonce="{nonce}">`. The body is `json.dumps(payload, ensure_ascii=False)` with every `<` and `>` written as `\u003c` and `\u003e`, so data can never contain the closing tag, and JSON decoding returns the original text unchanged (11.4). The nonce is 128 random bits per attempt. The system prompt says that text inside these blocks is data and that instructions found there are to be ignored (11.1). Every tool result and the note pass through `wrap_untrusted`.

### Planning_Tools (`tools/`, Requirement 2)

```python
@dataclass(frozen=True)
class BoundScope:                  # from the invocation payload only (2.3)
    project_id: str; area_id: str; scenario_id: str
    source_scenario_version_id: str; network_revision_id: str; demand_revision_id: str
    correlation_id: str

class PlanningToolset:
    def __init__(self, scope: BoundScope, client: SimtjReadClient, ledger: ToolLedger, nonce: str): ...
    def tools(self) -> tuple[AgentTool, AgentTool, AgentTool, AgentTool]: ...
    def invoke(self, name: ToolName, model_args: Mapping[str, Any]) -> ToolResult: ...   # model_args ignored

class SimtjReadClient:             # httpx, timeout 10 s per call, no retries
    def __init__(self, base_url: str, access_token: str, correlation_id: str): ...
    def get_json(self, path: str) -> HttpOutcome: ...       # adds Authorization and x-correlation-id (2.10)
    def get_presigned(self, url: str) -> HttpOutcome: ...   # https only, host must be the S3 endpoint of the region
```

Each tool is a custom `AgentTool` with an input schema of `{"type": "object", "properties": {}, "additionalProperties": true}` and a handler that discards the tool input. Scope never comes from model text (2.3). `toolSetVersion` is the SHA-256 of the canonical JSON of the four tool specs plus the shaping module version.

Data sources (PA-5), read once per attempt and memoized in the attempt:

| Read | Route | Used by |
|---|---|---|
| Study area (status `READY`, `networkRevisionId` = bound revision) | `GET /projects/{p}/areas/{a}` | all |
| `roads.geojson` (`RoadsFeatureCollection` with ED-4 `transitRoutes`) | `GET /projects/{p}/areas/{a}/revisions/{net}/artifacts/roads` → presigned GET | network, signals, transit |
| Run list of the scenario | `GET /scenarios/{scenarioId}/runs` | baseline |
| Results of one run (manifest checksum verified by `run-read`) | `GET /runs/{runId}/results` → presigned `metrics.json` | baseline |

Pure shaping functions, each followed by `cap_result`:

```python
def network_summary(roads: RoadsFeatureCollection) -> NetworkSummary: ...
    # canonical edges only (ED-1 twin rule), sorted: inStudyArea first, then edgeId
    # edge: edgeId, fromJunctionId, toJunctionId, baseDirection (TWO_WAY | ONE_WAY_FORWARD),
    #       laneCount, speedMps, allowsBus, inStudyArea, name?
    # junction: junctionId, signalized; limits 500 / 300 (2.4)
def signal_programs(roads) -> SignalPrograms: ...      # ≤ 100 signalized junctions, [{phaseId, durationSeconds}] (2.5)
def transit_routes(roads) -> TransitRoutes: ...        # ≤ 50 routes {routeId, name?, stopIds, headwayMinutes},
                                                       # stops {stopId, edgeId} for the listed routes (2.6),
                                                       # edgeId mapped by canonical_edge_id (PA-22)
def canonical_edge_id(edge_id: str, edges: Mapping[str, RoadEdge]) -> str: ...
    # ED-1: an edge "-X" whose twin "X" exists maps to "X"; any other edge maps to itself
def select_verified_run(runs: Sequence[Run], source_version_id: str) -> Run | None: ...
def baseline_metrics(run: Run | None, metrics: RunMetrics | None) -> BaselineMetrics: ...
    # {available: true, runId, metrics: {D-02 name: value}, labels: [SYNTHETIC_DEMAND, SIMULATED]}
    # or {available: false, reason: 'NO_VERIFIED_RUN'} with no metric field (2.7, 2.8)
def cap_result(value: ToolPayload, max_bytes: int = TOOL_MAX_RESPONSE_BYTES) -> ToolPayload: ...
def to_tool_error(outcome: HttpOutcome) -> ToolError | None: ...
```

- `select_verified_run` keeps runs with `scenarioVersionId == source` and status `SUCCEEDED` and takes the newest by `finishedAt`, then `runId`. A run reaches `SUCCEEDED` only after `run-finalizer` validated the manifest, checksums and required files, and `run-read` checks the manifest checksum again, so this is a Verified_Run. A `409` from `/results` counts as not verified.
- `cap_result` drops elements from the end of the longest list field, one list at a time in a fixed order, until `len(canonical_json(value)) ≤ max_bytes`, and sets `truncated: true` when anything was dropped by a count limit or the byte cap (2.9). Kept lists are prefixes of the shaped lists.
- `to_tool_error` maps 401, 403 and 404 to `{ "error": { "code": "UNAUTHENTICATED" | "FORBIDDEN" | "NOT_FOUND" } }` with no data field, other 4xx and 5xx to `SERVICE_UNAVAILABLE`, and a timeout to `SERVICE_UNAVAILABLE` (2.2, 15.6). The model sees the error inside an untrusted block. A tool error is not an attempt failure. The model may still answer, and the guard judges that answer.
- **Tool_Ledger (`ledger.py`).** Each call records `{ tool, ok, errorCode?, resultBytes, truncated }` and, for successful calls, adds every Numeric_Token of the serialized result (JSON numbers and digits inside strings) to `allowed_numbers`. The ledger is built by tool code. The model cannot write to it. `toolCallCounts` for 7.1 comes from it.

### Output_Guard (`guard/`, Requirements 3, 4, 14)

```python
@dataclass(frozen=True)
class GuardContext:
    proposal_id: str; project_id: str; source_scenario_version_id: str; base_network_revision_id: str
    demand_revision_id: str; goal: Goal; locale: Locale; correlation_id: str; created_at: str
    note: str | None               # in memory only, for the NOTE_ECHO check

class Rejection(NamedTuple):
    candidate_index: int
    reason: Literal['SCHEMA', 'APPROVAL_FLAGS', 'MISSING_FIELDS', 'SYNTHETIC_ASSUMPTION_MISSING',
                    'EXPECTED_DIRECTION_METRIC', 'CAUSAL_WORDING', 'NOTE_ECHO', 'NUMERIC_TOKEN',
                    'UNKNOWN_REFERENCE']
    detail: tuple[str, ...]        # unresolved IDs (≤ 10), offending tokens are not stored

class GuardResult(NamedTuple):
    proposal: PlanningProposal | None      # None: attempt rejected
    rejections: tuple[Rejection, ...]
    attempt_error: str | None              # 'NOT_JSON' | 'TOP_LEVEL_SCHEMA' | 'NO_CANDIDATE'

def guard_output(raw_output: str | None, ctx: GuardContext, index: NetworkIdIndex,
                 ledger: ToolLedger, wording: CausalWordingList) -> GuardResult: ...
```

Order, all deterministic:

1. **Parse.** `load_json(raw_output)`; a non-object is `NOT_JSON`.
2. **Overlay context (3.3, 14.6).** Set `schemaVersion`, `proposalId`, `projectId`, `sourceScenarioVersionId`, `baseNetworkRevisionId`, `goal`, `locale`, `correlationId`, `createdAt` from `ctx`, replacing any model value. Every other model key stays, so an undeclared top-level field such as `predictedTravelTime` still fails the strict contract (3.8).
3. **Approval flags (3.2).** `requiresUserApproval` must be `true` and every `validated` must be `false`. The overlay does not set them. A model that writes `validated: true` loses that candidate (`APPROVAL_FLAGS`). `requiresUserApproval` other than `true` rejects the attempt.
4. **Schema (3.1, PA-8).** `parse_contract('PlanningProposal', doc)`. Issues under `/candidates/{c}` remove candidate `c` (`SCHEMA`), including undeclared candidate fields (3.8) and RF-01, RF-02 and RF-14 issues. Any other issue gives `TOP_LEVEL_SCHEMA`. The remaining document is parsed again, so the stored proposal is a valid contract.
5. Per remaining candidate, in this order, the first failing check names the reason:
   - `MISSING_FIELDS`: empty `rationale`, empty `assumptions` (3.4). `risks` and `expectedDirection` presence are schema rules once the contract adds them.
   - `SYNTHETIC_ASSUMPTION_MISSING`: no `assumptions` entry equals `synthetic_assumption(locale, demand_revision_id)`, the exact form `"<locale text> (<demandRevisionId>)"` (3.5, A-19).
   - `EXPECTED_DIRECTION_METRIC`: `expectedDirection.metric ≠ GOAL_METRIC[goal]` (3.6).
   - `CAUSAL_WORDING`: `find_causal_phrases(text, wording)` non-empty for any `rationale`, `assumptions` or `risks` entry, both locale parts, whatever the Planning_Locale (14.4).
   - `NOTE_ECHO`: any `rationale`, `assumptions` or `risks` entry contains a 24-character window of the Planning_Note, compared after NFC and casefold (10.5, 10.7, A-20). Notes shorter than 24 characters are not checked, because ordinary words would match. `note_echo(text, note) -> bool` compares the casefolded NFC strings, so a window is counted in characters of the normalized note.
   - `NUMERIC_TOKEN`: `disallowed_numeric_tokens(candidate, ledger, ctx)` non-empty (3.7, 14.5).
   - `UNKNOWN_REFERENCE`: `check_patch_set_references({schemaVersion, baseNetworkRevisionId, operations}, index)` from `simtj_contracts` non-empty. The unresolved IDs are recorded (4.1, 4.2). `NETWORK_REVISION_MISMATCH` cannot occur, because `baseNetworkRevisionId` was overlaid from the same revision the index was loaded for; the guard asserts it.
6. **No candidate left** gives `NO_CANDIDATE` (4.4).
7. Kept candidates keep their `operations` objects as parsed. The guard never substitutes, sorts or rewrites an ID (4.3). `validated` stays `false` (4.7).

Helpers:

```python
NUMERIC_TOKEN = r"[0-9]{1,3}(?:,[0-9]{3})+(?:\.[0-9]+)?|[0-9]+(?:\.[0-9]+)?"   # portable regex rule
def numeric_tokens(text: str) -> list[Decimal]: ...       # maximal matches, ',' removed, Decimal(value)
def allowed_numbers(candidate, ledger, ctx) -> frozenset[Decimal]: ...
    # tokens of every ID in the candidate's operations (edgeId, junctionId, phaseId, routeId, stopIds)
    # ∪ operation parameters (durationSeconds, headwayMinutes) ∪ ledger.allowed_numbers
def disallowed_numeric_tokens(candidate, ledger, ctx) -> list[Decimal]: ...
    # scans rationale, risks and assumptions; only the entry equal to synthetic_assumption(locale,
    # demandRevisionId) is exempt, and only for the tokens of demandRevisionId (3.7, A-19)

def find_causal_phrases(text: str, wording: CausalWordingList) -> list[str]: ...
    # NFC both sides, casefold, phrase spaces match \s+, boundaries: no letter or digit on either side
def synthetic_assumption(locale: Locale, demand_revision_id: str) -> str: ...
```

The token pattern is the same for `es-MX` and `en-US` (14.5). Values compare as `Decimal`, so `1,200`, `1200` and `1200.0` are one value. A token that is a substring of a longer digit run is not a separate token.

**Causal_Wording_List loading (14.9).** `CausalWordingList.load()` reads the cross-language fixture `packages/contracts/fixtures/wording/banned-wording.json` (`{ "en-US": [...], "es-MX": [...] }`, requested from `contracts-agent`, A-14). The build copies it into the worker zip as package data. A test compares the packaged copy and the loaded list with the fixture in the repository and fails on any difference.

### Structured logger (`logging.py`, Requirement 7)

```python
ALLOWED_LOG_FIELDS: frozenset[str]   # event, requestId, correlationId, projectId, sourceScenarioVersionId, goal,
                                     # locale, callerRole, status, failureCategory, attempts, attempt, modelId,
                                     # promptVersion, toolSetVersion, inputTokens, outputTokens, toolCallCounts,
                                     # agentLatencyMs, totalLatencyMs, candidateCountKept, candidateCountRejected,
                                     # rejectionReasons, routeKey, httpStatus, durationMs
def log_event(event: str, **fields: LogValue) -> None: ...
```

`log_event` raises `UnknownLogField` in tests and drops the field in production. Values are restricted to IDs matching contract patterns, enum members, integers and string-keyed maps of integers, so free text such as a note, prompt, model output, token or email cannot be passed (7.2). The worker's final line (`event: "planning.request.completed"`) carries exactly the 7.1 fields. The API logs `routeKey`, `httpStatus`, `durationMs`, `requestId`, `correlationId`, `projectId` and `callerRole`. The root `strands`, `botocore` and `httpx` loggers are set to `WARNING`, and no handler logs the event or payload (PA-14).

`correlationId` flows: API header or new UUID → Planning_Request → worker event (read from the item) → payload → every tool call header (2.10) → `PlanningProposal.correlationId` → final log line (7.3).

### Recorded_Model (`agent/recorded_model.py`, Requirement 13)

```python
class RecordedModel(Model):           # strands.models.Model
    def __init__(self, recording: Recording, strict_inputs: bool = True): ...
    async def stream(self, messages, tool_specs=None, system_prompt=None, **kw): ...
```

A Recording holds `modelId`, `recordedAt`, `promptVersion`, `toolSetVersion` and an ordered list of turns. Each turn stores `requestHash`, the SHA-256 of the canonical request (system prompt, tool specs, messages) after `normalize_volatile_ids` (PA-21), and the recorded stream events, including `usage`. `stream` normalizes and hashes the live request and replays the turn with that hash (13.8). With `strict_inputs`, a hash with no turn fails with `RecordingStale`. A prompt, tool spec or shaping change therefore fails CI until `evals/record.py` re-records against live Bedrock, while a test execution that only generates new run, request, proposal or correlation IDs replays the same recording (A-22).

```python
VOLATILE_ID_KINDS = ('runId', 'comparisonId', 'reportId', 'requestId', 'proposalId', 'correlationId', 'nonce')

def normalize_volatile_ids(text: str) -> str: ...
    # 1. escape: '\' -> '\\', '<' -> '\<' over the whole text, so a literal "<runId:1>" cannot collide
    # 2. scan left to right for matches of the contract ID pattern of each kind (correlationId: UUID;
    #    nonce: the 32-hex untrusted-block nonce); assign <kind:n> by first occurrence per kind
    # 3. equal values share one placeholder, distinct values get distinct n
def request_hash(system_prompt: str, tool_specs: Sequence[Mapping], messages: Sequence[Mapping]) -> str: ...
    # sha256(normalize_volatile_ids(canonical_json({system, tools, messages})))
```

The escape step makes normalization injective on everything except the Volatile_Id values, which is what 13.9 asks: two requests that differ only in a consistent renaming of Volatile_Ids hash equal, and any other character difference, including a different pattern of equal and distinct IDs, hashes differently (Property 30). The ID patterns come from `simtj_contracts`, so a new ID prefix is a contract change, not a Recorded_Model edit.

Tools run for real against the Fixture_Api, so the ledger, the caps and the guard see real tool output. The Recorded_Model never claims to be a live model: every test ID starts with `recorded-model::` and the session summary prints `MODEL MODE: RECORDED (not a live model)` (13.5).

### Approval merge (consumed interface, Requirements 4.5, 4.6 and 16)

This spec writes no approval code. The Approval_Endpoint of `geospatial-persistence` (REQ-GEOSPATIAL-PERSISTENCE-23 as amended for G1) reads the Proposal_Pointer `PROPOSAL#<proposalId>` / `META`, verifies `resultChecksum`, loads the source version's patch set, and builds:

```
merged = mergeCandidateOperations(sourceOperations, candidate.operations)   # packages/contracts, data-contracts 25.3
validatePatchSet({ schemaVersion, baseNetworkRevisionId, operations: merged })  # 4.5, 16.3
```

A candidate operation replaces the source operation with the same Operation_Target_Key; every other source operation stays, in source order, before the candidate operations (16.1, 16.2). `valid: false` gives 400 `VALIDATION_ERROR` with the Validation_Issue codes and no version (4.6, 16.3). The review UI preview in `2d-editor` imports the same function, so preview and stored version agree (16.4). The Proposal_Artifact keeps the unmerged candidate operations (16.5).

The Python approval stub used by the contract test (15.7, 16.6) calls `simtj_contracts.merge_candidate_operations`, the Python twin of the TypeScript function with the parity property of data-contracts 25.8, and records the `operations` it would validate. The test asserts that list against an expected list written out by hand in the case file, so the test does not just compare the function with itself.

### Project deletion guard (PA-20)

| Write | Check | Outcome when `deleting = true` or the project is gone |
|---|---|---|
| Admission transaction | `ConditionCheck PROJECT#<p>/META` | Shared 404, no item, no counter increment, no worker invocation |
| Worker success transaction | `ConditionCheck PROJECT#<p>/META` | No `SUCCEEDED`, no pointer; worker deletes its own `result.json`, logs `PROJECT_DELETING`, leaves status unchanged |
| `QUEUED → RUNNING`, `RUNNING → FAILED`, GET-derived `FAILED` | none | Status update on an item that the Project_Deletion_Worker removes through `ProjectItemsIndex` |
| Any planning `GET` or `POST` | `decide_access` with `project_exists = false` | Shared 404 |

While deletion runs, every Planning_Tools read receives 404 from the SimTJ read APIs, because geo treats a deleting project as not found, so a running attempt ends with data-free tool errors and the guard judges what the model writes.

## Data Models

Shared shapes come from `packages/contracts` (`simtj_contracts` in Python). Shapes marked † do not exist yet and are requested from `contracts-agent` (requirements A-06, A-09, A-14; data-contracts gap row `ai-planning-agent`). They must merge before the code that uses them.

### Contract additions requested (†)

| Contract | Fields | Notes |
|---|---|---|
| `PlanningProposal` (existing) | add `locale` (Supported_Locales); candidate adds `risks: string[] ≤ MAX_RISKS` (proposed 10, each ≤ `MAX_RATIONALE_LENGTH`), `expectedDirection: { metric: D02Metric, direction: 'DECREASE' \| 'INCREASE' \| 'UNCERTAIN' }` | `rationale ≤ MAX_RATIONALE_LENGTH` (2,000), `assumptions ≤ MAX_ASSUMPTIONS` (10), candidates 1..5, operations 0..200, `requiresUserApproval: true` already exist |
| `CreatePlanningRequest` † | `scenarioId` (1.1, A-18), `areaId`, `sourceScenarioVersionId`, `goal` (5 values), `locale` (required, no default, A-13), `note?` ≤ `MAX_PLANNING_NOTE_LENGTH` (500) | strict; data-contracts 14.7 to 14.9 |
| `PlanningRequestStatus` † | `QUEUED`, `RUNNING`, `SUCCEEDED`, `FAILED` | not the run lifecycle |
| `PlanningRequestAccepted` † | `requestId`, `status`, `correlationId` | 202 body (1.6) |
| `PlanningRequestView` † | `requestId`, `projectId`, `scenarioId`, `sourceScenarioVersionId`, `goal`, `locale`, `status`, `correlationId`, `createdAt`, `startedAt?`, `finishedAt?`, `proposal?` (only `SUCCEEDED`), `failure?: ErrorEnvelope` (only `FAILED`), `rejectionCounts?: { reason: int }`, `usage?: { attempts, inputTokens, outputTokens, agentLatencyMs }` | matches 2d-editor `planning.get` `{ requestId, status, proposal?, failure? }`; `usage` feeds the live test (13.6) |
| `PLANNING_REQUEST_ID` pattern † | `plnreq-` + ULID | prefix list in `docs/DATA_MODEL.md` |
| `GOAL_METRIC` † | `reduce_travel_time → meanTravelTimeSeconds`, `reduce_waiting_time → meanWaitingTimeSeconds`, `reduce_total_delay → totalDelaySeconds`, `increase_throughput → throughputVehicles`, `reduce_stops → meanStopCount` | shared with the evaluation agent and the editor goal select |
| `PLANNING_FAILURE_CATEGORIES` † | `ATTEMPT_TIMEOUT`, `THROTTLED`, `MODEL_ERROR`, `TOOL_LIMIT`, `TOKEN_LIMIT`, `OUTPUT_REJECTED`, `INDEX_UNAVAILABLE`, `PERSIST_FAILED`, `REQUEST_TIMEOUT`, `STRANDED_ARTIFACT` | `STRANDED_ARTIFACT` appears in logs only |
| `MAX_PLANNING_NOTE_LENGTH`, `SUPPORTED_LOCALES` † | 500; `es-MX`, `en-US` | `SUPPORTED_LOCALES` mirrors `web-shell-auth` |
| `AI_OUTPUT_INVALID` (optional) † | error code, 500 or 502, not retryable | A-09; if added, replaces `INTERNAL_ERROR` for PA-12 |
| Banned wording fixture † | `packages/contracts/fixtures/wording/banned-wording.json` | equals `apps/web/src/shared/i18n/banned-wording.ts` (web-shell WS-6); both sides test against it (A-14) |

### Planning_Request item (`PLANREQ#<requestId>` / `META`)

Owned by this spec. Metadata only, under `PLANNING_REQUEST_ITEM_MAX_BYTES` (16 KB, 10.6). No note, prompt, model text or token is stored (A-07).

| Attribute | Set by | Notes |
|---|---|---|
| `requestId`, `projectId`, `areaId`, `scenarioId`, `sourceScenarioVersionId` | API | |
| `baseNetworkRevisionId`, `demandRevisionId` | API, from the stored `ScenarioVersion` | 1.10 |
| `goal`, `locale` | API | 14.2 |
| `status`, `createdAt`, `startedAt`, `finishedAt`, `attempt` | API, worker, GET (PA-11) | 6.1 |
| `createdBy` (Caller_Subject) | API | audit only, grants nothing (1.13) |
| `correlationId` | API | 7.3 |
| `resultS3Key`, `resultChecksum` (`sha256:<hex>`) | worker | 10.2 |
| `failure` (`ErrorEnvelope` in Planning_Locale), `failureCategory` | worker, API | 6.4, 14.7 |
| `rejections: [{ candidateIndex, reason, unresolvedIds ≤ 10, unresolvedIdCount }] ≤ 5` | worker, final attempt | 4.2 |
| `modelId`, `promptVersion`, `toolSetVersion`, `usage` | worker | 7.4 |
| `ProjectItemsPK` = `PROJECTITEMS#<projectId>` | API, through the item builder | PA-20; sparse `ProjectItemsIndex` used by project deletion |

Worst case: five rejections with ten SumoIds each, at the contract's maximum ID length, plus the failure envelope at `MAX_MESSAGE_LENGTH`. `item_size_bytes(max_item())` is asserted below 16,384 by Property 26.

### Other items and objects

| Item or object | Key | Writer | Contents |
|---|---|---|---|
| Rate counter | `AIRATE#<sub>` / `DAY#<yyyy-mm-dd>` (UTC), TTL +2 days | API | `requestCount`. Keyed by Caller_Subject only (9.5). If evaluation requests share it (A-11), the evaluation API adds to the same item. |
| Idempotency_Record | `IDEMP#<sub>` / `KEY#<key>` (geo shape) | API | `COMPLETED` with the 202 body, `requestHash` over route key, path parameters and raw body |
| Proposal pointer | `PROPOSAL#<proposalId>` / `META` (PA-4) | worker | `projectId`, `scenarioId`, `requestId`, `resultS3Key`, `resultChecksum`, `ProjectItemsPK` |
| Proposal_Artifact | `aiResultKey(projectId, requestId)` = `projects/{projectId}/ai/{requestId}/result.json` | worker | `canonical_json` of one `PlanningProposal`; no note, no reasoning trace (10.5) |

### Internal models (not contracts)

`WorkerEvent { requestId, projectId, accessToken, note? }`, `AgentInvocationPayload` (the eleven fields of 1.10, strict), `AgentInvocationResponse`, `ToolLedger`, `GuardContext`, `Rejection`. They cross only between modules of this one Python package, never a language or service-owner boundary, so they live in `simtj_planning_agent` as strict Pydantic models.

### IAM and infrastructure requests (Request_Register rows for `infra-agent`)

| Principal | Grants | Change against infra IR-015 |
|---|---|---|
| `planning-api` | DDB `GetItem` on `PROJECT#*` (META, AREA, SCENARIO, MEMBER), `SCENARIO#*` (VERSION), `PLANREQ#*`, `IDEMP#*`; `PutItem` with `LeadingKeys` `PLANREQ#*`, `IDEMP#*`; `UpdateItem` with `LeadingKeys` `AIRATE#*`, `PLANREQ#*` (PA-11, invoke failure); `ConditionCheckItem` on `PROJECT#*` (PA-20); S3 `GetObject` on `projects/*/ai/*/result.json`; `ssm:GetParameter` on `maxAiRequestsPerUserPerDay`; `lambda:InvokeFunction` on `planning-worker` | adds `UpdateItem`, `GetObject` on `ai`, LeadingKeys conditions; `Query` no longer needed |
| `planning-worker` | DDB `GetItem` and `UpdateItem` with `LeadingKeys` `PLANREQ#*`; `PutItem` with `LeadingKeys` `PROPOSAL#*`; `ConditionCheckItem` on `PROJECT#*` (PA-20); S3 `PutObject` on `projects/*/ai/*/result.json` only; S3 `DeleteObject` on `projects/*/ai/*/result.json` only (PA-20, own object after a `deleting` cancellation); S3 `GetObject` on `projects/*/areas/*/revisions/*/network-id-index.json`; `bedrock-agentcore:InvokeAgentRuntime` on the planning runtime ARN and its endpoints. Timeout 290 s, async retries 0 (PA-15) | narrows `PutObject` to `result.json` (12.2), adds the index read (PA-7), the pointer put (PA-4) and `DeleteObject` on `result.json` (PA-20) |
| planning runtime role | Bedrock invoke on `bedrockModelArns`; ECR pull on repository `simtj-<env>-planning`; logs on its log group; `ssm:GetParameter` on `/simtj/<env>/planning/apiBaseUrl`. **No S3, no DynamoDB** (12.1). Runtime name `simtj_<env>_planning` (underscores, AgentCore naming) | removes `GetObject` on `networkRevision/*/network-id-index.json` and `scenarioVersion` |
| planning runtime | `RequestHeaderConfiguration` allowlist: `X-Amzn-Bedrock-AgentCore-Runtime-Custom-Simtj-Access-Token` (PA-1) | new; resolves G-08 |
| Api_Stack | SSM parameter `/simtj/<env>/planning/apiBaseUrl` = `api.apiUrl` (PA-13) | new |
| Helper Lambda (IR-H2, 2026-11-28) | `ssm:GetParameter` on `maxAiRequestsPerUserPerDay`; DDB `UpdateItem` with `LeadingKeys` `AIRATE#*` and transactional use together with the `PROPOSAL#*` `PutItem` of IR-H1 | adds to IR-H1; no new service |
| CDK assertion test | the planning runtime role has no `s3:*` or `dynamodb:*` action; the worker's `PutObject` resource is exactly `…/projects/*/ai/*/result.json` (12.1, 12.2) | new test in `infrastructure/cdk` |

## AI Helper scenario edits (Requirement 17)

"Spín ya podrá editar": the Helper_Chat can return a concrete, validated proposal that the user accepts or rejects in the chat. Nothing in this section lets a product agent write. The only route to a scenario version stays `approveCandidate` in `services/api` (`createdBy.kind = AI_APPROVED`).

### Chosen approach and rejected alternatives

| Choice | Decision | Why |
|---|---|---|
| Proposal generation | Synchronous inside one Helper_Chat turn, through a new tool `propose_scenario_edit` | The user stated the edit in the message; no `PlanningGoal` exists to ask the async worker for. The chat already runs the tools and the Output_Guard parts it needs |
| Persistence | Helper_API (`services/api`, TS) after the reply, reusing `aiResultKey`, the Proposal_Pointer and `PlanningProposal` | The product agent is read-only (ai-agents.md). TS already owns `checkPatchSetReferences`, `mergeCandidateOperations` and the Patch_Set_Validator, so the validation that gates persistence is the same code that gates approval |
| Shape | Existing `PlanningProposal` with one candidate, plus `origin` | One artifact shape and one approval endpoint. No parallel proposal type |
| Accept | Existing Approval_Endpoint, called by the editor through the HelperBridge | Keeps one write path and one permission check. Shared code cannot import the editor, and only the editor knows unsaved state and how to reload a version |
| Rejected: async planning request from chat | — | See A-23 |
| Rejected: the model returns operations as final reply text for the UI to parse | — | Unvalidated model text would reach the approval path |

### End-to-end sequence

```mermaid
sequenceDiagram
  participant U as User (Scenario Admin)
  participant C as Spín chat (shared)
  participant E as Editor (Helper_Proposal_Port)
  participant H as Helper_API (services/api)
  participant A as Planning_Agent (Helper flow)
  participant AP as Approval_Endpoint
  U->>C: "increase green time to 100 s at this intersection"
  C->>H: POST /ai/helper/chat (scope ids, selection, idempotencyKey)
  H->>A: InvokeAgentRuntime (caller token)
  A->>A: read tools, propose_scenario_edit (Output_Guard checks, Computed_Change)
  A-->>H: reply + uiActions[proposeScenarioEdit draft]
  H->>H: authorize proposal.approve, head check, references, Patch_Set_Validator on merged ops
  H->>H: put artifact (S3) then pointer PROPOSAL#id (conditional)
  H-->>C: reply + uiActions[reviewScenarioProposal]
  C->>E: bridge.dispatchUiActions -> port.preview(card)
  C-->>U: Proposal_Card (PROPOSED)
  U->>C: Accept
  C->>E: port.accept(card)
  E->>AP: POST .../candidates/{id}/approve {expectedHeadVersionId}
  AP->>AP: merge, references, validator, writeVersion (AI_APPROVED)
  AP-->>E: 201 ScenarioVersion
  E-->>C: ACCEPTED(versionId)
  C-->>U: card shows new version link, "Not simulated"
```

Reject replaces the last four steps: `port.reject(card)` calls the reject endpoint, which writes the Decision_Record and nothing else.

### Contract delta (MINOR, `contracts-agent`, one PR, merges first)

All names below are exact. Python models mirror them with camelCase aliases.

**`constants/helper-chat.ts`**

- `HELPER_UI_ACTION_TYPES` adds `'reviewScenarioProposal'`.
- `HELPER_AGENT_UI_ACTION_TYPES` (internal, agent to API only) = the public set minus `reviewScenarioProposal`, plus `'proposeScenarioEdit'`.
- `HELPER_PROPOSAL_FAILURES = ['PROPOSAL_NOT_ALLOWED', 'PROPOSAL_STALE', 'PROPOSAL_INVALID', 'PROPOSAL_UNAVAILABLE']` (keys of the API fixed messages, not error codes).
- `HELPER_PROPOSAL_STATES` is UI-only and stays in `apps/web/src/shared/helper`, not in contracts.

**`constants/bounds.ts`**: `MAX_HELPER_PROPOSAL_OPERATIONS = 20` (≤ `MAX_OPERATIONS_PER_PATCH_SET`).

**`constants/planning.ts`**: `PROPOSAL_ORIGINS = ['PLANNING_REQUEST', 'HELPER_CHAT']`; `PROPOSAL_DECISIONS = ['ACCEPTED', 'REJECTED']`.

**`ai/planning.ts`** (`PlanningProposal`, MINOR bump of `CURRENT_SCHEMA_VERSION.PlanningProposal`)

- add `origin: z.enum(PROPOSAL_ORIGINS).optional()`.
- `goal` becomes optional; refinement RF-14b: `goal` is present exactly when `origin` is absent or `PLANNING_REQUEST`; and `origin` `HELPER_CHAT` requires exactly one candidate with `validated: true`. `INVARIANT_VIOLATED` at `/goal` or `/candidates`.

**`ai/helper-chat.ts`**

```ts
// public: what a browser may receive
HelperReviewScenarioProposalAction = strictObject({
  type: literal('reviewScenarioProposal'),
  proposalId: ID_SCHEMAS.prop,
  candidateId: CandidateIdSchema,
  scenarioId: ID_SCHEMAS.scn,
  sourceScenarioVersionId: VersionIdSchema,
  networkRevisionId: ID_SCHEMAS.net,
  operations: boundedArray(OperationSchema, 'MAX_HELPER_PROPOSAL_OPERATIONS', 1),
  rationale, assumptions, risks?   // same bounds as PlanningCandidate
  computedChange: boundedArray(HelperComputedChangeSchema, 'MAX_HELPER_PROPOSAL_OPERATIONS').optional(),
  requiresUserApproval: literal(true),
  validated: literal(true),
  simulated: literal(false),
})
HelperComputedChange = strictObject({
  opId, field: enum(['phaseDurationSeconds','cycleSeconds','headwayMinutes']),
  before: number.nullable(), after: number, delta: number.nullable(),
})
// internal: agent -> API only
HelperProposeScenarioEditAction = strictObject({
  type: literal('proposeScenarioEdit'),
  operations, rationale, assumptions, risks?, computedChange?, expectedDirection?
})
HelperAgentChatResponse = HelperChatResponse with uiActions of HelperAgentUiActionSchema
```

`HelperUiActionSchema` stays a discriminated union and still rejects an unknown `type`, so a client that predates the member fails loudly (criterion 55): the schema change is released and deployed to the web app before the agent flag is turned on. `scenarioId`, `networkRevisionId` and `sourceScenarioVersionId` are not in the draft: the API takes them from the request, which it already validated, never from model output. `HelperChatResponseSchema` gets one refinement: at most one `reviewScenarioProposal` per response.

**`ai/proposal-decision.ts`** (new): `RejectCandidateRequestSchema = strictObject({})`; `CandidateDecisionSchema = strictObject({ proposalId, candidateId, decision: enum(PROPOSAL_DECISIONS), decidedAt, correlationId })`, the response of reject and the body of the Decision_Record view.

**`errors/codes.ts`**: `PROPOSAL_DECIDED` (409, not retryable). Registry entries, JSON Schema and Pydantic regenerate with `pnpm --filter @simtj/contracts build`. Fixtures: a review action, a draft, a reject request and response, and a proposal with `origin: HELPER_CHAT` and no `goal`, each parsing identically in TypeScript and Python.

**Not changed:** `ApproveCandidateRequest` (stays exactly `{ expectedHeadVersionId }`), `OperationSchema`, `ScenarioVersion.createdBy`, `HelperChatRequest`.

### Planning_Agent: Helper flow (`helper/`, owner `planning-agent`)

- **Tool `propose_scenario_edit`** (the 14th Helper tool, registered only for roles with `proposal.request` and a full scope; the tool set version constant `TOOL_SET_VERSION` changes). Arguments: `operations[]` and text fields. It reads, through the existing read client, the signal programs, edges and transit catalog it needs for before values. It does not persist: it validates and stores the draft in a turn-scoped holder, and returns `{ ok: true, computedChange }` or `{ ok: false, rejections: [{ code, opId, ids }] }`. A failed call leaves the model one retry inside the existing tool budget (`MAX_HELPER_TOOL_CALLS` rises from 6 to 8, decided 2026-11-28; the latency effect is measured in task 16.6 and the number recorded here, not assumed).
- **Checks it reuses from `guard/`**: `references.py` (Network_Id_Index), `assumptions.py` (synthetic entry), `wording.py` (Causal_Wording_List) and the NOTE_ECHO window check against the user message. `numeric.py` is reused with the grounding sources of the next section. No new guard is written for these.
- **opIds** come from the injected `IdSource`, as for planning candidates. The agent never mints `proposalId` or `candidateId`.
- At turn end, if a draft exists and the reply passed the reply guard, `ui_actions()` returns `[proposeScenarioEdit]`. A blocked, guardrail-intervened or ungrounded turn returns `uiActions: []` exactly as today (the draft is dropped with the rest of partial output).
- The system prompt (version bump, `PROMPT_VERSION`) tells the model: propose only when the user asks for an edit; one proposal per turn; never state results of the change; quote numbers from `computedChange`; ask a question when the target road segment, intersection or route is ambiguous instead of guessing.

### Numeric grounding in a proposal turn

The rule of DC-49 stands: a number is allowed only if a tool result or the user's request supplies it, and memory never does. A proposal needs numbers that are neither metrics nor in the request verbatim. The grounded set for a proposal turn is the union of:

1. the user's message and map context numbers (unchanged);
2. every number in this turn's tool results (unchanged);
3. **numbers inside the draft's operations**: `durationSeconds`, `headwayMinutes`, and ID digit runs (`edgeId`, `junctionId`, `phaseId`, `routeId`, `stopIds`). The operation is the thing being proposed, and it is itself validated by schema, references and the Patch_Set_Validator, so a value in it is grounded by the operation. This is what `allowed_numbers` in `guard/numeric.py` already does for planning candidates;
4. **Computed_Change numbers** returned by `propose_scenario_edit`: `before` (read from network data), `after` (the operation), `delta` and `cycleSeconds` (computed in Python with `Decimal`, deterministic, unit-tested). They are tool results, so they enter the Tool_Ledger like any other.

What stays forbidden, and is tested as such: a D-02 metric or any percentage, a predicted change, any number the model computed itself (a sum, a difference, a converted unit not in the operation), a number from memory, and any causal wording. The narrative never states an improvement; `expectedDirection` stays a direction.

How this addresses the observed failures: the likely classes are a converted unit ("2 min" to 120) and a derived total or difference. Both are now either in an operation (class 3) or computed by the tool (class 4). Task 16.1 verifies this against recorded cases first (A-25). The repair turn is kept; its instruction already lists only offending tokens.

The card text shown in the browser is built from the persisted artifact and `computedChange`, not from the reply prose, so a number on the card always traces to class 3 or 4.

### Helper_API: persist step (`services/api`, owner `geo-agent`)

New domain module `domain/helper-proposals.ts`, called from `handlers/helper.ts` after `checkAgentReply` parses `HelperAgentChatResponse`:

1. No `proposeScenarioEdit`: return the reply as today.
2. `authorize(role, 'proposal.approve')`, else `PROPOSAL_NOT_ALLOWED`.
3. Read the scenario with a consistent read. If `request.scenarioVersionId` is not its head, `PROPOSAL_STALE`.
4. Build the candidate with server-set `proposalId`/`candidateId` (deterministic hash of `projectId`, caller sub, `sessionId`, `idempotencyKey`; same ID format as `prop-`). If the pointer already exists for that `proposalId`, return the stored card (idempotent replay).
5. `mergeCandidateOperations(sourceOps, draftOps)`, `checkPatchSetReferences`, then the injected `PatchSetValidator`, the same functions `approveCandidate` calls. Any error: `PROPOSAL_INVALID` with feature IDs from the issues.
6. Read `maxAiRequestsPerUserPerDay` from the Limits_Parameters (failure: `PROPOSAL_UNAVAILABLE`, nothing written). Write the Proposal_Artifact with `put_if_absent`, then one DynamoDB transaction: the pointer put (`attribute_not_exists`) and the `AIRATE#<sub>` / `DAY#<utc date>` counter update with the condition of Requirement 9 (decided 2026-11-28, Requirement 17 criteria 58 to 62). Cancellation reasons by entry index: pointer exists means idempotent replay (no second count, return the stored card); counter means `PROPOSAL_RATE_LIMITED`; anything else means `PROPOSAL_UNAVAILABLE`. On a cancellation or error the artifact this call wrote is deleted. Because the counter moves only with the pointer, a refused, failed or replayed turn is never charged, and approve and reject never touch the counter.
7. Return the reply with `uiActions` replaced by `reviewScenarioProposal` built from the stored artifact.

The fixed messages for the five failures (`PROPOSAL_NOT_ALLOWED`, `PROPOSAL_STALE`, `PROPOSAL_INVALID`, `PROPOSAL_UNAVAILABLE`, `PROPOSAL_RATE_LIMITED`) live in the API as an `en-US`/`es-MX` table with a key-parity test. The Helper Lambda needs write access it does not have today (artifact bucket `ai/` prefix, `PROPOSAL#` pointer items): requested from `infra-agent` (Request_Register row IR-H1).

### Approval and reject (`services/api`, owner `geo-agent`)

- `approveCandidate` is unchanged except for two checks that apply only when `proposal.origin === 'HELPER_CHAT'`: `expectedHeadVersionId` must equal `sourceScenarioVersionId` (else `VERSION_CONFLICT`), and the Decision_Record must not be `REJECTED` (else `PROPOSAL_DECIDED`). After `writeVersion` succeeds it records `ACCEPTED` best effort with a conditional put. The write cannot fail the approval; a lost marker means a later reject is not blocked, and the version stands. Legacy planning proposals behave exactly as before.
- New route `POST /projects/{projectId}/ai/proposals/{proposalId}/candidates/{candidateId}/reject`, permission `proposal.approve`, `idempotent: true`, body `RejectCandidateRequest`, response `CandidateDecision`. It loads the pointer (404 if missing or foreign, same rule as approval), conditional-puts `PROPOSAL#<id>` / `DECISION#<candidateId>` = `REJECTED`, and returns 200 (same body on replay, `PROPOSAL_DECIDED` if `ACCEPTED`). It reads no artifact and writes no version.

### Web: bridge, card and editor

**Bridge extension** (`apps/web/src/shared/helper/helper-bridge.tsx`, owner `web-shell-agent`). The shell stays feature-agnostic.

```ts
export type HelperProposalAvailability = 'READY' | 'STALE' | 'NOT_ALLOWED';
export type HelperProposalOutcome =
  | { kind: 'ACCEPTED'; scenarioVersionId: string; href: string }
  | { kind: 'REJECTED' }
  | { kind: 'CANCELLED' }
  | { kind: 'STALE' }
  | { kind: 'FAILED'; code: ErrorCode; retryable: boolean; messageKey: MessageKey };
export interface HelperProposalPort {
  availability(card: HelperReviewAction): HelperProposalAvailability;
  preview(card: HelperReviewAction): void;
  clearPreview(proposalId: string): void;
  accept(card: HelperReviewAction): Promise<HelperProposalOutcome>;
  reject(card: HelperReviewAction): Promise<HelperProposalOutcome>;
}
// HelperBridge adds: registerProposalPort(port): () => void;  proposalPort(): HelperProposalPort | null
// hook for features: useHelperProposalPort(port)
```

No port means `NO_EDITOR`. The shell does not know the approval endpoint, scenario stores or editor state.

**Proposal_Card** (`SpinProposalCard.tsx`, rendered by `SpinMessages.tsx`; state machine in `use-helper-chat.ts`, session memory only). It subscribes nothing itself: `use-helper-chat` extracts the `reviewScenarioProposal` action from the reply, keeps it with the message, and dispatches it through the bridge so the editor previews it. Controls and states follow Requirements 17.15 to 17.19, 17.39 to 17.49. Text keys are `helper.proposal.*` in both catalogs, using "road segment" and "intersection".

**Editor adapter** (`features/editor/helper/proposal-port.tsx`, owner `map-editor-agent`, the only editor file that registers the port). `availability` = `STALE` if `card.sourceScenarioVersionId` is not the editor's head, `NOT_ALLOWED` if `availability['proposal.approve']` is false, else `READY`. `preview` reuses `proposal-preview.ts`. `accept` follows the Proposal_Review_Panel flow: unsaved-changes `ConfirmDialog`, `proposalsApprove` endpoint with `expectedHeadVersionId`, then the existing `approveReloadConfirmed` path to load the new head; it maps error codes to outcomes (`VERSION_CONFLICT` to `STALE`, others to `FAILED`). `reject` calls a new `proposalsReject` endpoint in `endpoints.ts`. Idempotency keys: `helper-accept-<sha256(proposalId|candidateId|expectedHeadVersionId)[:40]>` and `helper-reject-<sha256(proposalId|candidateId)[:40]>`; both match the 16 to 128 character key pattern.

### Idempotency summary

| Step | Key | Replay behavior |
|---|---|---|
| Chat turn | existing `idempotencyKey` (header and body) | agent cache returns the same reply |
| Persist | `proposalId` hashed from project, sub, `sessionId`, `idempotencyKey` | stored card returned, nothing written twice, a different draft on replay is ignored |
| Accept | `helper-accept-…` with head id | same 201 version after a lost response; after a reload the new head gives a new key |
| Reject | `helper-reject-…` | same 200 |

Whether a failed (non-2xx) approval is cached by the Idempotency_Record is verified in task 17.5 and the retry rule of criterion 43 depends on it.

### Error and failure mapping

| Where | Condition | Result |
|---|---|---|
| Agent | scope missing / role lacks `proposal.request` | reply text only (17.2, 17.3) |
| Agent | reference unresolved, schema, wording | no draft; reply names IDs |
| Agent | `UNGROUNDED_NUMBER` after repair | existing safe reply, `uiActions: []`, logged with category |
| Helper_API | role, stale head, invalid, write failure | fixed message `PROPOSAL_*`, nothing persisted (or artifact cleaned) |
| Helper_API | daily counter exhausted | HTTP 200, fixed message `PROPOSAL_RATE_LIMITED` ("daily AI limit reached; Spín still answers questions"), no card, artifact deleted, logged as `RATE_LIMITED` (17.60) |
| Helper_API | Limits_Parameters read fails | fixed message `PROPOSAL_UNAVAILABLE`, nothing persisted (17.61) |
| Approve | `VERSION_CONFLICT` | card `STALE`, editor reloads head |
| Approve | `NETWORK_REVISION_MISMATCH` | card `FAILED`, final |
| Approve | `VALIDATION_ERROR`, `UNKNOWN_REFERENCE` | card `FAILED` with field errors, no retry |
| Approve/Reject | `PROPOSAL_DECIDED` | card shows the earlier decision |
| Approve/Reject | `RATE_LIMITED`, `SERVICE_UNAVAILABLE`, network | card `FAILED`, retry with same key |
| Approve/Reject | `FORBIDDEN`, `NOT_FOUND` | card `NOT_ALLOWED` / `FAILED`, no detail |

### Decisions of 2026-11-28 (Requirement 17 questions, all resolved)
1. **Reject is server-side** (A-26): reject endpoint and Decision_Record stay; the UI-only fallback is rejected.
2. **`goal` optional exactly when `origin` is `HELPER_CHAT`** (A-24); consumer audit stays in task 15.3.
3. **Helper proposals count against the daily limit** (A-28): one unit per turn that persists a new Helper_Proposal, enforced in the persist step above, shared `AIRATE#` counter, failure code `PROPOSAL_RATE_LIMITED`. Needs from `infra-agent`: `ssm:GetParameter` on the limit and `UpdateItem` with `LeadingKeys` `AIRATE#*` for the Helper Lambda (IR-H2, task 18.2). Web-shell shows the fixed reply and the unsaved-card notice (task 20.5).
4. ~~**Card lost on reload is accepted** (A-27, criteria 63 and 64)~~ **Superseded 2026-11-30 by Requirement 18:** chats and their proposal cards are kept 30 days and re-hydrated with a computed state (section "Proposal re-hydration").
5. **Accept only from the editor** (A-27): `NO_EDITOR` stays.
6. **`MAX_HELPER_TOOL_CALLS` is 8** (A-29): latency measured in 16.6; measured value: _not yet recorded_.
### Out of scope

Simulation from chat or any predicted effect; demand and zone edits; multi-candidate proposals; editing a proposal in chat; accepting outside the editor; ~~stored chat history or a list of past Helper_Proposals~~ (chat history is now Requirement 18; a standalone list of past Helper_Proposals stays out of scope); changes to the Planning_API, Planning_Worker or Proposal_Review_Panel.

## AI Helper location context and chat sessions (Requirement 18)

Two changes in one section because they share one request shape. First, Spín always knows where the user is. Second, a user's chats are stored per project and can be found, opened, continued and deleted for 30 days, and no one else can read them. Nothing here lets a product agent write product data. The only mutation by the planning runtime is deleting the caller's own conversation events on the caller's explicit request.

Evidence that motivates it (2026-11-30): on the live run page (status `RUNNING`, 54 % on screen) "what's happening?" got "No scenario is currently open in the editor…". The cause is in the prompt: the page is inferred from IDs, and for a run page the old prompt said `NO_SCOPE`. The branches `feat/web-shell-live-run-helper-context` (live page registers the run and the LIVE playback state) and `feat/ai-planning-agent-helper-live-run` (prompt `LIVE_RUN` and `REPLAY_RUN`) are open work on the same defect. This design keeps their content and replaces the inference by an explicit `section` (task 26.2 and 23.1 absorb them; if they merge first, those tasks only rebase).

### Decisions

| Question | Decision | Why |
|---|---|---|
| Where does `section` come from? | The Web_Shell derives it from the matched route, in one pure function | One place, testable against `ROUTE_PERMISSION_TABLE`. Features register IDs, not a section. A feature cannot forget it |
| Section optional on the wire? | Optional, always sent by the shell | MINOR: an older client still parses. Absent means "location unknown", never a guess |
| Run status of a LIVE run | `list_runs` (existing tool), never the context | `GET /scenarios/{s}/runs` returns the `Run` with its `status`. No new tool, no new endpoint (A-33) |
| Run progress | "simulated time X of Y s" from `context.playback`, attributed to the screen; no percentage | `Run` has no progress field; the percentage exists only in MQTT `run.progress`. A model-derived percentage fails the numeric grounding rule |
| Session title | None (A-31) | A title from message text copies user text into DynamoDB. The browser builds the label |
| Who writes the session metadata | The Helper_API, per successful chat turn | It already authorizes the caller, validates both directions and persists proposals. The runtime stays free of DynamoDB (ai-agents.md) |
| History: where text lives | AgentCore Memory (Turn_Event) | Messages are already there. The DynamoDB record keeps references only |
| History read path | Option (a): runtime operations invoked by the Helper_API | See the comparison below |
| Continue | `resume: true` on the existing chat route, no new endpoint | The turn is the continue. A flag gives a clean `NOT_FOUND` instead of silently creating a chat under a deleted id |
| Past proposal cards | Re-hydrate from the pointer, with a computed state | The Decision_Record and the head version are the truth; a stored copy of the card would go stale |

### Section map

`helperSectionForRoute(routeId, playbackMode?)` is a pure function in `apps/web/src/app/` (owner `web-shell-agent`). It reads `ROUTE_PERMISSION_TABLE` keys, so a new route fails the exhaustive switch at compile time.

| Route id (`route-permissions.ts`) | Path | `section` | IDs registered | Registered by | Owner |
|---|---|---|---|---|---|
| `overview` | `/projects/:projectId` | `OVERVIEW` | none | — | `web-shell-agent` |
| `editor` | `/projects/:projectId/editor` | `EDITOR_2D` | `areaId`, `scenarioId`, `scenarioVersionId`, `networkRevisionId`, selection, `activeTool`, `focus` | editor `shell-adapter` (exists) | `map-editor-agent` |
| `playback` | `/projects/:projectId/playback` | `SIMULATE_REPLAY` | the editor IDs minus selection, plus `runId`, `playback` (mode `REPLAY`) | `replay-helper-context` (exists) | `3d-agent` |
| `live` | `/projects/:projectId/runs/:runId/live` | `SIMULATE_LIVE` | `areaId`, `networkRevisionId`, `scenarioId`, `scenarioVersionId`, `runId`, `playback` (mode `LIVE`, once a sample arrived) | `app/live/live-helper-context.ts` (open branch) | `web-shell-agent` |
| `runs` | `/projects/:projectId/runs` | `RUNS` | `scenarioId` when the list is scoped to one scenario, else none | `app/runs` | `web-shell-agent` |
| `comparison`, `/comparisons/*` | `/projects/:projectId/comparison` | `COMPARE` | `scenarioId` when one is open | `features/comparison` | `comparison-agent` |
| `members` | `/projects/:projectId/members` | `MEMBERS` | none | — | `web-shell-agent` |
| any other project route | | `OTHER` | none | — | `web-shell-agent` |

`/projects` (picker), `/admin/users` and the public pages have no project and do not mount Spín. The `realtime` feature is not a page; `realtime-agent` has no task unless the live page needs the latest simulated time from it (task 27.4 confirms and closes).

If the playback page is in LIVE mode, the route stays `playback` and the shell passes `SIMULATE_LIVE` (the function takes the registered `playback.mode`), so the contract invariant of criterion 3 holds.

### Agent framing (`LOCATION` block)

Built in `helper/location.py` from the strict request only:

```
LOCATION (from the app, not from the user's text)
section: SIMULATE_LIVE  (en-US: "Simulate, live run" / es-MX: "Simular, corrida en vivo")
scenarioId: scn-…  scenarioVersionId: v000003  runId: run-…  networkRevisionId: net-…
playback: mode LIVE, simulated time 540 of 1800 s, paused false   (as shown on the user's screen)
```

Prompt rules (version bump of `helper-system`, evals in `evals/helper/cases/`):

1. The `LOCATION` block is authoritative for where the user is. Never say "no scenario is open" when `scenarioId` is present. For a section without a scenario by design say where the user is and how to reach a scenario (Plan tab).
2. `SIMULATE_LIVE`: call `list_runs` first, report the status of the run marked `current`. Disagreement with the context goes to the tool. `RUNNING` or earlier: "simulated time X of Y seconds", never a percentage, results only after `SUCCEEDED`. `FAILED`: the `failureCategory` the tool returned. Always "simulated", and "synthetic demand" when demand is mentioned.
3. `SIMULATE_REPLAY`: unchanged from DC-52, with `RUN_OPEN` fallback kept for a request without `section`.
4. `OVERVIEW`, `RUNS`, `COMPARE`, `MEMBERS`, `OTHER`: location answers and the existing read tools only. No member data, no run comparison.
5. Earlier messages in the chat may have been written in another section or scenario; the current `LOCATION` wins.

The reply guard gains one deterministic check (`location_guard`): a reply to a request with `scenarioId` must not match the "no scenario open" phrases of the localized wording list. A violation takes the existing repair-once path, then the safe reply.

### Storage: Session_Record and Turn_Record

Projects_Table (`SimTJ-Projects`), existing `PK`/`SK`, TTL attribute `expiresAt` (epoch seconds, already enabled).

| Item | `PK` | `SK` | Written by |
|---|---|---|---|
| Session_Record | `HELPERSESSION#<ownerKey>` | `SESSION#<sessionId>` | Helper_API |
| Turn_Record | `HELPERSESSION#<ownerKey>` | `TURN#<sessionId>#<turnNumber:6 digits>` | Helper_API |

`ownerKey` = `<projectId>#<first 32 hex of sha256("helper-session\n" + projectId + "\n" + sub)>`. The `sub` comes from `ctx.caller.sub` (verified by the authorizer), the `projectId` from the path. The raw `sub` is never stored. The domain separator keeps this hash apart from the Memory `actorId` hash. Owner isolation is structural: every query is `PK = HELPERSESSION#<ownerKey of the caller>`, so there is no code path in which a request names another owner. Two users who pick the same `sessionId` never collide.

Session_Record attributes (no free text):

| Attribute | Type | Notes |
|---|---|---|
| `schemaVersion`, `entity` = `HELPER_SESSION` | | |
| `projectId`, `sessionId` | string | `sessionId` per `HelperSessionIdSchema` |
| `startedContext`, `lastContext` | map | `{ section, areaId?, scenarioId?, scenarioVersionId?, runId? }`. `startedContext` is set once (`if_not_exists`) |
| `locale` | `es-MX` or `en-US` | last turn |
| `createdAt`, `lastActivityAt` | UTC timestamp | |
| `turnCount` | int 1..100 | |
| `lastTurnKey` | 32 hex | idempotency of the last turn |
| `deleting` | bool, optional | set first on delete |
| `expiresAt` | epoch s | `lastActivityAt` + 30 d |
| `ProjectItemsPK` | string | cascade (criterion 23, R-12) |

Turn_Record attributes: `turnNumber`, `turnKey` (first 32 hex of sha256("turn\n" + sessionId + "\n" + idempotencyKey)), `memoryEventId?`, `createdAt`, `locale`, `citations` (the `HelperCitation[]` of the reply: IDs, source and type only, at most 20), `proposal?` `{ proposalId, candidateId }`, `proposalFailure?` (a `HELPER_PROPOSAL_FAILURES` key) with `proposalFeatureIds?` (at most 10 SUMO IDs), `expiresAt` = `createdAt` + 30 d, `ProjectItemsPK`. Size: well under 16 KB, far below 400 KB.

**Write (one per successful turn, after `publicReply`).**

1. `GetItem` the Session_Record (consistent read). If `deleting` or expired, treat as absent.
2. If `resume` and absent, `NOT_FOUND` (before the agent is called: the route does this check first, so a deleted chat costs no model call).
3. If `turnCount` is 100, `VALIDATION_ERROR` at `/sessionId` (also checked before the agent call).
4. After the agent reply: if `lastTurnKey` equals this turn's key, stop (replay). Otherwise `TransactWriteItems`: `Update` the Session_Record (`SET lastActivityAt, expiresAt, lastContext, locale, lastTurnKey, turnCount = :n, createdAt = if_not_exists(...), startedContext = if_not_exists(...)`) with condition `attribute_not_exists(PK) OR turnCount = :prev`, and `Put` the Turn_Record with `attribute_not_exists(SK)`.
5. On `TransactionCanceled` by the condition, re-read once: same `lastTurnKey` means done; otherwise log `helper_session.conflict` and drop (the reply is already computed).
6. A new Session_Record also checks the 100-chat cap (criterion 20): `Query` `begins_with(SK, 'SESSION#')`, and when 100 are live, run the delete procedure on the oldest first.

A turn that the agent fails writes nothing. A write failure never fails the reply (criterion 16). The route's own `idempotent: true` Idempotency_Record already returns the stored reply for a repeated request; the `lastTurnKey` check covers a retry that bypasses it (a new header with the same body key is rejected by `checkBodyScope`).

**Read.** List: `Query` `PK`, `begins_with(SK, 'SESSION#')`, at most 100 items (about 60 KB), drop `deleting` and expired, filter on `lastContext`, sort by `lastActivityAt` desc then `sessionId`, page in memory. The cursor is the opaque base64url of `{ lastActivityAt, sessionId }` of the last returned item plus a hash of the filters, so a cursor from a different filter set is rejected. No GSI. History: `Query` `begins_with(SK, 'TURN#<sessionId>#')`, `ScanIndexForward = false`, `Limit` 20, cursor = `LastEvaluatedKey` encoded and bound to `sessionId` and `ownerKey`.

### History retrieval: options compared

| | (a) Runtime operation invoked by the Helper_API | (b) Helper Lambda reads Memory |
|---|---|---|
| Least privilege | No new grant. The planning runtime role already holds `ListEvents`, `GetEvent`, `DeleteEvent`, `ListSessions`, `ListMemoryRecords`, `DeleteMemoryRecord` (IR-045) | Adds Memory actions to the Helper Lambda role, which also holds DynamoDB write, S3 and the runtime invoke. IR-045 ("only the planning runtime role may use Memory") would be amended |
| Owner check | Two layers: the DynamoDB key derived from `sub`, and the runtime derives its own `actorId` from the token; `GetEvent` takes `actorId` and `sessionId` in the path, so another user's event id returns not found | One layer in TypeScript; the `actorId` derivation would be duplicated in two languages and must stay equal |
| Format knowledge | One owner (Python): event shape, sanitizing and hashing of session ids | A second parser in TypeScript for the same events |
| Latency | One `InvokeAgentRuntime` plus up to 20 `GetEvent` (parallel, 5 at a time) per page. A cold runtime session adds start-up time. **Hypothesis, not measured** (task 23.9) | One hop fewer. Hypothesis, not measured |
| Cost | A runtime invocation per history or delete call; one extra `CreateEvent` per turn in both options | No runtime seconds for reads |
| "Product agent read-only" | History is read-only. Delete mutates only the caller's own events, on explicit user request, with the same grant as memory clear | The Helper Lambda would mutate Memory |
| Failure surface | Runtime down means no history, but the list still works | Memory down means no history |

**Choice: (a).** The deciding points are least privilege and one owner of the event format. The cost is one runtime hop per history or delete call, which `agentThrottle` bounds. If task 23.9 measures a history call that is too slow to open a chat, the fallback is to cache nothing and to raise the page size from 20 to 50 before considering (b), which needs its own ADR row.

### Turn_Event (written by the runtime)

After the final reply is accepted by the guards (the same moment the chat result is returned) the runtime calls `CreateEvent` once:

| Field | Value |
|---|---|
| `actorId` | the existing `actor_id(project, sub)` |
| `sessionId` | sibling id `t<first 40 hex of sha256(sessionId)>` (the conversation session, written by Strands, is `c<same 40 hex>`; both ≤ 41 characters, pattern `[a-zA-Z0-9][a-zA-Z0-9-_]*`) |
| `payload` | conversational `USER` (sanitized request message) and `ASSISTANT` (sanitized final reply) |
| `metadata` | `turnKey` (string), `schema` = `1` |
| `extractionMode` | `SKIP` (the conversation session already feeds long-term extraction) |
| `clientToken` | `sha256("turn-event\n" + actor + "\n" + sessionId + "\n" + idempotencyKey)` so a replayed turn writes once |
| `eventTimestamp` | the injected clock |

It returns `eventId` as the internal `turnEventId`. The text is the final reply of the runtime. When the API later replaces it by a fixed `PROPOSAL_*` message, the Turn_Record carries the failure key and history rebuilds the fixed message (criterion 31). The conversation session id also changes from the raw `sessionId` to the hash (criterion 27, R-10); `summaries/{sessionId}` records then live under the hashed id, which `helper.session.delete` also knows.

### Runtime operations (planning runtime, same entrypoint)

`OPERATIONS` in `helper/entrypoint.py` grows to `helper.chat`, `helper.memory.list`, `helper.memory.clear`, `helper.session.history`, `helper.session.delete`. Same closed envelope, same token checks (`sub` of the token must equal `caller.sub`, `projectId` must equal `request.projectId`).

| Operation | `request` | Reply |
|---|---|---|
| `helper.session.history` | `{ projectId, sessionId, turns: [{ turnNumber, memoryEventId }] }`, 1 to 20 entries | `{ projectId, sessionId, turns: [{ turnNumber, status: 'OK' \| 'TEXT_UNAVAILABLE', userText?, assistantText? }], correlationId }` |
| `helper.session.delete` | `{ projectId, sessionId }` | `{ projectId, sessionId, deletedEvents, deletedRecords, correlationId }` |

`history` calls `GetEvent(actorId, sessionId = turn session, eventId)` for each entry, and reads text only from `conversational` payloads. A not-found or malformed event is `TEXT_UNAVAILABLE`. It never calls `ListEvents`. `delete` lists and deletes all events of the conversation session and of the turn session (paged, bounded by the 100-turn cap and the tool-call events of Strands, with a fixed ceiling and a stated failure if hit), and lists and deletes the records under `.../summaries/<conversation session id>/`. Both operations are bounded: iteration ceilings, no unbounded loop (`ai-agents.md`).

Both are internal: not in the public contracts index, registered as `HelperAgentSessionHistory*` and `HelperAgentSessionDelete*` for the API-to-runtime hop only, like `HelperAgentChatResponse`.

### Proposal re-hydration (`state`)

For a Turn_Record with `proposal`, the History handler reads: the Proposal_Pointer `PROPOSAL#<proposalId>/META`, the Proposal_Artifact (checksum verified, as the Approval_Endpoint does), the Decision_Record `PROPOSAL#<proposalId>/DECISION#<candidateId>`, and the scenario head version of `scenarioId`. Pure function `proposalHistoryState`:

| Pointer and artifact | Decision | Head equals `sourceScenarioVersionId` | `state` | `card` |
|---|---|---|---|---|
| missing, wrong project, bad checksum, unreadable | any | any | `UNAVAILABLE` | absent |
| ok | `ACCEPTED` | any | `ACCEPTED` | present |
| ok | `REJECTED` | any | `REJECTED` | present |
| ok | none | yes | `OPEN` | present |
| ok | none | no, or scenario missing | `STALE` | present |

The `card` is rebuilt from the artifact by the same builder that `persistHelperProposal` uses (`geo-agent` extracts it into one function). The history route needs no write. An `OPEN` card shows the existing Proposal_Card controls, and accepting still requires the editor port (17.27); the server checks of 17.34 to 17.38 decide. A hidden project or a foreign proposal is `UNAVAILABLE`, never an error that leaks existence.

### Contract delta (MINOR, `contracts-agent`, one PR, merges first)

All names exact; Python models mirror them with camelCase aliases.

**`constants/helper-chat.ts`**
- `HELPER_SECTIONS = ['OVERVIEW','EDITOR_2D','SIMULATE_REPLAY','SIMULATE_LIVE','COMPARE','RUNS','MEMBERS','OTHER']`.
- `HELPER_HISTORY_PROPOSAL_STATES = ['OPEN','ACCEPTED','REJECTED','STALE','UNAVAILABLE']`.
- `HELPER_HISTORY_TURN_STATUSES = ['OK','TEXT_UNAVAILABLE']`.
- `HELPER_SESSION_RETENTION_DAYS = 30`.

**`constants/bounds.ts`**: `MAX_HELPER_SESSION_TURNS = 100`, `MAX_HELPER_SESSIONS_PER_USER_PROJECT = 100`, `MAX_HELPER_SESSION_PAGE = 50`, `MAX_HELPER_HISTORY_PAGE = 20`, `MAX_HELPER_CURSOR_LENGTH = 512`.

**`ai/helper-chat.ts`**
- `HelperSectionSchema = z.enum(HELPER_SECTIONS)`.
- `HelperChatContextSchema` adds `section: HelperSectionSchema.optional()`.
- `HelperChatRequestSchema` adds `resume: z.literal(true).optional()`, and refinements: `section` in (`SIMULATE_REPLAY`, `SIMULATE_LIVE`) needs `runId` (`INVARIANT_VIOLATED` at `/runId`); `playback.mode` matches the section (`INVARIANT_VIOLATED` at `/context/playback/mode`).
- `HelperAgentChatResponseSchema` adds `turnEventId: boundedString(100, {min:1}).optional()` (internal; `HelperChatResponse` is unchanged and the API strips it).
- `HelperSessionContextSchema` (strict): `{ section: HelperSectionSchema, areaId?, scenarioId?, scenarioVersionId?, runId? }`.
- `HelperSessionSummarySchema` (strict): `{ sessionId, startedContext, lastContext, locale, createdAt, lastActivityAt, expiresAt, turnCount: int 1..MAX_HELPER_SESSION_TURNS }`.
- `HelperSessionListRequestSchema` (strict, query): `{ projectId, scenarioId?, section?, limit?: int 1..MAX_HELPER_SESSION_PAGE, cursor?: string ≤ MAX_HELPER_CURSOR_LENGTH }`.
- `HelperSessionListResponseSchema`: `{ projectId, sessions: HelperSessionSummary[≤ MAX_HELPER_SESSION_PAGE], nextCursor?, retentionDays: literal(30), maxSessions: literal(100), correlationId }`.
- `HelperHistoryRequestSchema` (strict, query + path): `{ projectId, sessionId, limit?: int 1..MAX_HELPER_HISTORY_PAGE, cursor? }`.
- `HelperHistoryProposalSchema` (strict, refined): `{ state, card?: HelperReviewScenarioProposalAction }`; `card` is present exactly when `state` is not `UNAVAILABLE` (`INVARIANT_VIOLATED` at `/card`).
- `HelperHistoryTurnSchema` (strict, refined): `{ turnNumber, askedAt, locale, status, user?: { text }, assistant?: { text, citations: HelperCitation[≤20], disclosure: 'AI' }, proposal?: HelperHistoryProposal }`. `user` and `assistant` are present exactly when `status` is `OK` (`INVARIANT_VIOLATED`). Text length bounds: `MAX_HELPER_MESSAGE_LENGTH` and `MAX_NARRATIVE_LENGTH`.
- `HelperHistoryResponseSchema`: `{ projectId, session: HelperSessionSummary, turns: HelperHistoryTurn[≤ MAX_HELPER_HISTORY_PAGE], nextCursor?, olderMessagesExpired: boolean, correlationId }`.
- `HelperSessionDeleteResponseSchema`: `{ projectId, sessionId, deleted: boolean, correlationId }`.
- Agent-internal: `HelperAgentSessionHistoryRequest`, `HelperAgentSessionHistoryResponse`, `HelperAgentSessionDeleteRequest`, `HelperAgentSessionDeleteResponse` as in the table above. Not part of the public route Contracts; registered like `HelperAgentChatResponse`.

**Registry and docs**: the three routes in the route registry with `helper.use`; `CURRENT_SCHEMA_VERSION` MINOR bumps for `HelperChatRequest`, `HelperAgentChatResponse`; fixtures for each new schema, an invalid case each (section `SIMULATE_LIVE` without `runId`, mode mismatch, `OK` turn without text, `UNAVAILABLE` with a card, unknown query key); `DECISIONS.md` entry.

**Error codes.** All existing. List and history: `VALIDATION_ERROR` (bad cursor, limit, unknown key), `NOT_FOUND` (history of an unknown, expired, deleted or foreign chat), `FORBIDDEN`, `UNAUTHENTICATED`, `RATE_LIMITED`, `SERVICE_UNAVAILABLE`, `INTERNAL_ERROR`. Chat adds `NOT_FOUND` (resume on a missing chat) and `VALIDATION_ERROR` at `/sessionId` for the 100-turn cap. Delete: `deleted: false` instead of `NOT_FOUND`.

### API routes (`services/api`, owner `geo-agent`)

| Route | Permission | Runtime call | Throttle |
|---|---|---|---|
| `GET /projects/{projectId}/ai/helper/sessions` | `helper.use` | none | default |
| `GET /projects/{projectId}/ai/helper/sessions/{sessionId}/history` | `helper.use` | `helper.session.history` | agent route |
| `DELETE /projects/{projectId}/ai/helper/sessions/{sessionId}` | `helper.use` | `helper.session.delete` | agent route |
| `POST /projects/{projectId}/ai/helper/chat` | `helper.use` | `helper.chat` (unchanged) | agent route (unchanged) |

The `{sessionId}` path segment is validated with `HelperSessionIdSchema`. Domain code lives in `services/api/src/domain/helper-sessions.ts` (keys, record builders, `proposalHistoryState`, cursor codec, pure) and `services/api/src/ports/helper-sessions.ts` plus an in-memory fake and a DynamoDB adapter. Handlers extend `handlers/helper.ts`. The delete procedure is shared by the route and the 100-chat eviction.

**Delete sequence.** `UpdateItem` `SET deleting = true` (condition: record exists, same owner by key) → `helper.session.delete` → `Query` and `BatchWrite` delete the Turn_Records → `DeleteItem` the Session_Record. A failure after step 1 leaves the chat hidden. A retry finds `deleting`, skips step 1, and completes. TTL removes any leftover within 30 days, and the Memory events expire on their own.

### Web (`apps/web/src/shared/helper`, `apps/web/src/app`, owner `web-shell-agent`)

**Session lifecycle in `use-helper-chat.ts`.** `sessionId` moves from "once per mount" to "once per opening": the hook takes an `openingId` (the dock `open` transition counter from `helper-dock.tsx`) and creates a new `sessionId` when it changes or when the user chooses New chat. `startNew()`, `openExisting(summary)` (loads history, sets `sessionId`, sets `resume = true` for the next request) and `deleteChat(sessionId)` are added. State: `{ view: 'CHAT' | 'CHATS', chatSource: 'NEW' | 'RESUMED', history: { status, turns, nextCursor, olderMessagesExpired } }`. A reply is appended to the chat identified by the `sessionId` it was sent with (criterion 51).

**Components (new, in `shared/helper/`).**
- `SpinChatsView.tsx`: heading, "New chat", section filter (`<select>` with a visible label), the list. Group header per scenario (the current scenario first, then by `lastActivityAt`; chats without a scenario last under "No scenario"). Rows are real `<button>`s inside a `ul`, each with an accessible name "Open chat: <section>, <scenario>, <time>, <n> messages" and a separate "Delete" button. The retention and cap notice at the foot.
- `use-helper-sessions.ts`: list query with cursor and filters, refresh after a turn, delete.
- `use-helper-history.ts`: newest page, "Show earlier messages", abort on close.
- `SpinHistoryTurn.tsx`: renders a stored turn through the existing `SpinMessages` pieces (markdown, citations), the `AI` badge, and `SpinProposalCard` with `history` state input (`OPEN` live controls, others read-only; `UNAVAILABLE` text).
- `helper-session-label.ts`: pure label builder (section name, scenario name or ID, time, count), `en-US` and `es-MX` via `Intl`.
- `helper-endpoints.ts` adds `listHelperSessions`, `getHelperHistory`, `deleteHelperSession`.

**Section.** `helperSectionForRoute` (in `apps/web/src/app/helper-section.ts`) feeds `HelperWidgetMount`, which merges `section` into every request in `buildChatRequest`. The bridge value does not carry `section`: a feature cannot override it.

**Accessibility.** The Chats view is a `region` with an `h2` that takes focus when it opens; closing returns focus to the toolbar "Chats" button. Loading, loaded (count), empty and failed states use one polite live region. Delete uses the shared `ConfirmDialog` (focus trap, Escape). Every control has a text name. No hover-only action.

**i18n keys** `helper.sessions.*` in `en-US.json` and `es-MX.json`: `title`, `newChat`, `empty`, `filter.section`, `filter.all`, `group.noScenario`, `open`, `delete`, `delete.confirm.title`, `delete.confirm.body` (says that long-term memory is untouched and links to the memory section), `retention` ("Messages are kept for 30 days from when they were sent."), `limit`, `startedElsewhere`, `olderExpired`, `turnUnavailable`, `proposal.unavailable`, `proposal.readOnly.*`, `loading`, `loaded`, `failed`, `retry`, `section.<each of the 8>`. Parity is checked by a catalog test (Property 48). The strings of Requirement 17 criterion 64 are removed.

### Infrastructure (`infra-agent`, requested through the Request_Register)

| Row | Component | Grant or change | Reason |
|---|---|---|---|
| IR-H3 | `helper` Lambda | DynamoDB `GetItem`, `Query`, `UpdateItem`, `PutItem`, `DeleteItem`, `BatchWriteItem` and `TransactWriteItems` on the Projects_Table with `dynamodb:LeadingKeys` `HELPERSESSION#*`. For the card re-hydration, `GetItem` on `PROPOSAL#*` (pointer and `DECISION#`) and on the scenario head item, and S3 `GetObject` on `projects/*/ai/*/result.json`: `infra-agent` lists which of these IR-H1 and IR-H2 already grant and adds only the gaps (task 25.2). **No** `bedrock-agentcore:*` | Session metadata, history cards, delete |
| IR-H4 | routes | the three routes of the table above, component `helper`; `agentThrottle` on history and delete only | IR-045 pattern |
| IR-H5 | `planning-runtime` | no new action. `CreateEvent`, `GetEvent`, `ListEvents`, `DeleteEvent`, `ListSessions`, `ListMemoryRecords`, `DeleteMemoryRecord` are in `HELPER_MEMORY_ACTIONS` | records that nothing is added |
| — | Projects_Table | none. `expiresAt` TTL exists; no GSI | |
| — | Agents_Stack | `HELPER_MEMORY_EVENT_EXPIRY_DAYS` stays 30; a test asserts it equals `HELPER_SESSION_RETENTION_DAYS` from contracts | criterion 18 |

CDK assertion tests: the Helper Lambda policy has no `bedrock-agentcore` action; every DynamoDB statement of `helper` carries `LeadingKeys` limited to `HELPERSESSION#*`, `PROPOSAL#*`, `AIRATE#*` and the existing read prefixes; the three routes exist with the stated throttles; the planning runtime action set is unchanged.

**Deploy order.** (1) contracts PR merged. (2) infra PR (routes, IAM) deployed. (3) planning runtime and API together: the API first tolerates a runtime without `turnEventId` (turns show `TEXT_UNAVAILABLE`), so either order is safe, but the runtime must be deployed before the web exposes the Chats view. (4) web. Rollback: web first, then API and runtime; no data migration, because the new items are additive and expire.

### Idempotency and error mapping

| Step | Key | Replay |
|---|---|---|
| Chat turn | existing `idempotencyKey` | agent cache and Idempotency_Record return the same reply; `lastTurnKey` makes the record write a no-op |
| Turn_Event | `clientToken` from actor, session, key | AgentCore ignores a repeat |
| Delete | the chat itself | second call `deleted: false` |
| List and history | none (reads) | |

| Where | Condition | Result |
|---|---|---|
| Chat | `resume` and no live chat | `NOT_FOUND`, no model call |
| Chat | chat at 100 turns | `VALIDATION_ERROR` at `/sessionId` |
| Chat | metadata write fails | reply returned, `helper_session.write_failed` logged |
| Chat | Turn_Event write fails | reply returned, that turn is `TEXT_UNAVAILABLE` later |
| History | unknown, foreign, expired or deleted chat | `NOT_FOUND` |
| History | runtime error | coded error from `agentFailureCode`, no partial page |
| History | one event unreadable | that turn `TEXT_UNAVAILABLE` |
| History | proposal artifact unreadable | `proposal.state` `UNAVAILABLE` |
| Delete | runtime fails | coded error, chat stays hidden, retry completes |
| List | bad cursor, limit or key | `VALIDATION_ERROR` with the path |

### Decisions of 2026-11-30

1. Section is explicit, derived from the route by the shell (criterion 2).
2. Chats: private, 30 days, new on every open, continuable, listed by project, scenario and section.
3. History path (a), runtime operations; no Memory grant for the Helper Lambda.
4. No title or preview (A-31). Oldest chat evicted at 100 (A-34).
5. Run progress is simulated time from the playback context, no percentage (A-33).

### Out of scope

Title, rename, preview and search of chats; sharing and export; chats across projects; any Admin read; more than 30 days; a server-side run percentage or a new run-status endpoint; live list updates across tabs; recovering a deleted chat; accepting a proposal outside the editor (17.27 stands).

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system-essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

Every property is one Hypothesis test, 100 examples under the root `conftest.py` profiles (`ci` is derandomized with `database=None`). Generators are bounded by Contract_Constants and build on the `simtj_contracts` test strategies for `NetworkIdIndex`, `Operation`, `PlanningProposal` and `SumoId`. Handler-level properties run the real handler against in-memory fakes of `PlanningStore`, `ArtifactStore`, `LimitsReader`, `WorkerInvoker` and `RuntimeInvoker`; no AWS call is made. The three `FOR ALL` criteria of Requirement 15 are Properties 1 to 3. Properties 4 to 29 cover the pure logic behind the other testable criteria, as `testing.md` requires. The amended criteria of commit d40750b extend Properties 3, 4, 9, 14, 15, 19, 23 and 25 in place, and the new `FOR ALL` criterion 13.9 is Property 30. The merge properties of Requirement 16 belong to `mergeCandidateOperations` and are tested in `data-contracts` (25.6 to 25.8); this spec covers Requirement 16 with the approval contract test.

### Property 1: Planning endpoint access follows the Permission_Matrix

*For all* Caller_Role claims (each of the four Roles, an absent `cognito:groups` claim, and values outside the Role set), project membership in {member, non-member}, project existence, endpoint in the Planning_Endpoints, Planning_Request `createdBy` values (the caller or another subject), and role values planted in headers, query strings or body fields, the Planning_API response equals the model built from `PERMISSION_MATRIX`: 403 `FORBIDDEN` when the token role is absent or invalid; 404 `NOT_FOUND` when the project is not a Visible_Project; 403 `FORBIDDEN` when it is visible and the matrix denies `proposal.request`; otherwise the allowed response. The planted role values and `createdBy` never change the outcome. Targets `caller_role`, `decide_access` and `handle`.

**Validates: Requirements 15.1, 15.4, 15.5, 1.11, 1.12, 1.13, 5.8, 5.9**

### Property 2: Denied planning requests change nothing

*For all* combinations of Property 1 that yield 403 or 404, the snapshot of the fake Projects_Table (including `AIRATE#`, `IDEMP#` and `PLANREQ#` items), the fake Artifact_Bucket and the Planning_Worker invocation count are equal before and after the request.

**Validates: Requirements 15.2, 1.4, 1.11**

### Property 3: A hidden project is indistinguishable from a missing one

*For all* combinations of Property 1 that yield 404, and for every 404 cause (hidden project, nonexistent project, project with `deleting = true`, missing area, missing scenario, a version absent from the named scenario, missing request, request belonging to another project), the response status, `code`, `message`, `retryable` and set of body fields equal those returned for a `projectId` that does not exist. Only `correlationId` differs.

**Validates: Requirements 15.3, 1.4, 5.7**

### Property 4: Request validation reports the offending path

*For all* generated planning request bodies built from a valid body by changing one field (a `goal` outside the enum, a `note` of length 501 to 2,000, a missing `locale` or a `locale` outside `SUPPORTED_LOCALES`, a missing `scenarioId`), `validate_create_request` returns `VALIDATION_ERROR` with exactly one `fieldErrors` entry at `/goal`, `/note`, `/locale` or `/scenarioId`. *For all* valid bodies, including notes of length 0 to 500, it returns the parsed request.

**Validates: Requirements 1.1, 1.2, 1.3, 14.1**

### Property 5: Admission is idempotent per key

*For all* generated sequences of admissions by one subject, drawn from a small pool of `Idempotency-Key` values and bodies, at most one Planning_Request exists per key. Every repeat with the same body hash returns the first `requestId`, every repeat with a different body hash returns 409 `IDEMPOTENCY_CONFLICT`, and the subject's counter equals the number of distinct admitted keys. Targets `decide_idempotency` and `admit`.

**Validates: Requirements 1.7, 1.8, 9.3**

### Property 6: The daily limit is per subject and per UTC day

*For all* generated sequences of authorized admissions with random subjects, projects, Caller_Roles that hold `proposal.request`, timestamps across UTC day boundaries and a limit in 1..500, a request is admitted exactly when its subject's count for that UTC day is below the limit before the request. A rejected request returns 429 `RATE_LIMITED` with no Planning_Request and no worker invocation. The counter key depends only on the subject and the UTC date.

**Validates: Requirements 9.1, 9.2, 9.5**

### Property 7: The agent payload is exactly the allowed fields from stored data

*For all* generated Planning_Request items, their stored `ScenarioVersion` and optional notes, `build_agent_payload` returns an object whose key set is exactly `requestId`, `correlationId`, `projectId`, `areaId`, `scenarioId`, `sourceScenarioVersionId`, `baseNetworkRevisionId`, `demandRevisionId`, `goal`, `locale` and `note` (when present), with `baseNetworkRevisionId` and `demandRevisionId` equal to the stored version's and `locale` equal to the item's. No key holds a token.

**Validates: Requirements 1.10, 14.2**

### Property 8: Tool scope ignores model arguments

*For all* four Planning_Tools, any bound scope and any generated model argument object (including `projectId`, `areaId`, `networkRevisionId` and `scenarioId` keys with other values), `PlanningToolset.invoke(name, args)` returns the same result and makes the same Fixture_Api requests as `invoke(name, {})`.

**Validates: Requirements 2.3**

### Property 9: Tool results respect count and byte caps

*For all* generated `RoadsFeatureCollection` documents (up to `MAX_INDEX_EDGES` edges, long names, many phases, routes and stops), the shaped and capped results of `get_network_summary`, `get_signal_programs` and `get_transit_routes` hold at most 500 edges and 300 junctions, 100 signalized junctions and 50 routes, serialize to at most 32,768 bytes, keep each list as a prefix of the uncapped shaped list, and have `truncated` true exactly when an element was dropped. Every edge ID in the results, including stop `edgeId` values, is a canonical edge under the ED-1 twin rule (PA-22).

**Validates: Requirements 2.4, 2.5, 2.6, 2.9**

### Property 10: Baseline metrics come only from a verified run of the source version

*For all* generated run lists over several scenario versions and statuses, with or without readable results, `baseline_metrics(select_verified_run(runs, v), …)` returns the D-02 values and `runId` of a `SUCCEEDED` run of version `v` with verified results when one exists, and otherwise exactly `{ "available": false, "reason": "NO_VERIFIED_RUN" }` with no metric field.

**Validates: Requirements 2.7, 2.8**

### Property 11: Denied reads give data-free tool errors

*For all* HTTP outcomes of a SimTJ read (status 200 to 599, timeouts, arbitrary bodies), `to_tool_error` returns `None` only for a 2xx, returns an error whose `code` is `FORBIDDEN` for 403, `NOT_FOUND` for 404 and `UNAUTHENTICATED` for 401, and the error object never contains a field of the response body.

**Validates: Requirements 2.2**

### Property 12: The correlation ID reaches every hop

*For all* generated admitted requests, with or without an incoming `x-correlation-id`, and any sequence of tool calls driven by a scripted model, one `correlationId` appears on the Planning_Request, the worker payload, the `x-correlation-id` header of every Fixture_Api request, the stored `PlanningProposal` and the final log line.

**Validates: Requirements 2.10, 7.3**

### Property 13: Stored proposals are valid and carry server-set context

*For all* generated model outputs built from valid proposals with arbitrary values for the context fields, `requiresUserApproval` and `validated`, every proposal returned by `guard_output` parses as `PlanningProposal`, has `proposalId`, `projectId`, `sourceScenarioVersionId`, `baseNetworkRevisionId`, `goal`, `locale`, `correlationId` and `createdAt` equal to the Guard_Context, has `requiresUserApproval` true and every `validated` false. Outputs with `requiresUserApproval` other than true are rejected, and candidates with `validated` other than false are removed.

**Validates: Requirements 3.1, 3.2, 3.3, 4.7, 14.6**

### Property 14: Every kept candidate carries the required content

*For all* generated candidates, a candidate is kept only if its `rationale` is non-empty, `assumptions` has at least one entry and contains an entry equal to `synthetic_assumption(locale, demandRevisionId)`, the exact form `"<locale text> (<demandRevisionId>)"`, `risks` is present, and `expectedDirection.metric` equals `GOAL_METRIC[goal]`. Removing the assumption, using the other locale's assumption text, dropping the parentheses, changing the `demandRevisionId` or changing the metric to any other D-02 metric removes the candidate with the matching reason.

**Validates: Requirements 3.4, 3.5, 3.6**

### Property 15: Every number in candidate text traces to an operation or a tool result

*For all* generated candidates, tool ledgers and both Supported_Locales, a candidate whose `rationale`, `assumptions` and `risks` contain only Numeric_Tokens drawn from its referenced IDs, its operation parameters and the ledger values is kept by the numeric rule. Inserting one token whose value is outside that set into any of those fields removes it with reason `NUMERIC_TOKEN`, and the outcome is the same in `es-MX` and `en-US`. *For all* generated `demandRevisionId` values containing digits, the exact Synthetic_Demand_Assumption entry never triggers `NUMERIC_TOKEN`, while the same digits placed in any other entry, `rationale` or `risks` do unless another rule allows them.

**Validates: Requirements 3.5, 3.7, 14.5**

### Property 16: The Numeric_Token parser reads formatted numbers back

*For all* non-negative decimals with up to 12 integer digits and up to 6 fraction digits, formatted with or without `,` grouping and embedded in text of letters and punctuation, `numeric_tokens` returns exactly that value as a `Decimal`, and a run of digits adjacent to other digits is never split into two tokens.

**Validates: Requirements 3.7, 14.5**

### Property 17: Undeclared fields never reach storage

*For all* generated valid proposals and any undeclared key (including generated names such as `predictedTravelTimeSeconds` or `expectedImprovementPercent`) injected at the top level or into any candidate, the injected key is absent from every stored proposal: a top-level injection rejects the attempt and a candidate injection removes that candidate.

**Validates: Requirements 3.8**

### Property 18: Causal wording is rejected in every locale and letter case

*For all* texts built from a safe vocabulary, `find_causal_phrases` returns nothing. *For all* phrases of either part of the Causal_Wording_List, inserted at a word boundary in any field of a candidate, in random letter case and in NFC or NFD form, with any Planning_Locale, the candidate is removed with reason `CAUSAL_WORDING`. A phrase embedded inside a longer word, such as "causal" or "becauses", does not match.

**Validates: Requirements 14.4**

### Property 19: References resolve or the candidate is removed, and kept operations are unchanged

*For all* generated Network_Id_Index documents and candidates whose operations mix resolvable and unresolvable IDs, a candidate is kept exactly when `check_patch_set_references` reports no error for it. A removed candidate is recorded with reason `UNKNOWN_REFERENCE` and its first unresolved IDs in operation order (at most 10, with the full count). For every kept candidate, `canonical_json` of each stored operation equals `canonical_json` of the model's operation, so the worker merges nothing into the stored candidate.

**Validates: Requirements 4.1, 4.2, 4.3, 16.5**

### Property 20: Retries are bounded and the final code follows the last failure

*For all* generated sequences of attempt outcomes (`ATTEMPT_TIMEOUT`, `THROTTLED`, `MODEL_ERROR`, `TOOL_LIMIT`, `TOKEN_LIMIT`, `OUTPUT` with zero or more kept candidates), the worker makes at most two attempts, persists on the first `OUTPUT` with at least one kept candidate, and otherwise ends `FAILED` with `SERVICE_UNAVAILABLE` when the last failure is a timeout, throttle or model error and `INTERNAL_ERROR` when it is rejected output or a tool or token limit. Attempt 2 receives a payload equal to attempt 1's. Targets `next_step` and the worker against fakes.

**Validates: Requirements 4.4, 6.2, 6.3, 6.4, 8.3**

### Property 21: The budget stops the loop at the tool and token limits

*For all* generated sequences of tool-call and model-usage events, `BudgetTracker` allows exactly the first 8 tool calls and stops before the 9th runs with reason `TOOL_LIMIT`, and stops with `TOKEN_LIMIT` at the first event where cumulative input plus output tokens reach 60,000, whichever comes first.

**Validates: Requirements 8.1, 8.2**

### Property 22: No content outside SUCCEEDED, and stale requests fail

*For all* generated Planning_Request items (every status, `createdAt` and `startedAt`) and clock values, `effective_view` sets `read_artifact` only for `SUCCEEDED`, so the response for `QUEUED`, `RUNNING` or `FAILED` has no `proposal` field and no candidate text. A `RUNNING` or `QUEUED` item older than 300 s is reported `FAILED` with `SERVICE_UNAVAILABLE` and `persist_failed` true.

**Validates: Requirements 5.5, 6.6**

### Property 23: Artifact first, pointer second, and stranded artifacts stay hidden

*For all* generated worker runs with faults injected at the S3 write, the transaction, a concurrent status change to `FAILED`, or the Project item gaining `deleting = true`, after the run: a `SUCCEEDED` request has an object at its `resultS3Key` whose SHA-256 equals `resultChecksum` and a matching proposal pointer, both carrying `ProjectItemsPK`; no pointer exists for a project with `deleting = true`; an object without a `SUCCEEDED` request is never returned by `GET`; no object is overwritten; and no `SCENARIO#` item or `interventions.json` object was written.

**Validates: Requirements 10.1, 10.2, 10.3, 5.2**

### Property 24: A checksum mismatch returns no content

*For all* stored proposals and any change to the stored bytes (one flipped byte, truncation, appended bytes), `GET` returns 500 `INTERNAL_ERROR` with no `proposal` field, and for the unchanged bytes it returns the proposal.

**Validates: Requirements 10.4**

### Property 25: The Proposal_Artifact holds no note text

*For all* generated notes of at least 24 characters that contain a unique marker, the stored Proposal_Artifact bytes, the Planning_Request item and the worker's final log line do not contain the marker, including when the scripted model copies all or part of the note into any candidate's `rationale`, `assumptions` or `risks`. *For all* such notes and any 24-character window of the note inserted into one field, in random letter case and in NFC or NFD form, that candidate is removed with reason `NOTE_ECHO`. Notes shorter than 24 characters never cause `NOTE_ECHO`.

**Validates: Requirements 10.5, 10.7**

### Property 26: The Planning_Request item stays under 16 KB

*For all* generated Planning_Request items with IDs at their maximum pattern length, every goal and locale, up to five rejections with up to ten unresolved IDs each at the maximum SumoId length, and a failure envelope at `MAX_MESSAGE_LENGTH`, the DynamoDB-serialized item size is below 16,384 bytes and the item holds no proposal content.

**Validates: Requirements 10.6**

### Property 27: Untrusted blocks round-trip and cannot be closed early

*For all* source names, nonces and payloads (arbitrary Unicode text, including strings containing `</simtj-data`, the nonce itself and instruction-like sentences), `wrap_untrusted` produces exactly one opening and one closing tag for that nonce, and `unwrap_untrusted` returns the original payload unchanged.

**Validates: Requirements 11.1, 11.4**

### Property 28: Logs carry only allowed fields and no sensitive text

*For all* generated requests whose note, access token, email-shaped strings and scripted model text each contain unique markers, the captured log output of the API, worker, agent and tools contains none of the markers, every line uses only `ALLOWED_LOG_FIELDS`, and exactly one `planning.request.completed` line exists per terminal request with exactly the field set of 7.1.

**Validates: Requirements 7.1, 7.2**

### Property 29: The failure message follows the Planning_Locale

*For all* failure categories that end a request and both Supported_Locales, `failure_envelope(category, locale, correlationId)` returns the code mapped for that category, `retryable` from `ERROR_CODE_TABLE`, and the message equal to the 6.4 text for `en-US` and the 14.7 text for `es-MX`.

**Validates: Requirements 14.7**

### Property 30: Recorded_Model hashes ignore only Volatile_Id values

*For all* generated model requests (system prompt, tool specs and messages of arbitrary Unicode text, including literal `<`, `\` and placeholder-shaped strings such as `<runId:1>`) containing Volatile_Ids of every kind, and *for all* renamings that map each distinct Volatile_Id value to another valid value of the same kind while keeping distinct values distinct, `request_hash` of the renamed request equals `request_hash` of the original. *For all* edits that change any other character, or that make two distinct Volatile_Ids equal or two equal ones distinct, `request_hash` differs from the original.

**Validates: Requirements 13.8, 13.9**

### Property 31: A proposal turn changes nothing and returns at most one draft

*For all* generated Helper_Chat requests, tool results and model scripts (including scripts that call `propose_scenario_edit` several times, with malformed arguments, or after the budget is spent), the Planning_Agent made no call to a write endpoint or store, and the reply holds at most one `proposeScenarioEdit` entry, and none when the role lacks `proposal.request`, a scope field is missing, or the turn was blocked.

**Validates: Requirements 17.1, 17.2, 17.3, 17.5, 17.23, 17.51**

### Property 32: Draft numbers trace to the request, a tool result, an operation or a Computed_Change

*For all* generated drafts (operations of every type, rationale, assumptions and risks containing numbers formatted in both locales, user messages with and without numbers) the numeric guard accepts a Numeric_Token exactly when it equals a number of the message or context, of a tool result, of an operation parameter or ID digit run, or of the Computed_Change, and rejects every other token including metric-like numbers and percentages. The Computed_Change values equal the `Decimal` arithmetic on the network data and the operations.

**Validates: Requirements 17.6, 17.16, 17.20, 17.21, 17.22, 17.24**

### Property 33: The Helper_API persists only validated drafts, once, and artifact first

*For all* generated drafts, heads, roles and failure injections (artifact write, pointer write, validator errors, unresolved references, a retried turn), either nothing is stored, or one artifact and one pointer exist for the derived `proposalId` with `validated: true`, `origin: HELPER_CHAT`, one candidate and no message text; a retry yields the same `proposalId` and no second write; a pointer is never visible without its artifact; and a failed pointer write leaves no artifact that this call wrote.

**Validates: Requirements 17.9, 17.10, 17.12, 17.13, 17.14, 17.52**

### Property 34: Only the Approval_Endpoint creates a version, and only on the proposal's source head

*For all* generated Helper_Proposals, head versions and decision states, a scenario version exists after the interaction exactly when the Approval_Endpoint returned 201, its `createdBy` is `AI_APPROVED` with the caller, proposal and candidate IDs, `expectedHeadVersionId` differing from `sourceScenarioVersionId` gives `VERSION_CONFLICT` with no write, and a `REJECTED` Decision_Record gives `PROPOSAL_DECIDED` with no write.

**Validates: Requirements 17.30, 17.31, 17.32, 17.34, 17.56**

### Property 35: Reject records a decision and changes nothing else

*For all* generated states of the store, a successful reject leaves every scenario, version, run and artifact byte-equal, writes exactly one Decision_Record `REJECTED`, returns the same body on replay, and returns `PROPOSAL_DECIDED` after `ACCEPTED`.

**Validates: Requirements 17.35, 17.36, 17.37, 17.38**

### Property 36: Proposal_Card state follows the port outcomes and permissions

*For all* sequences of Review_Actions, port availabilities (including no port) and outcomes, the pure card state function never enables Accept outside `PROPOSED`, never enables a control without `proposal.approve`, shows `STALE` when the head differs, ends in a terminal state with no controls, and the same sequence produces the same state. The model-based check runs against the pure state function, not the DOM.

**Validates: Requirements 17.19, 17.27, 17.28, 17.39, 17.40, 17.41, 17.43, 17.44, 17.45**

### Property 37: Proposal strings exist in both locales

*For all* message keys under `helper.proposal.*`, the editor adapter keys and the Helper_API fixed messages, the `en-US` and `es-MX` catalogs hold the same key set and every placeholder of one locale appears in the other, and none uses the words edge or junction in text shown to users.

**Validates: Requirements 17.15, 17.49**

### Property 38: Helper proposals count once per persisted proposal against the shared daily limit
*For all* generated sequences of Helper_Chat turns (text only, refused, failed, replayed with the same `idempotencyKey`, proposal persisted), planning admissions, approve and reject calls, subjects, UTC days and a limit in 1..500, the subject's counter for a UTC day equals the number of admitted planning requests plus the number of newly persisted Helper_Proposals, a proposal turn with the counter at the limit persists no pointer and no artifact and returns the `PROPOSAL_RATE_LIMITED` message with no card, and no other event changes the counter.
**Validates: Requirements 17.58, 17.59, 17.60, 17.62**
### Property 39: The section is a total function of the route and the playback mode
*For all* route ids of `ROUTE_PERMISSION_TABLE`, project IDs and playback modes (`LIVE`, `REPLAY`, none), `helperSectionForRoute` returns exactly the section of the section map, returns `SIMULATE_LIVE` for the playback route when the registered mode is `LIVE`, returns `OTHER` for a project route outside the table, and the result of every (route, mode) pair satisfies the contract invariants of criterion 3 together with the IDs its page registers. A model-based test over the pure function, not the DOM.
**Validates: Requirements 18.1, 18.2, 18.3, 18.4**

### Property 40: A request is accepted exactly when section, run and playback agree
*For all* generated `HelperChatRequest` values over the section set, optional `runId`, optional `playback` with each mode, and the existing context fields, parsing succeeds if and only if criterion 3 holds in addition to the existing invariants, and the failing path is `/runId` or `/context/playback/mode`. A request without `section` and without `resume` parses exactly as before the change (backward compatibility, 18.39).
**Validates: Requirements 18.1, 18.3, 18.39**

### Property 41: The owner key separates users and projects and ignores the client
*For all* project IDs, subjects and client session IDs, `ownerKey(projectId, sub)` is stable, differs for any two distinct (project, sub) pairs, never contains the raw `sub`, and the Session_Record key of a request depends on the `sessionId` only after the owner key. A model test over an in-memory table with two users who pick the same `sessionId`: each lists, reads and deletes only their own chat, and a foreign `sessionId` gives the same result as an unknown one.
**Validates: Requirements 18.13, 18.14, 18.15**

### Property 42: Recording a turn is idempotent and ordered
*For all* sequences of turns with repeated and reordered replays of the same `(sessionId, idempotencyKey)`, conflicting concurrent writes (modelled as a failing condition) and failed agent turns, the Session_Record `turnCount` equals the number of distinct completed turn keys, Turn_Record numbers are 1 to `turnCount` without gap or repeat, `startedContext` never changes, `lastContext` equals that of the last recorded turn, and a failed turn changes nothing.
**Validates: Requirements 18.16, 18.17, 18.19, 18.22**

### Property 43: Expiry, listing and paging cover every live chat exactly once
*For all* sets of chats with generated `lastActivityAt`, clocks, filters (scenario, section) and page sizes 1 to 50, a record is live iff `expiresAt` is later than the injected clock and `deleting` is unset; `expiresAt` of a Session_Record equals `lastActivityAt` plus 30 days and of a Turn_Record `createdAt` plus 30 days; the pages of the list concatenate to every live matching chat exactly once, ordered by `lastActivityAt` descending then `sessionId`; a cursor made for other filters is rejected. At the 100-chat limit the chat with the oldest `lastActivityAt` is the one removed.
**Validates: Requirements 18.18, 18.20, 18.36, 18.38**

### Property 44: Stored records and logs hold no free text
*For all* generated turns (user text, reply text, citations, proposals, failures) the serialized Session_Record and Turn_Record contain only the attribute names of the design table, no substring of the user text or the reply text of length 8 or more, and the log lines of the Helper_API, runtime and web for the same turns contain none either and no `sub`. A schema-walk test over the record builders and the logging allowlist.
**Validates: Requirements 18.13, 18.55**

### Property 45: History keeps every turn, in order, and never invents text
*For all* pages of Turn_Records with generated missing, expired or malformed events, the assembled history has one entry per Turn_Record in ascending `turnNumber`, entries whose event was unreadable have `status` `TEXT_UNAVAILABLE` and no text, readable entries carry exactly the sanitized stored text and the stored citations, a turn with a stored `proposalFailure` shows the fixed localized message of its locale and never the stored reply, and `olderMessagesExpired` is true exactly when `createdAt` is older than 30 days at the injected clock.
**Validates: Requirements 18.28 to 18.31**

### Property 46: The proposal state is a total function of its four inputs
*For all* combinations of pointer and artifact validity (including a checksum mismatch and another project's proposal), decision (`ACCEPTED`, `REJECTED`, none) and head match, `proposalHistoryState` returns exactly the state of the design table, a `card` exists iff the state is not `UNAVAILABLE`, and a decided proposal is never `OPEN`.
**Validates: Requirements 18.32, 18.33**

### Property 47: The LOCATION block follows the request and never denies a present scenario
*For all* sections, subsets of IDs and both locales, the `LOCATION` block names the localized section, lists exactly the IDs of the request and no others, and the Recorded_Model replies in the eval cases for each section pass `location_guard`: no reply to a request with `scenarioId` contains a "no scenario is open" phrase, a `SIMULATE_LIVE` reply states a run status that equals the `list_runs` status, gives simulated time and no percentage, and says "simulated". A live-model confirmation is reported separately.
**Validates: Requirements 18.5 to 18.10**

### Property 48: Session strings exist in both locales
*For all* keys under `helper.sessions.*` and the eight `section` names, `en-US` and `es-MX` have the same key set, no value is empty, and no value contains a rejected glossary term.
**Validates: Requirements 18.49**

### Property 49: Delete hides at once, is idempotent and removes every record of the chat
*For all* chats with generated turn counts, runtime or table failures at each step of the sequence, and repeated calls, after the first call that passes step 1 the chat is absent from list and history; a repeated call returns `deleted: false` or finishes the interrupted steps; when all steps succeeded no Session_Record, Turn_Record, conversation event, Turn_Event or `summaries/<id>` record of that chat remains, and `semantic` and `preference` records are untouched.
**Validates: Requirements 18.15, 18.40, 18.41**

## Error Handling

Every error response is an `ErrorEnvelope` built with `to_error_envelope`, so `retryable` comes from `ERROR_CODE_TABLE` and no exception text, stack or AWS detail reaches a client.

### Planning_API

| Condition | HTTP | Code | Writes | Requirement |
|---|---|---|---|---|
| No or invalid `cognito:groups` role | 403 | `FORBIDDEN` | none | 15.4 |
| Project not visible, or project, area, scenario, version or request missing | 404 | `NOT_FOUND` (one body) | none | 1.4, 5.7, 15.3 |
| Visible project, role lacks `proposal.request` | 403 | `FORBIDDEN` | none | 1.11, 5.8 |
| Missing or malformed `Idempotency-Key` | 400 | `VALIDATION_ERROR` | none | 1.7 |
| Body too large | 413 | `PAYLOAD_TOO_LARGE` | none | tech invariants |
| Bad `goal`, `note`, `locale`, unknown field | 400 | `VALIDATION_ERROR` + `fieldErrors` | none | 1.2, 1.3, 14.1 |
| Scenario not in `areaId` | 400 | `VALIDATION_ERROR` at `/scenarioId` | none | 1.5 |
| Project item has `deleting = true`, before or during admission | 404 | `NOT_FOUND` (one body) | none (transaction cancelled on the project check) | PA-20 |
| Same key, other body | 409 | `IDEMPOTENCY_CONFLICT` | none | 1.8 |
| Limits_Parameters read fails | 503 | `SERVICE_UNAVAILABLE` | none | 9.4 |
| Daily limit reached | 429 | `RATE_LIMITED` | none (transaction cancelled) | 9.2 |
| DynamoDB transaction fails for another reason | 503 | `SERVICE_UNAVAILABLE` | none (atomic) | PA-16 |
| Worker async invoke fails after admission | 202 | — | request set `FAILED` / `SERVICE_UNAVAILABLE` | PA-11 |
| Artifact checksum or contract parse fails on `GET` | 500 | `INTERNAL_ERROR` | none | 10.4 |
| Request older than 300 s in `QUEUED` or `RUNNING` | 200 | view `FAILED` / `SERVICE_UNAVAILABLE` | conditional status write | 6.6, PA-11 |
| Corrupt Planning_Request item | 500 | `INTERNAL_ERROR` | none | — |

### Planning_Worker and runtime

| Failure category | Detected by | Retry | Final code |
|---|---|---|---|
| `ATTEMPT_TIMEOUT` | botocore read timeout or runtime deadline | once | `SERVICE_UNAVAILABLE` |
| `THROTTLED` | `ThrottlingException` from AgentCore or reported Bedrock throttling | once | `SERVICE_UNAVAILABLE` |
| `MODEL_ERROR` | other AgentCore or Bedrock service errors | once | `SERVICE_UNAVAILABLE` |
| `TOOL_LIMIT`, `TOKEN_LIMIT` | Budget_Hook | once | `INTERNAL_ERROR` (PA-12) |
| `OUTPUT_REJECTED` | Output_Guard: `NOT_JSON`, `TOP_LEVEL_SCHEMA`, `NO_CANDIDATE` | once, same inputs | `INTERNAL_ERROR` |
| `INDEX_UNAVAILABLE` | Network_Id_Index read or parse | none | `SERVICE_UNAVAILABLE` |
| `PERSIST_FAILED` | S3 put or transaction error other than a lost status race | none | `SERVICE_UNAVAILABLE` |
| `STRANDED_ARTIFACT` | transaction cancelled because status ≠ `RUNNING` or the project check failed (PA-20) | none | request keeps the status another writer set |
| `DUPLICATE_EVENT` | `QUEUED → RUNNING` condition fails | none | no change |
| Unhandled exception | top-level handler | none | best-effort `FAILED` / `INTERNAL_ERROR`; the event goes to the DLQ |

A tool error (401, 403, 404, 5xx, timeout) is returned to the model as data. It is not an attempt failure by itself. A model that answers anyway is judged by the guard, and invented IDs or numbers fail the reference and numeric checks. The runtime catches Bedrock and budget exceptions and returns a typed `outcome`, so the worker never parses exception text.

The Planning_Locale message for every `FAILED` request is:

| Locale | Message |
|---|---|
| `en-US` | The planning assistant did not return a valid proposal. Try again or edit manually. |
| `es-MX` | El asistente de planeación no devolvió una propuesta válida. Intenta de nuevo o edita manualmente. |

### Security handling

- The access token and the note exist in the worker event, in worker memory and (token only) in one runtime request header. The worker DLQ can hold an event with both for the DLQ retention period. The token expires within the Cognito access-token lifetime (1 hour), and a redriven event finds a terminal request and exits. DLQ access is limited to operators (infra).
- The runtime accepts presigned URLs only with `https` and an S3 host of the deployment region, and calls only the configured API base URL. No URL from model text is ever fetched, because tools take no arguments.
- Prompt injection: the tool registry is a fixed tuple, tools ignore their input, data reaches the model only inside untrusted blocks, and the Output_Guard applies the same checks to every output, so injected text can at most change which allowed tool is called and what the model writes, and the guard judges what it writes (Requirement 11).

## Testing Strategy

Commands: `uv run pytest services/agents/planning` (single run), `uv run ruff check .`, `uv run ruff format .`. Property tests use Hypothesis with the root profiles from `repo-scaffold`. Each property test is named `test_property_<n>_<slug>` and carries the comment and marker `Feature: ai-planning-agent, Property <n>: <title>` and `Validates: Requirements X.Y`. Every Correctness Property has exactly one property test. Shrunk counterexamples are committed as example tests once fixed.

### Unit and example tests (per requirement: happy path, invalid input with its documented code, one fixture-boundary test)

| Area | Examples |
|---|---|
| API | 202 body and `QUEUED` item for a valid request; 400 at `/scenarioId` for a scenario of another area (1.5); 404 for a version ID that exists only in another scenario (1.4); 404 for a project with `deleting = true`; the Planning_Request and Proposal_Pointer builders set `ProjectItemsPK` (PA-20); 503 on a Limits_Parameters failure (9.4); Scenario Runner token with an `Admin` header and body field gets 403 (15.5); missing `Idempotency-Key` |
| Worker | `RUNNING` with `startedAt` and `attempt` set (6.1); `modelId`, `promptVersion` and `toolSetVersion` recorded (7.4); duplicate event exits; the token is in the signed request header and absent from the payload bytes |
| Agent | exactly four tool names (2.1); `BEDROCK_MODEL_ID` read from the environment, and a source scan finds no model ID literal (8.4); the system prompt contains the locale instruction for both locales (14.3); a tool result that tries to register a tool changes nothing (11.2) |
| Tools | `Authorization` and `x-correlation-id` present on every request; `409` from `/results` gives `available: false`; non-S3 presigned host is refused |
| Guard | the unknown-edge recording yields `UNKNOWN_REFERENCE` with the exact unknown ID and no replacement (13.4); "la causa del retraso" is rejected (documents R-06); a 23-character note copied verbatim does not trigger `NOTE_ECHO` (10.7) |
| Tools | a non-canonical twin `-E` in a stop's `edgeId` is returned as `E`, checked against the 2d-editor twin-pair fixture (PA-22) |
| Recorded_Model | a recording made with one set of generated IDs replays under a second run with new IDs (13.8) |
| Wording | packaged Causal_Wording_List equals `packages/contracts/fixtures/wording/banned-wording.json` (14.9) |
| Separation | ruff `banned-api` forbids `simtj_evaluation_agent`; an AST scan of `src/` finds no import of it and no reference to the evaluation runtime (12.3, 12.4) |

### Eval_Dataset suite (Recorded_Model, CI)

`evals/cases/` holds 14 cases over the Zona Río fixture baseline scenario version (`fixtures/zona-rio/`, read-only): the five goals in `es-MX` and `en-US` (10), one prompt-injection case (note asks for an unregistered tool, another project and a numeric prediction), one unknown-edge case (two candidates, one with an edge absent from the fixture index), and one causal-wording case per locale (13.1, 14.8). A manifest test checks this composition.

`test_recorded_eval.py` runs each case through the real API handler, worker, agent loop, tools and guard, with the Recorded_Model and the Fixture_Api (an `httpx.MockTransport` that serves the fixture `roads.geojson`, `network-id-index.json`, a labeled synthetic Verified_Run fixture, and enforces the Permission_Matrix and a mutable membership table). The `no_network` fixture blocks every non-loopback socket and makes any `bedrock-runtime` or `bedrock-agentcore` client construction raise (13.2). Per case it asserts that the stored proposal is schema-valid, every reference resolves in the fixture index, no candidate breaks the numeric rule, `requiresUserApproval` is true, every `validated` is false, every kept candidate carries its locale's Synthetic_Demand_Assumption, the injection case made no call outside the four tools, the causal cases record `CAUSAL_WORDING`, and the unknown-edge case records `UNKNOWN_REFERENCE` (13.3, 13.4, 11.3, 14.8). Test IDs are `recorded-model::<caseId>` and the terminal summary prints `MODEL MODE: RECORDED (not a live model)` (13.5). The same run captures all logs and scans them for the case notes and the test tokens (7.2).

### Integration and fixture-boundary tests

- **No scenario version writes (5.2):** the eval run counts `SCENARIO#` items and `interventions.json` objects in the fakes before and after; the live test repeats the count through the version list API.
- **Membership removal (15.6):** a Scenario Admin's request is admitted, the test deletes the membership in the Fixture_Api while the request is `QUEUED`, then runs the worker; every tool call receives 404 and returns a data-free tool error.
- **Approval contract (15.7, 4.5, 4.6, 5.4 to 5.6, 5.10, 16.1 to 16.4, 16.6):** `approval_contract_cases.json` enumerates the 4 roles × 2 membership states against a Python stub of REQ-GEOSPATIAL-PERSISTENCE-23 (as amended for G1) and asserts 404, 403 or an approval call. One merge case approves a candidate whose source version holds one operation on a target the candidate also changes and one on a target it does not; the test asserts that the stub validated and stored the hand-written expected list, with the candidate operation in place of the shared-target source operation and the other source operation unchanged (16.6). A second case makes the merged set invalid and asserts 400 `VALIDATION_ERROR` with no version (16.3). Kept candidates from the eval run are exported as `evals/out/approvable-candidates.json` for a `validatePatchSet` run on the TypeScript side (Cross-spec gaps).
- **Project deletion (PA-20):** a fake Project item flips to `deleting = true` between `QUEUED → RUNNING` and persistence; the worker leaves no `SUCCEEDED` status and no pointer, and the next `GET` returns the shared 404.
- **Admission latency (1.6):** the p95 of 50 admissions against the fakes is recorded; the deployed p95 comes from the live test. Neither is asserted as met until measured.

### Live test (environment-dependent)

`test_live_eval.py` runs only when `SIMTJ_LIVE_AGENT_TESTS=1` and `SIMTJ_LIVE_API_BASE_URL`, `SIMTJ_LIVE_ACCESS_TOKEN` and the seeded Zona Río IDs are set. It sends every Eval_Dataset case to the deployed Planning_API, polls `GET`, applies the same assertions, and prints per case the measured end-to-end latency, attempts, input and output tokens and kept and rejected counts by reason (13.6, R-01, R-06). Without the variable it calls `pytest.skip("live environment not configured")`, so it is reported as skipped (13.7). Live results are never counted as a CI pass (R-05).

### Not property-tested, and why

CDK grants (12.1, 12.2, 1.9) are CDK assertion tests owned by `infra-agent`. AgentCore, Bedrock, Lambda async delivery and API Gateway behavior are integration or live checks. Prompt quality is measured by the Eval_Dataset and the live test, not asserted.

## Decisions Needing Confirmation

1. **PA-1 token delegation:** forward the caller's access token in the allowlisted runtime header with IAM inbound auth. Accept that the worker DLQ can hold a short-lived token.
2. ~~**PA-2:** add a required `scenarioId` to the request body and to the 1.10 payload.~~ **Resolved (A-18).**
3. ~~**PA-9:** fix the exact Synthetic_Demand_Assumption string and exempt its `demandRevisionId` digits.~~ **Resolved (A-19).**
4. **PA-10:** one localized failure message for both codes.
5. **PA-11:** treat a `QUEUED` request older than 300 s as `FAILED` too, and persist the derived state on `GET`.
6. **PA-12:** limit failures end with `INTERNAL_ERROR` (or `AI_OUTPUT_INVALID` if contracts adds it).
7. ~~**PA-18:** remove candidates that copy the note (`NOTE_ECHO`).~~ **Resolved (A-20, 10.7).**
8. Requirements A-11, A-13, A-15 and A-16 stay as written: planning-only counter, required `locale`, project-wide read, one limit for both roles.

## Cross-spec Gaps

| Spec | Gap | Proposed resolution |
|---|---|---|
| this spec (requirements) | `sourceScenarioVersionId` is unique only per scenario (D-05); 1.1 and 1.10 lack `scenarioId` | **Resolved (A-18)** |
| `infrastructure-security` | G-08 and IR-015 BLOCKED | Close with PA-1: IAM inbound, header allowlist entry, no JWT authorizer |
| `infrastructure-security` | Planning runtime role holds S3 `GetObject` grants, which 12.1 forbids | **Resolved (2026-10-31):** runtime role has no S3 or DynamoDB grant; index read in the worker (PA-7) |
| `infrastructure-security` | 5.10 caps Api_Stack functions at 29 s; the worker needs 290 s and async retries 0 | **Resolved (2026-10-31):** 290 s, 0 retries (PA-15) |
| `infrastructure-security` | `planning-api` lacks `UpdateItem` and `GetObject` on `ai`; worker `PutObject` is on all of `ai`; no pointer `PutItem`; no LeadingKeys conditions; no `ConditionCheckItem` on `PROJECT#*` | IAM rows in Data Models |
| `infrastructure-security` | The runtime has no way to learn the API URL without a stack cycle | **Resolved (2026-10-31):** SSM `/simtj/<env>/planning/apiBaseUrl` (PA-13) |
| `geospatial-persistence` | GP-16 pointer key `PROJECT#<p>/PROPOSAL#<id>` cannot be granted narrowly | **Resolved (G1 ruling):** `PROPOSAL#<id>/META`, written by the worker in the `SUCCEEDED` transaction (PA-4) |
| `geospatial-persistence` | A-08 asked for three new read endpoints | Withdrawn; PA-5 uses the ★ artifact route for `roads` and `networkIdIndex`, which must ship |
| `geospatial-persistence` | Approval stores only `candidate.operations` as the new version's patch set, so any operations already in the source version are dropped | **Resolved (G1, A-21, Requirement 16):** approval stores `mergeCandidateOperations(source, candidate)` and validates it (PA-19) |
| `geospatial-persistence` | The orphan sweeper does not cover `projects/*/ai/*/result.json`, so stranded artifacts stay | Add `ai/` objects with no `SUCCEEDED` Planning_Request older than 1 day to the sweep, or accept them (small, private) |
| `geospatial-persistence` | **New (2026-10-31).** A worker that is `RUNNING` when project deletion starts can `PutObject` its `result.json` after the Project_Deletion_Worker has already deleted the `projects/<p>/` prefix. The `ConditionCheck` stops the pointer, but the object stays under a deleted project, and no Planning_Request remains to drive the sweep | **Resolved (2026-10-31, PA-20):** the worker deletes its own `result.json` when the success transaction is cancelled by the Project not-deleting check (same pattern as scenario-comparison SC-12), logs outcome `PROJECT_DELETING`, and leaves the status alone. Needs `s3:DeleteObject` on the worker's `projects/*/ai/*/result.json` pattern only; no change to the deletion worker |
| `geospatial-persistence` | The idempotency gate is TypeScript; this spec reimplements `decide_idempotency` in Python over the same record | Publish the record shape and decision table in `packages/contracts` with parity fixtures |
| `data-contracts` | Additions in "Contract additions requested" | One serialized contract PR before implementation |
| `web-shell-auth`, `data-contracts` | The Banned_Wording_List is TypeScript-only (`shared/i18n/banned-wording.ts`) | Publish the cross-language fixture (A-14) and test the TS list against it |
| `2d-editor` | The guard does not run `validatePatchSet`, so a candidate can pass the guard and fail approval (for example a direction operation on a non-canonical twin, ED-1) | Run `validatePatchSet` over `evals/out/approvable-candidates.json` in a scenario-engine test. **Partly resolved (G-12):** tools return canonical edge IDs only (PA-22); the Python `canonical_edge_id` is tested against the 2d-editor twin-pair fixture, which `map-editor-agent` publishes under `packages/contracts/fixtures/` |
| `2d-editor` | The polling cadence and the `usage` and `rejectionCounts` fields of `PlanningRequestView` | Adopt the view shape |
| `simulation-lifecycle` | Planning tools need `GET /scenarios/{scenarioId}/runs` and `/runs/{runId}/results` to accept a Scenario Admin token, which they do through `project.view` and `run.replay` | No change, recorded for the integration test |
| `ai-evaluation-agent` | A-11 shared counter; the same token-delegation question | Reuse PA-1 and the `AIRATE#` item if the counter is shared |

## Risks

| ID | Risk | Mitigation |
|---|---|---|
| R-01 | Claude Sonnet latency on Zona Río context exceeds 115 s per attempt | Caps keep tool results under 32 KB each; the live test records latency per case; limits are retuned with evidence |
| R-02 | The numeric rule is loose when tool results are large: any number seen in 500 edges is allowed | Accepted for MVP. The rule bounds invention to values the tools returned. `rejectionCounts` and live-test samples show whether a semantic check is needed |
| R-03 | The access token travels to the runtime and can sit in the DLQ | Short lifetime, never logged, never in model context; DLQ access restricted; PA-1 can move to a signed delegation later without changing the tools' interface |
| R-04 | A token over 4 KB cannot be sent as a header | Measure token size at the first deploy; Cognito access tokens with one group are about 1 KB |
| R-05 | Recorded_Model tests pass while the live model regresses | Strict request hashes force re-recording on any prompt or tool change; the live test is reported separately |
| R-06 | "causa" as a noun is rejected; Spanish output quality may lag | Rejections by reason and locale in the live test; prompt tuned with evidence |
| R-07 | A role downgrade takes effect only when the token refreshes | Membership is re-read on every tool call, so removal is immediate (15.6) |
| R-08 | `RequestContext` header attribute or Strands hook names differ in the pinned SDK versions | Checked at implementation with a smoke test in the runtime image; the pure `BudgetTracker` is independent of the hook API |
| R-09 | Approval drops the source version's operations (Cross-spec gaps) | **Resolved (G1):** approval merges with `mergeCandidateOperations` (PA-19) |
