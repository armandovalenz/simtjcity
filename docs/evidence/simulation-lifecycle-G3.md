# Gate G3 evidence: simulation-lifecycle (local)

Date: 2026-11-09. Branch `feat/simulation-lifecycle-1` (main with `feat/scenario-engine-1` merged).
Machine: Apple M5, macOS, arm64, Node 24 (`/opt/homebrew/opt/node@24`), SUMO 1.28.0 (`uv.lock` pin).
`SIMTJ_SCENARIO_ENGINE_MODULE` was **unset** throughout; `@simtj/scenario-engine` resolved as a
normal workspace dependency. This is the working checkout, not a fresh clone.

**Overlay statement.** Everything here ran locally: real `netconvert`, `duarouter` and `sumo` in
Local_Runner_Mode (filesystem blob store, file status store, JSONL event sink) and DynamoDB Local.
No Step Functions, ECS, Fargate, S3, IoT Core or API Gateway execution happened. Nothing was
deployed. The cloud G3 (15.3 across API Gateway, Step Functions and ECS, and 17.5) is open.

## Commands and results

| # | Command | Exit | Result |
|---|---|---|---|
| 1 | `pnpm install --frozen-lockfile` | 0 | ok |
| 2 | `pnpm --filter @simtj/contracts build` / `geospatial build` / `scenario-engine build` | 0 / 0 / 0 | ok |
| 3 | `pnpm --filter @simtj/simulation test` | 0 | 30 files, 389 tests passed; real-engine validator suite ran (14 tests in `run-validator.test.ts`, none skipped) |
| 4 | `DYNAMODB_LOCAL_ENDPOINT=http://127.0.0.1:18177 pnpm --filter @simtj/simulation test:ddb` | 0 | 6 files, 24 tests passed |
| 5 | `... uv run pytest containers/sumo-runner -m ddb` | 0 | 9 passed |
| 6 | `pnpm --filter @simtj/simulation test:g3` | 0 | 5 passed (see below) |
| 7 | `pnpm build`, `pnpm lint`, `pnpm typecheck` | 0, 0, 0 | ok |
| 8 | `pnpm test` | 0 | all workspaces passed (simulation 389, api 604, geospatial 139, scenario-engine 103, infrastructure 984, web 1) |
| 9 | `uv sync --locked` | 0 | ok |
| 10 | `uv run pytest containers/sumo-runner` | 0 | 380 passed, 347.8 s |
| 11 | `uv run pytest containers/sumo-runner -m sumo` | 0 | 30 passed, 327.9 s |
| 12 | `uv run pytest` (repo, DynamoDB Local up) | 0 | 15,383 passed, 769.5 s |
| 13 | `uv run ruff check .` | 0 | ok |
| 14 | `pnpm --filter infrastructure test` | 0 | 68 files, 984 tests passed |
| 15 | `docker buildx build --platform linux/arm64 --build-arg SUMO_VERSION=1.28.0 -t simtj-sumo-runner:local -f containers/sumo-runner/Dockerfile --load .` | 0 | image 1,303,256,888 B |
| 16 | `containers/sumo-runner/scripts/test-image.sh simtj-sumo-runner:local` | 0 | all image checks passed |

DynamoDB Local ran in a throwaway container (`simtj-sim-verify-ddb`, 127.0.0.1:18177) that was
stopped afterwards. A pre-existing container on port 18100 was left alone.

## G3 criteria

- **Baseline reached SUCCEEDED (16.2).** The Zona Río baseline (empty patch set, seed 42, 3600 s) ran
  with real SUMO 1.28.0 (`sumoVersion` is not `-fake`), exited 0, and the TypeScript finalizer with
  `allowFakeEngine: false` validated the result manifest, checksums and metric files and stored
  `SUCCEEDED`. Measured: 5.6 s, 1 trajectory chunk, 939,392 B of outputs.
- **Bad patch set (9.7).** `bad-unknown-edge.json` run through the real scenario-engine validator ended
  `FAILED` / `VALIDATION_FAILED` / `UNKNOWN_REFERENCE`, and no task would start.
- **16.3.** A direction, signal and transit patch set has a different `runFingerprint` and the same
  `networkRevisionId` and `demandRevisionId`.
- **15.3 (local path).** One `correlationId` appears in `run-input.json`, every `events.jsonl` record
  and the manifest.

Measured numbers: `services/simulation/MEASUREMENTS.md`.

## Changes made for this verification

The adapter `src/adapters/scenario-engine.ts` already imports `@simtj/scenario-engine` without the
env var and fails closed (`SCENARIO_ENGINE_UNAVAILABLE`); it needed no change. The test helper
`test/support/scenario-engine.ts` no longer reads `SIMTJ_SCENARIO_ENGINE_MODULE` and no longer
returns `undefined`; it throws if the engine cannot be loaded. `run-validator.test.ts` dropped its
`describe.skipIf`, and `g3.local.test.ts` its blocker branch. A missing engine now fails the suite
instead of skipping it. No assertion was weakened.

## Still open

- **IR-012** (`infrastructure/cdk/REQUESTS.md`, status ACCEPTED): rows SR-01 to SR-11, SR-13 and
  SR-14 are wiring for a deployed environment. Criteria 2.1, 2.2, 2.9, 6.1, 6.2 and 18.16 depend on
  them. Not verified here; no `cdk` change is mine to make. SR-09 (CI `linux/arm64` image build,
  DynamoDB Local service container, `sumo` marker job) is not verified in CI.
- **Dev-only checks:** G3 in the cloud, 15.3 across API Gateway, Step Functions and ECS, and 17.5
  (`wallClockSeconds`, `estimatedCostUsd`, task size). They need a human-approved dev deploy.
- **X-01** (`contracts-agent`): design.md records no resolution for the contract additions. The code
  builds and passes against the current `@simtj/contracts`, but I did not confirm the contract PR
  status.
- **X-08, X-14** (`map-editor-agent`): marked Resolved in design.md (2d-editor 10.10 to 10.12).
  `validatePatchSet` now reports `CONFLICTING_OPERATIONS` and `INVALID_OPERATION_TARGET`. The runner
  keeps its defensive exit 3. This checkout's scenario-engine tests pass (103), but I did not add a
  runner-side test that exercises the new rules.
- Compressed image size, in-container memory, S3 upload time: not measured.
- Docker reported `FromPlatformFlagConstDisallowed` build warnings for the constant
  `--platform=linux/arm64` in the Dockerfile (cosmetic; the build succeeded).
