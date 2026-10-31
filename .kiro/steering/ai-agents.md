---
inclusion: fileMatch
fileMatchPattern: ["services/agents/**"]
---

# Product agent rules — planning and evaluation

These are the two **product agents**: Python Strands agents on Bedrock AgentCore
Runtime, serving end users. They are not Kiro development agents. Contract shapes
are sketched in `docs/CONTRACT_EXAMPLES.md`; the authority is
`packages/contracts`.

The two agents are separately deployed and separately scoped. Do not merge them,
share a tool surface between them, or let one call the other.

## Shared constraints

- **Tools are least-privilege and read-only.** Both agents read through
  authorized API tools. Neither writes to DynamoDB or S3 directly, and neither
  holds broad credentials.
- **Bounded tool use.** No uncontrolled tool loops. Cap iterations, cap payload
  sizes, and fail with a stated reason rather than retrying indefinitely.
- **Validate model output against the contract schema** before returning it. A
  response that fails validation is an error, not something to repair silently.
- **Never invent a number.** Any quantity in output traces to a tool result. If a
  tool fails or returns nothing, say so in the response.
- **Log sanitized.** Record request/correlation IDs, durations and failure
  categories. No raw prompts, secrets, tokens or PII by default.
- Model latency is a known risk (ADR-007). Stream or report honest progress; never
  fill a wait with a fabricated partial answer.

## Planning agent

Proposes candidate patch sets. It never changes anything.

- Output is a **proposal**, not a scenario version: `requiresUserApproval: true`,
  and every candidate starts `validated: false`.
- A human approves, and **mechanical validation** runs, before a proposal becomes
  a scenario version. Both gates are required; neither substitutes for the other.
- Every operation in a candidate must reference edges and junctions that resolve
  in the stated `networkRevisionId`. An unresolvable reference means the candidate
  is rejected, not repaired by guessing.
- State `assumptions` explicitly, including that demand is synthetic.
- `rationale` is a reason, not a prediction. Do not attach an expected numeric
  improvement to an unsimulated proposal — if it has not been run, there is no
  number.

## Evaluation agent

Interprets results that already exist. It never estimates.

- Reads only **completed** runs with valid result manifests.
- **Comparability gate first.** Before any comparison, check that
  `networkRevisionId`, `demandRevisionId`, `seed`, `durationSeconds` and SUMO
  engine version match — except for the one dimension deliberately under test.
  Mismatches are disclosed and block a causal claim. Set `comparable` honestly.
- **Numbers come from computed tools**, not from the model:
  `numericDeltasSource: "computed-tool"`. The model writes the narrative around
  numbers it was given; it never produces the deltas itself.
- Every finding carries its `evidenceRunIds`. A claim without traceable evidence
  does not ship.
- **Report regressions as prominently as improvements.** Selective reporting is a
  correctness bug here.
- Populate `limitations` on every report. Synthetic demand and single-seed runs
  are always limitations.
- The result manifest is authoritative over the narrative. If they disagree, the
  narrative is wrong.

## Language and tooling

Python 3.12, `uv`, `pytest`, `ruff` — see `tech.md`. Domain models mirror
`packages/contracts`; wire field names stay `camelCase` via Pydantic aliases, and
Python naming conventions never leak into the contract.
