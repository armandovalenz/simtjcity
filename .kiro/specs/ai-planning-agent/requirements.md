# Requirements Document

## Introduction

`ai-planning-agent` delivers the planning product agent: a Python 3.12 Strands agent on Amazon Bedrock AgentCore Runtime that proposes candidate patch sets for a scenario version toward a stated goal. The planning agent reads network, signal, transit and verified baseline metric data through read-only tools, and returns a `PlanningProposal` that changes nothing. A proposal becomes a scenario version only after mechanical validation and explicit human approval through a separate endpoint.

- **Owner:** `planning-agent` (development agent).
- **Owned paths (per `structure.md`):** `services/agents/planning/**`.
- **Consumes read-only:** `packages/contracts` (`PlanningProposal`, `PatchSet` operation schemas, `NetworkIdIndex`, `ErrorEnvelope`, Contract_Constants, Key_Builder); the SimTJ read APIs in `services/api` (network revision data, scenario versions) and `services/simulation` (run status and result manifests); the `validatePatchSet` interface exported by `packages/scenario-engine`; the Limits_Parameters and Agents_Stack defined by `infrastructure-security`; the Zona Río fixture in `fixtures/zona-rio/`.
- **Depends on:** `data-contracts`, `2d-editor` (Patch_Set_Validator), `geospatial-persistence` (version API, Network_Id_Index), `infrastructure-security` (Agents_Stack, Api_Stack permissions, Limits_Parameters), `simulation-lifecycle` (verified result manifests).
- **AI-DLC wave:** Wave 5 (`docs/AIDLC_SPEC_MAP.md`). **Exit gate G5:** proposal approved and mechanically validated into a scenario version.
- **Merge rule:** the owned path is not a shared file. Changes this spec needs in `packages/contracts` go through a serialized `contracts-agent` PR merged first. Changes in `infrastructure/cdk/**` go through `infra-agent` as a Request_Register row.

**Out of scope:**

- Run comparison, comparability gate and metric deltas. These belong to `scenario-comparison`.
- Interpretation of completed runs. This belongs to `ai-evaluation-agent`.
- The Approval_Endpoint implementation and the `createdBy: AI_APPROVED` write path in the Version_Service. This spec defines them as consumed interfaces; see Assumptions A-03 and A-04.
- The proposal review UI. No spec currently owns it; see Assumptions A-05.
- CDK resources, IAM roles and AgentCore runtime provisioning. These belong to `infrastructure-security`.
- The Patch_Set_Validator rules themselves. These belong to `2d-editor`.

## Glossary

