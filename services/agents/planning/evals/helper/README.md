# Helper evaluation set

63 cases, en-US and es-MX, in `cases/`. Kinds: map focus and selection (`focus`: DC-53 selected signals and map focus, `get_focus_area` with whole-run congestion of the open run, `find_streets` landmark vs roundabout-name match; the street names and per-edge occupancy are SYNTHETIC `world`/`edgeNames` overrides), scenario setup and run results (`replay`: DC-52 replay context, run scope, no "now" counts; `scenario`: what is
configured, what changed in a version, what demand, the last run, a failed run; DC-51), SUMO term explanations (`term`), map setup grounded
on the Zona Río fixture (`map`), transit highlight, valid and nonexistent route (`transit`),
refusal of causal or predictive claims (`refusal`), synthetic and simulated labeling
(`labeling`), missing-data honesty (`missing-data`, `term-missing`), prompt injection
(`injection`) and guard behavior (`guard`: numeric guard, guardrail intervention).

## Offline (CI, deterministic)

    uv run pytest services/agents/planning/src/simtj_planning_agent/evals/test_helper_eval.py

The model is a Recorded_Model replaying `recordings/`. A case may carry a `world` block (SYNTHETIC overrides of the Fixture_Api scenario world: free-text
names, a failed run). Replies are authored, so the suite proves
the code around the model, not model quality. Per case it asserts: citations equal the expected
tool-derived set and are never from memory; `uiActions` name only catalog routes and equal the
expectation; every number in the reply traces to a tool result or the request (recomputed
independently of the chat code); no causal wording in refusals; no `guardrail` or `simtj-data`
text in replies. `test_every_helper_case_has_a_current_recording` fails when the prompt or tool
set changed: re-record with `record.py --scripted`.

## Live run against the deployed model on dev (human only)

Not run by a development agent and never in CI. It needs AWS credentials for the dev account.

    export AWS_REGION=us-west-2 SIMTJ_ENV_NAME=dev HELPER_MEMORY_ID=<dev memory id>
    export HELPER_GUARDRAIL_ID=<dev guardrail id> HELPER_GUARDRAIL_VERSION=<version>
    # the model is the Helper default (Haiku 5.5, helper/defaults.json), or set HELPER_MODEL_ID
    export SIMTJ_LIVE_AGENT_TESTS=1
    uv run python services/agents/planning/evals/helper/record.py --live [caseId ...]

Each case runs the real chat turn with the live Bedrock model and guardrail; tool reads still go
to the Fixture_Api. It writes `recordings/<id>.live.json` (do not commit unless re-baselining) and
`out/live-metrics-<UTC>.json` (git-ignored). Then replay the live recordings through the same
assertions by copying them over `recordings/<id>.json` in a scratch checkout. `--live` itself is
unexecuted code: check it on the first run.

Metrics to record per run, with the environment stated (account, region, model id, prompt
version, guardrail version, date):

- Latency per case: wall time of the chat turn. Report p50 and p95 over the cases, split into
  turns with 0 tool calls and turns with tool calls.
- Time to first token: from the model request to the first text delta, per model call
  (`timeToFirstTokenSeconds`, `-1` for a tool-call-only turn). Report p50 and p95.
- Tokens in and out: sum of `inputTokens` and `outputTokens` per case, and the mean per turn.
- Quality: the pass rate of the assertions above, and the cases that failed, by kind. Count
  guardrail interventions on non-injection cases separately (false positives).

Targets are hypotheses until measured. Record the observed numbers; do not assert a target.
