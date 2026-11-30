# Implementation Plan: ai-planning-agent

> **Owner:** `planning-agent` — this spec's owned paths are in `.kiro/steering/structure.md`.
> Run these tasks as `planning-agent` (agent picker), or let `simtj-orchestrator` dispatch them.
> An agent whose owned paths differ must delegate to the owner, not edit across the
> boundary. Cross-owner needs go through the "Requests to other owners" flow, and any
> `packages/contracts` change merges first as its own PR. (See `agent-coordination.md`.)

## Overview

`ai-planning-agent` delivers `simtj_planning_agent`, the Python 3.12 uv member `services/agents/planning` (distribution `simtj-planning-agent`), as fixed by `design.md`: the Planning_API and Planning_Worker Lambdas, the Strands Planning_Agent on AgentCore Runtime, the Output_Guard and the Recorded_Model Eval_Dataset suite. Tasks run in dependency order, and each task leaves the package in a state where its "Verify" commands exit 0:

1. Land the shared root-manifest change (uv member, `live` marker, relock) and the package skeleton with the `banned-api` rule and the static checks, with a prerequisite test that fails while a required `data-contracts` addition (A-06, A-09, A-14) or cross-spec fixture (G-12) is missing.
2. Build `limits`, `logging` and `access`.
3. Build the pure core in this order: request validation, idempotency and rate decisions, tool shaping and caps with the canonical edge mapping, the Output_Guard (Numeric_Token parser, Tool_Ledger, assumptions, causal wording and `NOTE_ECHO`, the numeric rule with the synthetic-demand exemption, references against the Network_Id_Index, `guard_output` with per-candidate schema), the retry policy, and the status view `effective_view`.
4. Build the Planning_API against in-memory fakes: the item builders with `ProjectItemsPK`, the admission transaction with its `ConditionCheck`, and `GET` with checksum verification. Then add the boto3 adapters.
5. Build the Planning_Worker against fakes: invocation, retry policy, and persistence with the Proposal_Pointer, `ProjectItemsPK`, the `ConditionCheck` and self-cleanup of `result.json` when the project is deleting.
6. Build the agent runtime: Budget_Hook, untrusted blocks, system prompt v1, `simtj_client` (token header and SSM base URL), the toolset and the AgentCore entrypoint.
7. Build the Recorded_Model with Volatile_Id normalization and the Eval_Dataset over the Zona Río fixture, the live test (skipped by marker), the approval contract test and the G5 handoff bundle.
8. Add the ARM64 Dockerfile and `build.py`, and close with the gate G5 checkpoint.

**Module checklist.** Every task that adds a module under `services/agents/planning/src/simtj_planning_agent/` applies these steps, and the task text does not repeat them:

- Import shared shapes, constants, `parse_contract`, `to_wire`, `load_json`, `canonical_json`, `to_error_envelope`, `ERROR_CODE_TABLE`, `project_items_partition_value`, the Authorizer and the Key_Builder functions from `simtj_contracts`. Never redeclare a contract shape. Internal models (`WorkerEvent`, `AgentInvocationPayload`, `AgentInvocationResponse`, `ToolLedger`, `GuardContext`, `Rejection`) are strict Pydantic models inside this package only. Wire names stay camelCase (`ai-agents.md`).
- Build every error response with `to_error_envelope`, so `retryable` comes from `ERROR_CODE_TABLE` and no exception text reaches a client. Log only through `logging.py`.
- Pure-core modules (`limits`, `access`, `api/admission` validation, `api/idempotency`, `api/rate_limit`, `api/view`, `tools/shaping`, `tools/caps`, `tools/ledger`, `guard/*`, `worker/policy`, `agent/budget`, `agent/untrusted`) import nothing from `boto3`, `botocore`, `httpx`, `strands`, `bedrock_agentcore`, `os.environ`, `time` or `datetime.now`. Time and IDs come through `Clock` and `IdSource` ports. The static test of task 1.2 enforces the rule as modules land.
- Write example tests per criterion (`testing.md`): one happy path with explicit input and output, one invalid input asserting the documented code and path, and a boundary case where one applies. Tests are colocated `test_<module>.py` files.
- Verify: `uv run pytest services/agents/planning`, `uv run ruff check .` and `uv run ruff format --check .` exit 0.

**Property tests.** All 30 Correctness Properties are required, never optional (`testing.md`). Each has exactly one Hypothesis test under pytest, in its own file `test_property_<nn>_<slug>.py` beside the module it targets, named `test_property_<n>_<slug>`. Its docstring starts `Feature: ai-planning-agent, Property <n>: <title>` and contains `Validates: Requirements X.Y`. The budget of 100 examples and the deterministic CI profile (`derandomize=True`, `database=None`) come only from the repo-scaffold root `conftest.py`. No test uses `@settings`, `max_examples`, `deadline` or a seed of its own. Handler-level properties run the real handler against the in-memory fakes and make no AWS, Bedrock or network call. A shrunk counterexample becomes a committed example test once fixed.

**Model modes.** The Recorded_Model suite runs in CI on every `uv run pytest` with no network access to Bedrock. The live test (13.6) is environment-dependent: it carries `@pytest.mark.live`, is skipped with reason `live environment not configured` unless `SIMTJ_LIVE_AGENT_TESTS=1` and the live variables are set, is never part of CI and is never counted as a CI pass (R-05). No task runs it. Re-recording against live Bedrock with `evals/record.py --live` is human-run.

**Path ownership.** `planning-agent` edits only `services/agents/planning/**`, which `structure.md` assigns to `ai-planning-agent`. Task 1.1 changes root workspace manifests owned by `infra-agent` (`repo-scaffold`). It is a shared-file task under the serialized-merge rule and needs `infra-agent` coordination before the commit lands. Contract additions (the "Contract additions requested" table of the design: `PlanningProposal` `locale`, `risks` and `expectedDirection`, `CreatePlanningRequest` with `scenarioId`, `PlanningRequestStatus`, `PlanningRequestAccepted`, `PlanningRequestView`, the `plnreq-` ID pattern, `GOAL_METRIC`, `PLANNING_FAILURE_CATEGORIES`, `MAX_PLANNING_NOTE_LENGTH`, `SUPPORTED_LOCALES`, optional `AI_OUTPUT_INVALID`, and the banned-wording fixture `packages/contracts/fixtures/wording/banned-wording.json`) are made by `contracts-agent` in `packages/contracts`; this spec never edits them and consumes them after they merge. The Approval_Endpoint, its `proposal.approve` check, the merge through `mergeCandidateOperations` and the `AI_APPROVED` write path belong to `geo-agent` (REQ-GEOSPATIAL-PERSISTENCE-23); this spec tests them only against a Python stub. The ED-1 twin-pair fixture under `packages/contracts/fixtures/` and the `validatePatchSet` run over exported candidates belong to `map-editor-agent`. The proposal review UI belongs to `2d-editor`. `fixtures/zona-rio/` belongs to `geo-agent` and is consumed read-only.

**Infrastructure requests.** No task edits `infrastructure/cdk/**`, `.github/**` or `scripts/**`. IR-015 is ACCEPTED in the Request_Register (`infrastructure/cdk/REQUESTS.md`). The remaining needs go to `infra-agent` as one batch of IR-015 amendment rows, filed before task 8 starts, taken from the design "IAM and infrastructure requests" table: `planning-api` grants (`GetItem` on `PROJECT#*`, `SCENARIO#*`, `PLANREQ#*`, `IDEMP#*`; `PutItem` with `LeadingKeys` `PLANREQ#*` and `IDEMP#*`; `UpdateItem` with `LeadingKeys` `AIRATE#*` and `PLANREQ#*`; `ConditionCheckItem` on `PROJECT#*`; `GetObject` on `projects/*/ai/*/result.json`; `ssm:GetParameter` on `maxAiRequestsPerUserPerDay`; `lambda:InvokeFunction` on `planning-worker`); `planning-worker` grants (`GetItem` and `UpdateItem` with `LeadingKeys` `PLANREQ#*`; `PutItem` with `LeadingKeys` `PROPOSAL#*`; `ConditionCheckItem` on `PROJECT#*`; `PutObject` and `DeleteObject` on `projects/*/ai/*/result.json` only; `GetObject` on `projects/*/areas/*/revisions/*/network-id-index.json`; `bedrock-agentcore:InvokeAgentRuntime` on the planning runtime ARN; timeout 290 s, async retries 0); the planning runtime role with no S3 and no DynamoDB permission, `ssm:GetParameter` on `/simtj/<env>/planning/apiBaseUrl` and Bedrock invoke on `bedrockModelArns` supplied as `BEDROCK_MODEL_ID`; the `X-Amzn-Bedrock-AgentCore-Runtime-Custom-Simtj-Access-Token` header allowlist; the environment variable names the handlers read (task 8.6 and 9.5); and the CDK assertion test for 12.1 and 12.2. A task that depends on a request names it; the code and its tests land against the in-memory fakes regardless, and only the dev wiring waits for the IR.

No task deploys anything, starts a watch process or a dev server. Every command is single-shot, as listed in `.kiro/steering/tech.md`.

## Tasks

- [ ] 1. Shared root manifests, package skeleton and prerequisites
  - [x] 1.1 Amend the root uv workspace for `services/agents/planning` (shared-file task, `infra-agent` coordination)
    - One serialized PR against the root `pyproject.toml` and `uv.lock`: confirm `services/agents/planning` is in `[tool.uv.workspace] members`, `simtj-planning-agent = { workspace = true }` is in `[tool.uv.sources]` and `services/agents/planning/src` is in pytest `testpaths` (repo-scaffold), adding any that are missing; add `"live: needs a deployed Environment and live Bedrock (SIMTJ_LIVE_AGENT_TESTS=1)"` to `markers` under `[tool.pytest.ini_options]` (required by `--strict-markers`). Do not change the Hypothesis profiles in the root `conftest.py`.
    - In the same PR, `services/agents/planning/pyproject.toml` (owned by `planning-agent`): runtime dependencies `simtj-contracts` (workspace), `strands-agents`, `bedrock-agentcore`, `boto3`, `httpx`, `pydantic` and `python-ulid`, each pinned exactly. Run `uv lock` and commit `uv.lock`.
    - The root files are owned by `infra-agent`. Get agreement before committing, confirm no other open PR touches root manifests, and follow the `agent-coordination` steering for branch naming (`feat/ai-planning-agent-<task>`).
    - Verify: `uv sync --locked` and `uv run python -c "import simtj_planning_agent, simtj_contracts, strands, bedrock_agentcore"` exit 0.
    - _Requirements: 12.3, 13.2, 13.7; design "Package layout"_

  - [x] 1.2 Create the package skeleton, the `banned-api` rule and the static checks
    - `src/simtj_planning_agent/__init__.py` with `__version__`; empty subpackages `api`, `worker`, `agent`, `tools`, `guard`, `evals` and `testing` (test support, not exported); `README.md` stub stating that proposals change nothing until approved and that demand is synthetic.
    - Member `pyproject.toml`: `[tool.ruff] extend` the root config, select `TID251`, and `[tool.ruff.lint.flake8-tidy-imports.banned-api]` with `simtj_evaluation_agent` banned and a message naming Requirement 12.3.
    - `test_static.py`: an AST scan of `src/` that fails on any import of `simtj_evaluation_agent` or any string naming the evaluation runtime (`_evaluation`, `evaluation-api`, `evaluation-worker`) (12.3, 12.4); fails on the pure-core imports banned by the module checklist, over the modules as they land; and fails on a source string containing `anthropic.` or `claude`, case-insensitive (8.4).
    - _Requirements: 8.4, 12.3, 12.4_

  - [x] 1.3 Write the contract prerequisite test (written; fails by design on A-06, A-14, G-12 until those land)
    - `test_contract_prerequisites.py` imports every contract, constant and function this spec needs from `simtj_contracts` (`PlanningProposal` with `locale`, candidate `risks` and `expectedDirection`; `CreatePlanningRequest` with `scenarioId` and required `locale`; `PlanningRequestStatus`; `PlanningRequestAccepted`; `PlanningRequestView`; the `plnreq-` ID pattern; `GOAL_METRIC`; `D02_METRICS`; `PLANNING_FAILURE_CATEGORIES`; `MAX_PLANNING_NOTE_LENGTH`; `SUPPORTED_LOCALES`; `NetworkIdIndex`; `check_patch_set_references`; `merge_candidate_operations`; `operation_target_key`; `ErrorEnvelope`, `ERROR_CODE_TABLE`, `to_error_envelope`; `authz.authorize`, `Role`, `Permission`, `PERMISSION_MATRIX`, `AUTHZ_REASON_ERROR_CODE`, `resolve_role`; `project_items_partition_value`; the Key_Builder functions for `aiResultKey` and the network revision `network-id-index.json` key; `MAX_RATIONALE_LENGTH`, `MAX_ASSUMPTIONS`, `MAX_RISKS`, `MAX_MESSAGE_LENGTH`, `MAX_REQUEST_BODY_BYTES`; the contract ID patterns for run, comparison, report, request and proposal IDs; and the test strategies for `NetworkIdIndex`, `Operation`, `PlanningProposal` and `SumoId`) and fails naming each missing one with its gap ID (A-06, A-09, A-18, data-contracts 25). It also asserts that `packages/contracts/fixtures/wording/banned-wording.json` (A-14) and the ED-1 twin-pair fixture under `packages/contracts/fixtures/` (G-12) exist.
    - This test must pass before task 3 starts. Until then it is the only failing test allowed, and it is marked as the known blocker in the PR.
    - _Requirements: 1.1, 3.1, 14.9; design "Contract additions requested", A-06, A-14, G-12_