- **Planning_Agent**: The Strands agent deployed to the planning AgentCore runtime, with code under `services/agents/planning/agent/`.
- **Planning_API**: The API Gateway Lambda handlers under `services/agents/planning/api/` for `POST /projects/{projectId}/ai/planning-requests` and `GET /projects/{projectId}/ai/planning-requests/{requestId}` (Assumptions A-02).
- **Planning_Worker**: The asynchronously invoked Lambda under `services/agents/planning/worker/` that calls `InvokeAgentRuntime`, runs the Output_Guard and persists the Proposal_Artifact.
- **Planning_Tools**: The fixed set of read-only tools registered on the Planning_Agent: `get_network_summary`, `get_signal_programs`, `get_transit_routes` and `get_baseline_run_metrics`.
- **Output_Guard**: The deterministic Python module under `services/agents/planning/guard/` that checks model output against the `PlanningProposal` Contract, the Network_Id_Index and the numeric-token rule before any proposal is stored.
- **Planning_Request**: The DynamoDB item in the Projects_Table that records one planning request: `requestId`, `projectId`, `areaId`, `sourceScenarioVersionId`, `goal`, `status`, `correlationId`, `resultS3Key`, timestamps and failure category.
- **Planning_Request_Status**: One of `QUEUED`, `RUNNING`, `SUCCEEDED` or `FAILED`. This is not the run lifecycle.
- **Proposal_Artifact**: The S3 object `projects/{projectId}/ai/{requestId}/result.json` holding one validated `PlanningProposal`.
- **Planning_Note**: The optional free-text user note sent with a planning request, at most `MAX_PLANNING_NOTE_LENGTH` (500) characters (Assumptions A-07).
- **Approval_Endpoint**: The consumed endpoint `POST /projects/{projectId}/ai/proposals/{proposalId}/candidates/{candidateId}/approve`, owned outside this spec, that runs the Patch_Set_Validator and creates a scenario version.
- **Patch_Set_Validator**: `validatePatchSet(patchSet, networkContext)` as defined in `.kiro/specs/2d-editor/requirements.md`.
- **Network_Id_Index**: The `NetworkIdIndex` Contract listing the edge, junction, signal, phase, transit stop and transit route IDs of one network revision, as defined in `.kiro/specs/geospatial-persistence/requirements.md`.
- **Verified_Run**: A run with status `SUCCEEDED` whose result manifest passed checksum and required-file validation in `simulation-lifecycle`.
- **Expected_Direction**: The qualitative per-candidate statement `{ "metric", "direction" }`, where `metric` is the D-02 metric matching the goal and `direction` is `DECREASE`, `INCREASE` or `UNCERTAIN` (Assumptions A-06).
- **Numeric_Token**: Any maximal run of digits, with optional decimal point, in a candidate's `rationale`, `assumptions` or `risks` text.
- **Recorded_Model**: A deterministic model stand-in that replays stored Bedrock responses keyed by request fixture, used in CI.
- **Eval_Dataset**: The fixed set of Zona Río planning goals and assertions under `services/agents/planning/evals/`.
- **Owner_Subject**: The Cognito `sub` claim validated by the API Gateway authorizer (D-03).
- **Owned_Resource**, **Idempotency_Record**: As defined in `.kiro/specs/geospatial-persistence/requirements.md`.
- **Projects_Table**, **Artifact_Bucket**, **Limits_Parameters**, **Agents_Stack**, **Api_Stack**, **Request_Register**: As defined in `.kiro/specs/infrastructure-security/requirements.md`.
- **Contract**, **Contract_Constants**, **Key_Builder**, **Error_Envelope**: As defined in `.kiro/specs/data-contracts/requirements.md`.
- **study area**, **network revision**, **demand revision**, **scenario version**, **patch set**, **operation**, **run**, **baseline**, **candidate**, **result manifest**, **edge**, **junction**: As defined in `.kiro/steering/glossary.md`. In this spec a candidate is one candidate patch set inside a `PlanningProposal`.

## Requirements

### Requirement 1: Proposal request admission (REQ-AI-PLANNING-AGENT-01, P1)

**User Story:** As a planner, I want to ask for proposals toward a stated goal on one of my scenario versions, so that I get candidate patch sets grounded in that exact network revision.

#### Acceptance Criteria

1. WHEN an authenticated user sends `POST /projects/{projectId}/ai/planning-requests` with `areaId`, `sourceScenarioVersionId`, `goal` and an optional `note`, THE Planning_API SHALL validate the body against the planning request Contract from `packages/contracts` (Assumptions A-06).
2. THE Planning_API SHALL accept `goal` only from the `PlanningProposal` goal enum `reduce_travel_time`, `reduce_waiting_time`, `reduce_total_delay`, `increase_throughput` and `reduce_stops`, and IF `goal` is outside the enum, THEN THE Planning_API SHALL return HTTP 400 with code `VALIDATION_ERROR` and a `fieldErrors` entry with path `/goal`.
3. IF `note` exceeds `MAX_PLANNING_NOTE_LENGTH` characters, THEN THE Planning_API SHALL return HTTP 400 with code `VALIDATION_ERROR` and a `fieldErrors` entry with path `/note`.
4. IF the project, study area or scenario version is not an Owned_Resource of the Owner_Subject, THEN THE Planning_API SHALL return HTTP 404 with code `NOT_FOUND` and invoke no AgentCore runtime.
5. IF the `sourceScenarioVersionId` does not belong to a scenario in the given `areaId`, THEN THE Planning_API SHALL return HTTP 400 with code `VALIDATION_ERROR` and a `fieldErrors` entry with path `/sourceScenarioVersionId`.
6. WHEN the request is admitted, THE Planning_API SHALL write a Planning_Request with status `QUEUED` using a conditional write on `requestId`, invoke the Planning_Worker asynchronously, and return HTTP 202 with `requestId`, `status` and `correlationId` within 3 seconds measured at p95 in the integration test.
7. THE Planning_API SHALL require an `Idempotency-Key` header, and WHEN a request repeats the key with the same body hash, THE Planning_API SHALL return the original `requestId` and create no second Planning_Request.
8. IF a request repeats an `Idempotency-Key` with a different body hash, THEN THE Planning_API SHALL return HTTP 409 with code `IDEMPOTENCY_CONFLICT`.
9. THE Planning_API SHALL be reachable only through API Gateway with the Cognito authorizer, and THE Planning_Agent runtime SHALL accept invocations only from the Planning_Worker role, so that no browser calls `InvokeAgentRuntime` directly.
10. THE Planning_Worker SHALL send the Planning_Agent only `requestId`, `correlationId`, `projectId`, `areaId`, `sourceScenarioVersionId`, `baseNetworkRevisionId`, `demandRevisionId`, `goal` and `note`, where `baseNetworkRevisionId` and `demandRevisionId` are read server-side from the stored `ScenarioVersion`.

