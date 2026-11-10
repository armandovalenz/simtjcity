# @simtj/simulation

The TypeScript side of the run lifecycle (spec `.kiro/specs/simulation-lifecycle`): the Run_Api
and the Lifecycle_Handlers. The Python runner that executes SUMO is `containers/sumo-runner`.
Nothing here is deployed from a development session.

## Handler inventory

One Lambda per component ID (`nodejs24.x`, `arm64`). `pnpm --filter @simtj/simulation build`
bundles `src/handlers/<id>.ts` to `dist/<id>/index.mjs` (`scripts/function-map.json`).

| Component ID | Trigger | Writes status | Core function |
|---|---|---|---|
| `run-create` | `POST /runs` | put `CREATED`; `CREATED → FAILED` on start failure | `runCreate` |
| `run-read` | `GET /runs/{runId}`, `GET /runs/{runId}/results`, `GET /scenarios/{scenarioId}/runs` | none | `runRead` |
| `run-cancel` | `POST /runs/{runId}/cancel` | any non-terminal `→ CANCELLED` | `runCancel` |
| `run-validator` | state machine, first state | `CREATED → VALIDATING → QUEUED` or `→ FAILED` | `runValidator` |
| `run-finalizer` | state machine, after the SUMO task | `RUNNING → FINALIZING → SUCCEEDED` or `→ FAILED`; `QUEUED`/`PREPARING → FAILED` | `runFinalizer` |
| `run-failure-handler` | state machine, every catch | any non-terminal `→ FAILED` (or `CANCELLED` after a cancel request) | `runFailureHandler` |
| `run-reconciler` | EventBridge execution status change | any non-terminal `→ FAILED` or `CANCELLED` | `runReconciler` |

Only `run-finalizer` writes `SUCCEEDED`, and its production entry point passes the literal
`false` for `allowFakeEngine`. `src/static.test.ts` fails when either rule is broken. Every status
change goes through `lifecycle/transition.ts`.

## State input

Every state of the run state machine receives the same object, plus the result path of the step
before it. `lifecycle/state-input.ts` (`parseStateInput`) checks it and rejects a key that is not
the Key_Builder's own.

```json
{
  "runId": "run-…",
  "projectId": "prj-…",
  "correlationId": "<uuid>",
  "runInputManifestKey": "projects/<projectId>/runs/<runId>/inputs/run-input.json",
  "outputPrefix": "projects/<projectId>/runs/<runId>/outputs/",
  "maxRuntimeSeconds": 3000,
  "task": { "exitCode": 0, "startedAt": "…", "stoppedAt": "…", "stoppedReason": "…",
            "taskArn": "…", "cpu": 1024, "memory": 4096 },
  "taskFailure": { "Error": "States.TaskFailed", "Cause": "<ECS task description as JSON>" },
  "error": { "Error": "States.Timeout", "Cause": "…" },
  "validation": { "status": "QUEUED" }
}
```

`task` (the `ResultSelector` of the SUMO step) and `taskFailure` (its `States.TaskFailed` catch)
are read by `run-finalizer`; `error` by `run-failure-handler`; `validation` by the `Choice`.

## Environment

`SIMULATIONS_TABLE`, `PROJECTS_TABLE`, `ARTIFACTS_BUCKET`, `LIMITS_PREFIX`, `RUN_STATE_MACHINE_ARN`,
`ECS_CLUSTER`, `ENVIRONMENT`, and optionally `FALLBACK_FLAG_NAME` and `RUN_CURSOR_SECRET` (infra
request SR-08).

## The scenario-engine dependency

`run-validator` calls `buildNetworkContext` and `validatePatchSet` from `@simtj/scenario-engine`
(2d-editor spec). `adapters/scenario-engine.ts` checks the module structurally and fails with a
stated error when the API is missing. Tests that need the real validator are skipped, with the
reason in their name, until it is merged; `SIMTJ_SCENARIO_ENGINE_MODULE=<file URL of a built
index.js>` runs them against a built copy.

## Tests

| Command | What it needs |
|---|---|
| `pnpm --filter @simtj/simulation test` | nothing (in-memory ports) |
| `pnpm --filter @simtj/simulation test:ddb` | DynamoDB Local at `DYNAMODB_LOCAL_ENDPOINT` (`test/local/compose.yaml`) |
| `pnpm --filter @simtj/simulation test:g3` | `uv`, the pinned SUMO wheel, `fixtures/zona-rio` (real SUMO; see below) |

`fixtures/authz-model-cases.json` is the enumerated reference model of Run_Api access (Property
14). Regenerate it with
`UPDATE_AUTHZ_MODEL_CASES=1 pnpm --filter @simtj/simulation test test/authz-model-cases.test.ts`;
the same test fails when the committed file differs from the model.

## Operator procedure: `ACTIVE_RUNS` counter drift

The `LIMITS`/`ACTIVE_RUNS` item counts runs between creation and a terminal status: `run-create`
adds one, and every terminal transition subtracts one in the same transaction as the status
write. A crash cannot split the two, so drift is not expected. If the number ever disagrees with
reality (a run row deleted by hand, a table restore):

1. Count the non-terminal runs from the source of truth, not from the counter: query the
   Simulations_Table `GSI1` for the scenarios in question, or the `ProjectItemsIndex` (it projects
   `status`) per project, and count items whose `status` is not `SUCCEEDED`, `FAILED` or
   `CANCELLED`.
2. Compare with `activeRuns` on `LIMITS`/`ACTIVE_RUNS`.
3. If they differ, set `activeRuns` to the counted value with one conditional `UpdateItem`
   (condition: the current value you read), during a quiet period. Record who changed it, when
   and why.

This is manual on purpose. No job adjusts the counter automatically: a wrong automatic fix would
silently raise or lower the concurrency limit.