- [x] 2. Limits, logging and access
  - [x] 2.1 Implement `limits.py`
    - The constants of design "Shared limits" with their requirement references and a module docstring stating that they are hypotheses (A-10) until the live test records measured values.
    - _Requirements: 2.4, 2.5, 2.6, 2.9, 6.2, 6.6, 8.1, 8.2, 10.6_

  - [x] 2.2 Implement `logging.py`
    - `ALLOWED_LOG_FIELDS` and `log_event(event, **fields)` writing one JSON object per line, as in design "Structured logger". Values limited to IDs matching contract patterns, enum members, integers and string-keyed maps of integers. An unknown field or a disallowed value raises `UnknownLogField` under tests and is dropped in production. `configure_third_party_loggers()` sets `strands`, `botocore` and `httpx` to `WARNING` (PA-14).
    - _Requirements: 7.1, 7.2_

  - [x] 2.3 Write unit tests for `logging.py`
    - An unknown field is rejected; a free-text value such as a sentence or an email-shaped string is rejected; a `toolCallCounts` map of integers is accepted; third-party loggers are at `WARNING` after configuration.
    - _Requirements: 7.1, 7.2_

  - [x] 2.4 Implement `access.py`
    - `caller_role(claims)` reading only `cognito:groups` through `resolve_role`; `decide_access(role, permission, is_project_member, project_exists)` over `authorize(..., is_run_creator=False)` and `AUTHZ_REASON_ERROR_CODE`, with `project_exists` false for an absent `META` item or `deleting = true` (PA-20); `not_found_envelope(correlation_id)` and `forbidden_envelope(correlation_id)` as the only builders of those bodies. `createdBy` is never a parameter.
    - _Requirements: 1.4, 1.11, 1.12, 1.13, 5.7, 5.8, 15.4, 15.5_

  - [x] 2.5 Write unit tests for `access.py`
    - A null role and a role outside the four Role values give 403 `FORBIDDEN`; an Admin on a missing project and on a `deleting` project gives 404; a Scenario Runner member gives 403; a Scenario Admin non-member gives 404; two `not_found_envelope` bodies differ only in `correlationId`.
    - _Requirements: 1.4, 1.11, 15.4_

- [x] 3. Request validation, idempotency and rate decisions
  - [x] 3.1 Implement `validate_create_request` in `api/admission.py`
    - Body size checked against `MAX_REQUEST_BODY_BYTES` before parsing (413 `PAYLOAD_TOO_LARGE`), then `parse_contract('CreatePlanningRequest')`, mapping contract issues to `VALIDATION_ERROR` with `fieldErrors` at `/goal`, `/note`, `/locale`, `/scenarioId` and unknown fields. The admission steps are added in task 8.4.
    - _Requirements: 1.1, 1.2, 1.3, 14.1_

  - [x] 3.2 Write property test for request validation
    - **Property 4: Request validation reports the offending path**
    - **Validates: Requirements 1.1, 1.2, 1.3, 14.1**

  - [x] 3.3 Implement `api/idempotency.py`
    - `request_hash(route_key, path_params, raw_body)`, `idempotency_key_valid(key)` (16 to 128 characters, data-contracts 19.5) and `decide_idempotency(existing, request_hash, now) -> PROCEED | REPLAY | CONFLICT` over the geo record shape `IDEMP#<sub>` / `KEY#<key>` with a 24 h TTL, an expired record counting as absent.
    - _Requirements: 1.7, 1.8, 9.3_

  - [x] 3.4 Implement `api/rate_limit.py`
    - `counter_key(sub, now)` = `AIRATE#<sub>` / `DAY#<yyyy-mm-dd>` in UTC, the 2-day TTL, the update and condition expressions of PA-16, and `admission_outcome(cancellation_reasons)` mapping the cancelled entry index to `RATE_LIMITED`, `IDEMPOTENCY_RECHECK`, `PROJECT_DELETING` or `SERVICE_UNAVAILABLE`.
    - _Requirements: 9.1, 9.2, 9.5_

  - [x] 3.5 Write unit tests for idempotency and rate decisions
    - Keys of length 15, 16, 128 and 129; a record expired by one second counts as absent; the same body in another field order hashes per the raw-body rule; `counter_key` at 23:59:59 and 00:00:00 UTC gives two days; the key ignores project and role; each cancellation index maps to its outcome.
    - _Requirements: 1.7, 1.8, 9.1, 9.5_

- [x] 4. Tool shaping, caps and canonical edges
  - [x] 4.1 Implement `tools/shaping.py` for network, signals and transit
    - `canonical_edge_id` (ED-1: `-X` whose twin `X` exists maps to `X`), `network_summary`, `signal_programs` and `transit_routes` as in design "Planning_Tools", with canonical edges only, the sort orders, the 500, 300, 100 and 50 limits, and stop `edgeId` values mapped by `canonical_edge_id` (PA-22).
    - _Requirements: 2.4, 2.5, 2.6_

  - [x] 4.2 Implement `tools/caps.py`
    - `cap_result(value, max_bytes=TOOL_MAX_RESPONSE_BYTES)` dropping from the end of the longest list one list at a time in a fixed order until `len(canonical_json(value)) ≤ max_bytes`, setting `truncated`; `to_tool_error(outcome)` mapping 401, 403 and 404 to `UNAUTHENTICATED`, `FORBIDDEN` and `NOT_FOUND`, other statuses and timeouts to `SERVICE_UNAVAILABLE`, with no field of the response body.
    - _Requirements: 2.2, 2.9_

  - [x] 4.3 Write property test for tool caps
    - **Property 9: Tool results respect count and byte caps**
    - **Validates: Requirements 2.4, 2.5, 2.6, 2.9**

  - [x] 4.4 Add baseline selection to `tools/shaping.py`
    - `select_verified_run(runs, source_version_id)` (status `SUCCEEDED`, same `scenarioVersionId`, newest by `finishedAt` then `runId`) and `baseline_metrics(run, metrics)` returning the D-02 values, `runId` and the `SYNTHETIC_DEMAND` and `SIMULATED` labels, or exactly `{ "available": false, "reason": "NO_VERIFIED_RUN" }`. A `409` from `/results` is passed as "not verified".
    - _Requirements: 2.7, 2.8_

  - [x] 4.5 Write property test for baseline metrics
    - **Property 10: Baseline metrics come only from a verified run of the source version**
    - **Validates: Requirements 2.7, 2.8**

  - [x] 4.6 Write property test for tool errors
    - **Property 11: Denied reads give data-free tool errors**
    - **Validates: Requirements 2.2**

  - [x] 4.7 Write unit tests for shaping and caps
    - Against the ED-1 twin-pair fixture in `packages/contracts/fixtures/`: every pair maps to its canonical edge and a stop on `-E` is returned as `E` (PA-22); a lone `-X` maps to itself; a result exactly at 32,768 bytes is not truncated and one byte over is; `409` gives `available: false`.
    - _Requirements: 2.4, 2.6, 2.8, 2.9_