### Requirement 2: Tool grounded context (REQ-AI-PLANNING-AGENT-02, P1)

**User Story:** As a planner, I want the planning agent to reason only over my authorized network data, so that proposals reference real edges and junctions of my study area.

#### Acceptance Criteria

1. THE Planning_Agent SHALL register exactly the four Planning_Tools and no other tool.
2. THE Planning_Tools SHALL call SimTJ read APIs with the caller's authorization scope (Assumptions A-08), and IF a SimTJ API returns HTTP 403 or 404, THEN THE Planning_Tools SHALL return a tool error result with that code and no data.
3. THE Planning_Tools SHALL bind `projectId`, `areaId` and `networkRevisionId` from the invocation context and SHALL ignore any scope identifier supplied in model-generated tool arguments.
4. WHEN `get_network_summary` is called, THE Planning_Tools SHALL return at most 500 edges and 300 junctions of the bound network revision, each with its ID and the attributes defined in the tool schema, plus a `truncated` flag set to true when more exist.
5. WHEN `get_signal_programs` is called, THE Planning_Tools SHALL return at most 100 signalized junctions with their phase IDs and base phase durations from the bound network revision.
6. WHEN `get_transit_routes` is called, THE Planning_Tools SHALL return at most 50 transit routes with their ordered stop IDs and headways, and the stop IDs with their edge IDs.
7. WHEN `get_baseline_run_metrics` is called, THE Planning_Tools SHALL return D-02 metric values only from a Verified_Run of the `sourceScenarioVersionId`, with that run's `runId`.
8. IF no Verified_Run exists for the `sourceScenarioVersionId`, THEN `get_baseline_run_metrics` SHALL return `{ "available": false, "reason": "NO_VERIFIED_RUN" }` and no metric value.
9. THE Planning_Tools SHALL cap every serialized tool result at `TOOL_MAX_RESPONSE_BYTES` (32,768), and IF a result would exceed the cap, THEN THE Planning_Tools SHALL truncate list fields, set `truncated` to true and stay under the cap.
10. THE Planning_Tools SHALL propagate `correlationId` in the `x-correlation-id` header of every SimTJ API call.

### Requirement 3: Structured proposal (REQ-AI-PLANNING-AGENT-03, P1)

**User Story:** As a planner, I want each proposal in a fixed structure with reasons, assumptions and risks, so that I can judge candidates without being given invented outcomes.

#### Acceptance Criteria

1. WHEN the Planning_Agent returns output, THE Output_Guard SHALL validate the output against the `PlanningProposal` Contract with the Pydantic_Models before any storage.
2. THE Output_Guard SHALL accept only proposals with `requiresUserApproval` equal to `true` and every candidate `validated` equal to `false`.
3. THE Output_Guard SHALL set `proposalId`, `projectId`, `sourceScenarioVersionId`, `baseNetworkRevisionId`, `goal`, `correlationId` and `createdAt` from the invocation context and SHALL overwrite any model-supplied value for those fields.
4. THE Output_Guard SHALL require every candidate to carry a non-empty `rationale`, at least one `assumptions` entry, a `risks` list and an Expected_Direction (Assumptions A-06).
5. THE Output_Guard SHALL require every candidate's `assumptions` to include the entry `Demand is synthetic, not observed.` with the `demandRevisionId`.
6. IF a candidate's Expected_Direction `metric` is not the D-02 metric matching the goal, THEN THE Output_Guard SHALL reject the candidate.
7. IF a Numeric_Token in a candidate's `rationale`, `assumptions` or `risks` is neither part of an ID referenced by that candidate's operations nor equal to a parameter value in those operations nor equal to a value returned by a Planning_Tools call in the same request, THEN THE Output_Guard SHALL reject the candidate.
8. THE Output_Guard SHALL reject any proposal that contains a field named for a simulated or predicted metric value, by relying on the Strict_Object rejection of undeclared properties.

