# simtj-planning-agent

The planning **product agent** of SimTJ City: a Python Strands agent on Amazon Bedrock
AgentCore Runtime that proposes candidate patch sets for a study area.

- A proposal changes **nothing** until a human approves it and the Approval_Endpoint
  (`services/api`) validates it mechanically. The agent never writes scenario versions.
- Baseline demand is **synthetic**; every proposal states that assumption.
- Proposals carry no predicted numbers: a number in candidate text must trace to an
  operation or to a tool result.

Status: pure core (limits, logging, access, validation, tool shaping, Output_Guard, retry
policy, status view). Real Bedrock/AgentCore paths are environment-dependent and not run.

## AI Helper chat (slice 1, read-only)

`src/simtj_planning_agent/helper/` extends this runtime with a chat that explains SUMO terms and
the current 2D map setup and can ask the map to highlight transit routes (`uiActions`). It
writes no patch set, proposal, signal or demand-zone change. A runtime payload whose `operation` starts with `helper.` is routed to
`helper/entrypoint.py`; any other payload is a planning attempt, unchanged. The envelope is
the one `services/api` sends (closed; unknown keys are rejected):

```json
{ "operation": "helper.chat | helper.memory.list | helper.memory.clear",
  "requestId": "...", "correlationId": "<uuid>", "projectId": "prj-...",
  "caller": {"sub": "<JWT sub>"}, "request": { } }
```

- The bearer token is only in the `X-Amzn-Bedrock-AgentCore-Runtime-Custom-Simtj-Access-Token`
  header. `caller.sub` must equal the token `sub` (403 `FORBIDDEN` otherwise; unreadable or
  missing token is 401). `projectId` must equal `request.projectId` (400 otherwise).
- The reply is the matching response contract and echoes the payload `correlationId` (header
  only as fallback, then a fresh UUID). `runtimeSessionId` is accepted as the API sets it; the
  memory `actorId` is `projectId` + a hash of the caller `sub`.
- `helper.memory.clear` dedupes on `idempotencyKey`: a replay returns the first result without
  deleting again; the same key with a different request is 409 `IDEMPOTENCY_CONFLICT`.
  Chat dedupes on `(actor, sessionId, idempotencyKey)`. The cache is per runtime instance.
- `helper/test_envelope.py::test_api_payload_round_trip` builds the payload as the API does.
Configuration keys are in `helper/config.py`, the tools in `helper/tools.py`. Bedrock and
AgentCore paths are environment-dependent and are not run by the test suite.

### Guardrail (required)

The Helper's Bedrock model runs behind a Bedrock Guardrail. `helper/config.py` reads
`HELPER_GUARDRAIL_ID` (id or ARN) and `HELPER_GUARDRAIL_VERSION` (a version number or `DRAFT`) and
passes them to the Strands `BedrockModel` as `guardrail_id` / `guardrail_version` with
`guardrail_trace="enabled"`. Both are required: without them `HelperConfig.from_env` raises
`GuardrailConfigError` (stable code `CONFIG`). In the runtime (`agent/app.py`) that disables the
Helper only; every `helper.*` call then answers `SERVICE_UNAVAILABLE` and the log carries
`failureCategory=CONFIG`, while planning keeps working. Only a test can skip the check
(`allow_missing_guardrail=True`); no environment variable can. The model id stays in
`helper/defaults.json` / `HELPER_MODEL_ID`, never in Python strings.

When the guardrail intervenes (`stop_reason == guardrail_intervened`), or the reply policy blocks a
reply that echoes the system prompt or forges data markup, the Helper returns a 200 with a fixed
localized reply (`helper/safe_replies.py`, en-US / es-MX), no citations and no `uiActions`. Logs
carry only the category (`GUARDRAIL_INTERVENED`, `PROMPT_LEAK`, `FORGED_MARKUP`), never message text.

### SUMO knowledge (`knowledge/sumo/`)

`lookup_sumo_term` answers from the short glossary first. For a term the glossary lacks, it also
returns up to four short passages from `knowledge/sumo/<locale>/` (`helper/knowledge.py`), each
tagged `SUMO`, `SimTJ City` or `both`. No match gives the old `found: false` answer. The prompt and
tool descriptions are unchanged, so no recording needs re-recording. The Dockerfile copies the
folder into `simtj_planning_agent/data/knowledge/sumo`. The Lambda zips (`build.py`) do not include
the helper. Details, ranking rules and the follow-up that needs a human are in
`knowledge/sumo/README.md`.

### Untrusted data

Tool results (network, route and stop names, glossary text) and recalled memory are data. Strings
go through `helper/untrusted_text.py` (control and ANSI sequences, zero-width and bidi characters
and angle brackets removed, length capped) and then into a nonce-delimited `<simtj-data>` block;
the memory block of `SanitizingSessionManager` is neutralized the same way. Citations and
`uiActions` are built only from tool code (`helper/citations.py`), never from model text.
Adversarial tests: `helper/test_injection.py`.

### Permission gate (TODO)

`run_helper_chat` checks project membership, then the `helper.use` permission, before any model,
tool, session or memory call. The contracts `PERMISSION_MATRIX` allows `helper.use` for all four
roles (DC-54), so any project member may use the helper. A non-member gets `NOT_FOUND`; a missing or
unrecognized role gets `FORBIDDEN`.

### Helper evaluation set

`evals/helper/` holds 28 cases (en-US and es-MX): `cases/<id>.json` (request, SYNTHETIC world
overrides, authored model turns, `expect`) and `recordings/<id>.json` (Recorded_Model streams keyed
by request hash). `src/simtj_planning_agent/evals/test_helper_eval.py` replays them offline
(`uv run pytest src/simtj_planning_agent/evals/test_helper_eval.py`). The authored replies test the
code around the model, not model quality. After a prompt or tool change, re-record:
`uv run python services/agents/planning/evals/helper/record.py --scripted`. The live run against
the deployed model on dev, and the metrics to record, are in `evals/helper/README.md`.

| Key | Meaning |
|---|---|
| `AWS_REGION` | Bedrock and AgentCore region |
| `HELPER_MEMORY_ID` | AgentCore Memory resource id |
| `SIMTJ_ENV_NAME` | selects the `/simtj/<env>/planning/apiBaseUrl` key |
| `HELPER_GUARDRAIL_ID`, `HELPER_GUARDRAIL_VERSION` | required Bedrock Guardrail |
| `HELPER_MODEL_ID`, `HELPER_INFERENCE_PROFILE_ARN` | optional model override |
| `HELPER_MAX_OUTPUT_TOKENS` | optional, default 1500, at most 4096 |