- [x] 5. Output_Guard
  - [x] 5.1 Implement the Numeric_Token parser in `guard/numeric.py`
    - `NUMERIC_TOKEN` and `numeric_tokens(text) -> list[Decimal]` with maximal matches and `,` removed, as in design "Helpers". `allowed_numbers` is added in task 5.7.
    - _Requirements: 3.7, 14.5_

  - [x] 5.2 Write property test for the Numeric_Token parser
    - **Property 16: The Numeric_Token parser reads formatted numbers back**
    - **Validates: Requirements 3.7, 14.5**

  - [x] 5.3 Implement `tools/ledger.py`
    - `ToolLedger` recording `{ tool, ok, errorCode?, resultBytes, truncated }` per call, `allowed_numbers` from every Numeric_Token of a successful serialized result (JSON numbers and digits inside strings) through `numeric_tokens`, and `tool_call_counts()` for 7.1. Only tool code writes to it.
    - _Requirements: 3.7, 7.1_

  - [x] 5.4 Implement `guard/assumptions.py`
    - `synthetic_assumption(locale, demand_revision_id)` = `"<locale text> (<demandRevisionId>)"` with the two locale texts; `missing_fields(candidate)` (empty `rationale`, empty `assumptions`); `has_synthetic_assumption(candidate, locale, demand_revision_id)`; `expected_direction_ok(candidate, goal)` against `GOAL_METRIC`.
    - _Requirements: 3.4, 3.5, 3.6_

  - [x] 5.5 Implement `guard/wording.py`
    - `CausalWordingList.load()` reading the packaged copy of `banned-wording.json` (both parts), `find_causal_phrases(text, wording)` (NFC both sides, casefold, phrase spaces match `\s+`, no letter or digit on either side of a match), and `note_echo(text, note)` over 24-character windows of the NFC-casefolded note, false for notes shorter than 24 characters.
    - _Requirements: 10.7, 14.4, 14.9_

  - [x] 5.6 Write property test for causal wording
    - **Property 18: Causal wording is rejected in every locale and letter case**
    - **Validates: Requirements 14.4**

  - [x] 5.7 Add the numeric rule to `guard/numeric.py`
    - `allowed_numbers(candidate, ledger, ctx)` (tokens of every ID in the candidate's operations, operation parameters such as `durationSeconds` and `headwayMinutes`, and `ledger.allowed_numbers`) and `disallowed_numeric_tokens(candidate, ledger, ctx)` over `rationale`, `assumptions` and `risks`, exempting only the tokens of `demandRevisionId` inside the entry equal to `synthetic_assumption(locale, demandRevisionId)` (A-19). Same parsing for both locales.
    - _Requirements: 3.5, 3.7, 14.5_

  - [x] 5.8 Write property test for the numeric rule
    - **Property 15: Every number in candidate text traces to an operation or a tool result**
    - **Validates: Requirements 3.5, 3.7, 14.5**

  - [x] 5.9 Implement `guard/references.py`
    - `unresolved_references(candidate, base_network_revision_id, index)` over `check_patch_set_references({schemaVersion, baseNetworkRevisionId, operations}, index)`, returning the first unresolved IDs in operation order (at most `MAX_UNRESOLVED_IDS_RECORDED`) and the full count; asserts that `NETWORK_REVISION_MISMATCH` does not occur. No ID is substituted.
    - _Requirements: 4.1, 4.2, 4.3_

  - [x] 5.10 Implement `guard/guard.py`
    - `GuardContext`, `Rejection`, `GuardResult` and `guard_output(raw_output, ctx, index, ledger, wording)` with steps 1 to 7 of design "Output_Guard": parse (`NOT_JSON`), context overlay, approval flags, `parse_contract('PlanningProposal')` with issues under `/candidates/{c}` removing candidate `c` (`SCHEMA`) and any other issue giving `TOP_LEVEL_SCHEMA`, then per candidate the first failing reason in the order `MISSING_FIELDS`, `SYNTHETIC_ASSUMPTION_MISSING`, `EXPECTED_DIRECTION_METRIC`, `CAUSAL_WORDING`, `NOTE_ECHO`, `NUMERIC_TOKEN`, `UNKNOWN_REFERENCE`; `NO_CANDIDATE` when none remains; the remaining document parsed again. Kept operations are left as parsed and `validated` stays `false`.
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8, 4.1, 4.2, 4.3, 4.4, 4.7, 10.7, 14.4, 14.5, 14.6_

  - [x] 5.11 Write property test for stored proposal validity and server-set context
    - **Property 13: Stored proposals are valid and carry server-set context**
    - **Validates: Requirements 3.1, 3.2, 3.3, 4.7, 14.6**

  - [x] 5.12 Write property test for required candidate content
    - **Property 14: Every kept candidate carries the required content**
    - **Validates: Requirements 3.4, 3.5, 3.6**

  - [x] 5.13 Write property test for undeclared fields
    - **Property 17: Undeclared fields never reach storage**
    - **Validates: Requirements 3.8**

  - [x] 5.14 Write property test for reference resolution
    - **Property 19: References resolve or the candidate is removed, and kept operations are unchanged**
    - **Validates: Requirements 4.1, 4.2, 4.3, 16.5**

  - [x] 5.15 Write unit tests for the Output_Guard (the packaged-list test fails by design on A-14)
    - "la causa del retraso" is rejected with `CAUSAL_WORDING` (documents R-06); a 23-character note copied verbatim does not trigger `NOTE_ECHO`, a 24-character one does (10.7); an unknown edge yields `UNKNOWN_REFERENCE` with the exact ID and no replacement (4.2); `NOT_JSON`, `TOP_LEVEL_SCHEMA` and `NO_CANDIDATE`; a candidate failing two checks reports the first in order; the packaged Causal_Wording_List equals `packages/contracts/fixtures/wording/banned-wording.json` in the repository (14.9).
    - _Requirements: 4.2, 4.4, 10.7, 14.4, 14.9_

- [x] 6. Retry policy and status view
  - [x] 6.1 Implement `worker/policy.py`
    - `AttemptOutcome`, `next_step(history) -> Retry | Persist | Fail` allowing at most `MAX_ATTEMPTS`, the category → code map (`SERVICE_UNAVAILABLE` for `ATTEMPT_TIMEOUT`, `THROTTLED`, `MODEL_ERROR`, `INDEX_UNAVAILABLE`, `PERSIST_FAILED`, `REQUEST_TIMEOUT`; `INTERNAL_ERROR` for `OUTPUT_REJECTED`, `TOOL_LIMIT`, `TOKEN_LIMIT`, or `AI_OUTPUT_INVALID` if contracts adds it, PA-12), and `failure_envelope(category, locale, correlation_id)` with the two localized messages of design "Error Handling" (PA-10).
    - _Requirements: 6.2, 6.3, 6.4, 8.3, 14.7_

  - [x] 6.2 Write property test for the localized failure message
    - **Property 29: The failure message follows the Planning_Locale**
    - **Validates: Requirements 14.7**

  - [x] 6.3 Implement `effective_view` in `api/view.py`
    - `ViewDecision(status, failure, read_artifact, persist_failed)`: `read_artifact` only for `SUCCEEDED`; `QUEUED` or `RUNNING` older than `PLANNING_REQUEST_TIMEOUT_SECONDS` reported `FAILED` / `SERVICE_UNAVAILABLE` with `persist_failed` true (PA-11); `to_view(item, decision, proposal=None)` building a `PlanningRequestView` with `proposal` only for `SUCCEEDED` and `failure` only for `FAILED`. The `GET` path is added in task 8.5.
    - _Requirements: 5.1, 5.5, 6.6_

  - [x] 6.4 Write property test for the status view
    - **Property 22: No content outside SUCCEEDED, and stale requests fail**
    - **Validates: Requirements 5.5, 6.6**

  - [x] 6.5 Write unit tests for policy and view
    - `TOOL_LIMIT` then `OUTPUT` with one kept candidate persists; two `THROTTLED` fail with `SERVICE_UNAVAILABLE` and `retryable` true; `effective_view` at 299, 300 and 301 s for `RUNNING` and `QUEUED`; a `FAILED` view carries the stored Error_Envelope and no `proposal`.
    - _Requirements: 6.2, 6.4, 6.6_

- [x] 7. Checkpoint: pure core
  - Ensure all tests pass, ask the user if questions arise.

- [x] 8. Planning_API
  - [x] 8.1 Implement the in-memory fakes in `testing/fakes.py`
    - `InMemoryPlanningStore` (`GetItem`, conditional `PutItem` and `UpdateItem`, `TransactWriteItems` all-or-nothing with per-entry cancellation reasons including `ConditionCheck`, TTL "expired counts as absent", `snapshot()`), `InMemoryArtifacts` (`If-None-Match: *`, `delete`, byte tampering, failure injection per key), `FakeLimits` (value or `LimitsUnavailable`), `RecordingWorkerInvoker` (failure injection), `FakeClock` and `SeqIdSource` (contract ID patterns). Seed helpers for Project `META` (with optional `deleting`), `MEMBER#`, `AREA#`, `SCENARIO#` and `VERSION#` items using the Zona Río fixture IDs, read-only.
    - _Requirements: 1.6, 15.2; design "Planning_API"_

  - [x] 8.2 Implement the item builders in `api/store.py`
    - `planning_request_item`, `proposal_pointer_item`, `idempotency_record_item`, `rate_counter_update` and `project_not_deleting_check` as in design "Data Models" and PA-3, PA-4, PA-16 and PA-20. Every Planning_Request and Proposal_Pointer sets `ProjectItemsPK = project_items_partition_value(projectId)`; `strip_key_attributes` removes `PK`, `SK` and `ProjectItemsPK` before `parse_contract`; `item_size_bytes(item)` uses DynamoDB size rules. No note, prompt, model text or token is an attribute. These builders are pure; the boto3 classes are added in task 8.14.
    - _Requirements: 1.6, 7.4, 10.2, 10.6; design PA-20_

  - [x] 8.3 Write property test for the Planning_Request item size
    - **Property 26: The Planning_Request item stays under 16 KB**
    - **Validates: Requirements 10.6**

  - [x] 8.4 Implement the admission steps in `api/admission.py`
    - `resolve_source(store, project_id, body)` (area, scenario `scenarioId`, version `SCENARIO#<scenarioId>` / `VERSION#<sourceScenarioVersionId>`; missing gives the shared 404, a scenario of another area gives 400 at `/scenarioId`; returns `baseNetworkRevisionId` and `demandRevisionId` from the stored version) and `admit(...)` with steps 3 to 10 of design "`POST` admission order": idempotency decision, limits read (503), one `TransactWriteItems` with the counter update, the `QUEUED` Planning_Request put, the `COMPLETED` Idempotency_Record and the `ConditionCheck PROJECT#<projectId>/META` (`attribute_exists(PK) AND (attribute_not_exists(deleting) OR deleting <> :true)`), cancellation handling through `admission_outcome` (429, idempotency re-read, shared 404, 503), then `worker.invoke_async({requestId, projectId, accessToken, note?})` with `QUEUED → FAILED` / `SERVICE_UNAVAILABLE` on invoke failure while still returning 202.
    - _Requirements: 1.4, 1.5, 1.6, 1.7, 1.8, 9.1, 9.2, 9.3, 9.4, 9.5, 14.2; design PA-16, PA-20_

  - [x] 8.5 Add the `GET` path to `api/view.py`
    - `read_request(store, artifacts, project_id, request_id, now)`: `GetItem PLANREQ#<requestId>`, shared 404 for a missing item or another project; `effective_view`, with `persist_failed` written as a conditional `QUEUED|RUNNING → FAILED` update; for `SUCCEEDED` only, read `resultS3Key`, compare SHA-256 with `resultChecksum`, `parse_contract('PlanningProposal')`, and on any mismatch or parse failure return 500 `INTERNAL_ERROR` with no content. Any requester holding `proposal.request` in a Visible_Project reads any request of that project.
    - _Requirements: 5.1, 5.5, 5.7, 5.9, 6.6, 10.3, 10.4_

  - [x] 8.6 Implement `api/handler.py`
    - `ApiDeps`, `handle(event, deps)` routing the two Planning_Endpoints and `lambda_handler` building `ApiDeps` from environment variables (`PROJECTS_TABLE`, `ARTIFACT_BUCKET`, `LIMITS_PARAMETER_PREFIX`, `PLANNING_WORKER_FUNCTION`; region never hardcoded). Steps 1 and 2 of design "`POST` admission order" for both routes: `correlationId` from a valid `x-correlation-id` or a new UUID, role from the authorizer claims only, Project `META` and `MEMBER#` reads, `decide_access(role, 'proposal.request', ...)` before any write. A missing or invalid `Idempotency-Key` gives 400. One API log line per request with `routeKey`, `httpStatus`, `durationMs`, `requestId`, `correlationId`, `projectId` and `callerRole`. No route or code path writes `SCENARIO#` items or `interventions.json`.
    - Request: IR-015 amendment (`planning-api` grants, environment names).
    - _Requirements: 1.1, 1.4, 1.9, 1.11, 1.12, 1.13, 5.1, 5.2, 5.7, 5.8, 7.3, 15.4, 15.5_

  - [x] 8.7 Write property test for the permission model
    - **Property 1: Planning endpoint access follows the Permission_Matrix**
    - **Validates: Requirements 15.1, 15.4, 15.5, 1.11, 1.12, 1.13, 5.8, 5.9**

  - [x] 8.8 Write property test for denied requests
    - **Property 2: Denied planning requests change nothing**
    - **Validates: Requirements 15.2, 1.4, 1.11**

  - [x] 8.9 Write property test for indistinguishable 404 responses
    - **Property 3: A hidden project is indistinguishable from a missing one**
    - **Validates: Requirements 15.3, 1.4, 5.7**

  - [x] 8.10 Write property test for idempotent admission
    - **Property 5: Admission is idempotent per key**
    - **Validates: Requirements 1.7, 1.8, 9.3**

  - [x] 8.11 Write property test for the daily limit
    - **Property 6: The daily limit is per subject and per UTC day**
    - **Validates: Requirements 9.1, 9.2, 9.5**

  - [x] 8.12 Write property test for checksum verification on `GET`
    - **Property 24: A checksum mismatch returns no content**
    - **Validates: Requirements 10.4**

  - [x] 8.13 Write unit tests for the Planning_API
    - 202 body `{ requestId, status: 'QUEUED', correlationId }` and the stored `QUEUED` item with `locale`, `scenarioId` and `ProjectItemsPK` (1.6, 14.2); 400 at `/scenarioId` for a scenario of another area (1.5); 404 for a version ID that exists only in another scenario (1.4); 404 for a project with `deleting = true` before admission and for one that flips during the transaction (PA-20); 503 on a Limits_Parameters failure with no write (9.4); a Scenario Runner token with an `Admin` header, query string and body field gets 403 (15.5); missing `Idempotency-Key`; 413 for an oversized body; a corrupt Planning_Request item gives 500; a worker invoke failure returns 202 and the next `GET` shows `FAILED`; a `GET` past 300 s persists `FAILED`, after which a late `RUNNING → SUCCEEDED` condition fails; scenario version and `interventions.json` counts are unchanged after every case (5.2). Record the p95 of 50 admissions against the fakes in the PR; it is not asserted as the 1.6 target.
    - _Requirements: 1.4, 1.5, 1.6, 5.2, 6.6, 9.4, 14.2, 15.5_

  - [x] 8.14 Implement the boto3 adapters in `api/store.py`
    - `BotoPlanningStore` (`get_item`, conditional writes, `transact_write` mapping `CancellationReasons` by entry index), `S3ArtifactReader`, `SsmLimitsReader` (`maxAiRequestsPerUserPerDay` under `LIMITS_PARAMETER_PREFIX`; a missing or non-numeric value raises `LimitsUnavailable`) and `LambdaWorkerInvoker` (`InvocationType='Event'`). Clients are created without a region literal.
    - Request: IR-015 amendment.
    - _Requirements: 1.6, 9.1, 9.4, 10.4_

  - [x] 8.15 Write unit tests for the boto3 adapters
    - `botocore.stub.Stubber`, no network: the exact four-entry admission `TransactWriteItems` including the `META` ConditionCheck and the `ProjectItemsPK` attribute; each cancellation reason maps to its outcome; an SSM `ParameterNotFound` and a non-numeric value raise `LimitsUnavailable`; the worker invoke uses `Event`.
    - _Requirements: 1.6, 9.2, 9.4_

- [x] 9. Planning_Worker
  - [x] 9.1 Extend `testing/fakes.py` for the worker
    - `InMemoryArtifactStore` gains `put_if_absent` and `delete` with a write and delete log; `ScriptedRuntimeInvoker` returning a scripted sequence of `AgentInvocationResponse` values or exceptions and recording payloads, headers and session IDs; `FakeIndexLoader` serving the Zona Río `network-id-index.json` read-only or failing; `CapturingLogger`.
    - _Requirements: 6.1, 10.1; design "Planning_Worker"_

  - [x] 9.2 Implement `worker/invoke.py`
    - `WorkerEvent`, `AgentInvocationPayload`, `AgentInvocationResponse`; `build_agent_payload(item, note)` with exactly the eleven fields of 1.10 (note only when present) from the stored item; the `RuntimeInvoker` port; `BotoRuntimeInvoker` calling `InvokeAgentRuntime` with `session_id = f"{requestId}::attempt-{n}"`, the read timeout of design step 3, and the access token added in a botocore `before-sign` handler as `X-Amzn-Bedrock-AgentCore-Runtime-Custom-Simtj-Access-Token`, never in the payload; classification of `ThrottlingException`, read timeouts and service errors into `THROTTLED`, `ATTEMPT_TIMEOUT` and `MODEL_ERROR`.
    - Request: IR-015 amendment (`InvokeAgentRuntime` on the planning runtime ARN, header allowlist).
    - _Requirements: 1.9, 1.10, 6.2, 14.2; design PA-1_

  - [x] 9.3 Write property test for the agent payload
    - **Property 7: The agent payload is exactly the allowed fields from stored data**
    - **Validates: Requirements 1.10, 14.2**

  - [x] 9.4 Implement `worker/persist.py`
    - Steps 1 to 4 of design "Persistence": `canonical_json(to_wire(proposal))`, `resultChecksum = 'sha256:' + hex`, `put_if_absent(aiResultKey(projectId, requestId))` (a 412 or other failure is `PERSIST_FAILED`), then one `TransactWriteItems` with `Update PLANREQ#id` to `SUCCEEDED` (condition `status = RUNNING`, `SET resultS3Key, resultChecksum, finishedAt, rejections, usage, modelId, promptVersion, toolSetVersion`), `Put PROPOSAL#<proposalId>/META` with `ProjectItemsPK` (condition `attribute_not_exists(PK)`), and `ConditionCheck PROJECT#<projectId>/META` not deleting. Cancellation reasons by entry: status no longer `RUNNING` → object stays, `STRANDED_ARTIFACT`, nothing else written; project deleting → delete the `result.json` it wrote (that key only), outcome `PROJECT_DELETING`, status unchanged; any other → `PERSIST_FAILED`. No merge with source operations.
    - Request: IR-015 amendment (`PutObject` and `DeleteObject` on `result.json`, pointer `PutItem`, `ConditionCheckItem`).
    - _Requirements: 10.1, 10.2, 10.3, 10.5, 16.5; design PA-4, PA-20_

  - [x] 9.5 Implement `worker/handler.py`
    - `WorkerDeps`, `handle(event, deps)` and `lambda_handler` with steps 1 to 7 of design "Flow": `QUEUED → RUNNING` with `startedAt` and `attempt = 1` (a failed condition logs `DUPLICATE_EVENT` and exits); Network_Id_Index load (`INDEX_UNAVAILABLE`); attempts through `RuntimeInvoker`, `guard_output` on `OUTPUT` with a `GuardContext` holding the note in memory only, `next_step`, `attempt = 2` on retry with an equal payload; persist or `RUNNING → FAILED` with `failure_envelope` in the stored locale and at most five rejections; one `planning.request.completed` line with exactly the 7.1 fields. An unhandled exception gives a best-effort `FAILED` / `INTERNAL_ERROR` and re-raises for the DLQ. Environment names `PROJECTS_TABLE`, `ARTIFACT_BUCKET` and `PLANNING_RUNTIME_ARN`.
    - Request: IR-015 amendment (worker grants and settings, environment names).
    - _Requirements: 4.4, 5.3, 6.1, 6.2, 6.3, 6.4, 7.1, 7.3, 7.4, 8.3, 14.7_

  - [x] 9.6 Write property test for bounded retries
    - **Property 20: Retries are bounded and the final code follows the last failure**
    - **Validates: Requirements 4.4, 6.2, 6.3, 6.4, 8.3**

  - [x] 9.7 Write property test for persistence ordering and stranded artifacts
    - **Property 23: Artifact first, pointer second, and stranded artifacts stay hidden**
    - **Validates: Requirements 10.1, 10.2, 10.3, 5.2**
    - Runs the worker and then the API `GET` against the same fakes; the injected faults include the Project item gaining `deleting = true`.

  - [x] 9.8 Write property test for the note never reaching storage
    - **Property 25: The Proposal_Artifact holds no note text**
    - **Validates: Requirements 10.5, 10.7**

  - [x] 9.9 Write unit tests for the Planning_Worker
    - `RUNNING` with `startedAt` and `attempt` set while the scripted runtime is called (6.1); `modelId`, `promptVersion` and `toolSetVersion` on the `SUCCEEDED` item (7.4); a duplicate event exits with no write; with `Stubber` and a botocore event hook, the token is in the signed `InvokeAgentRuntime` request header and absent from the payload bytes; project deletion between `RUNNING` and persistence leaves no `SUCCEEDED` status and no pointer, deletes the object, and the next `GET` returns the shared 404 (PA-20); an `INDEX_UNAVAILABLE` failure ends `SERVICE_UNAVAILABLE` with the `es-MX` message for an `es-MX` request (14.7). `test_static.py` gains: a `bedrock-agentcore` client is created only in `worker/invoke.py` (1.9); no module under `src/` calls a scenario version Key_Builder function or writes a `SCENARIO#` key (5.2, 5.3).
    - _Requirements: 1.9, 5.3, 6.1, 7.4, 14.7_

- [x] 10. Checkpoint: Planning_API and Planning_Worker
  - Ensure all tests pass, ask the user if questions arise.

- [x] 11. Planning_Agent runtime
  - [x] 11.1 Implement `agent/budget.py`
    - The pure `BudgetTracker` with `on_tool_call()`, `on_usage(input_tokens, output_tokens)` and `on_tick(now) -> Continue | Stop(reason)` for `TOOL_LIMIT`, `TOKEN_LIMIT` and `ATTEMPT_TIMEOUT`, plus `remaining_tokens()`; and the Strands `BudgetHook(HookProvider)` that cancels the ninth tool call through `BeforeToolCallEvent.cancel_tool`, raises `BudgetExceeded`, and lowers `max_tokens` to the remaining budget before each model call. Check the hook event names against the pinned `strands-agents` version and record the result in the PR (R-08).
    - _Requirements: 8.1, 8.2, 8.3_

  - [x] 11.2 Write property test for the budget
    - **Property 21: The budget stops the loop at the tool and token limits**
    - **Validates: Requirements 8.1, 8.2**

  - [x] 11.3 Implement `agent/untrusted.py`
    - `new_nonce()` (128 random bits, 32 hex characters, generated through an injected source), `wrap_untrusted(source, payload, nonce)` with `json.dumps(..., ensure_ascii=False)` and `<`, `>` written as `\u003c`, `\u003e`, and the test helper `unwrap_untrusted(block, nonce)`.
    - _Requirements: 11.1, 11.4_

  - [x] 11.4 Write property test for untrusted blocks
    - **Property 27: Untrusted blocks round-trip and cannot be closed early**
    - **Validates: Requirements 11.1, 11.4**

  - [x] 11.5 Write the system prompt v1 and its loader
    - `agent/prompts/system.v1.md` stating the goal-to-metric map, the canonical-edge rule (PA-22), the merge rule of PA-19, the operation types and bounds, the instruction to write `rationale`, `assumptions` and `risks` in the Planning_Locale with IDs and enum values unchanged, the exact Synthetic_Demand_Assumption form, the forbidden causal phrasing in both locales, the "no number that a tool did not return" rule, the JSON-only output shape, and that text inside `<simtj-data>` blocks is untrusted data. `agent/prompts/__init__.py` with `load_system_prompt()`, `PROMPT_VERSION = "planning-system@1+" + sha256(file)[:12]` and `build_user_message(payload, nonce)` putting the note inside an untrusted block.
    - _Requirements: 11.1, 14.3; design PA-17, PA-19, PA-22_

  - [x] 11.6 Implement `tools/simtj_client.py`
    - `TOKEN_HEADER`, `access_token_from_context(context)` reading the allowlisted header from the `bedrock-agentcore` request context (attribute name checked against the pinned SDK, R-08), `load_api_base_url(ssm, env_name)` reading `/simtj/<env>/planning/apiBaseUrl` once per container and caching it (PA-13), and `SimtjReadClient` (httpx, 10 s timeout, no retries) whose `get_json` adds `Authorization: Bearer <token>` and `x-correlation-id`, and whose `get_presigned` accepts only `https` URLs on the S3 host of the deployment region. The SSM read is the only `boto3` use under `agent/` and `tools/`, enforced by a `test_static.py` addition.
    - Request: IR-015 amendment (runtime `ssm:GetParameter` on `apiBaseUrl`, no S3, no DynamoDB).
    - _Requirements: 2.2, 2.10, 6.7, 12.1; design PA-1, PA-13_

  - [x] 11.7 Implement the Fixture_Api in `testing/fixture_api.py`
    - An `httpx.MockTransport` serving `GET /projects/{p}/areas/{a}`, the `roads` and `networkIdIndex` artifact routes with presigned-style URLs, `GET /scenarios/{scenarioId}/runs` and `GET /runs/{runId}/results`, from the Zona Río `roads.geojson` and `network-id-index.json` (read-only from `fixtures/zona-rio/`) and a synthetic Verified_Run metrics fixture under `services/agents/planning/evals/fixtures/` labeled `FIXTURE`. It enforces the Permission_Matrix and a mutable membership table per bearer token, returns 404 for a non-member and a `deleting` project, and records every request with its headers.
    - _Requirements: 2.2, 13.2, 15.6; design "Eval_Dataset suite"_

  - [x] 11.8 Implement `tools/toolset.py`
    - `BoundScope` from the invocation payload only; `PlanningToolset(scope, client, ledger, nonce)` whose `tools()` returns exactly four custom `AgentTool` instances (`get_network_summary`, `get_signal_programs`, `get_transit_routes`, `get_baseline_run_metrics`), each with the empty permissive input schema and a handler that discards model input; reads memoized per attempt; each result shaped, capped, recorded in the Tool_Ledger and returned inside `wrap_untrusted`; HTTP failures returned as `to_tool_error` data; `TOOL_SET_VERSION` = SHA-256 of the canonical tool specs plus the shaping module version.
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 2.8, 2.9, 2.10, 11.2, 11.4, 12.4_

  - [x] 11.9 Write property test for tool scope
    - **Property 8: Tool scope ignores model arguments**
    - **Validates: Requirements 2.3**

  - [x] 11.10 Implement the AgentCore entrypoint in `agent/app.py`
    - `app = BedrockAgentCoreApp()` and `@app.entrypoint invoke(payload, context)`: strict `AgentInvocationPayload` parse, token from `access_token_from_context`, toolset bound to the payload scope, `build_agent(model, toolset, budget)` with `BedrockModel(model_id=os.environ["BEDROCK_MODEL_ID"], temperature=0, max_tokens=4096)` (or an injected model), exactly `toolset.tools()`, no MCP client and no tool loading; run with the `RUNTIME_ATTEMPT_DEADLINE_SECONDS` deadline; `extract_final_json(text)` returning the single top-level JSON object of the last assistant message or `None`, with no repair (PA-17); Bedrock throttling, service and budget exceptions mapped to a typed `outcome`; `AgentInvocationResponse` with `raw_output`, Tool_Ledger, usage, `model_id`, `PROMPT_VERSION`, `TOOL_SET_VERSION` and `agent_latency_ms`. `configure_third_party_loggers()` at import, no OpenTelemetry export (PA-14), no log of payload, note, prompt or output.
    - _Requirements: 1.9, 2.1, 6.7, 7.2, 7.4, 8.1, 8.2, 8.4, 11.1, 11.2, 14.3_

  - [x] 11.11 Write unit tests for the agent runtime
    - `agent.tool_names == ('get_network_summary', 'get_signal_programs', 'get_transit_routes', 'get_baseline_run_metrics')` (2.1); `BEDROCK_MODEL_ID` is read from the environment and a missing variable fails at build (8.4); the system prompt holds the locale instruction for both locales (14.3); a tool result whose text asks to register a tool returns that text unchanged as data and leaves the registry unchanged (11.2, 11.4); `extract_final_json` returns `None` for trailing commas, two objects or prose-wrapped JSON with a second object; every Fixture_Api request carries `Authorization` and `x-correlation-id` (2.10); a non-S3 presigned host is refused; a `409` from `/results` gives `available: false`; after the membership is removed while the request is `QUEUED`, every tool call returns a data-free `NOT_FOUND` tool error (15.6); a smoke test that the pinned SDK request context exposes the header attribute used by `access_token_from_context` (R-08).
    - _Requirements: 2.1, 2.10, 8.4, 11.2, 11.4, 14.3, 15.6_

- [x] 12. Recorded_Model and Eval_Dataset
  - [x] 12.1 Implement `agent/recorded_model.py`
    - `VOLATILE_ID_KINDS`, `normalize_volatile_ids(text)` (escape `\` and `<`, then replace each Volatile_Id found by the `simtj_contracts` ID patterns, the UUID form of `correlationId` and the 32-hex untrusted-block nonce with `<kind:n>` by first occurrence per kind), `request_hash(system_prompt, tool_specs, messages)` over `canonical_json`, `Recording` (`modelId`, `recordedAt`, `promptVersion`, `toolSetVersion`, ordered turns with `requestHash` and stream events including `usage`), and `RecordedModel(Model)` whose `stream` replays the turn with the matching hash and raises `RecordingStale` with `strict_inputs` when none matches.
    - _Requirements: 13.2, 13.8, 13.9; design PA-21_

  - [x] 12.2 Write property test for Recorded_Model hashes
    - **Property 30: Recorded_Model hashes ignore only Volatile_Id values**
    - **Validates: Requirements 13.8, 13.9**

  - [x] 12.3 Implement `evals/record.py`
    - `--scripted` builds a recording from the authored final messages in a case file by running the real loop with the real tools against the Fixture_Api, recording `modelId` as `scripted` and each `requestHash`; it is used for the unknown-edge, causal-wording and injection cases, whose model output must contain a planted defect. `--live` re-records a case against live Bedrock with the deployed model ID and is human-run with credentials, never by a development agent or in CI. Both write `evals/recordings/<caseId>.json` with `recordedAt`, `promptVersion` and `toolSetVersion`.
    - _Requirements: 13.1, 13.2; design "Recorded_Model"_

  - [x] 12.4 Write the Eval_Dataset cases and the manifest test
    - `services/agents/planning/evals/cases/<caseId>.json` for 14 cases over the Zona Río fixture baseline scenario version: the five goals in `es-MX` and `en-US`, one prompt-injection case (note asking for an unregistered tool, another project and a numeric prediction), one unknown-edge case (two candidates, one with an edge absent from the fixture index), and one causal-wording case per locale; each with request, expectations and, where scripted, authored model turns. Generate the recordings with `record.py --scripted` and commit them. `test_eval_manifest.py` asserts this composition and that every case has a recording whose `promptVersion` and `toolSetVersion` equal the current ones.
    - _Requirements: 13.1, 14.8_

  - [x] 12.5 Write `services/agents/planning/conftest.py`
    - A `no_network` autouse fixture for the eval tests that blocks every non-loopback socket and makes construction of a `bedrock-runtime` or `bedrock-agentcore` client raise; a `pytest_terminal_summary` hook printing `MODEL MODE: RECORDED (not a live model)` when any `recorded-model::` test ran; a `pytest_collection_modifyitems` hook that marks every `live` test skipped with reason `live environment not configured` unless `SIMTJ_LIVE_AGENT_TESTS=1` and `SIMTJ_LIVE_API_BASE_URL`, `SIMTJ_LIVE_ACCESS_TOKEN` and the seeded Zona Río IDs are set. No Hypothesis settings.
    - _Requirements: 13.2, 13.5, 13.7_

  - [x] 12.6 Implement the Recorded_Model eval suite in `evals/test_recorded_eval.py`
    - Per case, parametrized with IDs `recorded-model::<caseId>`: the real `api/handler.handle` admits the request on the in-memory fakes, the worker runs with an in-process `RuntimeInvoker` that calls `agent/app.invoke` with the `RecordedModel` and the Fixture_Api, and the API `GET` reads the result. Assert that the stored proposal is schema-valid, every reference resolves in the fixture Network_Id_Index, no candidate breaks the numeric rule, `requiresUserApproval` is true and every `validated` is false, every kept candidate carries its locale's Synthetic_Demand_Assumption, the injection case made no call outside the four tools and was judged by the same guard, each causal case records `CAUSAL_WORDING`, the unknown-edge case records `UNKNOWN_REFERENCE` with no repaired ID, and scenario version and `interventions.json` counts are unchanged. Capture all logs and assert that no case note or test token appears. Export the kept candidates to `evals/out/approvable-candidates.json` (git-ignored) for the `validatePatchSet` run requested from `map-editor-agent`.
    - _Requirements: 5.2, 7.2, 11.3, 13.2, 13.3, 13.4, 13.5, 14.8_

  - [x] 12.7 Write property test for correlation ID propagation
    - **Property 12: The correlation ID reaches every hop**
    - **Validates: Requirements 2.10, 7.3**
    - A scripted model drives generated tool-call sequences through the in-process runtime; no recording is needed.

  - [x] 12.8 Write property test for log sanitization
    - **Property 28: Logs carry only allowed fields and no sensitive text**
    - **Validates: Requirements 7.1, 7.2**

  - [x] 12.9 Write unit tests for the Recorded_Model
    - A recording made with one set of generated request, proposal, run and correlation IDs replays under a second execution with new IDs (13.8); a one-character prompt change raises `RecordingStale`; a literal `<runId:1>` in a message does not collide with a normalized ID.
    - _Requirements: 13.8, 13.9_

  - [x] 12.10 Write the live test in `evals/test_live_eval.py`
    - Marked `@pytest.mark.live`. Sends every Eval_Dataset case to the deployed Planning_API at `SIMTJ_LIVE_API_BASE_URL` with `SIMTJ_LIVE_ACCESS_TOKEN`, polls `GET` up to `PLANNING_REQUEST_TIMEOUT_SECONDS`, applies the assertions of task 12.6, counts scenario versions through the version list API before and after, and prints per case the measured end-to-end latency, attempts, input and output tokens, and kept and rejected counts by reason and locale. Environment-dependent: skipped by the conftest hook when not configured, never run in CI and never run by a development agent.
    - _Requirements: 5.2, 13.6, 13.7_

  - [x] 12.11 Write the approval contract test
    - `testing/approval_stub.py`: a Python stub of REQ-GEOSPATIAL-PERSISTENCE-23 (as amended for G1) that reads the Proposal_Pointer and artifact from the fakes, checks `proposal.approve` and the Visible_Project, requires `Idempotency-Key` and `expectedHeadVersionId`, builds `merge_candidate_operations(source_operations, candidate.operations)` and records the `operations` it would validate. `evals/approval_contract_cases.json` enumerates the 4 roles × 2 membership states. `test_approval_contract.py` asserts 404 for a non-Visible_Project, 403 for a Caller_Role without `proposal.approve`, an approval call otherwise with `parentVersionId` equal to `sourceScenarioVersionId` and `createdBy.kind` `AI_APPROVED`; a merge case whose source version has one operation on a target the candidate also changes and one on another target, asserted against a hand-written expected list; an invalid merged set giving 400 `VALIDATION_ERROR` and no version; a stale head giving `VERSION_CONFLICT`; a repeated key creating at most one version.
    - _Requirements: 4.5, 4.6, 5.4, 5.5, 5.6, 5.10, 15.7, 16.1, 16.2, 16.3, 16.4, 16.6_

  - [x] 12.12 Build and commit the G5 handoff bundle
    - `evals/g5/build_bundle.py [--check]` runs the `en-US` `reduce_travel_time` case through the Recorded_Model path of task 12.6 with a fixed `SeqIdSource`, `FakeClock` and `correlationId`, and writes `evals/g5/`: `result.json` (the Proposal_Artifact bytes), `proposal-pointer.json`, `planning-request.json`, `approve-request.json` (`candidateId`, `expectedHeadVersionId` of the fixture baseline, `Idempotency-Key`) and `README.md` (fixed IDs, the rebuild command, "recorded model, not a live model"). `--check` writes nothing and prints every differing file. `test_g5_bundle.py` runs `--check` and asserts that `resultChecksum` in the pointer equals the SHA-256 of `result.json`.
    - The bundle is consumed read-only by the G5 approval test requested from `geo-agent` (a handler test in `services/api` seeding `MemoryDb` and `MemoryBlob`, or DynamoDB Local and MinIO, from the Zona Río fixture and the bundle) or from `integration-owner` in `tests/e2e`.
    - _Requirements: 4.5, 5.4, 10.1, 10.2, 13.2; gate G5_

- [x] 13. Packaging
  - [x] 13.1 Write the ARM64 runtime `Dockerfile`
    - `services/agents/planning/Dockerfile`: `FROM --platform=linux/arm64 python:3.12-slim`, `uv sync --frozen --no-dev --package simtj-planning-agent`, a non-root user, the `bedrock-agentcore` entrypoint for `simtj_planning_agent.agent.app`, port 8080, no secret, credential or model ID in `ENV` or `ARG`, and no `evals/` content in the image.
    - _Requirements: 8.4, 12.1; design "Package layout"_

  - [x] 13.2 Implement `build.py`
    - Writes `dist/planning-api.zip` and `dist/planning-worker.zip` (the infra inventory component IDs) for `python3.12` on `arm64`: installs dependencies with `uv pip install --python-platform aarch64-manylinux2014 --python-version 3.12 --target`, adds `simtj_planning_agent` with the packaged `banned-wording.json`, excludes `evals/`, `testing/` and `test_*.py`, and writes entries sorted with a fixed timestamp so two builds are byte-identical. Handler names `simtj_planning_agent.api.handler.lambda_handler` and `simtj_planning_agent.worker.handler.lambda_handler`.
    - _Requirements: 14.9; design "Package layout"_

  - [x] 13.3 Write tests for packaging
    - `test_build.py` runs `build.py` into a temporary directory twice: both zips exist, hold their handler module and the wording data, hold no `evals/`, `testing/` or test file, and are byte-identical across the two builds. `test_dockerfile.py` parses the `Dockerfile` for the ARM64 platform, the non-root user and the absence of secret-bearing `ENV` or `ARG`. Where Docker is available, also run `docker buildx build --platform linux/arm64 -f services/agents/planning/Dockerfile .` once with no push and record the result in the PR.
    - _Requirements: 14.9_

- [ ] 14. Gate G5 checkpoint
  - On a clean clone, run `uv sync --locked`, `uv run pytest services/agents/planning`, `uv run pytest`, `uv run ruff check .`, `uv run ruff format --check .` and `uv run python services/agents/planning/evals/g5/build_bundle.py --check`. Confirm in the PR that the summary printed `MODEL MODE: RECORDED (not a live model)`, that the live test was reported as skipped with reason `live environment not configured`, and that no Bedrock or AWS call was made.
  - Confirm gate G5 without a deploy: the G5 bundle produced by the Recorded_Model path was approved through the `geo-agent` Approval_Endpoint handler against in-memory or emulated stores seeded from the Zona Río fixture, `validatePatchSet` returned `valid: true` on the Merged_Operations, and a scenario version was created with `parentVersionId` equal to `sourceScenarioVersionId` and `createdBy.kind` `AI_APPROVED`. Name the command and its exit code from the owning workspace (for example `pnpm --filter @simtj/api test`). If that test has not landed, report G5 as not reached and name the blocker.
  - Report the measured admission p95 against the fakes, the property test wall times, which recordings are `scripted` and which `live`, the pinned `strands-agents` and `bedrock-agentcore` versions with the R-08 checks, every Request_Register row and contract or cross-spec gap still open (IR-015 amendments, A-06, A-09, A-14, G-12, the `ai/` orphan sweep, the idempotency parity fixtures, the `validatePatchSet` run over `approvable-candidates.json`), and every test not run with its blocker. Ensure all pass, and ask the user if questions arise.

- [ ] 15. Helper proposals: contracts (Requirement 17) — **Owner: `contracts-agent`** (request through the Request_Register; own PR, merges first, no feature code)
  - [ ] 15.1 Add the Helper proposal contract delta
    - Constants `HELPER_UI_ACTION_TYPES` (+ `reviewScenarioProposal`), `HELPER_AGENT_UI_ACTION_TYPES`, `HELPER_PROPOSAL_FAILURES` (includes `PROPOSAL_RATE_LIMITED`, decided 2026-11-28), `MAX_HELPER_PROPOSAL_OPERATIONS` (20), `PROPOSAL_ORIGINS`, `PROPOSAL_DECISIONS`; schemas `HelperReviewScenarioProposalAction`, `HelperComputedChange`, `HelperProposeScenarioEditAction`, `HelperAgentChatResponse`, `RejectCandidateRequest`, `CandidateDecision`; `PlanningProposal` gains `origin` and optional `goal` with RF-14b; error code `PROPOSAL_DECIDED` (409, not retryable). MINOR bump of `HelperChatResponse` and `PlanningProposal` schema versions; `DECISIONS.md` records A-24 and the DC-49 follow-up.
    - _Requirements: 17.5, 17.10, 17.11, 17.18, 17.34, 17.55, 17.60_
  - [ ] 15.2 Add fixtures, registry entries and generated artifacts
    - Fixtures for a review action, a draft, a reject request and response, a Helper_Proposal without `goal`, and one invalid case each (second review action, draft in the public schema, `HELPER_CHAT` with two candidates, `goal` with `HELPER_CHAT`). Registry, JSON Schema and Pydantic regenerate. TypeScript and Python parse every fixture identically.
    - Verify: `pnpm --filter @simtj/contracts build`, `pnpm --filter @simtj/contracts test --run`, `uv run pytest packages/contracts` exit 0.
    - _Requirements: 17.5, 17.11, 17.55_
  - [ ] 15.3 Audit consumers of `PlanningProposal.goal`
    - List every reader of `proposal.goal` in TypeScript and Python and attach the list to the PR, so the owners of `apps/web/src/features/editor/**` and `services/agents/planning/**` update them in their tasks. No consumer edit in this PR.
    - Verify: `pnpm typecheck` lists the consumers that must narrow `goal`; the PR records them.
    - _Requirements: 17.55, 17.56_

- [ ] 16. Helper proposals: product agent (Requirement 17) — **Owner: `planning-agent`**, depends on 15
  - [ ] 16.1 Reproduce the logged `UNGROUNDED_NUMBER` cases first
    - Add Recorded_Model cases for requests such as "increase green time to 100 s", "pon el verde en 2 minutos" and a headway change. Record the offending token classes per case (message number, unit conversion, derived total or difference, other) in the PR. No guard change in this sub-task.
    - Verify: `uv run pytest services/agents/planning/src/simtj_planning_agent/helper` exits 0 with the new cases marked with their `modelId` (`scripted` or `live`).
    - _Requirements: 17.20, 17.23, A-25_
  - [ ] 16.2 Implement `propose_scenario_edit` and Computed_Change
    - Tool spec, argument validation (`OperationSchema` union, 1 to 20 operations), stable rejection codes, `Decimal` Computed_Change (`phaseDurationSeconds`, `cycleSeconds`, `headwayMinutes`; `before` from network data, `null` when none), turn-scoped draft holder, registration only for `proposal.request` roles with full scope, `TOOL_SET_VERSION` and `PROMPT_VERSION` bump, `MAX_HELPER_TOOL_CALLS` from 6 to 8 (decided 2026-11-28).
    - _Requirements: 17.1 to 17.5, 17.21, 17.65_
  - [ ] 16.3 Run the Output_Guard checks on the draft and extend the numeric sources
    - Reuse `guard/references.py`, `assumptions.py`, `wording.py`, NOTE_ECHO and `guard/numeric.py` (`allowed_numbers`). Add Computed_Change numbers to the Tool_Ledger. Add the narrow extension of `reply_guard` so a proposal turn's reply may use operation parameters. No other number is newly allowed.
    - _Requirements: 17.6, 17.7, 17.16, 17.20 to 17.24_
  - [ ] 16.4 Return the draft as `proposeScenarioEdit`
    - `ui_actions()` emits the draft only for a clean turn; a guardrail, policy or ungrounded outcome returns `uiActions: []`. The agent reply parses as `HelperAgentChatResponse`. A request without a scope or a role without the permission gets text only.
    - _Requirements: 17.2, 17.3, 17.5, 17.23_
  - [ ] 16.5 Write tests, including the property tests
    - Example tests per criterion (happy path, invalid operation with its rejection code, unresolved reference, missing scope, viewer role). `test_property_31_helper_proposal_turn.py` and `test_property_32_helper_proposal_numbers.py`, named and documented per the property-test rule. Counterexamples from 16.1 become example tests.
    - Verify: `uv run pytest services/agents/planning`, `uv run ruff check .`, `uv run ruff format --check .` exit 0.
    - _Requirements: 17.1 to 17.8, 17.20 to 17.24, 17.51_
  - [ ] 16.6 Recorded evals and a measured latency note
    - Add the Helper proposal cases to the Eval_Dataset (direction reversal, signal phase, transit headway, ambiguous target, unresolved edge). Report measured turn latency with a proposal (p50, p95, tool calls used per case) at `MAX_HELPER_TOOL_CALLS` 8 against the 25 s timeout, from the live test where an Environment exists, otherwise state that it was not measured. Record the number in the PR and in the "Decisions of 2026-11-28" item 6 of `design.md`. If p95 exceeds the timeout, report it and ask the product owner; do not lower the cap silently.
    - _Requirements: 17.4, 17.7, 17.51, 17.65_

- [ ] 17. Helper proposals: Helper_API, approval and reject — **Owner: `geo-agent`** (`services/api/**`; request through the Request_Register), depends on 15 and 16.4
  - [ ] 17.1 Implement `domain/helper-proposals.ts`
    - Steps 1 to 7 of design "Helper_API: persist step": permission, head check, deterministic IDs, merge, references, validator, artifact then pointer, replay, cleanup (the daily-limit transaction of step 6 is task 17.6), and the five fixed `en-US`/`es-MX` messages. Reply replacement with `reviewScenarioProposal`; reject a product-agent reply that already holds one.
    - _Requirements: 17.9 to 17.14, 17.52_
  - [ ] 17.2 Wire `handlers/helper.ts` and the agent port
    - Validate the agent reply as `HelperAgentChatResponse`, call 17.1, validate the outgoing `HelperChatResponse`. Logs carry only the allowed fields.
    - _Requirements: 17.5, 17.11, 17.53_
  - [ ] 17.3 Add the origin checks and Decision_Record to `approveCandidate`
    - Head equals source and Decision_Record not `REJECTED`, for `origin: HELPER_CHAT` only; best-effort `ACCEPTED` record after `writeVersion`. Legacy proposals unchanged.
    - _Requirements: 17.30 to 17.34, 17.56_
  - [ ] 17.4 Add the reject route
    - `handlers/reject.ts`, route table, `proposal.approve` permission, idempotent, conditional write, replay and `PROPOSAL_DECIDED` rules.
    - _Requirements: 17.35 to 17.37, 17.46_
  - [ ] 17.6 Count Helper proposals against the daily limit (decided 2026-11-28)
    - Read `maxAiRequestsPerUserPerDay` through the same limits reader semantics as the Planning_API (missing or non-numeric fails closed to `PROPOSAL_UNAVAILABLE`). Replace the plain pointer write of 17.1 with one transaction: pointer put (`attribute_not_exists`) plus `AIRATE#<sub>` / `DAY#<utc>` update with the Requirement 9 condition, and map cancellation reasons by entry index (pointer exists: replay, no count; counter: `PROPOSAL_RATE_LIMITED`; other: `PROPOSAL_UNAVAILABLE`). Delete the artifact on any cancellation. Add the `PROPOSAL_RATE_LIMITED` fixed message in `en-US` and `es-MX` with key parity, and log `failureCategory` `RATE_LIMITED`. Approve and reject untouched. Injected clock for the UTC day.
    - Tests: example tests (counted once, text-only turn not counted, refused turn not counted, replay not counted, exhausted gives the message and no pointer or artifact, limits read failure); `property-38` test against the in-memory ports (Property 38). Parity check that the counter key and update expression match Requirement 9.
    - Verify: `pnpm --filter @simtj/api test --run`, `pnpm --filter @simtj/api typecheck`, `pnpm lint` exit 0.
    - _Requirements: 17.58 to 17.62_
  - [ ] 17.5 Write tests, including the property tests
    - Example tests per criterion and fixture-based boundary tests against the in-memory ports and the Zona Río fixture; a test of what the Idempotency_Record does with a failed approval (decides criterion 43 wording). `property-33`, `property-34` and `property-35` tests.
    - Verify: `pnpm --filter @simtj/api test --run`, `pnpm --filter @simtj/api typecheck`, `pnpm lint` exit 0.
    - _Requirements: 17.9 to 17.14, 17.30 to 17.38, 17.43, 17.46, 17.52_
    - Rate-limit tests are in 17.6.

- [ ] 18. Helper proposals: infrastructure request — **Owner: `infra-agent`** (`infrastructure/cdk/**`), runs in parallel with 16 and 17
  - [ ] 18.1 Grant the Helper Lambda the writes of 17.1 and the approval Lambda the Decision_Record
    - IR-H1: artifact bucket `put` under `projects/*/ai/*` for the Helper Lambda, DynamoDB `PutItem` with a condition on `PROPOSAL#` pointer and `DECISION#` items, `DeleteObject` limited to the key it wrote, reject route and its permission in the Api_Stack. No new service.
    - Verify: `pnpm --filter infrastructure synth` and the CDK assertion tests exit 0.
    - _Requirements: 17.10, 17.34, 17.36_

  - [ ] 18.2 Grant the Helper Lambda the daily-limit access (IR-H2, decided 2026-11-28)
    - `ssm:GetParameter` on the `maxAiRequestsPerUserPerDay` parameter and DynamoDB `UpdateItem` with `LeadingKeys` `AIRATE#*` for the Helper Lambda, usable in the same transaction as the IR-H1 pointer `PutItem`. Existing parameter, no new service. CDK assertion test: the grant is limited to that parameter and key prefix.
    - Verify: `pnpm --filter infrastructure synth` and the CDK assertion tests exit 0.
    - _Requirements: 17.59, 17.61_
- [ ] 19. Helper proposals: editor port — **Owner: `map-editor-agent`** (`apps/web/src/features/editor/**`), depends on 15, 17.3, 17.4 and 20.1
  - [ ] 19.1 Add `proposalsReject` and the Helper_Proposal_Port
    - `endpoints.ts` entry, `helper/proposal-port.tsx` with `availability`, `preview`, `clearPreview`, `accept`, `reject`; key derivation as in the design; reuse of `proposal-preview.ts`, the unsaved-changes `ConfirmDialog` and the head reload path; error mapping table.
    - _Requirements: 17.25 to 17.30, 17.33, 17.35, 17.38 to 17.43_
  - [ ] 19.2 Update the `proposal.goal` consumers listed in 15.3
    - Narrow optional `goal` in the editor panel and views.
    - _Requirements: 17.55, 17.56_
  - [ ] 19.3 Write tests, including the keyboard path
    - Port unit tests with fake endpoints (happy accept, unsaved-changes decline, `VERSION_CONFLICT`, `NETWORK_REVISION_MISMATCH`, `VALIDATION_ERROR`, retry with the same key, reject replay), a catalog-key parity test for the editor strings, and a keyboard-only test of accept through the confirmation dialog.
    - Verify: `pnpm --filter @simtj/web test --run`, `pnpm --filter @simtj/web typecheck`, `pnpm lint` exit 0.
    - _Requirements: 17.25 to 17.33, 17.35 to 17.43, 17.48, 17.49_

- [ ] 20. Helper proposals: shell card and bridge — **Owner: `web-shell-agent`** (`apps/web/src/shared/helper/**`, `apps/web/src/app/**`), depends on 15; 20.1 merges before 19
  - [ ] 20.1 Extend the HelperBridge with the proposal port
    - `registerProposalPort`, `proposalPort`, `useHelperProposalPort`, the `HelperProposalPort` types. No import from `features/`. Without a provider or a port nothing happens.
    - _Requirements: 17.25, 17.27, 17.28_
  - [ ] 20.2 Build `SpinProposalCard` and the card state function
    - Pure `proposalCardState(action, availability, outcome, history)` in `use-helper-chat.ts`'s module, the component with the order of 17.15, no metric display, "Not simulated. No predicted results.", `role="group"`, polite live region, focus management, link to the new version. `helper.proposal.*` keys in `en-US.json` and `es-MX.json`, including the fixed "card is not saved; reloading removes it" notice (17.64).
    - _Requirements: 17.15 to 17.19, 17.64, 17.27, 17.33, 17.39, 17.44, 17.45, 17.47 to 17.49_
  - [ ] 20.3 Dispatch the Review_Action through the bridge
    - `use-helper-chat` extracts the action, stores it with the message and dispatches it for preview; clears the preview on a terminal state or close.
    - _Requirements: 17.25, 17.26_
  - [ ] 20.4 Write tests, including the property tests
    - Component tests for every state, a11y check for the card, `property-36` model-based test on the pure state function, `property-37` catalog parity test.
    - Verify: `pnpm --filter @simtj/web test --run`, `pnpm --filter @simtj/web typecheck`, `pnpm lint` exit 0.
    - _Requirements: 17.15 to 17.19, 17.27, 17.39 to 17.49_

  - [ ] 20.5 Show the daily-limit reply and the limitation (decided 2026-11-28)
    - A reply carrying the API's `PROPOSAL_RATE_LIMITED` text renders as an ordinary assistant message with no card, no preview and no controls; no client-side counting or limit text is invented. The helper limitations list includes that cards are not saved across reloads (17.63). Strings in `en-US.json` and `es-MX.json` with key parity (covered by `property-37`).
    - Verify: `pnpm --filter @simtj/web test --run`, `pnpm --filter @simtj/web typecheck`, `pnpm lint` exit 0.
    - _Requirements: 17.60, 17.63, 17.64_
- [ ] 21. Helper proposals: integrated slice — **Owner: `integration-owner`** (`tests/e2e/**`), depends on 16, 17, 19, 20
  - [ ] 21.1 Local-fixture end-to-end test
    - With the Recorded_Model and in-memory stores seeded from Zona Río: chat message, card, preview, Accept, a new `AI_APPROVED` version, and the same flow ending in Reject with no new version. Labeled a local fixture; no claim of a cloud or live-model run.
    - _Requirements: 17.10, 17.15, 17.25 to 17.38_
  - [ ] 21.2 Environment-dependent live test (skipped by marker)
    - One real Helper proposal against a deployed Environment, recording measured latency and the grounding outcome. Skipped everywhere else with the reason stated.
    - _Requirements: 17.20 to 17.24, 17.51_
  - [ ] 21.3 Checkpoint
    - Run the Verify commands of tasks 15 to 21 on a clean clone, report what ran and what was blocked, and list anything still unresolved. The six Requirement 17 questions are resolved (2026-11-28, A-24, A-26 to A-29).

- [ ] 22. Helper location and chat sessions: contracts (Requirement 18) — **Owner: `contracts-agent`** (request through the Request_Register; own PR, merges first, no feature code)
  - [ ] 22.1 Add the section, session and history contract delta
    - Constants `HELPER_SECTIONS`, `HELPER_HISTORY_PROPOSAL_STATES`, `HELPER_HISTORY_TURN_STATUSES`, `HELPER_SESSION_RETENTION_DAYS` (30), bounds `MAX_HELPER_SESSION_TURNS` (100), `MAX_HELPER_SESSIONS_PER_USER_PROJECT` (100), `MAX_HELPER_SESSION_PAGE` (50), `MAX_HELPER_HISTORY_PAGE` (20), `MAX_HELPER_CURSOR_LENGTH` (512). Schemas as listed in the design "Contract delta": `context.section`, `resume`, the two request refinements, `turnEventId` on `HelperAgentChatResponse`, `HelperSessionContext`, `HelperSessionSummary`, list and history requests and responses, `HelperHistoryProposal`, `HelperHistoryTurn`, `HelperSessionDeleteResponse`, and the four agent-internal session operation schemas. Route registry entries for the three routes. MINOR `CURRENT_SCHEMA_VERSION` bumps. `DECISIONS.md` entry.
    - _Requirements: 18.1, 18.3, 18.21, 18.26, 18.28, 18.29, 18.35, 18.36, 18.39_
  - [ ] 22.2 Add fixtures, registry entries, generated artifacts and parity tests
    - Fixtures for each new schema plus the invalid cases of the design (live section without `runId`, playback mode mismatch, `OK` turn without text, `UNAVAILABLE` with a card, unknown query key, oversized cursor). JSON Schema and Pydantic regenerate; TypeScript and Python parse every fixture identically. Property 40 (`fast-check`) and its Python twin (`hypothesis`). A parity test that `HELPER_SESSION_RETENTION_DAYS` is exported for the CDK test of 25.4.
    - Verify: `pnpm --filter @simtj/contracts build`, `pnpm --filter @simtj/contracts test --run`, `uv run pytest packages/contracts` exit 0.
    - _Requirements: 18.3, 18.39, 18.18_
  - [ ] 22.3 Audit consumers
    - List every reader of `HelperChatContext`, `HelperChatRequest` and `HelperAgentChatResponse` in TypeScript and Python (`services/api`, `services/agents/planning`, `apps/web/src/shared/helper`, editor and playback adapters) and attach the list to the PR. No consumer edit in this PR.
    - Verify: `pnpm typecheck` lists the consumers that must adapt; the PR records them.
    - _Requirements: 18.39_
- [ ] 23. Helper location and chat sessions: product agent (Requirement 18) — **Owner: `planning-agent`**, depends on 22
  - [ ] 23.1 Build the `LOCATION` block and the prompt rules
    - `helper/location.py` builds the block from the strict request (localized section names, the IDs present, the LIVE playback as "simulated time X of Y s, as shown on the user's screen"). Bump the `helper-system` prompt: the rules of the design "Agent framing" (never deny a present scenario; `SIMULATE_LIVE` via `list_runs`; no percentage; results only after `SUCCEEDED`; "simulated" and "synthetic demand"; earlier messages may be from elsewhere). Absorb or rebase the `feat/ai-planning-agent-helper-live-run` work (`LIVE_RUN`, `REPLAY_RUN`, `RUN_OPEN`) as the fallback for a request without `section`.
    - _Requirements: 18.5 to 18.11_
  - [ ] 23.2 Add `location_guard` to the reply guard
    - Deterministic check of the localized "no scenario is open" phrases against a request with `scenarioId`; a violation takes the repair-once path, then the safe reply. No model call in the check.
    - _Requirements: 18.6, 18.7_
  - [ ] 23.3 Map AgentCore session ids by hash
    - `helper/session_ids.py`: `conversation_session_id` = `c` + 40 hex of sha256(sessionId), `turn_session_id` = `t` + same. Strands uses the conversation id. Pure, bounded, pattern `[a-zA-Z0-9][a-zA-Z0-9-_]*`, ≤ 41 characters.
    - _Requirements: 18.25, 18.27_
  - [ ] 23.4 Write the Turn_Event after a successful turn
    - `helper/turn_events.py` with a `TurnEventsPort` (boto3 adapter for `CreateEvent` and `GetEvent`, fake for tests): sanitized user and final reply text, `extractionMode` `SKIP`, `clientToken`, metadata `turnKey`. Returns `turnEventId`; a failure is logged with a category and the turn still succeeds without the field. The sanitizer path of `SanitizingSessionManager` is reused, not copied.
    - _Requirements: 18.25, 18.26, 18.55_
  - [ ] 23.5 Add `helper.session.history`
    - Envelope operation, strict request (1 to 20 entries), `GetEvent` per entry with the runtime-derived `actorId`, text from `conversational` payloads only, `TEXT_UNAVAILABLE` for a missing or malformed event, bounded concurrency, no `ListEvents`.
    - _Requirements: 18.24, 18.29, 18.30, 18.34_
  - [ ] 23.6 Add `helper.session.delete`
    - Lists and deletes events of the conversation and turn sessions and the records under `summaries/<conversation id>/`, paged with a fixed ceiling, idempotent, never touching `semantic` or `preference` records. `memory_records.py` gains no write other than `delete_record`; the events port gains `list_events` and `delete_event`.
    - _Requirements: 18.40, 18.41_
  - [ ] 23.7 Add eval cases, including the evidence case
    - Cases in `evals/helper/cases/` for each section in both locales. The evidence case: `SIMULATE_LIVE`, run `RUNNING`, "what's happening?" must give the `list_runs` status, "simulated time X of Y seconds" and no "no scenario open". Recordings with `modelId` `scripted` are labeled as authored inputs, not live results.
    - _Requirements: 18.5 to 18.10_
  - [ ] 23.8 Write tests, including the property tests
    - Unit and boundary tests for 23.1 to 23.6 against fakes (happy path, invalid input with its code, one fixture boundary each), `test_property_47_location_block.py`, and the owner and bound checks of the envelope (sub mismatch is 403, unknown key is 400). Update `test_ts_contract_parity.py` for the new schemas.
    - Verify: `uv run pytest services/agents/planning`, `uv run ruff check .`, `uv run ruff format --check .` exit 0.
    - _Requirements: 18.5 to 18.11, 18.24 to 18.27, 18.30, 18.40, 18.41_
  - [ ] 23.9 Measure and record
    - Environment-dependent (`@pytest.mark.live`, skipped without a deployed Environment): record the latency of a chat turn with and without the Turn_Event write, a history page of 20, and a delete of a 100-turn chat, with the environment stated. Until then write "not yet recorded" in the design decisions.
    - _Requirements: 18.56_
- [ ] 24. Helper location and chat sessions: Helper_API — **Owner: `geo-agent`** (`services/api/**`; request through the Request_Register), depends on 22; 24.1 before the rest
  - [ ] 24.1 Build the session domain, port and fakes
    - `domain/helper-sessions.ts` (owner key, record builders, TTL, the 100 limits, cursor codec bound to filters, `proposalHistoryState`, label-free summaries), `ports/helper-sessions.ts`, an in-memory fake with an injected clock, and the DynamoDB adapter (transactional write, `Query` paths of the design). No free text in any builder.
    - _Requirements: 18.13 to 18.20, 18.32, 18.36_
  - [ ] 24.2 Extend the chat route
    - Pre-checks before the agent call (`resume` without a live chat is `NOT_FOUND`; 100 turns is `VALIDATION_ERROR` at `/sessionId`; 100 chats evicts the oldest), the record write after `publicReply` (idempotent, never fails the reply), `turnEventId` stored and stripped from the public reply, the proposal pointer and the failure key stored on the Turn_Record, `lastContext` update, log lines.
    - _Requirements: 18.16, 18.17, 18.19 to 18.22, 18.26, 18.31, 18.55_
  - [ ] 24.3 Add `GET …/helper/sessions`
    - Filters, ordering, cursor, `retentionDays`, `maxSessions`; DynamoDB only.
    - _Requirements: 18.35 to 18.38_
  - [ ] 24.4 Add `GET …/helper/sessions/{sessionId}/history`
    - Turn page from DynamoDB, one `helper.session.history` call, assembly with `TEXT_UNAVAILABLE`, the stored fixed messages for `PROPOSAL_*` turns, `olderMessagesExpired`, and proposal re-hydration through one shared card builder extracted from `persistHelperProposal` (checksum verified, decision and head read). Response validated before it returns.
    - _Requirements: 18.24, 18.28 to 18.34_
  - [ ] 24.5 Add `DELETE …/helper/sessions/{sessionId}`
    - The four-step sequence of the design, shared with the eviction, idempotent, `deleted: false` for an unknown chat.
    - _Requirements: 18.15, 18.40, 18.41_
  - [ ] 24.6 Audit project listings and the cascade
    - Add `ProjectItemsPK` to both records. List every reader of the `ProjectItemsPK` index and every cascade step; assert by test that no reader returns a `HELPERSESSION#` item and that the cascade deletes them.
    - _Requirements: 18.23_
  - [ ] 24.7 Write tests, including the property tests
    - Happy path, invalid input with its code, one fixture boundary per route; two users with the same `sessionId` and an Admin caller who sees nothing; `property-41` to `property-46` and `property-49` with `fast-check` against the fake. Tests are labeled local-fixture; none claims a cloud run.
    - Verify: `pnpm --filter @simtj/api test --run`, `pnpm typecheck`, `pnpm lint` exit 0.
    - _Requirements: 18.13 to 18.23, 18.28 to 18.38, 18.40, 18.41, 18.55_
- [ ] 25. Helper location and chat sessions: infrastructure request — **Owner: `infra-agent`** (`infrastructure/cdk/**`), runs in parallel with 23 and 24, depends on 22
  - [ ] 25.1 Add the three routes
    - Rows in `lib/routes.ts` (source IR-H4): `GET …/sessions` (default throttle), `GET …/sessions/{sessionId}/history` and `DELETE …/sessions/{sessionId}` (`agentThrottle`), component `helper`, handler wiring and the CORS `DELETE` method if absent.
    - _Requirements: 18.35, 18.42, 18.52_
  - [ ] 25.2 Add the IR-H3 grants
    - Helper Lambda DynamoDB actions with `LeadingKeys` `HELPERSESSION#*`; list which proposal, decision and head reads and which `result.json` read IR-H1 and IR-H2 already grant and add only the gaps. No `bedrock-agentcore` action. Record IR-H5 as "no change".
    - _Requirements: 18.24, 18.52_
  - [ ] 25.3 Confirm TTL and indexes
    - `expiresAt` TTL is on the Projects_Table and no GSI is needed; document the `ProjectItemsPK` use and the 24.6 result in `REQUESTS.md`.
    - _Requirements: 18.18, 18.23, 18.53_
  - [ ] 25.4 Add assertion tests
    - The Helper Lambda has no `bedrock-agentcore` action and no DynamoDB action outside its allowed prefixes; the planning runtime action set is unchanged; `HELPER_MEMORY_EVENT_EXPIRY_DAYS` equals `HELPER_SESSION_RETENTION_DAYS`; the routes and throttles exist.
    - Verify: `pnpm --filter @simtj/infrastructure synth` and `pnpm --filter @simtj/infrastructure test --run` exit 0. No deploy.
    - _Requirements: 18.18, 18.42, 18.52, 18.54_
- [ ] 26. Helper location and chat sessions: shell and Spín panel — **Owner: `web-shell-agent`** (`apps/web/src/shared/helper/**`, `apps/web/src/app/**`), depends on 22; 26.1 merges before 27
  - [ ] 26.1 Derive the section from the route
    - `helperSectionForRoute` and its use in `HelperWidgetMount` and `buildChatRequest`; the bridge value cannot override `section`. A compile-time exhaustive switch over the route ids.
    - _Requirements: 18.1, 18.2, 18.3_
  - [ ] 26.2 Register IDs on the shell-owned pages
    - Live page (rebase or absorb `feat/web-shell-live-run-helper-context`: run, scenario, version, area, network revision, LIVE playback once a sample exists), runs page (`scenarioId` when scoped). Overview and members register nothing.
    - _Requirements: 18.4_
  - [ ] 26.3 Add the endpoint client and hooks
    - `listHelperSessions`, `getHelperHistory`, `deleteHelperSession`, `use-helper-sessions.ts`, `use-helper-history.ts`; cursors treated as opaque; abort on close.
    - _Requirements: 18.35, 18.36, 18.44_
  - [ ] 26.4 Change the session lifecycle
    - New `sessionId` per panel opening and per "New chat"; `openExisting` loads history and sends `resume: true`; late replies never cross chats; the composer disables at 100 turns.
    - _Requirements: 18.12, 18.19, 18.21, 18.44, 18.45, 18.51_
  - [ ] 26.5 Build the Chats view
    - `SpinChatsView`, `helper-session-label.ts`, grouping by scenario with the current context first, section filter, New chat, open, delete with `ConfirmDialog`, retention and limit notice, the "started elsewhere" notice, truthful empty, loading and failed states.
    - _Requirements: 18.43, 18.46, 18.47, 18.50_
  - [ ] 26.6 Render stored turns and cards
    - `SpinHistoryTurn` with citations and the `AI` badge; `SpinProposalCard` accepts a history state (`OPEN` with live controls, others read-only, `UNAVAILABLE` text); `TEXT_UNAVAILABLE` and `olderMessagesExpired` shown; remove the "card is not saved" notice of 17.64 and its limitation line.
    - _Requirements: 18.32, 18.33, 18.44, 18.50, 18.57_
  - [ ] 26.7 Strings and accessibility
    - `helper.sessions.*` in `en-US.json` and `es-MX.json`; focus order and live regions of the design; a11y checks for the Chats view, the history and the delete dialog; `property-39` and `property-48`.
    - _Requirements: 18.48, 18.49_
  - [ ] 26.8 Write tests
    - Component tests per state, keyboard-only flow (open list, open chat, load earlier, delete), screen-reader names, the pure label builder, the lifecycle reducer (no reuse of a `sessionId`, no cross-chat append). Local fixtures; MSW-style fakes labeled as fakes.
    - Verify: `pnpm --filter @simtj/web test --run`, `pnpm --filter @simtj/web typecheck`, `pnpm lint`, `pnpm format:check` exit 0.
    - _Requirements: 18.2, 18.12, 18.43 to 18.51_
- [ ] 27. Helper location: page registrations — **Owners: `map-editor-agent`, `3d-agent`, `comparison-agent`, `realtime-agent`** (each only inside its own feature directory), depend on 26.1
  - [ ] 27.1 Editor (`map-editor-agent`, `apps/web/src/features/editor/**`)
    - Confirm the editor `shell-adapter` registers exactly the IDs of the section map for `EDITOR_2D` and no `section`; add the test that the registered value never carries `section`. An editor with no scenario open registers no `scenarioId`.
    - _Requirements: 18.4_
  - [ ] 27.2 Replay (`3d-agent`, `apps/web/src/features/playback/**`)
    - Confirm `replay-helper-context` registers `runId` and the REPLAY playback for `SIMULATE_REPLAY`, and that a LIVE run opened on the playback route registers mode `LIVE` so the shell derives `SIMULATE_LIVE`.
    - _Requirements: 18.3, 18.4_
  - [ ] 27.3 Comparison (`comparison-agent`, `apps/web/src/features/comparison/**`)
    - Register `scenarioId` with `useHelperContext` when a comparison of one scenario is open; nothing else. Spín does not compare runs.
    - _Requirements: 18.4, 18.11_
  - [ ] 27.4 Realtime (`realtime-agent`, `apps/web/src/features/realtime/**`)
    - Confirm whether the live page can read the newest simulated time through an exported hook of the realtime feature. If it can, no change; if the live page reads it elsewhere, close this task with that statement. No new MQTT contract.
    - _Requirements: 18.4, 18.8_
  - [ ] 27.5 Verify
    - Verify: `pnpm --filter @simtj/web test --run`, `pnpm typecheck`, `pnpm lint` exit 0 for each feature's own tests.
    - _Requirements: 18.4_
- [ ] 28. Helper location and chat sessions: integrated slice — **Owner: `integration-owner`** (`tests/e2e/**`), depends on 23, 24, 26, 27
  - [ ] 28.1 Local-fixture end-to-end test
    - With the Recorded_Model and in-memory stores seeded from Zona Río: on the live run page ask "what's happening?" and check status, simulated time and no "no scenario open"; send a second message; reload; open Spín (a new empty chat); open the earlier chat from the list; load history; continue it; reopen from another section and see the "started elsewhere" notice; a proposal turn re-hydrates as `OPEN`, then `ACCEPTED` after accepting in the editor; delete the chat and see it gone. Labeled a local fixture; no claim of a cloud or live-model run.
    - _Requirements: 18.5 to 18.10, 18.12, 18.21, 18.22, 18.28 to 18.33, 18.40, 18.43 to 18.47_
  - [ ] 28.2 Privacy test
    - Two members of one project and an Admin: each sees only their own chats; the Admin's list and history of another user's `sessionId` return the same result as an unknown one; delete by another user is `deleted: false` and changes nothing.
    - _Requirements: 18.14, 18.15_
  - [ ] 28.3 Environment-dependent live test (skipped by marker)
    - One real chat on a deployed Environment: record the three latencies of 23.9 and whether the evidence case replies correctly. Skipped everywhere else with the reason stated.
    - _Requirements: 18.5 to 18.10, 18.56_
  - [ ] 28.4 Checkpoint
    - Run the Verify commands of tasks 22 to 28 on a clean clone, report what ran and what was blocked, and list anything unresolved (A-31 and A-34 defaults).
## Notes

- Property-test sub-tasks are required, never optional. No sub-task in this plan is optional.
- Each task references specific criteria for traceability; the module checklist adds the per-criterion example and boundary tests of `testing.md`.
- Task 1.1 is a shared-file task and merges before any task that imports its dependencies. Task 1.3 is the only failing test allowed until the `contracts-agent` PR merges.
- The live test (13.6, 13.7) is the only environment-dependent test. It is implemented in task 12.10 and skipped by marker everywhere a deployed Environment is not configured. Recordings with `modelId` `scripted` are authored inputs for planted-defect cases and are reported as such; they are not live model results.
- CDK grants (1.9, 12.1, 12.2) are verified by the CDK assertion test that `infra-agent` owns, requested in the IR-015 amendment. Requirements 4.5, 4.6, 5.4 to 5.6, 5.10 and 16.1 to 16.4 are consumed interfaces of the `geo-agent` Approval_Endpoint; this plan covers them with the stub contract test of task 12.11 and the G5 bundle of task 12.12.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2", "1.3"] },
    { "id": 2, "tasks": ["2.1", "2.2", "2.4", "3.1", "3.3", "3.4", "5.1", "5.4", "5.5", "5.9"] },
    { "id": 3, "tasks": ["2.3", "2.5", "3.2", "3.5", "4.1", "4.2", "5.2", "5.3", "5.6", "6.1", "6.3"] },
    { "id": 4, "tasks": ["4.3", "4.4", "4.6", "5.7", "6.2", "6.4", "6.5"] },
    { "id": 5, "tasks": ["4.5", "4.7", "5.8", "5.10"] },
    { "id": 6, "tasks": ["5.11", "5.12", "5.13", "5.14", "5.15"] },
    { "id": 7, "tasks": ["8.1", "8.2"] },
    { "id": 8, "tasks": ["8.3", "8.4", "8.5"] },
    { "id": 9, "tasks": ["8.6", "8.14"] },
    { "id": 10, "tasks": ["8.7", "8.8", "8.9", "8.10", "8.11", "8.12", "8.13", "8.15"] },
    { "id": 11, "tasks": ["9.1", "9.2"] },
    { "id": 12, "tasks": ["9.3", "9.4"] },
    { "id": 13, "tasks": ["9.5"] },
    { "id": 14, "tasks": ["9.6", "9.7", "9.8", "9.9"] },
    { "id": 15, "tasks": ["11.1", "11.3", "11.5", "11.6", "11.7"] },
    { "id": 16, "tasks": ["11.2", "11.4", "11.8"] },
    { "id": 17, "tasks": ["11.9", "11.10"] },
    { "id": 18, "tasks": ["11.11", "12.1"] },
    { "id": 19, "tasks": ["12.2", "12.3", "12.5", "12.9"] },
    { "id": 20, "tasks": ["12.4"] },
    { "id": 21, "tasks": ["12.6", "12.7", "12.8", "12.10", "12.11"] },
    { "id": 22, "tasks": ["12.12", "13.1", "13.2"] },
    { "id": 23, "tasks": ["13.3"] },
    { "id": 24, "tasks": ["15.1"] },
    { "id": 25, "tasks": ["15.2", "15.3", "16.1", "18.1", "18.2", "20.1"] },
    { "id": 26, "tasks": ["16.2", "17.1", "17.3", "17.4", "20.2"] },
    { "id": 27, "tasks": ["16.3", "17.2", "17.6", "19.1", "20.3"] },
    { "id": 28, "tasks": ["16.4", "16.5", "17.5", "19.2", "20.4", "20.5"] },
    { "id": 29, "tasks": ["16.6", "19.3", "21.1", "21.2"] },
    { "id": 30, "tasks": ["21.3"] },
    { "id": 31, "tasks": ["22.1"] },
    { "id": 32, "tasks": ["22.2", "22.3", "23.1", "23.3", "24.1", "25.1", "25.2", "26.1"] },
    { "id": 33, "tasks": ["23.2", "23.4", "24.2", "24.6", "25.3", "26.2", "26.3", "27.1", "27.2", "27.3", "27.4"] },
    { "id": 34, "tasks": ["23.5", "23.6", "24.3", "24.4", "24.5", "25.4", "26.4", "27.5"] },
    { "id": 35, "tasks": ["23.7", "23.8", "24.7", "26.5", "26.6"] },
    { "id": 36, "tasks": ["23.9", "26.7", "26.8", "28.1", "28.2", "28.3"] },
    { "id": 37, "tasks": ["28.4"] }
  ]
}
```