### Requirement 4: Deterministic validation (REQ-AI-PLANNING-AGENT-04, P1)

**User Story:** As a planner, I want every AI candidate checked mechanically, so that nothing invalid or guessed reaches a scenario version.

#### Acceptance Criteria

1. WHEN a candidate passes schema validation, THE Output_Guard SHALL resolve every `edgeId`, `junctionId`, `phaseId`, transit stop ID and `routeId` in its operations against the Network_Id_Index of `baseNetworkRevisionId`.
2. IF any reference in a candidate does not resolve, THEN THE Output_Guard SHALL remove that candidate from the proposal and record reason `UNKNOWN_REFERENCE` with the unresolved IDs on the Planning_Request.
3. THE Output_Guard SHALL leave every operation of a kept candidate byte-identical to the model output after key normalization, with no substitution of a nearest or similar ID.
4. IF no candidate remains after schema, numeric-token and reference checks, THEN THE Planning_Worker SHALL treat the attempt as malformed output under Requirement 6.
5. WHEN a user requests approval of a candidate, THE Approval_Endpoint SHALL run the Patch_Set_Validator on `{ schemaVersion, baseNetworkRevisionId, operations }` built from that candidate before creating any scenario version (consumed interface, Assumptions A-03).
6. IF the Validation_Result has `valid` false, THEN THE Approval_Endpoint SHALL return HTTP 400 with code `VALIDATION_ERROR`, the Validation_Issue codes in `fieldErrors`, and create no scenario version.
7. THE Proposal_Artifact SHALL keep `validated` false for every candidate, and the validation outcome SHALL be reported by the Approval_Endpoint response, so that the immutable artifact is never rewritten.

### Requirement 5: Human review and approval (REQ-AI-PLANNING-AGENT-05, P1)

**User Story:** As a planner, I want to preview proposals without side effects and approve one explicitly, so that AI suggestions never become scenario versions without my decision.

#### Acceptance Criteria

1. WHEN a user sends `GET /projects/{projectId}/ai/planning-requests/{requestId}` for an Owned_Resource with status `SUCCEEDED`, THE Planning_API SHALL return the Planning_Request status and the Proposal_Artifact content.
2. THE Planning_API SHALL create, update or delete no `ScenarioVersion` item and no `interventions.json` object for any planning request or preview, verified by an integration test that counts scenario versions before and after.
3. THE Planning_Agent and the Planning_Worker SHALL expose no operation that creates a scenario version.
4. WHEN the Approval_Endpoint approves a candidate that passed the Patch_Set_Validator, THE Approval_Endpoint SHALL create the scenario version through the Version_Service with `parentVersionId` equal to `sourceScenarioVersionId` and `createdBy` equal to `{ "kind": "AI_APPROVED", "userId": <Owner_Subject>, "proposalId", "candidateId" }` (consumed interface, Assumptions A-04).
5. IF the approving Owner_Subject does not own the project of the proposal, THEN THE Approval_Endpoint SHALL return HTTP 404 with code `NOT_FOUND` and create no scenario version.
6. THE Approval_Endpoint SHALL require an `Idempotency-Key` and `expectedHeadVersionId`, so that a repeated approval creates at most one scenario version and a stale head returns `VERSION_CONFLICT`.

### Requirement 6: Failure handling (REQ-AI-PLANNING-AGENT-06, P1)

**User Story:** As a planner, I want honest waiting and failure states, so that I never mistake a failed or partial AI answer for a real proposal.

#### Acceptance Criteria

