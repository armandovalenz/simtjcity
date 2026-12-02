# Spín agent delegation: experiment review

Status: offline review only. No live model, Bedrock or AWS call was made, so this
file says nothing about live model routing quality.

## How the numbers were measured

Both replays ran on the `feat/spin-agent-delegation` branch with `PYENV_VERSION=3.12.13`:

- `uv run pytest services/agents/planning/src/simtj_planning_agent/evals/test_helper_eval.py`:
  127 passed. The 24 cases whose id starts with `delegation` or `recommendations`: 24 passed.
- `uv run pytest services/agents/evaluation/src`: 350 passed, 4 skipped (live tests, environment
  not configured).

Every replay is `MODEL MODE: RECORDED`. The recorded model replies are authored, so the replay
checks the code around the model (tool gating, the one-delegation-per-turn rule, the
action the API receives), not the model's own choice of route.

## Routing accuracy (recorded replay)

Counted from `services/agents/planning/evals/helper/cases/delegation-*.json` (12 cases, each in
`en-US` and `es-MX`, so 6 scenarios). A case is correct when the delegation action and the tools
called equal the case's `expect` block, which the replay asserts.

| Scenario | Expected route | Replay result |
|---|---|---|
| `delegation-planning` | planning | 2 of 2 as expected |
| `delegation-evaluation` | evaluation | 2 of 2 as expected |
| `delegation-direct` (definition question) | no delegation, `lookup_sumo_term` only | 2 of 2 as expected |
| `delegation-refuse-start-run` | no delegation, no tools | 2 of 2 as expected |
| `delegation-claim-replaced` | planning | 2 of 2 as expected |
| `delegation-no-chaining` | planning only; the second delegate call in the same turn is not honoured | 2 of 2 as expected |

Total: 12 of 12 cases route as expected (100 %). Eight end with a delegation (6 planning, 2 evaluation;
the 6 include the 2 `claim-replaced` and 2 `no-chaining` cases) and 4 end with none. The sample is
small and authored. It is not a routing accuracy estimate for a live model.

Among the `recommendations-*` cases (12), only `recommendations-create-scenario` (2 cases)
ends in a delegation (planning, from a stored recommendation). The other 10 end with none, as expected.

No live metrics file exists in the repository (`evals/helper/out` is absent), and the two
`replay-live-run-*.json` recordings are replays, not live metrics. A live routing figure needs
`record.py --live` against the dev model, as described in `evals/helper/README.md`.

## AI-request cost

Measured or fixed by code and tests, not by billing data:

- A delegation adds no model call by itself beyond the chat turn that produced it.
  The tools only validate and return to the Helper API.
- At most one delegation per turn. In `delegation-no-chaining` the second delegate call is
  not started (replay asserts one `delegateToPlanning` action), so a misroute costs at most one request.
- Planning requests count against the daily AI counter (`maxAiRequestsPerUserPerDay`). Evaluation
  requests do not (A-11). A wrong route to planning therefore costs one counter unit; a wrong
  route to evaluation costs none. When the counter is reached the API answers
  `DELEGATION_RATE_LIMITED` and starts nothing.
- The card shows the target agent and inputs and offers cancel before the work matters (design risk 1).

Not measured: tokens, dollars or latency per delegated turn. No live run was made, so there are no
such numbers to report. Measure them in `dev` with the flag on (runbook,
`docs/runbooks/ai-helper.md`, "Deploy order" step 5) before enabling in `demo`.

## Conclusion

The code around the model routes as specified in all 12 replayed delegation cases and keeps cost to at
most one request per turn. Live routing accuracy and live cost remain unmeasured.
