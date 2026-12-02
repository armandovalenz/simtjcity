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
share a tool surface between them, or let one call the other. The only sanctioned
link is Spín's delegation through the Helper API (see the Spín section).

**Spín** (the AI Helper chat, `POST /projects/{projectId}/ai/helper/chat`) is a
third surface, not a third agent. It runs on the planning agent's runtime and
follows the planning agent's rules, plus the Spín section below. Spín is not
read-only: it can edit scenarios and traffic signal cycles.

## Shared constraints

- **Tools are least-privilege.** The evaluation agent and the planning agent's
  planning-request flow are read-only. Spín may also call write tools, listed in
  the Spín section. Every write goes through an authorized API tool. No agent
  writes to DynamoDB or S3 directly, and none holds broad credentials.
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

Proposes candidate patch sets. In the planning-request flow it never changes
anything. Spín is the exception, described in the Spín section.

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

## Spín (AI Helper chat)

Spín can edit scenarios, including traffic signal cycles (phases and timing),
signals, road segment direction and transit routes. Further edit types may be
added. Each new write tool needs a contract entry in `packages/contracts` before
the agent uses it.

- **Writes go through API tools only.** The Helper API validates and persists.
  Spín never writes to DynamoDB or S3 directly.
- **Edits apply to a scenario version, never to the network revision.** Upstream
  OSM and published revisions stay immutable. Changes are patch sets (see
  `geospatial.md`).
- **Mechanical validation is mandatory** for every edit, including signal cycle
  changes. Every edge, junction and signal reference must resolve in the stated
  `networkRevisionId`. An unresolvable reference rejects the edit.
- **User consent is required.** The edit is shown to the user and applied only
  after their explicit action. Spín does not apply edits silently. If this
  changes, update this file and the ADR first.
- **Every write is attributable and reversible.** Record the user, the
  `origin: HELPER_CHAT` and the patch set. The user must be able to undo it.
- **Writes are permission-checked** against the caller's role
  (`docs/ACCESS_CONTROL.md`) and count toward the daily AI limit.
- **Grounding rules are unchanged.** Write access does not relax them. Never
  invent a number. Never attach an expected improvement to an edit that has not
  been simulated. Never make causal or predictive claims.
- **Spín may delegate subtasks to the planning and evaluation agents.** This is
  an experiment behind a feature flag (`.kiro/specs/spin-agent-delegation/`).
  Spín only *requests* a delegation. The Helper API executes it by creating a
  normal planning request or evaluation request, under the caller's identity,
  role and daily limit. Spín's runtime holds no `InvokeAgentRuntime` permission
  on the other runtime.
- **The planning and evaluation agents still never call each other or Spín.**
  Delegation is a hub-and-spoke pattern with the Helper API as the hub.
- **Delegated output keeps its own rules.** A planning result is still an
  unapproved proposal. An evaluation result is still a guarded report. Spín
  relays them with their caveats and limitations and adds no numbers or
  predictions of its own.
- **Delegation is bounded.** One delegation per turn, no chains, and no
  delegation from a delegated result without a new user message.

## Language and tooling

Python 3.12, `uv`, `pytest`, `ruff` — see `tech.md`. Domain models mirror
`packages/contracts`; wire field names stay `camelCase` via Pydantic aliases, and
Python naming conventions never leak into the contract.