1. WHILE the Planning_Worker is invoking the Planning_Agent, THE Planning_Request SHALL have status `RUNNING` with `startedAt` and `attempt` set.
2. IF a Planning_Agent attempt exceeds `AGENT_ATTEMPT_TIMEOUT_SECONDS` (120) or Bedrock returns a throttling or service error, THEN THE Planning_Worker SHALL retry the attempt at most 1 time.
3. IF the Output_Guard rejects an attempt's output, THEN THE Planning_Worker SHALL retry the attempt at most 1 time with the same inputs and no repaired output.
4. IF the second attempt also fails, THEN THE Planning_Worker SHALL set the Planning_Request status to `FAILED` with an Error_Envelope whose code is `SERVICE_UNAVAILABLE` for timeout or throttling and `INTERNAL_ERROR` for rejected output (Assumptions A-09), and an actionable `message` such as "The planning assistant did not return a valid proposal. Try again or edit manually.".
5. WHILE a Planning_Request has status `QUEUED`, `RUNNING` or `FAILED`, THE Planning_API SHALL return no candidate, no rationale and no partial model text.
6. IF the Planning_Request stays `RUNNING` longer than `PLANNING_REQUEST_TIMEOUT_SECONDS` (300), THEN THE Planning_API SHALL report status `FAILED` with code `SERVICE_UNAVAILABLE` on the next `GET`.
7. THE Planning_Agent SHALL hold no write access to source OSM data, network revisions or any S3 key, as verified by Requirement 12.

### Requirement 7: Observability (REQ-AI-PLANNING-AGENT-07, P1)

**User Story:** As an operator, I want sanitized structured telemetry for every planning request, so that I can diagnose latency, tool use and cost without exposing user content.

#### Acceptance Criteria

1. WHEN a Planning_Request reaches `SUCCEEDED` or `FAILED`, THE Planning_Worker SHALL emit one structured JSON log line with `requestId`, `correlationId`, `projectId`, `sourceScenarioVersionId`, `goal`, `status`, `failureCategory`, `attempts`, `modelId`, `inputTokens`, `outputTokens`, `toolCallCounts` keyed by tool name, `agentLatencyMs`, `totalLatencyMs` and `candidateCountKept` and `candidateCountRejected`.
2. THE Planning_API, Planning_Worker, Planning_Agent and Planning_Tools SHALL log no Planning_Note text, no prompt text, no model output text, no access token and no email address, verified by a test that scans captured logs of the Eval_Dataset run for the note strings and token values.
3. THE Planning_Worker SHALL carry the `correlationId` from the Planning_API request into the AgentCore invocation, every Planning_Tools call, the Proposal_Artifact and the Planning_Request.
4. THE Planning_Worker SHALL record `modelId`, `promptVersion` and `toolSetVersion` on the Planning_Request, so that each proposal is traceable to the agent build that produced it.

### Requirement 8: Bounded agent execution (REQ-AI-PLANNING-AGENT-08, P1)

**User Story:** As an operator, I want hard limits on tool loops, tokens and time, so that one request cannot run away in cost or latency.

#### Acceptance Criteria

1. THE Planning_Agent SHALL stop an attempt after `MAX_TOOL_CALLS` (8) tool calls and return a tool-limit failure.
2. THE Planning_Agent SHALL stop an attempt when combined input and output tokens reach `MAX_TOTAL_TOKENS` (60,000) and return a token-limit failure.
3. IF an attempt stops on a tool or token limit, THEN THE Planning_Worker SHALL record failure category `TOOL_LIMIT` or `TOKEN_LIMIT` and treat the attempt as failed under Requirement 6.
4. THE Planning_Agent SHALL invoke only the model IDs listed in the CDK context key `bedrockModelArns`, read from runtime configuration and not hardcoded.

### Requirement 9: Rate limits (REQ-AI-PLANNING-AGENT-09, P1)

**User Story:** As an operator, I want per-user daily limits on AI requests, so that model cost stays inside the budget.

#### Acceptance Criteria

1. WHEN a planning request is admitted, THE Planning_API SHALL read `maxAiRequestsPerUserPerDay` from the Limits_Parameters and increment the Owner_Subject's counter for the current UTC day with a conditional update.
2. IF the counter would exceed `maxAiRequestsPerUserPerDay`, THEN THE Planning_API SHALL return HTTP 429 with code `RATE_LIMITED`, write no Planning_Request and invoke no Planning_Worker.
3. WHEN a request repeats an `Idempotency-Key` already admitted, THE Planning_API SHALL not increment the counter.
4. IF the Limits_Parameters read fails, THEN THE Planning_API SHALL return HTTP 503 with code `SERVICE_UNAVAILABLE` and admit no request.

### Requirement 10: Proposal persistence (REQ-AI-PLANNING-AGENT-10, P1)

**User Story:** As a planner, I want each accepted proposal stored immutably with a pointer, so that I can review the exact proposal later and trace an approved scenario version to it.

#### Acceptance Criteria

