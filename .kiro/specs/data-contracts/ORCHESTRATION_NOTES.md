# Data-contracts — orchestration run notes

Operational notes for the "Run all tasks" orchestrator on this spec. Read this
before resuming a run. These are process findings, not design decisions.

## Current progress (as of last confirmed `taskList`)

- Total tasks: 139
- Completed: 11.1 and 11.2 landed and verified this session; tasks 1–11.2 done.
- Next task to run: **11.3 Add the `EvaluationReport` Contract and
  `checkReportAgainstComparison`** — it was repeatedly dispatched and the child
  was **cancelled** each time, so **no work landed for 11.3**. It was left marked
  `in_progress` in the tracker; reset it to `not_started` (or re-stage
  `in_progress`) before the next dispatch.
- 11.3 onward (11.3 … 19) remain queued/blocked behind 11.3. The whole contracts
  package is serialized (single owner `packages/contracts/**`), so exactly one
  task is ever `ready`; there is no parallel wave here.

## What went wrong (do not repeat)

1. **Do not pre-read implementation files as the orchestrator.** On one dispatch
   I fired parallel `read_file` calls on contract sources/fixtures before
   invoking the subagent. Useless: the spec-task-execution child reads its own
   context from design.md/tasks.md. Orchestrator only: `taskList`, `taskUpdate`,
   dispatch, record. Reading tasks.md sections for the dispatch prompt is fine;
   reading the code under test is not.

2. **Child dispatch requires a fresh `in_progress` stage immediately before it.**
   If the child returns "The spec-task-execution child is not ready. Mark this
   exact task as in_progress and wait for that update to succeed, then retry,"
   call `taskUpdate(status='in_progress')` for that exact taskId, wait for
   success, then dispatch in the next turn. Never put the `in_progress` update
   and the matching dispatch in the same model response.

3. **Repeated cancellations = stop, don't retry.** The 11.3 child came back
   "Sub-agent execution was cancelled" multiple times. Re-dispatching on a
   cancel loop wastes credits. After **one** cancellation, stop and report; do
   not auto-retry more than once.

4. **Task tools drop out after a cancellation.** Observed twice: right after a
   cancelled child, `taskList`/`taskUpdate` and the subagent invocation become
   "not available" for a stretch, then recover on a later turn. This is a
   session/tooling outage, not something the orchestrator can authorize away.
   When it happens: report state, stop, and let the session reload rather than
   hammering the tools.

## Environment constraints for the child

- Local Node is **v25**; workspace pins Node **24** via `engines`. Run pnpm with
  `PNPM_CONFIG_ENGINE_STRICT=false` to avoid the engine check blocking. Code
  issue vs environment issue — this is environment.
- `packages/contracts/python/.../tools/gen_parity.py` does **not exist yet**
  (created in task 16). The contract-family checklist's "add Hypothesis
  strategies to gen_parity.py" step is a no-op until task 16; skip it when absent.

## Verify commands the child must pass (all exit 0)

- `pnpm --filter @simtj/contracts test`
- `uv run pytest packages/contracts/python`
- `pnpm --filter @simtj/contracts typecheck`
- `pnpm --filter @simtj/contracts lint`
- `pnpm --filter @simtj/contracts check:generated`  (no drift; build is idempotent)

## G1 gate (task 18.1) — run under real Node 24, clean clone of feat/data-contracts-g1

Preconditions now met: work committed on branch `feat/data-contracts-g1`
(commit 852d490, + style commit e292654); Node 24.22.2 installed keg-only at
`/opt/homebrew/opt/node@24/bin` (default node stays v25).

PASSING on a clean clone under Node 24 (no engine-strict override):
- pnpm install --frozen-lockfile, uv sync --locked — ok
- pnpm --filter @simtj/contracts build — ok; `git status --porcelain` EMPTY
  (generated schema/_generated/parity committed, build deterministic across 2 passes)
- TS test 1243 passed, Python pytest 8911 passed — identical across both passes,
  no nondeterminism (the earlier Property 57/58 flakiness fix holds)
- check:generated — no drift; typecheck — ok
- contracts ruff check + ruff format — clean (3 property-test files reformatted in e292654)

BLOCKED — two INFRA-OWNED issues (owner: infra-agent; scripts/**, docs/**), NOT contracts defects:

1. `pnpm lint` fails: 26 WS-PBT violations from scripts/check-workspace.mjs.
   ALL 26 ARE FALSE POSITIVES (verified):
   - 17 TS hits are a domain field `seed:` (the run fingerprint's `seed`,
     Requirement 21.1; ComparisonProvenanceEntry.seed; `SINGLE_SEED` limitation
     entries) — not a fast-check `{ seed }`/`{ numRuns }` option.
   - 9 Python hits are the literal `@settings` inside docstrings that read
     "pins no seed or `@settings`" — not a Hypothesis @settings decorator.
   There are ZERO real run-count/seed/@settings overrides in the property tests.
   FIX (infra): narrow the WS-PBT regexes in scripts/check-workspace.mjs so they
   match only fast-check option objects / Hypothesis decorators, not domain
   fields named `seed`/`settings` and not docstring/comment prose.

2. `ruff check .` (8 × E501) and `ruff format --check .` (2 files) fail only in
   docs/diagrams/tools/critique_drawio.py and scripts/add-task-owner-banner.py —
   pre-existing, infra-owned, unrelated to data-contracts. Contracts Python is clean.

Neither is fixable from contracts scope without violating path ownership and the
shared-file serialized-merge rule. Delegate to infra-agent (owns scripts/**,
docs tooling) to: (a) fix the WS-PBT false positives, (b) fix the docs/scripts
ruff issues. Then re-run task 18.1 → 18.2 → 18.3 → 19.

Remaining data-contracts tasks (all gate/evidence, none are code): 18.1 (passes
except the two infra blockers above), 18.2 negative checks, 18.3 PR evidence,
19 G1 checkpoint.
