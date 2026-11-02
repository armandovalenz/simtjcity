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