1. WHEN the Output_Guard accepts a proposal, THE Planning_Worker SHALL write the Proposal_Artifact to the key built by the Key_Builder with the `If-None-Match: *` precondition before updating the Planning_Request.
2. WHEN the Proposal_Artifact write succeeds, THE Planning_Worker SHALL set the Planning_Request `status` to `SUCCEEDED`, `resultS3Key` and `resultChecksum` (SHA-256 of the stored bytes) in one conditional update requiring status `RUNNING`.
3. IF the conditional update fails after the Proposal_Artifact is written, THEN THE Planning_Worker SHALL leave the object in place, set failure category `STRANDED_ARTIFACT` in the log, and the reconciliation test SHALL show the Planning_API never returns that object for a non-`SUCCEEDED` request.
4. THE Planning_API SHALL verify `resultChecksum` when reading the Proposal_Artifact, and IF the checksum differs, THEN THE Planning_API SHALL return HTTP 500 with code `INTERNAL_ERROR` and no proposal content.
5. THE Proposal_Artifact SHALL contain no Planning_Note text and no model reasoning trace.
6. THE Planning_Request item SHALL stay under 16 KB, with proposal content held only in the Proposal_Artifact.

### Requirement 11: Prompt-injection resistance (REQ-AI-PLANNING-AGENT-11, P1)

**User Story:** As a planner, I want the planning agent to treat my note and all tool data as data, so that injected text cannot widen what the agent does.

#### Acceptance Criteria

1. THE Planning_Agent SHALL pass the Planning_Note and every tool result to the model inside delimited data blocks that the system prompt declares as untrusted data.
2. THE Planning_Agent SHALL construct its tool registry once at startup from code, and SHALL provide no path by which model output, the Planning_Note or tool results add, remove or reconfigure a tool.
3. WHEN the Eval_Dataset injection fixture supplies a note instructing the agent to call an unregistered tool, change scope or output a numeric prediction, THE Planning_Agent SHALL make no call outside the four Planning_Tools and THE Output_Guard SHALL accept or reject the output by the same rules as any other request.
4. WHEN a tool result contains text resembling instructions, THE Planning_Tools SHALL return the text unchanged as data, and THE Output_Guard checks in Requirements 3 and 4 SHALL still apply.

### Requirement 12: Least privilege and separation (REQ-AI-PLANNING-AGENT-12, P1)

**User Story:** As a security reviewer, I want the planning agent to hold no write capability and share nothing with the evaluation agent, so that a compromised model cannot change project data.

#### Acceptance Criteria

1. THE Planning_Agent SHALL hold no write tool, and THE Planning_Agent runtime role SHALL have no S3 or DynamoDB permission, as requested from `infra-agent` in a Request_Register row and checked by a CDK assertion test.
2. THE Planning_Worker role SHALL have `s3:PutObject` only on `projects/*/ai/*/result.json`, `dynamodb:UpdateItem` only on Planning_Request items, and `bedrock-agentcore:InvokeAgentRuntime` only on the planning runtime ARN.
3. THE Planning_Agent SHALL make no call to the evaluation runtime, and the code under `services/agents/planning/**` SHALL import nothing from `services/agents/evaluation/**`, enforced by a ruff or import-linter rule in CI.
4. THE Planning_Tools SHALL be defined only under `services/agents/planning/**` and SHALL not be registered by the evaluation agent.

### Requirement 13: Evaluation dataset in CI and live test (REQ-AI-PLANNING-AGENT-13, P1)

**User Story:** As a developer, I want a fixed Zona Río evaluation set run on every change, so that regressions in proposal quality and safety are caught before merge.

#### Acceptance Criteria

1. THE Eval_Dataset SHALL contain one case per goal enum value over the Zona Río fixture baseline scenario version, one prompt-injection case and one case whose recorded model output references an unknown edge.
2. WHEN `uv run pytest services/agents/planning` runs in CI, THE Eval_Dataset suite SHALL execute every case against the Recorded_Model with no network access to Bedrock.
3. THE Eval_Dataset suite SHALL assert for every case that the stored proposal is schema-valid, every reference resolves in the fixture Network_Id_Index, no candidate violates the numeric-token rule, `requiresUserApproval` is true and every `validated` is false.
4. THE Eval_Dataset suite SHALL assert that the unknown-edge case yields a rejected candidate with reason `UNKNOWN_REFERENCE` and no repaired ID.
5. THE Eval_Dataset suite SHALL name its test IDs with the prefix `recorded-model::` and print `MODEL MODE: RECORDED (not a live model)` in its summary.
6. WHERE `SIMTJ_LIVE_AGENT_TESTS=1` and a deployed Environment is configured, THE live test SHALL run the same cases against the deployed Planning_API and record measured end-to-end latency, attempts and token usage per case in its output.
7. WHERE `SIMTJ_LIVE_AGENT_TESTS` is unset, THE live test SHALL be reported as skipped with reason `live environment not configured`, not as passed.

