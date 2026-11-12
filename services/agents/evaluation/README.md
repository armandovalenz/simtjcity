# simtj-evaluation-agent

The **evaluation product agent** (Python Strands agent on Amazon Bedrock AgentCore Runtime).

- Reports **interpret** computed comparisons and cite them. They compute no numbers:
  `services/comparison` is the single producer of deltas.
- Demand is **synthetic** and every result is **simulated**, never observed traffic.
- Incomparable runs are disclosed, not compared. No causal or predictive claims.

## Status (spec `ai-evaluation-agent`, tasks 1 to 15)

Implemented and tested locally: the Evaluation_API and Evaluation_Worker handlers, the Output_Guard,
the agent runtime (budget, untrusted blocks, three read-only tools, AgentCore entrypoint), the
Recorded_Model Eval_Dataset suite, and the packaging (`Dockerfile`, `build.py`).

**Nothing here has run against AWS.** Every store, queue, model and service is a labelled FAKE or a
Recorded_Model; the evidence is FIXTURE data. The live test (`evals/test_live_eval.py`, marker
`live`) is skipped with `live environment not configured` and has never been run. Cloud gates stay
open; see the task report for the open requests to `infra-agent` and `contracts-agent`.

## Commands (single-shot; never start a server)

```bash
uv run pytest services/agents/evaluation -q     # CI suite; prints "MODEL MODE: RECORDED (not a live model)"
uv run ruff check . && uv run ruff format --check .
uv run python services/agents/evaluation/build.py --dependencies skip   # Lambda zips, offline
uv run python services/agents/evaluation/build.py                        # with arm64 wheels (needs the index)
uv run python services/agents/evaluation/evals/build_fixtures.py         # regenerate FIXTURE data
uv run python services/agents/evaluation/evals/record.py --scripted      # regenerate recordings
docker buildx build --platform linux/arm64 -f services/agents/evaluation/Dockerfile -t simtj-evaluation-agent:local --load .
```

`record.py --live` re-records against live Bedrock and is **human-run only**.
Recordings carry `modelId: "scripted"`: they replay authored turns, not a live model. Changing the
system prompt, the tool specs or the shaping makes them stale on purpose; re-record and commit.