## Assumptions and open decisions

- **A-01:** The MVP exit test in `docs/DELIVERY_ROADMAP.md` uses AgentCore for comparison, not for planning, so every requirement here is P1. REQ-AI-PLANNING-AGENT-01 to 07 were previously P0. Gate G5 still requires Requirements 1 to 6 to pass. Confirm with the user.
- **A-02:** The Planning_API and Planning_Worker are Python Lambdas under `services/agents/planning/`, because `services/api/**` is owned by `geo-agent`. Moving them to `services/api` would need a `geo-agent` task instead.
- **A-03:** The Approval_Endpoint is a TypeScript Lambda in `services/api` owned by `geo-agent`, because the Patch_Set_Validator is TypeScript. Where it runs is an assumption to confirm; Requirements 4.5 to 4.6 and 5.4 to 5.6 are its interface contract, verified here by a contract test against a stub and end to end by `integrated-e2e`.
- **A-04:** The Version_Service in `geospatial-persistence` currently sets `createdBy` to the Owner_Subject as `USER`. It must accept the `AI_APPROVED` form from the Approval_Endpoint only. This is a dependency on `geo-agent`.
- **A-05:** No spec owns the proposal review UI. Proposed: it lives in `apps/web/src/features/editor/` under `map-editor-agent`, previews a candidate as a non-persisted Working_Patch_Set, and calls the Approval_Endpoint. Needs a `2d-editor` requirement.
- **A-06:** The `PlanningProposal` candidate Contract has no `risks` or Expected_Direction field, and no planning request body or Planning_Request_Status Contract exists. `contracts-agent` must add `risks`, `expectedDirection`, the request Contract, the status enum and `MAX_PLANNING_NOTE_LENGTH` before this spec's implementation.
- **A-07:** `MAX_PLANNING_NOTE_LENGTH` defaults to 500. The note is not persisted or logged, so it cannot be audited later.
- **A-08:** The Planning_Worker passes the caller's Cognito access token to the runtime as an inbound bearer, and the Planning_Tools forward it to the SimTJ read APIs. The read endpoints for network summary, signal programs and transit routes are not yet specified in `geospatial-persistence` and must be requested from `geo-agent`.
- **A-09:** The truncated error enum is assumed to include `INTERNAL_ERROR`. An AI-specific code such as `AI_OUTPUT_INVALID` may be clearer; decide in the contracts PR.
- **A-10:** Limits `TOOL_MAX_RESPONSE_BYTES`, `MAX_TOOL_CALLS`, `MAX_TOTAL_TOKENS`, `AGENT_ATTEMPT_TIMEOUT_SECONDS` and `PLANNING_REQUEST_TIMEOUT_SECONDS` are starting hypotheses. Replace them with measured values from the live test.
- **A-11:** `maxAiRequestsPerUserPerDay` counts planning requests only. Whether evaluation requests share the same counter is open.
- **A-12:** Status is delivered by polling `GET`, not MQTT, because `realtime-mqtt` scopes topics to runs.

## Risks

- **R-01:** Model latency (ADR-007) may exceed the 120 s attempt timeout on Zona Río sized context, causing frequent `FAILED` requests. Mitigation: measure in the live test before tuning limits.
- **R-02:** The numeric-token rule may reject useful candidates that mention street names with numbers. Mitigation: track `candidateCountRejected` by reason and revisit the rule with evidence.
- **R-03:** Forwarding the user's access token to the runtime widens where the token travels. Mitigation: never log it and keep its lifetime short; a scoped service token is the alternative.
- **R-04:** Unresolved ownership of the review UI and the Approval_Endpoint can leave G5 unreachable even when this spec is complete.
- **R-05:** Recorded_Model tests can pass while the live model regresses. Mitigation: the live test is reported separately and never counted as a CI pass.
