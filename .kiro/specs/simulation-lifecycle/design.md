# Design Document: simulation-lifecycle

## Overview

`simulation-lifecycle` turns one saved scenario version into one verified SUMO run. It owns two paths:

- `services/simulation` (TypeScript, `nodejs24.x`, `arm64`): the Run_Api (`run-create`, `run-read`, `run-cancel`), the Lifecycle_Handlers (`run-validator`, `run-finalizer`, `run-failure-handler`), the `run-reconciler`, and the TypeScript Transition_Function. Component IDs follow the function inventory of `infrastructure-security`.
- `containers/sumo-runner` (Python 3.12, Linux ARM64): the image that the three Fargate jobs share, its entrypoint dispatcher (`run`, `prepare-network`, `build-demand`), and the `simtj_runner` package. That package holds the Sumo_Runner, the Patch_Applier, the Python Transition_Function and Local_Runner_Mode.

Gate G3 is the output. A real SUMO run of the Zona Río baseline reaches `SUCCEEDED` with a validated result manifest. A run whose patch set references an unknown `edgeId` ends `FAILED` with category `VALIDATION_FAILED` and code `UNKNOWN_REFERENCE`.

The design rests on seven mechanisms:

1. **DynamoDB is the only run state.** Every status change goes through one Transition_Function, implemented once in TypeScript and once in Python, both driven by `RUN_TRANSITIONS` from `packages/contracts`. Each write is conditional on the stored `status`. A terminal write also decrements the environment-wide active-run counter in the same transaction, so exactly one terminal status and exactly one decrement happen per run.
2. **Admission is one DynamoDB transaction.** The `Run` item, the Idempotency_Record, the active-run counter and the caller's daily counter are written together. Concurrent duplicates and concurrent admissions therefore cannot exceed either limit, and a loser never leaves a run behind.
3. **The runner trusts nothing it did not verify.** It checks every input checksum before it touches a file, checks its own SUMO version against the version baked into the image, and checks the candidate network's projection, offset and ID set after netconvert.
4. **The manifest is written last, and its checksum is the pointer.** The runner uploads every output with `If-None-Match: *`, uploads `manifest.json` last, and only then records the manifest's SHA-256 on the `Run` item. The Run_Finalizer is the only writer of `SUCCEEDED`. It does so only after the manifest checksum, the contract checks, the checksum of every listed artifact, a recomputed `runFingerprint` and field equality with the `Run` item all pass.
5. **One owner per lifecycle stage, one sequence range per stage.** `sequence` = Lifecycle_Rank of the stage × 1,000,000 + a counter local to the single process that owns that stage. The Lambda functions and the container never share a counter, and events still increase strictly across both publishers (requirements A-06, realtime-mqtt A-06).
6. **Patch application is a pure transformation between two netconvert calls.** Direction operations are applied to netconvert's plain XML export, following the ED-1 twin-edge semantics of `2d-editor`. The network is then rebuilt with every heuristic switched off. Signal and transit operations never rebuild the network: they become additional files. An empty patch set copies the network bytes.
7. **The same code runs locally.** Local_Runner_Mode swaps the S3, DynamoDB and IoT adapters for filesystem adapters. Everything else runs the same, including real SUMO. The Fake_Engine marks its output `-fake`, and the Run_Finalizer rejects that marker outside unit tests.

**Post-design amendment (2026-10-31, commit d40750b, requirements A-14 and A-15).** Requirement 1.2 now bounds `Idempotency-Key` at 16 to 128 characters, which resolves SL-3. Requirement 3 now defines buses through the Effective_Transit_Route_Set: criteria 3.9 and 3.17 changed, and criteria 3.21 to 3.25 are new. This resolves SL-5. The design covers them in place: Run_Api (1.2, 3.21), Patch_Applier "Base transit routes" and "Transit" (3.9, 3.17, 3.22 to 3.25), and Properties 35 and 36. The cross-spec rulings of the same date are applied too:

- Every run item and run sub-item carries `ProjectItemsPK` (Data Models).
- The admission transaction checks that the project is not being deleted, and every access check treats `deleting = true` as not found (Run_Api).
- The base route shape is imported from `@simtj/geospatial` and `simtj_geoprep.roads_model`.
- The direction mapping that 2d-editor G-11 asks for is stated under Patch_Applier.

### Research findings that shape the design

Content from the sources below was rephrased for compliance with licensing restrictions. Versions marked "pinned at implementation" are resolved to one exact version in `uv.lock` or `pnpm-lock.yaml` and recorded in the PR.

| Finding | Source | Design consequence |
|---|---|---|
| The `eclipse-sumo` wheel ships SUMO binaries for `manylinux_2_28_aarch64` and `manylinux2014_aarch64` as well as x86_64 and macOS. Release 1.28.0 is current as of this design. | [PyPI: eclipse-sumo files](https://pypi.org/project/eclipse-sumo/#files) | The image installs **the same wheel** that CI uses, from the same `uv.lock` pin, on a `python:3.12-slim-bookworm` ARM64 base (glibc 2.36). This removes requirements R-07 (no source build) and makes CI and production share one SUMO build, not only one version number. |
| With `ecs:runTask.sync`, a container that exits non-zero can surface either as a successful state whose output holds the exit code or as `States.TaskFailed` whose `Cause` holds the task description. The exit code is only reachable by parsing `Cause`. | [Stack Overflow: Fargate runtime error does not fail the pipeline](https://stackoverflow.com/q/67533242), [step-functions-runtask-retry](https://github.com/mcattarinussi/step-functions-runtask-retry) | The SUMO task step catches `States.TaskFailed` into the Run_Finalizer with the error in `$.taskFailure`, and the finalizer reads the exit code from either `$.task` or the parsed `Cause`. One function owns the exit-code mapping of 5.2. |
| Step Functions error handling uses `Retry` and `Catch` per state; an uncaught error fails the execution. | [Step Functions: error handling](https://docs.aws.amazon.com/step-functions/latest/dg/concepts-error-handling.html) | Retries are declared only on the Lambda states and only for the three Lambda service errors (6.1). The SUMO task step retries only `ECS.AmazonECSException`, which is raised when `RunTask` creates no task (6.2). |
| geospatial-persistence runs netconvert with `--offset.disable-normalization true`, an explicit `--proj` string and `--output.original-names true`, and asserts `netOffset="0.00,0.00"`. | `geospatial-persistence` design, Network preparation | The Candidate_Network rebuild passes the same projection options, disables every guessing heuristic, and then asserts that `<location>` is unchanged (3.5). |
| `duarouter` with `--route-files` keeps the routes it is given unless told otherwise. `synthetic-demand` writes vehicles with computed routes to `routes.rou.xml` and vTypes to `vtypes.add.xml` (SD-12). | `synthetic-demand` design, SUMO invocation | The runner converts each demand vehicle back to a trip (same ID, type, departure, first and last edge) before rerouting on the Candidate_Network. Baseline and candidate take the same path (3.14). |

Facts used without a new search, each checked against the Pinned_Sumo_Version at implementation and recorded in the PR: netconvert `--plain-output-prefix` and `--plain-output.lanes`; SUMO options `--statistic-output`, `--fcd-output.attributes` and `--device.fcd.period`; a `tlLogic` loaded from an additional file with a new `programID` becomes the active program; `traci` stepping gives byte-identical outputs to an untraced run with the same seed. The repeat-run test (10.6) is the check for the last one.

### Design decisions that need confirmation

| ID | Decision | Default in this design | Alternative and trade-off |
|---|---|---|---|
| SL-1 | Source of the SUMO binaries in the image | **`eclipse-sumo` wheel at the `uv.lock` pin**, installed into the image venv. The `SUMO_VERSION` build argument must equal the lock pin, and a build-time script fails the build otherwise. | The Eclipse PPA or a source build. The PPA has no ARM64 guarantee, and a source build adds about 30 minutes and a second SUMO build that CI never exercises. |
| SL-2 | Sequence scheme (A-06) | **Lifecycle_Rank × 1,000,000 + stage-local counter.** The stage event uses counter 0. The terminal `run.completed` uses rank 6, counter 1. The runner owns the counters of `PREPARING` and `RUNNING`, which cover warnings, progress and telemetry. | A DynamoDB atomic counter per run is exact but adds one write per event and a DynamoDB dependency to every publish. |
| SL-3 | Idempotency-Key length | **The contract bounds `MIN_IDEMPOTENCY_KEY_LENGTH` (16) to 128**, because the stored `Run.idempotencyKey` must parse. **Resolved (A-14):** Requirement 1.2 now says 16 to 128. | — |
| SL-4 | Validator outcome routing | **A `Choice` state after `RunValidator`**: `$.validation.status == "QUEUED"` goes to `SumoTask`, anything else to `Done`. A rejected patch set ends the execution `Succeeded` while the run is `FAILED`, so the `ExecutionsFailed` alarm fires only on infrastructure faults. | Throwing after writing `FAILED` keeps the infra diagram unchanged, but every bad patch set then pages the operator. |
| SL-5 | Base transit routes | **Base routes from `roads.geojson` `transitRoutes` (ED-4) are simulated** as bus flows, after the patch set's upserts and removals are applied. **Resolved (A-15):** 3.17 now says buses come only from the Effective_Transit_Route_Set, and 3.21 to 3.25 define it. | — |
| SL-6 | Bus stop placement | **Derived from `roads.geojson` stop features**: the stop point is projected onto the first bus-permitting lane of its `edgeId` with `sumolib` (`getClosestLanePosAndDist`). The stop occupies `TRANSIT_STOP_LENGTH_METERS` (15) centered there, clipped to the lane. | Ask `geo-agent` to store netconvert's `--ptstop-output` as a network revision artifact. That is more faithful to OSM, but it needs a new artifact role, Key_Builder key and IAM grant. |
| SL-7 | D-02 population (A-07) | **Every vehicle that arrived, transit buses included**, for all five metrics. This is the literal reading of 11.2 to 11.6, and it keeps `throughputVehicles` (the `summary` count, which includes buses) consistent with the other four. The manifest records bus and demand arrivals separately. | Demand vehicles only matches `routability` (which excludes buses), but needs 11.5 amended to count demand arrivals from `tripinfo`. |
| SL-8 | Direction changes at signalized junctions | **The junctions at both ends of a direction-changed edge get netconvert's regenerated default program.** A `SET_SIGNAL_PHASE` on such a junction fails with exit 3, `VALIDATION_FAILED`, code `CONFLICTING_OPERATIONS`, naming both `opId`s. `scenario-engine` should add the same rule to `validatePatchSet` (X-08). The direction mapping itself, which 2d-editor G-11 asks for, is under Patch_Applier "Answer to 2d-editor G-11". | Rewriting the base program's state strings for the changed link set is possible, but the phase semantics of a modified intersection are a modelling decision that SUMO's default program already makes consistently. |
| SL-9 | Integrity of `manifest.json` itself | **The runner records `resultManifestChecksum` on the `Run` item** after the manifest upload (S3 first, then pointer). The finalizer compares it first. | Without it, a single-byte change in an unchecked count (for example `teleportCount`) passes every other check, which violates 5.10. |
| SL-10 | Idempotent replay response | **HTTP 200** with the stored run, so a client can tell a replay from a new admission. | HTTP 202 for both is simpler for clients but hides the replay. |
| SL-11 | `phaseId` meaning | **`phaseId` is `phase-<i>`, `i` the zero-based index over all `<phase>` children of the program network prep (geoprep `_signal_phases`) reads, zero-duration phases included.** Same program selection: the junction's `tl` (or its ID) names the `tlLogic`, and the `simtj` program keeps that `tlLogic`'s ID, never the junction ID (SL-16); with several programs the lowest `programID` in sorted order is used. The bare decimal `"3"` is rejected (`SIGNAL_TARGET_UNKNOWN`), because the Network_Id_Index, reference checker, editor and planning agent only know `phase-<i>`. **Resolved (X-06, 2026-11-29).** | A named phase ID would need a new artifact. |
| SL-12 | Operation types the runner does not implement (2026-11-29) | **Fail closed.** `apply_patch_set` checks every operation type against `IMPLEMENTED_OP_TYPES` before any netconvert call. A type outside the set exits 3 `VALIDATION_FAILED`, detail code `OPERATION_UNSUPPORTED`, naming the `opId`. A test iterates all seven contract `OPERATION_TYPES` and fails when a new contract type is neither implemented nor rejected. Before this row, a type that was not direction or `SET_SIGNAL_PHASE` fell into the transit list and was silently ignored, so a run could SUCCEED on a network without the change. | Ignoring the operation and warning keeps the run alive but fabricates success (product rule 7). |
| SL-13 | `ADD_TRAFFIC_SIGNAL` / `REMOVE_TRAFFIC_SIGNAL` (DC-56) | **Both edit the plain-XML node and force a netconvert rebuild, like a direction change** (`patch/traffic_signals.py`). Validated against the base network, applied to the direction-edited one. `ADD`: node `type="traffic_light"`, no `tlLogic`; netconvert generates the program with the same options as every rebuild (`REBUILD_OPTIONS`; geoprep sets no `--tls.*` program option either, so the default static program matches what network prep produces). `REMOVE`: the node loses `type`, `tl`, `tlType`, `tlLayout` and `controlledInner`, so netconvert infers the non-signal type itself (`priority` on the fixture junction); its `tlLogic`, its `tl` connections and the `tl`/`linkIndex` attributes of its connections are dropped. A junction that is unknown, already signalized (`ADD`) or unsignalized (`REMOVE`) exits 3 `SIGNAL_TARGET_INVALID` (`UNKNOWN_REFERENCE`). After the rebuild the candidate must show exactly the requested signal state, else exit 4 `CANDIDATE_SIGNAL_MISMATCH`. | A fixed `priority` type would override netconvert's inference of `right_before_left` for small junctions. |
| SL-14 | `REMOVE_TRAFFIC_SIGNAL` on a joined signal (rewritten 2026-12-01; was: rejected with `SIGNAL_CLUSTER_UNSUPPORTED`) | **Allowed. The removed node loses its signal as in SL-13; the program of the remaining members is regenerated by netconvert.** A joined signal is several nodes sharing one `tlLogic` (`tl` differs from the node ID, or several nodes carry the `tl`). On `REMOVE` of a member: the node loses `type`, `tl`, `tlType`, `tlLayout`, `controlledInner`, and its own connections lose `tl`/`linkIndex`/`linkIndex2`. For the remaining members the shared `tlLogic` and every `tl` connection of that TLS ID in the tll file are dropped, and `linkIndex`/`linkIndex2` are stripped from their connections (they keep `tl`). The nodes stay `traffic_light` with the same `tl`, so netconvert builds a new default program (`programID` `0`) for the links that are still controlled, under the **same TLS ID**. The TLS ID is kept also when one member is left, and also when the removed node's own ID was the TLS ID, so `phase-<i>` resolution (SL-11) and the program ID rule (SL-16) are unchanged and no ID is renamed. If every member is removed, the program is dropped as for an unjoined signal. **`SET_SIGNAL_PHASE` on a remaining member:** exit 3 `SIGNAL_CONFLICT/CLUSTER` (`CONFLICTING_OPERATIONS`) naming both `opId`s, before netconvert runs (`check_phase_conflicts(..., plain)`), because the regenerated program has other phases and durations than the author saw (same reasoning as SL-8 and SL-15; applying the phase after regeneration would silently retime a program the user never inspected). **ID map:** `TLS_PROGRAM` `REMOVED` for the removed junction (ID = junction ID, or the TLS ID when no member remains) and `TLS_PROGRAM` `REGENERATED` for the TLS ID of the remaining members, both carrying the `opId`s of the removals. When the removed node's ID equals the TLS ID, the `REMOVED` and `REGENERATED` entries share that ID and differ by `change`. **Candidate check (exit 4 `CANDIDATE_SIGNAL_MISMATCH`):** removed junctions must be unsignalized; every remaining member must be signalized and its TLS ID must be a program in the candidate. A real-netconvert/SUMO test (`test_traffic_signals_sumo.py`) rebuilds the Zona Río joined signal, checks the remaining junctions stay signalized, and loads the network in `sumo`. | A fixed rule that renames the TLS ID would break `tl` references of the other members and stored `phaseId`s; removing the whole cluster would silently widen the user's edit. Open: the editor and the Network_Id_Index still treat the remaining members' phases as the base program until the run (see report). |
| SL-15 | `SET_SIGNAL_PHASE` beside ADD / REMOVE | **On an ADDed junction it is supported:** `phase-<i>` resolves (SL-11 rule) against the program netconvert generated in the same rebuild, read from `candidate.net.xml` (`read_generated_programs`); the pinned netconvert and identical inputs give an identical program, and a test checks two applications are byte-identical. An index beyond the generated phases exits 3 `SIGNAL_TARGET_UNKNOWN`. The result is a `simtj` program in `tls.add.xml`, as for a base junction. **On a REMOVEd junction it exits 3 `SIGNAL_CONFLICT` (`CONFLICTING_OPERATIONS`) naming both `opId`s,** before netconvert runs. A junction regenerated by a direction operation keeps SL-8. ID map: `TLS_PROGRAM` `ADDED` (generated default program, ID = junction ID) and `REMOVED` per operation, plus `PROGRAM_ADDED` for the `simtj` program. | Rejecting phases on an ADDed junction would force two patch sets; the contract reference checker still reports `UNKNOWN_REFERENCE` against the base index for it (DC-56), so scenario-engine must resolve against the effective network. |
| SL-16 | TLS ID of a retimed program (2026-11-30, production bug) | **A `SET_SIGNAL_PHASE` program keeps the `id` of its base `tlLogic`, which is the junction's `tl` (or the junction ID when it has none). It is never renamed to the junction ID.** Root cause: `build_tls_program` set `id` to the junction ID. On a junction of a joined or cluster signal (`tl` is `joinedS_…` or `cluster_…`) the additional `tlLogic` then named a traffic light the network does not have, and real SUMO 1.28 stopped at load with `Error: No initial signal plan loaded for tls '682887788'.` (reproduced locally on dev run `run-01m8pmmnda2r88bgzypzsb3n4n`, junction 682887788, tl `joinedS_353284175_353308918_5371543894_5371543902_#3more`; exit 4 `SUMO_FAILED`). Operations on several junctions of one joined signal are grouped by TLS ID into one program, so two programs never share an ID; the one-operation-per-phase rule (RF-02) then applies across those junctions. `candidate-id-map.json` `TLS_PROGRAM` `PROGRAM_ADDED` entries are keyed by the TLS ID, the program's real ID (equal to the junction ID for an unjoined or ADDed junction, so those entries do not change). Retimed phases keep `type`, `offset` and the phase `state`; `minDur`/`maxDur`, where present, are set to the new duration, which is valid for `actuated` and `delay_based` programs (min = max = duration is a fixed phase). The earlier unit test that asserted `id == junction` was wrong and is replaced. | Keying by junction would keep two programs for one joined signal and still fail to load. |
| SL-17 | SUMO stderr and signal load errors (2026-11-30) | **SUMO's stderr is written to `sumo.stderr.log` in the work directory, no longer discarded.** When the engine fails (exit 4 class), the pipeline logs its last 20 lines, paths reduced to base names, to the task's stderr and writes one `runner.tool.stderr` log line, as `Tools.run` does for netconvert and duarouter. The text never enters a message, event, Run item or report. If the patch set produced a `tls.add.xml` and the stderr is a load error about a signal program (`sumo_diagnostics.is_signal_load_error`: `No initial signal plan loaded for tls`, an unknown tls, a `tlLogic` mismatch, an error naming `tls.add.xml`), the failure is exit 3 `VALIDATION_FAILED` with detail code `SIGNAL_PROGRAM_REJECTED` (`VALIDATION_ERROR`, message names the first signal `opId`, `ids` the junctions), because the cause is the patch set. Any other SUMO failure stays exit 4 `SUMO_FAILED`. | Matching on stderr is a heuristic tied to SUMO 1.28 wording; a miss falls back to exit 4 with the tail in the task log. |

## Architecture

### Components and data flow

```mermaid
flowchart LR
  web["apps/web"] -->|JWT| api["HTTP API<br/>JWT authorizer"]
  api --> create["run-create"]
  api --> read["run-read"]
  api --> cancel["run-cancel"]
  create -->|"1 PUT run-input.json"| s3[("Artifact_Bucket")]
  create -->|"2 TransactWrite"| sim[("Simulations_Table")]
  create -->|"3 StartExecution name=runId"| sm["SimTJ-&lt;Env&gt;-Run<br/>Standard"]
  create -.->|read membership, version, area| proj[("Projects_Table")]
  sm --> val["run-validator"]
  sm --> task["sumo task<br/>(Fargate ARM64)"]
  sm --> fin["run-finalizer"]
  sm --> fh["run-failure-handler"]
  eb["EventBridge<br/>status change"] --> rec["run-reconciler"]
  sm -.-> eb
  task -->|outputs, manifest last| s3
  task -->|"QUEUED→PREPARING→RUNNING,<br/>resultManifestChecksum"| sim
  val & fin & fh & rec & cancel --> sim
  val & fin & fh & rec & cancel & create & task -->|RunEvent| iot["IoT Core topics<br/>(realtime-mqtt)"]
  read -->|presign GET| s3
  cancel -->|StopExecution, StopTask| sm
```

### Run sequence

```mermaid
sequenceDiagram
  autonumber
  participant C as run-create
  participant S3 as Artifact_Bucket
  participant DB as Simulations_Table
  participant SM as Run state machine
  participant V as run-validator
  participant T as sumo task
  participant F as run-finalizer
  C->>S3: PUT inputs/run-input.json (If-None-Match *)
  C->>DB: TransactWrite Run CREATED + Idempotency_Record + counters + Project not deleting
  C->>SM: StartExecution(name = runId)
  SM->>V: invoke
  V->>DB: CREATED → VALIDATING
  V->>S3: GET interventions.json, network-id-index.json, roads.geojson
  V->>DB: VALIDATING → QUEUED (or → FAILED VALIDATION_FAILED)
  SM->>T: ecs:runTask.sync (5 env overrides)
  T->>S3: GET + verify every input checksum
  T->>DB: QUEUED → PREPARING (+ ecsTaskArn)
  T->>T: patch apply, reroute, routability gate, .sumocfg
  T->>DB: PREPARING → RUNNING
  T->>T: SUMO under TraCI (progress, deadline, SIGTERM)
  T->>S3: metrics, chunks, other outputs, then manifest.json
  T->>DB: SET resultManifestChecksum (condition RUNNING)
  SM->>F: invoke with $.task or $.taskFailure
  F->>DB: RUNNING → FINALIZING
  F->>S3: GET manifest + every artifact, verify
  F->>DB: FINALIZING → SUCCEEDED + pointers (or → FAILED)
```

### Run state machine (amendment requested in IR-012, row SR-01)

The infra design defines `RunValidator → SumoTask → RunFinalizer`, with a catch on each state to `FailureHandler`. This spec keeps that shape and asks for four additions: the SL-4 `Choice`, a `ResultSelector` on the task, a `States.TaskFailed` catch into the finalizer, and the retry policy of Requirement 6.

```mermaid
stateDiagram-v2
  [*] --> RunValidator
  RunValidator --> IsQueued
  IsQueued --> SumoTask: $.validation.status == QUEUED
  IsQueued --> Done: otherwise (run already FAILED/CANCELLED)
  SumoTask --> RunFinalizer: success, ResultPath $.task
  SumoTask --> RunFinalizer: Catch States.TaskFailed, ResultPath $.taskFailure
  SumoTask --> FailureHandler: Catch States.ALL (incl. States.Timeout)
  RunValidator --> FailureHandler: Catch States.ALL
  RunFinalizer --> Done
  RunFinalizer --> FailureHandler: Catch States.ALL
  FailureHandler --> Failed
  Done --> [*]
  Failed --> [*]
```

| State | Settings |
|---|---|
| `RunValidator`, `RunFinalizer`, `FailureHandler` | `lambda:invoke`. Retry `Lambda.ServiceException`, `Lambda.TooManyRequestsException`, `Lambda.SdkClientException`, `MaxAttempts` 3, `IntervalSeconds` 2, `BackoffRate` 2 (6.1). No other retry. `FailureHandler` has no catch. |
| `SumoTask` | `ecs:runTask.sync`, the five overrides of 2.2, `TimeoutSeconds` = `runTaskTimeoutSeconds`. Retry only `ECS.AmazonECSException`, `MaxAttempts` 2, `BackoffRate` 2 (6.2). `ResultSelector`: `exitCode.$ $.Containers[0].ExitCode`, `startedAt.$ $.StartedAt`, `stoppedAt.$ $.StoppedAt`, `stoppedReason.$ $.StoppedReason`, `taskArn.$ $.TaskArn`, `cpu.$ $.Cpu`, `memory.$ $.Memory`. |
| `Comment` tags (`findValidationBypass`) | `RunValidator` `simtj:writes=VALIDATING,QUEUED,FAILED`; `RunFinalizer` `simtj:writes=FINALIZING,SUCCEEDED,FAILED`; `FailureHandler` `simtj:writes=FAILED,CANCELLED`. |

The SUMO task step is never retried once a task exists: `States.TaskFailed` and `States.Timeout` have no retrier (6.2). A task that was created but stopped before `RUNNING` (for example `CannotPullContainerError`) arrives as `States.TaskFailed` with no container exit code. The finalizer maps it to `INFRASTRUCTURE_ERROR`.

### Status write ownership

| Transition | Writer | Language |
|---|---|---|
| put `CREATED` | `run-create` | TS |
| `CREATED → FAILED` (start failure, 1.10) | `run-create` | TS |
| `CREATED → VALIDATING`, `VALIDATING → QUEUED`, `VALIDATING → FAILED` | `run-validator` | TS |
| `QUEUED → PREPARING`, `PREPARING → RUNNING` | sumo task | Python |
| `RUNNING → FINALIZING`, `FINALIZING → SUCCEEDED`, `FINALIZING → FAILED`, `QUEUED`/`PREPARING → FAILED` (task stopped before `RUNNING`) | `run-finalizer` | TS |
| any Non_Terminal_Status `→ FAILED` | `run-failure-handler`, `run-reconciler` | TS |
| any Non_Terminal_Status `→ CANCELLED` | `run-cancel`, `run-reconciler` (`ABORTED` with `cancelRequestedAt`) | TS |

The Python Transition_Function implements the full table for parity, but the runner calls only its two transitions. Only the finalizer can write `SUCCEEDED`. A test fails if another module calls the transition with `to: 'SUCCEEDED'`.

## Components and Interfaces

### Package layout

```
services/simulation/                       @simtj/simulation (private)
├── package.json                           deps: @simtj/contracts, @simtj/scenario-engine, @simtj/geospatial,
│                                          @simtj/realtime (Run_Event_Publisher), AWS SDK v3 clients, presigner
├── MEASUREMENTS.md                        17.5, measured numbers only
├── fixtures/
│   ├── transition-cases.json              shared TS/Python Transition_Function cases
│   ├── authz-model-cases.json             generated reference table for 18.15 (regenerated, drift-checked)
│   └── outputs/<case>/                    small valid output sets for finalizer tests (Fake_Engine, labelled fake)
└── src/
    ├── handlers/                          one file per component ID: run-create.ts, run-read.ts, run-cancel.ts,
    │                                      run-validator.ts, run-finalizer.ts, run-failure-handler.ts, run-reconciler.ts
    ├── lifecycle/transition.ts            Transition_Function (pure plan + DynamoDB adapter)
    ├── lifecycle/sequence.ts              eventSequence, STAGE_OWNER
    ├── lifecycle/events.ts                stage/completed event builders, publishSafely
    ├── api/http.ts                        request parsing, Error_Envelope responses, correlationId
    ├── api/authz.ts                       Caller extraction, decideAccess (pure), visibility
    ├── api/admission.ts                   Admission_Checker (pure decide + reads)
    ├── api/idempotency.ts                 body hash, record handling
    ├── api/limits.ts                      SSM cache (≤ 60 s), Fallback_Flag
    ├── api/run-input.ts                   buildRunInputManifest (pure)
    ├── finalize/exit-codes.ts             mapExitCode (pure)
    ├── finalize/verify.ts                 verifyRunOutputs (pure over ObjectReader)
    ├── finalize/measurements.ts           computeMeasurements (pure)
    ├── store/items.ts                     item builders for Run and Idempotency_Record (set ProjectItemsPK)
    ├── errors/safe-error.ts               toSafeEnvelope (pure)
    ├── ports/*.ts                         Db, ObjectStore, Sfn, Ecs, Ssm, Clock, IdSource, Logger, Metrics
    ├── adapters/aws/*.ts, adapters/memory/*.ts
    └── log.ts                             closed-field logger
containers/sumo-runner/
├── Dockerfile                             linux/arm64, ARG SUMO_VERSION
├── entrypoint.sh                          run | prepare-network | build-demand
├── pyproject.toml                         distribution simtj-sumo-runner, package simtj_runner
├── scripts/check_sumo_pin.py              build-time: ARG SUMO_VERSION == uv.lock eclipse-sumo pin
├── scripts/test-image.sh                  container test (2.7): sumo --version, entrypoint smoke
└── src/simtj_runner/
    ├── task.py                            Fargate entrypoint `run` → main() -> int
    ├── cli.py                             Local_Runner_Mode: `local`, `build-inputs`
    ├── exit_codes.py                      RunnerExit enum
    ├── ports.py                           BlobStore, RunStatusStore, EventSink, Engine, Clock
    ├── adapters/aws.py, adapters/local.py
    ├── inputs.py                          read + verify Run_Input_Manifest artifacts
    ├── transition.py                      Python Transition_Function
    ├── sequence.py                        event_sequence, StageCounter
    ├── events.py                          event builders, ProgressThrottle
    ├── patch/plain.py                     PlainNetwork (nod/edg/con/tll as frozen dataclasses), parse + write
    ├── patch/direction.py                 apply_direction_ops (pure)
    ├── patch/signals.py                   build_tls_program (pure)
    ├── patch/transit.py                   parse_base_routes, effective_routes, place_stops, shortest_bus_path, transit files (pure)
    ├── patch/id_map.py                    CandidateIdMap builder (pure)
    ├── patch/applier.py                   Patch_Applier orchestration (netconvert calls)
    ├── demand.py                          check_demand_files, routes_to_trips, compose_routability, gate (pure)
    ├── sumocfg.py                         build_sumocfg (pure)
    ├── engine.py                          SumoEngine (TraCI) and FakeEngine
    ├── metrics.py                         compute_metrics (pure)
    ├── trajectories.py                    FcdFrame stream, chunk_frames, vehicle_type_for (pure)
    ├── projection.py                      SumoProjection (wraps simtj_geoprep.projection with netOffset)
    ├── manifest.py                        build_result_manifest, runner failure report
    ├── upload.py                          ordered uploader (manifest last)
    ├── pipeline.py                        execute_run
    └── logging.py                         closed-field JSON logger
```

`containers/sumo-runner` becomes a uv workspace member. The root `pyproject.toml` change is a shared-file request to `infra-agent` (SR-11).

### Transition_Function (TypeScript `lifecycle/transition.ts`, Python `transition.py`)

```ts
import { RUN_TRANSITIONS, isAllowedTransition, type Run, type RunStatus } from '@simtj/contracts';

export type TerminalStatus = 'SUCCEEDED' | 'FAILED' | 'CANCELLED';
export interface TransitionRequest {
  runId: string; from: RunStatus; to: RunStatus; correlationId: string;
  set?: Readonly<Partial<Pick<Run, 'executionArn' | 'ecsTaskArn' | 'resultManifestS3Key' | 'runFingerprint'
    | 'failure' | 'measurements'>>>;            // measurements: contract addition (A-03)
}
export type TransitionPlan = {
  update: { key: RunKey; set: Record<string, unknown>; condition: { status: RunStatus } };
  decrementActive: boolean;                     // true iff `to` is terminal
};
export function planTransition(req: TransitionRequest, nowIso: string):
  { ok: true; plan: TransitionPlan } | { ok: false; reason: 'NOT_IN_TABLE' | 'FIELD_NOT_ALLOWED' };
export function classifyConditionFailure(stored: RunStatus, req: TransitionRequest): 'ALREADY_APPLIED' | 'REJECTED';
export type TransitionOutcome =
  | { kind: 'APPLIED'; run: Run } | { kind: 'ALREADY_APPLIED'; run: Run } | { kind: 'REJECTED'; stored: RunStatus };
export function transition(deps: { db: Db; clock: Clock; events: EventPublisherPort; log: Logger },
  req: TransitionRequest): Promise<TransitionOutcome>;
```

- `planTransition` is pure. It rejects any pair outside `RUN_TRANSITIONS` (8.1), and any `set` field that does not belong to the target status. `resultManifestS3Key` and `runFingerprint` are allowed only with `SUCCEEDED`, and `failure` only with `FAILED` (RF-07). It always sets `updatedAt` (8.2).
- A non-terminal transition is one `UpdateItem` with `ConditionExpression: #status = :from` and `ReturnValuesOnConditionCheckFailure: ALL_OLD`. A terminal transition is a `TransactWriteItems` with that update plus `ADD activeRuns :minusOne` on the `ACTIVE_RUNS` item (Data Models). `:from` is always a Non_Terminal_Status, so every terminal write requires a Non_Terminal_Status (6.6).
- On a failed condition the old image gives the stored status without a second read. `classifyConditionFailure` returns `ALREADY_APPLIED` when stored = `to` (8.3), and `REJECTED` otherwise (8.4). For a cancelled transaction the adapter reads the item once with a consistent read.
- Only `APPLIED` publishes events: one `run.stage`, plus `run.completed` when `to` is terminal (4.1, 4.3). `ALREADY_APPLIED` publishes nothing (8.3). `REJECTED` logs `runId`, both statuses and `correlationId`, and leaves the item unchanged (8.4).
- `failure.message` passes `sanitizeFailureMessage`: it is truncated to `MAX_MESSAGE_LENGTH`, and lines that look like stack frames, file paths, ARNs, 12-digit account IDs or bucket names are removed (8.7). Messages come from templates (Error Handling), so the sanitizer is a second line of defence.

The Python module has the same functions in snake_case (`plan_transition`, `classify_condition_failure`, `transition`), and uses boto3 `update_item` and `transact_write_items` with the same expressions. `fixtures/transition-cases.json` holds `{ stored, request, expectedPlanOrReason, expectedClassification }` cases. Both test suites read it, so the two implementations cannot drift.

### Event sequence (`lifecycle/sequence.ts`, `sequence.py`)

```ts
export const SEQUENCE_STAGE_STRIDE = 1_000_000;
export const LIFECYCLE_RANK: Readonly<Record<RunStatus, 0 | 1 | 2 | 3 | 4 | 5 | 6>>;  // realtime-mqtt Lifecycle_Rank
export function eventSequence(stage: RunStatus, counter: number): number;               // rank × stride + counter, counter in 0..stride-1
```

| Event | Stage | Counter | Publisher |
|---|---|---|---|
| `run.stage` into status S | S | 0 | the transition writer |
| `run.warning` during `PREPARING` (for example `UNROUTABLE_TRIPS`) | `PREPARING` | 1, 2, … | sumo task |
| `run.progress`, `run.warning`, `run.telemetry` during `RUNNING` | `RUNNING` | 1, 2, … (one counter for both topics) | sumo task |
| `run.completed` | terminal (rank 6) | 1 | the terminal writer |

Each stage has exactly one writer process, so a counter local to that process is enough (SL-2). A retried publish reuses the event object, and with it its `sequence` and `eventId` (4.4). `eventId` is `ev-` plus the first 32 hex characters of SHA-256(`runId:sequence`), fitted to `ID_PATTERNS` at implementation. Progress events from a runner that was cancelled carry a lower `sequence` than the terminal events, so `isNewerEvent` discards them. A counter that reaches the stride stops publishing for that stage and logs `SEQUENCE_EXHAUSTED`. At one event per 2 seconds that takes more than 23 days.

Event builders validate every event with `parseContract('RunEvent', …)`, measure its UTF-8 JSON length against `MAX_MQTT_PAYLOAD_BYTES`, and take every field from typed values. No free text from a request, a tool or an exception reaches an event (4.5, 4.6). `publishSafely(event)` calls the Run_Event_Publisher (TS) or Py_Run_Event_Publisher (Python) with `{ env, projectId }`. The publisher builds the topic `simtj/<env>/projects/<projectId>/runs/<runId>/…` of `realtime-mqtt`; this spec never formats a topic string itself. A `{ ok: false }` result is logged with `runId` and `correlationId` and never changes run status (4.7).

### Run_Api

**Request pipeline.** Every handler runs these steps in this order. The first failing step returns its Error_Envelope.

| # | Step | Failure |
|---|---|---|
| 1 | `correlationId` = `X-Correlation-Id` if it matches the contract UUID format, else a new UUID v4 (15.1) | — |
| 2 | Caller: `sub` and `cognito:groups` from `requestContext.authorizer.jwt.claims` only (18.1). `groups` must hold exactly one value in `ROLES` (18.2). | 403 `FORBIDDEN`, nothing written |
| 3 | Path, query, headers and body checks (`Idempotency-Key` of 16 to 128 characters of `[A-Za-z0-9_-]`, SL-3; `parseContract('CreateRunRequest')`) | 400 `VALIDATION_ERROR` with `fieldErrors` (1.2, 1.3) |
| 4 | Resolve the project: from the body (`POST /runs`), from the run item (`/runs/{runId}…`), or from the scenario item (`GET /scenarios/{scenarioId}/runs`). A `Project` item for which `isProjectDeleting(project)` (data-contracts DC-18) is true counts as absent (geo X-19). | 404 `NOT_FOUND` |
| 5 | Visibility: Admin → the project exists and is not deleting. Other roles → also a `MEMBER#<sub>` item exists, read at request time (18.3, 18.4) | 404 `NOT_FOUND`, same message as step 4 |
| 6 | `authorize({ role, permission, isProjectMember, isRunCreator })` with the endpoint's permission (18.5–18.12) | 403 `FORBIDDEN` |
| 7 | Endpoint logic | per endpoint |

Steps 4 and 5 return the same status, code and message, `"Not found."` (7.1, 14.2, 18.4, 18.13). Denials at steps 2, 5 and 6 log `requestId`, `correlationId`, Caller_Role, the permission, the route key and the status, and no token or `sub` (18.14).

```ts
// api/authz.ts (pure)
export type Endpoint = 'POST /runs' | 'GET /runs/{runId}' | 'GET /runs/{runId}/results'
  | 'POST /runs/{runId}/cancel' | 'GET /scenarios/{scenarioId}/runs';
export const ENDPOINT_PERMISSIONS: Readonly<Record<Endpoint, readonly Permission[]>>;
// POST /runs → ['run.create']; GET run → ['run.viewLive', 'run.replay'] (any); results → ['run.replay'];
// cancel → ['run.cancel']; list → ['project.view']
export function decideAccess(i: { endpoint: Endpoint; role: Role | null; projectExists: boolean;
  isProjectMember: boolean; isRunCreator: boolean }): { allow: true } | { allow: false; status: 403 | 404 };
```

`decideAccess` is the composition of steps 2, 5 and 6. Its reference model for Property 14 is built independently from `PERMISSION_MATRIX`. The Run_Creator_Flag is `run.createdBy === sub` and only matters for `ALLOW_IF_RUN_CREATOR` grants (18.9). For `POST /runs` it is false.

**`POST /runs` (`run-create`).**

1. Pipeline steps 1 to 6 with `run.create` (18.6, 18.7).
2. `bodyHash` = `sha256:` + hex(SHA-256(JCS(parsed body))). JCS makes the hash independent of key order and whitespace.
3. Idempotency lookup: `GetItem IDEMP#<sub> / RUNKEY#<key>` with a consistent read. A live record (`expiresAt` > now) with an equal hash → read the run and return **200** with the current `Run` (1.6, SL-10). A different hash → 409 `IDEMPOTENCY_CONFLICT` (1.7).
4. Read Limits_Parameters and the Fallback_Flag through `LimitsCache` (60 s TTL, injected clock). Any read error → 503 `SERVICE_UNAVAILABLE` (7.10). Fallback_Flag `precomputed` → 503 with message "The demo is showing precomputed replay data. New runs are paused." (7.9).
5. Admission_Checker (below). Rejections → the table in Error Handling.
6. `runId` = `run-` + a new ULID. `seed` and `durationSeconds` defaults come from `DEFAULT_RUN_SEED` and `DEFAULT_RUN_DURATION_SECONDS` (1.12). `maxRuntimeSeconds` = `runTaskTimeoutSeconds` − 120 (2.6).
7. `buildRunInputManifest(...)` (pure) → `PUT runInputKey({ name: 'run-input.json' })` with `If-None-Match: *` and metadata `correlation-id` (1.4).
8. `TransactWriteItems` (1.5): Put `Run` (`attribute_not_exists(PK)`), Put Idempotency_Record (`attribute_not_exists(PK) OR expiresAt < :now`), Update `ACTIVE_RUNS` (`ADD activeRuns :one`, condition `attribute_not_exists(activeRuns) OR activeRuns < :maxConcurrentRuns`), Update the caller's day counter (`ADD runCount :one`, condition `attribute_not_exists(runCount) OR runCount < :maxRunsPerUserPerDay`), and `ConditionCheck` on the Projects_Table item `PROJECT#<projectId>` / `META` with `attribute_exists(PK) AND (attribute_not_exists(deleting) OR deleting <> :true)` (synthetic-demand X-11, geo X-18). The `Run` and Idempotency_Record items carry `ProjectItemsPK = projectItemsPartitionValue(projectId)` (Data Models). The project check closes the window between the step 5 read and a deletion that starts meanwhile. A run admitted just before `deleting` is set is caught by the Project_Deletion_Worker's own active-run re-check (geo GP-23).
9. On `TransactionCanceledException` the handler deletes the object from step 7 (1.11), then reads `CancellationReasons`. Index 1 failed → repeat step 3, which returns the winner's run or 409. Index 2 or 3 failed → 429 `RATE_LIMITED` (7.5, 7.6). Index 4 failed → 404 `NOT_FOUND` with the message of pipeline step 4. Anything else → 503 `SERVICE_UNAVAILABLE`.
10. `StartExecution({ name: runId, input: { runId, projectId, correlationId, runInputManifestKey, outputPrefix, maxRuntimeSeconds } })` (1.9). `ExecutionAlreadyExists` counts as success. On success, `SET executionArn` if absent. On any other failure, `CREATED → FAILED` with category `INFRASTRUCTURE_ERROR`, then 503 `SERVICE_UNAVAILABLE` (1.10).
11. Respond **202** with the `Run` validated by `parseContract('Run')` (1.1).

`createdBy` = `sub` from step 1 of the pipeline. Any `createdBy`, `status`, `ownerId` or `runId` in the body is an undeclared field, which step 3 already rejected (1.3, 1.13).

**Admission_Checker (`api/admission.ts`).**

```ts
export interface AdmissionFacts {
  project: { exists: boolean }; scenario: Scenario | null; version: ScenarioVersion | null;
  studyArea: StudyArea | null; demand: { ready: boolean; manifest: DemandRevisionManifest | null };
  durationSeconds: number; limits: Limits;
}
export type AdmissionDecision = { ok: true } | { ok: false; status: 400 | 404 | 409; code: ErrorCode; message: string; path?: string };
export function decideAdmission(f: AdmissionFacts): AdmissionDecision;   // pure; order below
export function studyAreaKm2(box: AxisAlignedBox): number;              // @simtj/geospatial geodesic area
```

The order of checks: scenario and version exist in this project, and the version belongs to the scenario (404, same as 7.1) → version `status` is `READY` (409 `VALIDATION_ERROR`, naming the status, 7.2) → demand revision `READY` and its `networkRevisionId` equals the version's (409 `NETWORK_REVISION_MISMATCH`, 7.3) → `durationSeconds` in [`MIN_RUN_DURATION_SECONDS`, min(`MAX_RUN_DURATION_SECONDS`, `maxRunDurationSeconds`)] (400 at `/durationSeconds`, 7.4) → `studyAreaKm2` ≤ `maxStudyAreaKm2` (409 `VALIDATION_ERROR`, 7.7). The concurrency and daily limits (7.5, 7.6, 7.8) are not checked by reading: the conditions of the step 8 transaction enforce them atomically.

The reads are `GetItem` on `SCENARIO#<scenarioId>/VERSION#<scenarioVersionId>`, `PROJECT#<projectId>/SCENARIO#<scenarioId>`, `PROJECT#<projectId>/AREA#<areaId>` and `PROJECT#<projectId>/DEMAND#<demandRevisionId>`, plus `GetObject` on the demand and network manifests. Each manifest's SHA-256 is compared with its pointer where one exists. `daily` counts every role, Admin included (7.6, A-12).

**`buildRunInputManifest` (`api/run-input.ts`, pure).** It assembles the `RunInputManifest` (Data Models) from the run, the version, the network manifest artifacts (`network`, `roads`), the network manifest itself (key and the SHA-256 of the bytes read), the patch set (`interventionsS3Key`, `interventionsChecksum`), the demand manifest artifacts with roles `vtypes` and `routes` (3.15), the demand manifest itself, `maxUnroutableFraction` and `telemetry`. The `roads` entry is the network revision `roads.geojson` with the S3 key and SHA-256 from the Network_Manifest, so the runner verifies it before it reads the Base_Transit_Routes (3.21). The runner therefore needs no SSM access.

**`GET /runs/{runId}` and `GET /scenarios/{scenarioId}/runs` (`run-read`).** `GetItem RUN#<runId>/META`, then the pipeline. The item is returned through `parseContract('Run')` (14.1, 8.6). Status is never read from Step Functions, ECS or MQTT. The list endpoint runs `Query GSI1 GSI1PK = SCENARIO#<scenarioId>`, `ScanIndexForward: false`, `Limit` 50, with an opaque continuation token (base64url of the `LastEvaluatedKey`, HMAC-signed with a key derived from the function's environment) (14.6).

**`GET /runs/{runId}/results` (`run-read`).** The run must be `SUCCEEDED`, or the response is 409 `VALIDATION_ERROR` naming the status, with no URL (14.4). The handler reads `manifest.json`, checks its SHA-256 against `resultManifestChecksum`, and parses it. It then presigns `GET` for `metricsKey` and each `trajectoryKeys` entry, with `expiresIn` 900 (14.3). `presignableKeys(manifest, outputPrefix)` (pure) returns only keys that are listed in the manifest and start with the run's Output_Prefix (14.5). The response is `RunResultsView` (Data Models).

**`POST /runs/{runId}/cancel` (`run-cancel`).**

1. Pipeline with `run.cancel` (18.8, 18.9).
2. Terminal run → 200 with the run unchanged (6.5).
3. `UpdateItem SET cancelRequestedAt` (condition: Non_Terminal_Status).
4. Transition the current status to `CANCELLED`. A `REJECTED` outcome re-reads the item and retries with the new `from`, at most 3 times. If the run became terminal meanwhile, the response is 200 with that run.
5. `StopExecution(executionArn)`. The ARN is built from the state machine ARN and `runId` when `executionArn` is absent. Then `StopTask(cluster, ecsTaskArn, reason "simtj:cancel")` when `ecsTaskArn` is set (6.4). A failure in this step is logged and retried 3 times with jitter. It never changes the response. The Run_Reconciler and the task timeout are the backstops.
6. Respond 202 with the `CANCELLED` run.

The status write comes before the stop calls. A finalizer that is still running can then only lose its conditional write (6.7), and the late `ABORTED` event finds the run terminal.

### Lifecycle_Handlers

All three take the state input `{ runId, projectId, correlationId, runInputManifestKey, outputPrefix, maxRuntimeSeconds }` plus the step's result path. They are idempotent under retry (6.3): each step either is a conditional transition that classifies a repeat as `ALREADY_APPLIED`, or is a read, so a second invocation writes nothing new and creates no S3 object.

**`run-validator`** (Requirement 9):

1. `CREATED → VALIDATING` (9.1). `REJECTED` with a terminal stored status → return `{ validation: { status: <stored> } }`, so the `Choice` ends the execution.
2. `GET run-input.json`, `parseContract('RunInputManifest')`.
3. `GET interventions.json` → SHA-256 must equal the version's `interventionsChecksum` → `parseContract('PatchSet')` (9.2).
4. `checkVersionMatchesPatchSet(version, patchSet)`. Then `buildNetworkContext(index, roads)` from `network-id-index.json` and `roads.geojson`, and `validatePatchSet(patchSet, context)` (9.3). The validator reads the road and stop features through `RoadsFeatureCollectionSchema` from `@simtj/geospatial` and does not judge the `transitRoutes` member: a defect there is the runner's exit `3` with the entry index (3.24).
5. The first error in that order → `VALIDATING → FAILED` with `VALIDATION_FAILED` and the code (9.4). An issue code that is in `ERROR_CODES` is used as is (`UNKNOWN_REFERENCE`, `CONFLICTING_OPERATIONS`, `PATCH_SET_MISMATCH`, `NETWORK_REVISION_MISMATCH`). Any other editor issue code (for example `INVALID_OPERATION_TARGET`) becomes `VALIDATION_ERROR` with the issue code and the `opId` in the message. A checksum mismatch is `PATCH_SET_MISMATCH`.
6. Otherwise `VALIDATING → QUEUED` (9.5). Return `{ validation: { status: 'QUEUED' } }`.

**`run-finalizer`** (Requirement 5, 17):

```ts
export type TaskStop = { exitCode: number | null; startedAt: string | null; stoppedAt: string | null;
  stoppedReason: string | null; taskArn: string | null; cpu: number | null; memoryMiB: number | null };
export function readTaskStop(input: { task?: unknown; taskFailure?: { Error: string; Cause: string } }): TaskStop;  // pure
export function mapExitCode(code: number | null): { kind: 'OK' } | { kind: 'FAILED'; category: FailureCategory };      // pure
export interface ObjectReader { get(key: string): Promise<Uint8Array | null> }
export type VerifyResult = { ok: true; manifest: ResultManifest; fingerprint: Sha256Checksum }
  | { ok: false; check: VerifyCheck; detail: string };
export type VerifyCheck = 'MANIFEST_MISSING' | 'MANIFEST_CHECKSUM' | 'MANIFEST_CONTRACT' | 'ARTIFACT_MISSING'
  | 'ARTIFACT_CHECKSUM' | 'METRICS_CONTRACT' | 'TRAJECTORY_CONTRACT' | 'FINGERPRINT' | 'FIELD_MISMATCH' | 'FAKE_ENGINE';
export function verifyRunOutputs(i: { run: Run; input: RunInputManifest; expectedManifestChecksum: string | null;
  reader: ObjectReader; allowFakeEngine: boolean }): Promise<VerifyResult>;
```

1. `readTaskStop` takes `$.task` (normal stop) or parses `$.taskFailure.Cause` as the ECS task description (`States.TaskFailed`).
2. Current status `RUNNING` → `RUNNING → FINALIZING` (5.1). `QUEUED` or `PREPARING` (the task stopped before SUMO started) → straight to `FAILED`. Terminal → return; a retry or a cancel already decided.
3. `mapExitCode`: `0` → verify; `2` `INPUT_MISSING`; `3` `VALIDATION_FAILED`; `4` `SUMO_ERROR`; `5` `TIMEOUT`; `6` `INFRASTRUCTURE_ERROR`; any other integer `SUMO_ERROR` (5.2); `null` (no container exit, for example an image pull failure) `INFRASTRUCTURE_ERROR`. For a non-zero code the finalizer reads `runner-failure.json` when it exists, parses it, and uses its `code` and templated `message` only if the report's `exitCode` equals the container's. Otherwise it uses the category's default code and message.
4. Exit `0`: `verifyRunOutputs` runs the checks in this order and stops at the first failure (5.3 to 5.8, 16.4). The manifest bytes must hash to `resultManifestChecksum` (SL-9). The manifest must parse as a `ResultManifest`. Every `artifactChecksums` entry, which covers metrics, every chunk and every other output, must exist and hash to its value. `metrics.json` must parse as `RunMetrics`. Every chunk must gunzip and parse as `TrajectoryChunk` (chunks are verified with a concurrency of 8). `computeRunFingerprint` must reproduce the manifest's value from the Run_Input_Manifest fields, the manifest `sumoVersion` and the manifest `sumoConfigChecksum`. The manifest `runId`, `scenarioVersionId`, `networkRevisionId`, `demandRevisionId`, `seed`, `durationSeconds` and `correlationId` must equal the `Run` item's. `sumoVersion` must not end in `-fake` unless `allowFakeEngine`.
5. Pass → `FINALIZING → SUCCEEDED` with `resultManifestS3Key`, `runFingerprint` and `measurements` in one conditional write that requires `FINALIZING` (5.9). Fail → `FINALIZING → FAILED`, `MANIFEST_INVALID`, message `"Result check failed: <check>."`, and no `resultManifestS3Key` (5.8).
6. `measurements` (17.1, 17.2) come from `computeMeasurements(taskStop, run.createdAt, prices)`: `wallClockSeconds` = `stoppedAt − startedAt`, `queueSeconds` = `startedAt − createdAt`, `estimatedCostUsd` = vCPU × h × `fargateArm64VcpuHourUsd` + GB × h × `fargateArm64GbHourUsd`, rounded to 6 decimals, with `costIsEstimate: true`. Prices come from Limits_Parameters (SR-05). If they cannot be read, `measurements` keeps the two durations and omits the cost, and logs `PRICE_UNAVAILABLE`. A missing price never blocks a terminal status.
7. An EMF log line with namespace `SimTJ/Simulation`, dimension `environment`, values `wallClockSeconds` and `estimatedCostUsd`, and no user identifier (17.4).

The production handler constructs `allowFakeEngine: false` as a literal. Only `test/` harnesses pass `true` (16.4).

**`run-failure-handler`** receives `$.error { Error, Cause }`.

| `Error` | Action |
|---|---|
| `States.Timeout` (SUMO task step) | `StopTask(ecsTaskArn)` if set (SR-03), then non-terminal → `FAILED`, `TIMEOUT` (6.9) |
| `Lambda.*` after retries, `States.Runtime`, `States.TaskFailed` from a Lambda state, `ECS.*` | non-terminal → `FAILED`, `INFRASTRUCTURE_ERROR` |
| any, run already terminal | log `ALREADY_TERMINAL`, return |

It also records the available measurements. It can never write `SUCCEEDED`.

**`run-reconciler`** receives EventBridge `Step Functions Execution Status Change` events for `FAILED`, `TIMED_OUT` and `ABORTED` (IR-012). It takes `runId` from `detail.name`, which equals the execution name, and validates it with `ID_PATTERNS`. If the run is non-terminal, it writes `CANCELLED` when `cancelRequestedAt` is set, otherwise `FAILED` with `TIMEOUT` for `TIMED_OUT` and `INFRASTRUCTURE_ERROR` for `FAILED` and `ABORTED` (6.11). Terminal runs are left alone.

On `FAILED` or `CANCELLED`, nothing ever sets `resultManifestS3Key`. Objects under the Output_Prefix stay unreferenced (6.12). The finalizer's `SUCCEEDED` write is the only write that sets the pointer, and it requires `FINALIZING`.

### Error and log hygiene (`errors/safe-error.ts`, `log.ts`)

```ts
export function toSafeEnvelope(err: unknown, correlationId: string): ErrorEnvelope;   // pure
```

Known `SimulationError(code, messageKey, fieldErrors?)` values map to their code and a message from the fixed `MESSAGES` table. Any other thrown value maps to `INTERNAL_ERROR` with `"Internal error."`. `retryable` always comes from `ERROR_CODE_TABLE` (15.4). Field error messages come from the contract adapter, which builds them from schema metadata and not from input values. `err.message` and `err.stack` therefore never reach an envelope (15.6). The logger accepts only the closed field set of 15.5: `requestId`, `projectId`, `scenarioVersionId`, `runId`, `correlationId`, `status`, `fromStatus`, `toStatus`, `durationMs`, `count`, `failureCategory`, `outcome`, `routeKey`, `role`, `permission`, `httpStatus`, `step`. The Python logger has the same set.

### Sumo_Runner image (`containers/sumo-runner`)

```dockerfile
# syntax=docker/dockerfile:1
ARG PYTHON_IMAGE=python:3.12-slim-bookworm@sha256:<pinned at implementation>
FROM --platform=linux/arm64 ${PYTHON_IMAGE} AS build
ARG SUMO_VERSION                                    # Pinned_Sumo_Version, required
COPY --from=ghcr.io/astral-sh/uv:<pinned> /uv /usr/local/bin/uv
WORKDIR /src
COPY pyproject.toml uv.lock ./
COPY packages/contracts/python packages/contracts/python
COPY packages/geospatial/prep packages/geospatial/prep
COPY packages/demand packages/demand
COPY services/realtime/python services/realtime/python
COPY containers/sumo-runner containers/sumo-runner
RUN python containers/sumo-runner/scripts/check_sumo_pin.py --expected "${SUMO_VERSION}" uv.lock
RUN UV_PROJECT_ENVIRONMENT=/opt/simtj/venv uv sync --frozen --no-dev --no-editable --package simtj-sumo-runner

FROM --platform=linux/arm64 ${PYTHON_IMAGE}
ARG SUMO_VERSION
RUN apt-get update && apt-get install -y --no-install-recommends tini && rm -rf /var/lib/apt/lists/*
COPY --from=build /opt/simtj/venv /opt/simtj/venv
COPY fixtures/zona-rio /opt/simtj/fixtures/zona-rio            # prepare-network source (geo X-11)
COPY containers/sumo-runner/entrypoint.sh /usr/local/bin/simtj-entrypoint
ENV PATH=/opt/simtj/venv/bin:$PATH SIMTJ_PINNED_SUMO_VERSION=${SUMO_VERSION} PYTHONDONTWRITEBYTECODE=1
RUN SUMO_HOME="$(python -c 'import sumo; print(sumo.SUMO_HOME)')" && echo "SUMO_HOME=$SUMO_HOME" > /opt/simtj/sumo.env
RUN useradd --uid 10001 --no-create-home simtj
USER 10001
ENTRYPOINT ["/usr/bin/tini", "--", "/usr/local/bin/simtj-entrypoint"]
CMD ["run"]
```

- The build context is the repository root: `docker buildx build --platform linux/arm64 -f containers/sumo-runner/Dockerfile .`. `simtj-sumo-runner` depends on `simtj-contracts`, `simtj-geoprep`, `simtj-demand`, the realtime Python publisher distribution, `eclipse-sumo`, `sumolib`, `traci` (all three at the SUMO pin), `boto3` and `pyproj`. `uv sync --frozen` installs exactly the lock. Workspace members are installed as wheels, not editable, so no source tree remains in the final image.
- `check_sumo_pin.py` fails the build when `SUMO_VERSION` differs from the `eclipse-sumo` version in `uv.lock` (infra G-02, geo X-11, demand X-04). The same value is baked into `SIMTJ_PINNED_SUMO_VERSION`.
- `entrypoint.sh` sources `/opt/simtj/sumo.env` and dispatches: `run` → `exec python -m simtj_runner.task`, `prepare-network` → `exec python -m simtj_geoprep.task`, `build-demand` → `exec python -m simtj_demand.task`. Any other argument exits 64 with a usage line. `exec` keeps the Python process as tini's child, so `SIGTERM` reaches it.
- `scripts/test-image.sh <image>` is the container test (2.7). It runs `docker run --rm --platform linux/arm64 <image> sumo --version` and asserts that the version equals the build argument. It also checks that `netconvert`, `duarouter`, `python -c 'import simtj_runner, simtj_geoprep, simtj_demand'` and the three dispatch targets with `--help` work, and that an unknown command exits 64. CI runs it in the image build job (SR-09).
- Work files go to `SIMTJ_WORK_DIR` (default `/tmp/simtj`) on the task's ephemeral storage and are removed in a `finally`.

### Sumo_Runner pipeline (`pipeline.py`)

```python
@dataclass(frozen=True)
class RunContext:
    run_id: str; correlation_id: str; run_input_manifest_key: str; output_prefix: str
    max_runtime_seconds: int; started_monotonic: float; env_name: str; project_id: str

def execute_run(ctx: RunContext, ports: RunnerPorts) -> RunnerExit: ...
```

| Step | Action | Exit on failure |
|---|---|---|
| 0 | `sumo --version` parsed `X.Y.Z` must equal `SIMTJ_PINNED_SUMO_VERSION` (2.8). The `netconvert` and `duarouter` versions must match too. | `4` |
| 1 | `GET run-input.json`, `parse_contract("RunInputManifest")`, its `runId` and `outputPrefix` must equal the environment overrides. `GET` every artifact and compare its SHA-256 before anything else (2.3). | `2` (2.4) |
| 2 | `QUEUED → PREPARING`, `SET ecsTaskArn` from the ECS task metadata endpoint v4 (9.6). `REJECTED` (for example already `CANCELLED`) → stop. | `1` |
| 3 | `check_demand_files(vtypes, routes)`: no vType with vClass `bus`, every vType ID and every vehicle `type` in `VEHICLE_CLASSES` (3.18) | `3` |
| 4 | `parse_base_routes(roads.geojson)` (3.23, 3.24), then the Patch_Applier (below) → Candidate_Network, `tls.add.xml`, `transit.add.xml`, `transit.rou.xml`, `candidate-id-map.json` | `3` or `4` |
| 5 | Reroute and routability gate (below), `unroutable-trips.json`, `run.warning` (3.10 to 3.13, 3.19) | `3` |
| 6 | `build_sumocfg(...)`, `sumoConfigChecksum`, `runFingerprint` with the Python Fingerprint_Function (10.1 to 10.4) | — |
| 7 | `PREPARING → RUNNING` (9.6). Run SUMO under TraCI with progress, telemetry, deadline and SIGTERM handling. | `4`, `5`, `143` |
| 8 | Parse `tripinfo`, `summary`, `stats`; `compute_metrics`; no arrivals → fail (11.8). Stream `fcd` into chunks. | `4` |
| 9 | Ordered upload: everything else, then `manifest.json`, then `SET resultManifestChecksum` with condition `status = RUNNING` (5.11, SL-9) | `6` |
| 10 | exit `0` | — |

The wall-clock deadline is `started_monotonic + max_runtime_seconds`. It is checked at every step boundary and between TraCI batches. Reaching it stops SUMO and exits `5` (6.10). On a failure after step 1, the runner writes `runner-failure.json` (`If-None-Match: *`) before exiting, except on exit `6`, where the upload path is the thing that failed. `SIGTERM` sets a flag. The TraCI loop checks it after each batch, closes TraCI, kills the SUMO process group, and exits `143` without writing `manifest.json`. Batches are 10 simulated seconds; the expected wall time per batch is well under 1 second, so the runner exits within 30 seconds (6.8). Upload checks the flag before the manifest PUT.

### Patch_Applier (`patch/`)

```python
@dataclass(frozen=True)
class PatchResult:
    candidate_net: Path; tls_additional: Path | None; transit_additional: Path | None
    transit_routes: Path | None; id_map: CandidateIdMap; rebuilt: bool

def apply_patch_set(patch_set: PatchSet, base: BaseNetwork, roads: RoadsFeatureCollection,
                    base_routes: Sequence[BaseTransitRoute], workdir: Path, tools: NetconvertRunner) -> PatchResult: ...
```

Operations are applied by kind, so operation order never matters (RF-02 already allows at most one operation per target).

**Direction (`patch/direction.py`, 3.1).** If the patch set has at least one direction operation whose effect differs from the base:

1. `netconvert --sumo-net-file base.net.xml --plain-output-prefix plain/base --plain-output.lanes true --offset.disable-normalization true` writes `base.nod.xml`, `base.edg.xml`, `base.con.xml`, `base.tll.xml` and `base.typ.xml`.
2. `apply_direction_ops(plain, ops, twins) -> (PlainNetwork, list[IdChange])` is pure. Twins follow ED-1: canonical edge `E` (a→b) and twin `-E` (b→a) when both exist with swapped junctions.

| Base of canonical `E` | Operation | Plain-XML change | `candidate-id-map` entries |
|---|---|---|---|
| twin pair (`TWO_WAY`) | `SET_EDGE_DIRECTION ONE_WAY_FORWARD` | delete edge `-E` | `-E` `REMOVED` |
| twin pair | `SET_EDGE_DIRECTION ONE_WAY_REVERSE` | delete edge `E` | `E` `REMOVED` |
| twin pair | `SET_EDGE_DIRECTION TWO_WAY` | none | none |
| twin pair | `REVERSE_DIRECTION` | not applicable: `validatePatchSet` rejects it as `INVALID_OPERATION_TARGET`; the runner fails defensively | exit `3` |
| lone (`ONE_WAY_FORWARD`) | `SET_EDGE_DIRECTION ONE_WAY_FORWARD` | none | none |
| lone | `SET_EDGE_DIRECTION ONE_WAY_REVERSE` or `REVERSE_DIRECTION` | swap `from`/`to`, reverse `shape`, keep `id`, lanes, `speed`, `allow`/`disallow`, `width`, `type` | `E` `REVERSED` |
| lone | `SET_EDGE_DIRECTION TWO_WAY` | add edge `-E` (b→a) copied from `E` with reversed shape, `spreadType="right"` on both; fails if `-E` already exists | `-E` `ADDED` (generated) |
| non-canonical target `-E` | any | rejected (`INVALID_OPERATION_TARGET`) | exit `3` |

   For every edge whose topology changed, the function also deletes every `<connection>` and `<crossing>` at both end junctions. It deletes the `<tlLogic>` of a signalized end junction, together with the `tl`/`linkIndex` attributes of the remaining connections at that junction. The junction keeps `type="traffic_light"`, so netconvert regenerates its default program (SL-8). Each regenerated program becomes a `TLS_PROGRAM` `REGENERATED` entry naming the `opId`s that caused it.
3. `netconvert --node-files … --edge-files … --connection-files … --tllogic-files … --type-files … --offset.disable-normalization true --output.original-names true --geometry.remove false --ramps.guess false --junctions.join false --tls.guess false --tls.guess-signals false --tls.join false --output-file candidate.net.xml`. No heuristic runs twice. The exact list is pinned in `REBUILD_OPTIONS` and covered by a snapshot test.
4. Post-checks, each exit `4` on failure: the candidate `<location>` `netOffset` and `projParameter` equal the base (3.5). The candidate non-internal edge ID set equals base − `REMOVED` + `ADDED`, and the junction ID set equals the base (3.6, R-02). Each `REVERSED` edge runs from its old `to` to its old `from`.

Without such an operation, `candidate.net.xml` is a byte copy of the base. A zero-operation patch set therefore yields a checksum equal to the network revision's (3.7).

**Answer to 2d-editor G-11.** netconvert never interprets a direction operation. The runner edits the plain XML export, and netconvert only rebuilds from it with every heuristic off.

- **`SET_EDGE_DIRECTION` on a twin pair.** The canonical edge `E` has an ID without a leading `-`, and its twin `-E` runs between the same junctions in the opposite direction. `ONE_WAY_FORWARD` deletes the `<edge id="-E">` element from `base.edg.xml`. `ONE_WAY_REVERSE` deletes `<edge id="E">`, so the surviving edge keeps the ID `-E`. `TWO_WAY` changes nothing. The other edge's lanes, `speed`, `allow`/`disallow`, `width`, `type` and `shape` stay byte for byte. Its `spreadType` stays too, so its lanes keep their lateral position and the rebuild recentres no geometry. The removed ID is listed as `REMOVED` in `candidate-id-map.json`.
- **`TWO_WAY` on a lone edge.** The runner adds `<edge id="-E" from="<E.to>" to="<E.from>">` with `E`'s lane count, per-lane `allow`/`disallow`/`speed`/`width`, `type`, `priority` and `shape` reversed point by point. Both edges get `spreadType="right"`, so each keeps its lanes on its own side of the shared centreline. The generated ID `-E` is listed as `ADDED` with the `opId` as provenance.
- **Connections and signals for every topology change.** The `<connection>` and `<crossing>` elements at both end junctions are deleted, so netconvert computes default connections there. Connections at other junctions stay as listed. A signalized end junction loses its `<tlLogic>`, so netconvert regenerates its default program (SL-8).
- **Which cases are rejected.** Every `SET_EDGE_DIRECTION` value applies to both base shapes. Only three cases are rejected: `REVERSE_DIRECTION` on a twin pair, any operation on a non-canonical `-E` target, and a lone `TWO_WAY` whose `-E` ID already belongs to a non-twin edge. The runner rejects all three with exit `3` and `DIRECTION_TARGET_INVALID`. The first two are `validatePatchSet` `INVALID_OPERATION_TARGET` rules already. The third needs the same rule (X-14).
- **Evidence.** The three direction fixtures of the Testing Strategy check each case against `candidate.net.xml` with `sumolib`.

**Signals (`patch/signals.py`, 3.2).** `build_tls_program(base_tl: TlLogic, ops) -> TlLogic` is pure. It copies the base program of the `tlLogic` named by the junction's `tl` or its ID (SL-11), with `phaseId` `phase-<i>`, keeps that `tlLogic`'s own `id` (the TLS ID, SL-16), sets `programID="simtj"`, and replaces `duration` (and `minDur`/`maxDur` when present, set equal to the new duration) for each targeted `phaseId`. Every other phase keeps its `duration` and `state` byte for byte. All programs go into `tls.add.xml`, loaded as an additional file. The loaded program is the active one. A fixture test checks this with SUMO's `SaveTLSSwitchTimes` output. A `SET_SIGNAL_PHASE` on a junction whose program was regenerated by a direction operation exits `3` with `CONFLICTING_OPERATIONS` (SL-8). The `tlLogic` of an untouched junction is never rewritten.
**Signal topology (`patch/traffic_signals.py`, 3.1, 3.2; SL-12 to SL-15).** `apply_signal_topology_ops(plain, ops)` is pure: `ADD_TRAFFIC_SIGNAL` sets `type="traffic_light"` and leaves the program to netconvert; `REMOVE_TRAFFIC_SIGNAL` strips the signal attributes and the junction's `tlLogic` and `tl` connections; for a joined signal it also drops the shared program and the link indices of the remaining members so netconvert regenerates their program (SL-14). Either forces the rebuild of the direction path. `_check_candidate` compares the signalized junctions and `tlLogic` IDs of `candidate.net.xml` with the request (exit 4 `CANDIDATE_SIGNAL_MISMATCH`). Unknown operation types exit 3 `OPERATION_UNSUPPORTED` before any tool runs.

**Base transit routes (`patch/transit.py`, 3.21, 3.23, 3.24).** The shape is `BaseTransitRoute` from `simtj_geoprep.roads_model`, the Pydantic mirror of `BaseTransitRouteSchema` in `@simtj/geospatial` (geo GP-25, X-17). The runner imports it and declares no route type of its own.

```python
from simtj_geoprep.roads_model import BaseTransitRoute

def parse_base_routes(roads_json: Mapping[str, object]) -> list[BaseTransitRoute]: ...
    # pure; raises BaseRouteError(detail_code, route_id | None, entry_index | None)
```

`roads.geojson` is read only after its checksum matched the Run_Input_Manifest `roads` entry (step 1, 3.21). `parse_base_routes` reads the raw `transitRoutes` member:

1. Absent member → `[]` (3.23). `geospatial-persistence` declares the member required and possibly empty (geo 10.9), so this branch is defensive (A-15 confirmed).
2. A member that is not a list → `BASE_ROUTE_INVALID`, with no index.
3. Each entry is validated on its own with `BaseTransitRoute.model_validate`. The first failure → `BASE_ROUTE_INVALID` naming the entry's `routeId` when it is a string that matches `SumoId`, and always the zero-based entry index. This covers a missing `routeId`, `stopIds` or `headwayMinutes` (3.24) and every other bound of the geo schema.
4. Two entries with one `routeId` → `BASE_ROUTE_DUPLICATE` naming that `routeId` and the second entry's index (3.24).

Both errors exit `3` with `VALIDATION_FAILED` and `VALIDATION_ERROR`. The entries are validated one by one rather than by parsing the whole `RoadsFeatureCollection`. Otherwise an absent member would fail (it is required there), and the error would carry no entry index.

**Transit (`patch/transit.py`, 3.3, 3.4, 3.9, 3.17, 3.22, 3.25).**

```python
@dataclass(frozen=True)
class EffectiveRoute:
    route_id: str; stop_ids: tuple[str, ...]; headway_minutes: int; op_id: str | None   # None for an unchanged base route

def effective_routes(base: Sequence[BaseTransitRoute], ops: Sequence[Operation]) -> list[EffectiveRoute]: ...
    # Effective_Transit_Route_Set: base routes, then each UPSERT adds or replaces by routeId (op_id = its opId),
    # then each REMOVE deletes by routeId; sorted by routeId
def place_stops(stops: Mapping[str, StopFeature], net: CandidateNet, projection: SumoProjection) -> dict[str, BusStop]: ...  # SL-6
def shortest_bus_path(graph: BusGraph, from_edge: str, to_edge: str, from_pos: float, to_pos: float) -> tuple[str, ...] | None: ...
    # Dijkstra on edge length over connections that allow vClass bus; ties broken by edge ID, so the result is deterministic
def transit_files(routes: Sequence[EffectiveRoute], stops, graph, duration_seconds: int) -> TransitFiles: ...
```

`effective_routes` applies the three steps of the glossary in that order: base, then every `UPSERT_TRANSIT_ROUTE`, then every `REMOVE_TRANSIT_ROUTE` (3.22). RF-02 allows at most one operation per `routeId`, so the order of operations within a step does not change the result. A `REMOVE_TRANSIT_ROUTE` whose `routeId` is in neither the base nor an upsert removes nothing; `validatePatchSet` reports it before a run. The result holds at most one route per `routeId`, and no route that a removal names (3.25).

For each effective route, consecutive stop pairs are joined with `shortest_bus_path`. A pair with no path exits `3` with `VALIDATION_FAILED`, code `VALIDATION_ERROR`, and the `routeId` in the report and message (3.9). The `opId` is added only when `op_id` is set, that is when an operation set the route; an unchanged base route has none. A stop on a removed edge, or on an edge with no bus lane, exits `3` with `UNKNOWN_REFERENCE` naming the `stopId`. `transit.add.xml` holds the Transit_Bus_VType (`id="simtj_bus"`, `vClass="bus"`, `length` = `TRANSIT_BUS_LENGTH_METERS`) and the `busStop`s. `transit.rou.xml` holds, per route, `<route id="transit_<routeId>" edges="…">` with one `<stop busStop="…" duration="TRANSIT_DWELL_SECONDS"/>` per stop in `stopIds` order. It also holds `<flow id="transit_<routeId>" type="simtj_bus" route="transit_<routeId>" begin="0" end="<durationSeconds>" period="<headwayMinutes × 60>" departLane="best" departSpeed="max"/>` (3.3, 3.22). A removed route produces no route, flow or vehicle (3.4). `simtj_bus` is the only vType with vClass `bus`, and the transit flows of the Effective_Transit_Route_Set are its only users (3.17). `TRANSIT_DWELL_SECONDS` (20) and `TRANSIT_STOP_LENGTH_METERS` (15) are runner constants. Their values reach the fingerprint through the `.sumocfg` header (below).

**`candidate-id-map.json` (3.6).** One entry per changed or generated ID: `{ kind: EDGE | JUNCTION | TLS_PROGRAM | ROUTE | STOP, id, change: REMOVED | ADDED | REVERSED | REGENERATED | PROGRAM_ADDED | ROUTE_ADDED | ROUTE_REPLACED | ROUTE_REMOVED, opIds: string[] }`, sorted by (`kind`, `id`). It is written for every run, empty `changes` included.

### Rerouting and routability (`demand.py`)

```python
def routes_to_trips(routes_xml: bytes) -> bytes: ...        # pure, canonical XML; trip keeps id, type, depart,
                                                            # departLane, departSpeed; from/to = first/last route edge
def compose_routability(requested: RoutabilityReport, candidate: RoutabilityReport) -> RunRoutability: ...  # pure
def unroutable_gate(r: RunRoutability, max_fraction: str) -> GateResult: ...   # Fraction(unroutable, requested) > Fraction(max)
```

1. `requested` = `simtj_demand.routability.check_route_file(demand routes.rou.xml, base net)`. Its "requested" is every vehicle in the demand file, counted per Vehicle_Class.
2. `duarouter --net-file candidate.net.xml --route-files demand-trips.xml --additional-files demand-vtypes.add.xml --output-file candidate-routes.rou.xml --vtype-output discard-vtypes.xml --alternatives-output discard.alt.xml --seed <run seed> --ignore-errors true --routing-algorithm dijkstra --routing-threads 0 --weights.random-factor 1 --precision 2 --write-license false --write-metadata false --no-step-log true --xml-validation never --error-log duarouter.log` (3.10, 3.16). `duarouter` reads additional files before route files, so the demand vTypes are defined before any vehicle that uses them (synthetic-demand SD-12); the `.sumocfg` keeps the same order. These are the `synthetic-demand` options, with the run seed. The demand objects are only read (3.10).
3. `candidate` = `check_route_file(candidate-routes.rou.xml, candidate.net.xml)`.
4. `compose_routability`: per class, `requestedTrips` = requested.requested, `routedTrips` = candidate.routed, `unroutableTrips` = the difference. Unroutable IDs = requested IDs − routed IDs, sorted. Totals are sums over classes (3.11, 3.19, 3.20). Buses are never in either file.
5. `unroutable_gate`: fraction above `maxUnroutableFraction` (from the Run_Input_Manifest) → exit `3`, `DEMAND_UNROUTABLE_THRESHOLD`, with the three counts in the message (3.13). Above 0 and within → simulate the routed vehicles only, write `unroutable-trips.json`, and publish `run.warning` `UNROUTABLE_TRIPS` with the count (3.12). A vehicle that `check_route_file` flags inside the candidate file is removed before simulation.

The baseline goes through the same four steps (3.14).

### SUMO configuration (`sumocfg.py`, Requirement 10)

```python
def build_sumocfg(*, seed: int, duration_seconds: int, sample_seconds: int, files: GeneratedFiles,
                  runner_version: str) -> bytes: ...   # pure, canonical XML
```

The header comment is `simtj-sumo-runner <runner_version>`, followed by one line `<file> sha256:<hex>` per input file: `candidate.net.xml`, `demand-vtypes.add.xml`, `transit.add.xml`, `tls.add.xml`, `candidate-routes.rou.xml`, `transit.rou.xml`. SUMO ignores comments. The header makes `sumoConfigChecksum` cover the content of every simulated input and the runner's own constants (10.3). Options:

| Option | Value | Req |
|---|---|---|
| `net-file` | `candidate.net.xml` | 3 |
| `additional-files` | `demand-vtypes.add.xml,transit.add.xml,tls.add.xml` (vTypes first; absent files omitted) | 3.16 |
| `route-files` | `candidate-routes.rou.xml,transit.rou.xml` | 3.16 |
| `begin` / `end` / `step-length` | `0` / `durationSeconds` / `1` | 10.1 |
| `seed` | run `seed`; no `random` option | 10.1 |
| `threads` | `1` | 10.1 |
| `tripinfo-output`, `summary-output`, `statistic-output` | `tripinfo.xml`, `summary.xml`, `stats.xml` | 11.1, 10.5 |
| `fcd-output`, `device.fcd.period`, `fcd-output.attributes` | `fcd.xml`, `DEFAULT_TRAJECTORY_SAMPLE_SECONDS`, `x,y,angle,speed,type` | 12.1 |
| `tripinfo-output.write-unfinished` | `false` | 11.2 |
| `no-step-log`, `duration-log.statistics`, `log` | `true`, `false`, `sumo.log` | — |

`SumoEngine` starts `sumo -c run.sumocfg` through `traci.start` with a fixed port chosen by the OS. It steps in batches of 10 simulated seconds until `end`. Between batches it reads `traci.simulation.getTime()` and calls `ProgressThrottle.maybe_emit(sim_time, now)`. That emits `run.progress` with `progressPercent` = `floor(simTime / durationSeconds × 100)` at most once per 5 seconds of wall time, plus exactly one event at 100 after the last batch (4.2). WHERE telemetry is enabled, it hands vehicle positions (converted to WGS84, heading normalized) to the Telemetry_Coalescer at most once per 2 seconds of wall time, with at most `MAX_TELEMETRY_VEHICLES` vehicles (4.8). The `FakeEngine` implements the same `Engine` protocol, writes generated `tripinfo`, `summary`, `stats` and `fcd` files, and reports `sumoVersion` `<pin>-fake` (16.4).

### D-02 metrics (`metrics.py`, Requirement 11)

```python
def compute_metrics(tripinfos: Iterable[TripInfo], last_summary_step: SummaryStep, duration_seconds: int) -> RunMetricValues: ...
```

`TripInfo` values are parsed from the decimal strings in `tripinfo.xml` into `fractions.Fraction`. Sums and means are exact, and each value is converted to `float` once at the end. Equal outputs therefore always give byte-identical `metrics.json` (10.6).

| D-02 metric | SUMO source | Formula | Population (SL-7) |
|---|---|---|---|
| `meanTravelTimeSeconds` | `tripinfo/@duration` | Σ duration / n | n = `tripinfo` elements with `arrival` ≤ `durationSeconds` (every arrived vehicle, buses included) |
| `meanWaitingTimeSeconds` | `tripinfo/@waitingTime` | Σ waitingTime / n | same n |
| `totalDelaySeconds` | `tripinfo/@timeLoss` | Σ timeLoss | same set |
| `throughputVehicles` | `summary/step[last]/@arrived` | the value | cumulative arrivals at the last step |
| `meanStopCount` | `tripinfo/@waitingCount` | Σ waitingCount / n | same n |

- n = 0 → exit `4` with report code `NO_ARRIVALS` (11.8).
- `throughputVehicles` must equal n. A difference means the outputs are inconsistent, and exits `4` with `OUTPUT_INCONSISTENT`.
- Every value must be finite and in [0, `MAX_METRIC_VALUE`], or exit `4`.
- The manifest records `vehicleCounts` from the last `summary` step (`inserted`, `arrived`, `running`, `waiting`) plus `arrivedTransitBuses` (vType `simtj_bus`) (11.7). `teleportCount` comes from `stats.xml` `teleports/@total` (10.5).
- `metrics.json` is `canonical_json(RunMetrics) + "\n"` (JCS).

### Trajectories (`trajectories.py`, `projection.py`, Requirement 12)

```python
class SumoProjection:
    def __init__(self, projection: str, net_offset: tuple[float, float]) -> None: ...  # from manifest + candidate <location>
    def to_wgs84(self, x: float, y: float) -> tuple[float, float]: ...   # inverse proj of (x − offX, y − offY) → (lon, lat)
    def to_sumo(self, lon: float, lat: float) -> tuple[float, float]: ...
def normalize_heading(sumo_angle: float) -> float: ...          # rounded to 2 decimals, then mod 360, result in [0, 360)
def vehicle_type_for(vtype_id: str) -> str: ...                 # Vehicle_Class itself, "simtj_bus" → "bus", else ValueError
def chunk_frames(steps: Iterator[FcdStep], *, run_id: str, sample_seconds: int, duration_seconds: int,
                 max_frames: int, max_vehicles: int) -> Iterator[TrajectoryChunk]: ...
```

- `SumoProjection` wraps `simtj_geoprep.projection.Projection`. It takes the projection string from the network revision manifest and the offset from the candidate `<location>`, which step 4 of the Patch_Applier proved equal to the base (12.2).
- Frame values: `t` an integer second, lon and lat rounded to 7 decimals (about 1 cm), speed to 2 decimals, heading through `normalize_heading`. SUMO's `angle` is already a navigation bearing (0 = north, clockwise), so no axis conversion is needed; the normalization only folds 360 to 0 (geospatial.md).
- `chunk_frames` reads `fcd.xml` with `iterparse` and clears elements as it goes. It closes a chunk before a timestep that would push the chunk past `MAX_FRAMES_PER_TRAJECTORY_CHUNK` frames or `MAX_VEHICLES_PER_TRAJECTORY_CHUNK` vehicles. `startSimTimeSeconds` = the first timestep. `endSimTimeSeconds` = the next chunk's first timestep, or for the last chunk max(last timestep + sample, `durationSeconds`). That keeps `start < end` and every frame inside its window (RF-10). `chunkIndex` starts at 1 and is contiguous (12.3, 12.4).
- Each chunk is `gzip(canonical_json(chunk) + "\n", mtime=0, compresslevel=6)` with no file name in the header, so equal input gives equal bytes. The key is `runTrajectoryKey({ chunkIndex })`.
- `vehicleType` = `vehicle_type_for(fcd type)` (12.7). The demand check in step 3 already guarantees every demand vType is a Vehicle_Class.

### Result manifest and upload (`manifest.py`, `upload.py`, Requirement 13)

```python
def build_result_manifest(*, ctx: RunContext, inputs: RunInputManifest, sumo_version: str, sumocfg_checksum: str,
                          fingerprint: str, metrics_key: str, chunk_keys: Sequence[str],
                          checksums: Mapping[str, str], routability: RunRoutability, counts: VehicleCounts,
                          teleports: int, timings: StageTimings) -> ResultManifest: ...   # pure; parse_contract'd
class OrderedUploader:
    def put(self, name_or_key: str, body: bytes, content_type: str) -> str: ...     # returns sha256:…; refuses manifest.json
    def put_manifest(self, manifest: ResultManifest) -> str: ...                     # only after every put(); only once
```

- Every key is built with the Key_Builder (`runMetricsKey`, `runTrajectoryKey`, `runResultManifestKey`, and `runOutputKey({ name })` for the other files, SR-12) and checked to start with the Output_Prefix. Every PUT carries `If-None-Match: *` and metadata `correlation-id` (2.5, 13.5). A key this process already wrote is never sent again: the same SHA-256 returns without a PUT and another one exits `6`, both decided in memory because the `sumo-task` role has no `s3:GetObject` on `runOutputs`. A `412 Precondition Failed` for a key this process did not write is accepted only if a `GetObject` of the existing object returns the same SHA-256. On Fargate that read is denied, so such a `412` exits `6` there: an SDK retry whose first PUT landed but whose response was lost fails closed, in the overlap and in the fallback alike. The equal-checksum branch is reachable only where reads are allowed (Local_Runner_Mode). Any other failure exits `6`. `put` is thread-safe, and the check and the write are atomic per key: the first `put` of a key reserves it under the uploader lock, and a concurrent `put` of the same key never sends a second PUT (other bytes exit `6` at once; equal bytes wait for the first and return its checksum, or exit `6` when the first write failed). `put_manifest` sets a pending flag in the same critical section as its no-upload-in-flight check, `put` refuses once it is set, and a failed manifest write clears it.
- Upload order (requirement 5.11 is unchanged: every object before the manifest, the manifest last, then the pointer). With the overlap on (default), the trajectory chunks are uploaded **during `RUNNING`**, up to four concurrently, so **not in index order** and before `metrics.json`. After SUMO exits and the metrics are computed, the remaining objects go out on a bounded pool, in no fixed order: `metrics.json`, `edge-metrics.json`, `candidate-id-map.json`, `unroutable-trips.json` (when present), `run.sumocfg`, `candidate.net.xml.gz` (only when rebuilt), `tls.add.xml`, `transit.add.xml`, `transit.rou.xml`, `candidate-routes.rou.xml.gz`, `tripinfo.xml.gz`, `summary.xml.gz`, `stats.xml`. Then `manifest.json`, then the `resultManifestChecksum` update. With the overlap off, or after a fallback, the chunks are uploaded in index order after SUMO exits. Gzip files use the same deterministic settings as the chunks.
- Overlapped trajectory upload (`trajectory_worker.py`, `fcd_tail.py`, `trajectory_upload.py`). The runner starts a niced child process before SUMO. It tails `fcd.xml`, cuts it at complete `<timestep>` elements and runs the same `iter_fcd`/`chunk_frames`/`trajectory_object` code as the sequential path, so keys, gzip bytes, indices and windows are identical (Property 38). It streams framed chunks over a pipe, and four runner threads upload them. "SUMO is done" is signalled over the worker's stdin by the line `done`, never through a file. End of file, or any other line, without `done` first makes the worker abort (exit `3`, no end frame), so a closed pipe can never be read as a finished stream. `fcd.xml` and any old `fcd.complete` are removed before the worker starts, so a reused work directory cannot supply this run's trajectories. The overlap never decides success. `finish` returns the windows only when the end frame arrived, its chunk count equals the uploaded count, the indices are `1..n`, every PUT succeeded and the worker exited `0`. Otherwise it kills the worker, calls `control.check()` (SIGTERM raises `RunTerminated` and is not a fallback) and returns `None`, and the runner runs the sequential path over the finished file. Chunks that were already put are skipped in memory when equal and exit `6` when they differ. The fallback therefore needs no S3 read. A worker start that fails (`OSError` from the unlink or `Popen`, or a `RuntimeError` when the reader, stderr or PUT threads cannot start), a failed done signal, a stalled worker, and a worker that outlives its end frame by 5 s all fall back. The stall deadline, `NO_PROGRESS_SECONDS` (60, a hypothesis, not measured), runs only after SUMO exited and measures the worker alone: a frame read and a completed PUT are progress, and the time the reader holds a frame while it waits for a free PUT slot (S3 backpressure) is not counted. The runner logs `traj_fallback` with `outcome` = the first cause, one of `WORKER_EXIT` (the worker exited non-zero on its own, including before it read its config), `TAIL_INCOMPLETE` (no end frame and no other cause), `PUT_FAILED` (a chunk PUT raised, also when that happened during the simulation), `INDEX_MISMATCH`, `NO_PROGRESS` (the stall deadline fired), `WORKER_LINGER` (the worker outlived its end frame), `START_FAILED`, `DONE_SIGNAL_FAILED`, and `count` = the worker's exit code when it is not negative. A worker the runner killed itself (after a failed PUT, a stall or a linger) is never reported as `WORKER_EXIT`. An accepted result carries no reason. The log field set is closed (15.5), so the worker's stderr is kept as a bounded, sanitized tail on the object for tests and debugging and is not logged.
- Switch: `SIMTJ_OVERLAP_UPLOAD` is read by `context_from_env` (`task.py`) and `run_local` into `RunContext.overlap_upload`. Accepted values are `1`/`true` (default when unset) and `0`/`false`, case-insensitive. Any other value is a configuration error: exit `INPUT_MISSING` before any work.
- Stranded chunks (accepted for now). Chunks are written while the run is `RUNNING`, so a cancel, a SUMO failure or a wall-clock timeout during the simulation leaves chunk objects under `outputs/` with no manifest. The `orphan-sweeper` does not delete `runOutputs`. This is accepted for the MVP: the objects are small, private to the project, and deterministic under the same `runId`, so a retried upload of the same run reproduces equal bytes, which the in-memory rule accepts. **Open item (follow-up, not implemented here):** a cleanup mechanism for `runOutputs` of runs that ended without a result manifest. It needs an `infra-agent` request (extend the `orphan-sweeper` or add a lifecycle rule) and is not part of this change.
- `artifactChecksums` lists every uploaded object except the manifest (13.3). `labels` is `[SIMULATED, SYNTHETIC_DEMAND]` (13.2). The manifest also carries the fields of 13.4 and the A-03 additions in Data Models. It is written as `canonical_json + "\n"`, and `parse_contract` runs on it before upload (13.1).

### Local_Runner_Mode (`cli.py`, `adapters/local.py`, Requirement 16)

```
uv run python -m simtj_runner.cli build-inputs --fixture fixtures/zona-rio --patch-set <file|EMPTY> \
    --seed 42 --duration 3600 [--telemetry] --out <dir>/inputs
uv run python -m simtj_runner.cli local --inputs <dir>/inputs --out <dir>/outputs [--engine sumo|fake]
```

- `build-inputs` writes the fixture artifacts (decompressing `network.net.xml.gz`, since checksums cover the uncompressed bytes), the patch set and `run-input.json` under fixed fixture IDs (`prj-fixture-zona-rio`, `run-local-<seed>-<patch checksum prefix>`). Each key maps to a relative path.
- `local` builds `RunnerPorts` from `FsBlobStore(root)` (keys → paths, `put_new` fails if the file exists), `FileRunStatusStore` (a JSON file holding the run item, with the same conditional semantics as DynamoDB) and `JsonlEventSink` (events validated and appended to `events.jsonl`). It then calls the same `execute_run` as `task.py` (16.1). `--engine fake` is accepted only when the environment variable `SIMTJ_ALLOW_FAKE_ENGINE=1` is set. Only the unit-test harness sets it.
- The process exit code is the Runner_Exit_Code.
- Tests that need a SUMO binary carry `@pytest.mark.sumo`. A session fixture runs `shutil.which` for `sumo`, `netconvert` and `duarouter` and calls `pytest.fail("SUMO binary missing: <name>")` when one is absent, so a missing binary fails the test instead of skipping it (16.5).

### Request_Register rows (filed in this spec's first PR, merged by `infra-agent`)

| Row | Request | Req |
|---|---|---|
| SR-01 | Run state machine amendments: `Choice` after `RunValidator` (SL-4), task `ResultSelector`, `States.TaskFailed` catch to `RunFinalizer` with `ResultPath $.taskFailure`, the retry policy of 6.1 and 6.2, the `Comment` tags | 2.1, 6.1, 6.2 |
| SR-02 | `run-create`: `s3:DeleteObject` on `runInputs`; `iot:Publish` on the run topic pattern | 1.11, 4.1 |
| SR-03 | `run-failure-handler`: `ecs:StopTask` on tasks in the sim cluster | 6.9 |
| SR-04 | `run-cancel`: `iot:Publish` on the run topic pattern (it writes `CANCELLED`) | 4.1, 4.3 |
| SR-05 | Limits_Parameters `fargateArm64VcpuHourUsd` and `fargateArm64GbHourUsd` (strings, `us-west-2` list prices recorded with their date), readable by `run-finalizer` and `run-failure-handler` | 17.2 |
| SR-06 | Confirm the G-14 mirror `/simtj/<env>/limits/runTaskTimeoutSeconds`, readable by `run-create` | 2.6 |
| SR-07 | Sumo task definition: container `stopTimeout` 30 s; environment `ARTIFACT_BUCKET`, `SIMULATIONS_TABLE`, `SIMTJ_ENV`; command `run` (default), `prepare-network`, `build-demand` for the job tasks; ephemeral storage size from the Zona Río measurement | 2.2, 6.8 |
| SR-08 | Lambda environment: table and bucket names, run state machine ARN, cluster ARN, `SIMTJ_ENV`, limits prefix, Fallback_Flag name | 1, 6, 7 |
| SR-09 | CI: `linux/arm64` image build with `SUMO_VERSION` from `uv.lock` and `scripts/test-image.sh`; an `amazon/dynamodb-local` service container (version pinned) with `DYNAMODB_LOCAL_ENDPOINT` for the `services/simulation` and runner suites; the `sumo` marker job | 2.7, 1.8, 6.7, 7.8, 18.15 |
| SR-10 | The JWT authorizer passes `sub` and `cognito:groups` to the run routes. HTTP API JWT authorizers already expose all claims, so this row only confirms the setting. | 18.16 |
| SR-11 | Root manifests: `containers/sumo-runner` as a uv workspace member, its `testpaths` entry, and `deadline=None` in both Hypothesis profiles (synthetic-demand X-07) | 16 |
| SR-12 | (to `contracts-agent`) the contract additions listed in Data Models | A-03, A-13 |
| SR-13 | `run-create`: `dynamodb:ConditionCheckItem` on the Projects_Table (the project-not-deleting check of `POST /runs` step 8). `PROJECT_ITEMS_INDEX_NAME` is not needed by this spec's functions: they write `ProjectItemsPK` and never query the index. | 1.5, geo X-18 |
| SR-14 | Confirm the cross-spec ruling (geo X-18): the Simulations_Table `ProjectItemsIndex` projects `status` (`INCLUDE`). The infra table list still shows `KEYS_ONLY` (X-13). | geo 29.4 |

The permissions that the infra permission table already lists (`run-create` reads and transaction, `run-validator` S3 reads, `run-finalizer` output reads, `run-reconciler` `states:DescribeExecution`, sumo task S3, DynamoDB and IoT) are used as they are.

## Data Models

Shared shapes come from `@simtj/contracts` and `simtj_contracts`. This section declares none of them again. It lists the items and objects this spec writes, and the contract additions it needs (marked **(C)**, requested through `contracts-agent` under SR-12).

### Simulations_Table items

| Entity | PK | SK | Index / TTL | Content | Writers |
|---|---|---|---|---|---|
| Run | `RUN#<runId>` | `META` | `GSI1PK=SCENARIO#<scenarioId>`, `GSI1SK=STARTED#<createdAt>#<runId>`; `ProjectItemsPK` | `Run` contract fields (including `status`), plus `cancelRequestedAt?` and `resultManifestChecksum?` **(C)** | Transition writers |
| Idempotency_Record | `IDEMP#<sub>` | `RUNKEY#<idempotencyKey>` | TTL `expiresAt` = created + 24 h; `ProjectItemsPK` | `bodyHash`, `runId`, `createdAt` | `run-create` |
| Active run counter | `LIMITS` | `ACTIVE_RUNS` | — | `activeRuns` (number) | `run-create` (+1), every terminal transition (−1) |
| Daily counter | `USER#<sub>` | `RUNDAY#<YYYY-MM-DD UTC>` | TTL `expiresAt` = day end + 48 h | `runCount` | `run-create` |
| Project (checked, not written) | `PROJECT#<projectId>` (Projects_Table) | `META` | — | `Project` | `ConditionCheck` in the `POST /runs` transaction: exists and `deleting` absent or not `true` |

**`ProjectItemsPK` (infra IS-12, geo X-16, X-18).** The `Run` and Idempotency_Record items carry `ProjectItemsPK = projectItemsPartitionValue(projectId)` from `@simtj/contracts`, so the Project_Deletion_Worker finds and deletes them through `ProjectItemsIndex`. One item builder per entity in `services/simulation/src/store/items.ts` sets it, and no other code puts these items. Transitions use `UpdateItem` and never remove it. The `Run` item keeps `status` as a top-level attribute, because the Simulations_Table `ProjectItemsIndex` projects `status` and geo's active-run check reads it from the index without a `GetItem`. The two counters carry no `ProjectItemsPK`. They count across projects (environment-wide and per caller), so deleting them with one project would corrupt the limits of every other project. A run that ends after its project was deleted cannot happen: deletion refuses while a run is non-terminal (geo 29.4).

Every item is metadata. The `Run` item is bounded by the contract (`MAX_MESSAGE_LENGTH` failure message, ARNs ≤ `MAX_ARN_LENGTH`), so it stays far below 400 KB (8.8). Input, output and unroutable trip lists live only in S3.

### Contract additions requested (A-03, A-11, A-13)

| Contract | Addition |
|---|---|
| `CreateRunRequest` | `telemetry?: boolean` |
| `Run` | `measurements? { wallClockSeconds, queueSeconds, estimatedCostUsd?, costIsEstimate: true }`; `resultManifestChecksum?` (Sha256); `cancelRequestedAt?` (UtcTimestamp) |
| `ResultManifest` | `sumoConfigChecksum`; `routability { requestedTrips, routedTrips, unroutableTrips, byVehicleClass: PerClassCounts<{requestedTrips, routedTrips, unroutableTrips}> }` with the RF-25 sum rules; `teleportCount`; `vehicleCounts { inserted, arrived, running, waiting, arrivedTransitBuses }`; `stageTimings { patchApplySeconds, rerouteSeconds, simulationSeconds, uploadSeconds }`; `candidateIdMapKey`; `unroutableTripsKey?` |
| `RunInputManifest` (doc, new) | `schemaVersion`, `runId`, `projectId`, `scenarioId`, `scenarioVersionId`, `networkRevisionId`, `demandRevisionId`, `interventionsChecksum`, `seed`, `durationSeconds`, `maxRuntimeSeconds`, `maxUnroutableFraction` (decimal string), `telemetry`, `outputPrefix`, `correlationId`, `createdAt`, `artifacts: ArtifactEntry[]` with roles `network`, `networkManifest`, `roads`, `patchSet`, `demandManifest`, `vtypes`, `routes` (exactly one each, RF-28) |
| `CandidateIdMap` (doc, new) | `schemaVersion`, `runId`, `networkRevisionId`, `scenarioVersionId`, `changes[]` as in Patch_Applier, bounded by `MAX_INDEX_EDGES` |
| `UnroutableTrips` (doc, new) | `schemaVersion`, `runId`, `unroutableTripIds: SumoId[]` (sorted, bounded by `MAX_TRIP_COUNT`) |
| `RunnerFailureReport` (doc, new) | `schemaVersion`, `runId`, `exitCode` (2..6), `category` (FailureCategory), `code` (ErrorCode), `detailCode` (`^[A-Z][A-Z0-9_]*$` ≤ `MAX_CODE_LENGTH`), `message` ≤ `MAX_MESSAGE_LENGTH`, `opId?`, `routeId?`, `ids?: SumoId[] ≤ MAX_REASON_IDS`, `counts? { requestedTrips, routedTrips, unroutableTrips }` |
| `RunResultsView` (view, new) | `run: Run`, `manifest: ResultManifest`, `urls: [{ s3Key, url ≤ 4,096, expiresAt }]` |
| Key_Builder | `runOutputKey({ projectId, runId, name })` → `projects/{projectId}/runs/{runId}/outputs/{name}`, `name` as for `runInputKey`, rejecting `manifest.json`, `metrics.json` and `trajectories-*` |
| Constants | `DEFAULT_RUN_SEED` 42, `DEFAULT_RUN_DURATION_SECONDS` 3,600, `DEFAULT_TRAJECTORY_SAMPLE_SECONDS` 1 (A-04, hypotheses until measured); `TRANSIT_BUS_LENGTH_METERS` 12.0; `RUN_STATUS_RANK` (shared with realtime-mqtt) |

### Run_Input_Manifest flow

`run-create` writes it. `run-validator` and the sumo task read it. Each artifact checksum is copied from the producer's record: the network manifest `artifacts[]` for `network` and `roads`, the version's `interventionsChecksum` for `patchSet`, and the demand manifest `artifacts[]` for `vtypes` and `routes`. The two manifests themselves are listed with the SHA-256 of the bytes `run-create` read, and the demand manifest's is checked against `DemandPointer.manifestChecksum`. The runner recomputes every checksum before use (2.3, 3.15).

### Output objects under the Output_Prefix

| Name | Writer | Content | In `artifactChecksums` |
|---|---|---|---|
| `metrics.json` | runner | `RunMetrics` | yes |
| `trajectories-NNNN.json.gz` | runner | `TrajectoryChunk`, gzip | yes |
| `candidate-id-map.json` | runner | `CandidateIdMap` | yes |
| `unroutable-trips.json` | runner, when unroutable > 0 | `UnroutableTrips` | yes |
| `run.sumocfg`, `tls.add.xml`, `transit.add.xml`, `transit.rou.xml`, `stats.xml` | runner | SUMO inputs and statistics | yes |
| `candidate.net.xml.gz`, `candidate-routes.rou.xml.gz`, `tripinfo.xml.gz`, `summary.xml.gz` | runner | deterministic gzip | yes |
| `runner-failure.json` | runner, on exit 2 to 5 | `RunnerFailureReport` | no (failure only) |
| `manifest.json` | runner, last | `ResultManifest` | itself checked through `resultManifestChecksum` |

`fcd.xml` is never uploaded. The trajectory chunks replace it.

### Runner_Exit_Code and failure mapping

`Run.failure.code` must be an `ErrorCode` from the data-contracts `ERROR_CODE_TABLE`. The table fixes the code for each category, so no new code is needed.

| Exit | Category (5.2) | Default `code` | Runner `detailCode` examples |
|---|---|---|---|
| `0` | — (verify) | — | — |
| `2` | `INPUT_MISSING` | `INTERNAL_ERROR` | `INPUT_ARTIFACT_MISSING`, `INPUT_CHECKSUM_MISMATCH`, `RUN_INPUT_INVALID` |
| `3` | `VALIDATION_FAILED` | `VALIDATION_ERROR` | `TRANSIT_UNROUTABLE`, `BASE_ROUTE_INVALID`, `BASE_ROUTE_DUPLICATE`, `STOP_UNPLACEABLE` (`UNKNOWN_REFERENCE`), `DIRECTION_TARGET_INVALID`, `SIGNAL_PROGRAM_REJECTED`, `SIGNAL_CONFLICT` (`CONFLICTING_OPERATIONS`), `UNROUTABLE_OVER_LIMIT` (`DEMAND_UNROUTABLE_THRESHOLD`), `DEMAND_BUS_VTYPE` (`OD_BUS_NOT_ALLOWED`), `DEMAND_UNKNOWN_VTYPE` |
| `4` | `SUMO_ERROR` | `INTERNAL_ERROR` | `SUMO_VERSION_MISMATCH`, `NETCONVERT_FAILED`, `CANDIDATE_LOCATION_CHANGED`, `CANDIDATE_ID_DRIFT`, `SUMO_FAILED`, `NO_ARRIVALS`, `OUTPUT_INCONSISTENT` |
| `5` | `TIMEOUT` | `SERVICE_UNAVAILABLE` | `WALL_CLOCK_LIMIT` |
| `6` | `INFRASTRUCTURE_ERROR` | `SERVICE_UNAVAILABLE` | (no report, upload failed) |
| other (incl. `1`, `143`) | `SUMO_ERROR` | `INTERNAL_ERROR` | — |
| none (task never ran) | `INFRASTRUCTURE_ERROR` | `SERVICE_UNAVAILABLE` | — |
| finalizer check failure | `MANIFEST_INVALID` | `INTERNAL_ERROR` | `VerifyCheck` value in the message |

The `CANCELLED` failure category is never written, because a cancelled run has status `CANCELLED` and no `failure` object (RF-07).


## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system-essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

Properties 1 to 14 cover the 13 `FOR ALL` criteria of the requirements (1.8, 3.8, 3.20, 5.10, 6.7, 7.8, 8.5, 11.9, 12.5, 12.8, 13.6, 15.6, 18.15). Criterion 8.5 has two properties because the Transition_Function exists in two languages. Properties 15 to 34 cover pure logic that example tests would cover poorly. Properties 35 and 36 were added by the post-design amendment: 35 covers the new `FOR ALL` criterion 3.25, and 36 covers base route parsing (3.23, 3.24). Each property names the function it targets. Properties marked **(DDB)** run against DynamoDB Local with a Step Functions stub. Properties marked **(SUMO)** run real SUMO tools from the pinned `eclipse-sumo` wheel. All others are pure or use in-memory adapters.

### Property 1: Concurrent identical run requests create exactly one run (DDB)

*For any* valid `CreateRunRequest`, Caller_Subject and `Idempotency-Key`, and *for any* batch of 1 to 20 concurrent `POST /runs` calls that share them, the `run-create` handler creates exactly one `Run` item, one Idempotency_Record and one Step Functions execution. Every response carries the same `runId`. The call log shows the `run-input.json` PUT before the transaction, and no `inputs/run-input.json` object remains without a `Run` item. *For any* batch that mixes two different bodies under one key, every response is either that `runId` or 409 `IDEMPOTENCY_CONFLICT`.

**Validates: Requirements 1.4, 1.5, 1.6, 1.7, 1.8, 1.11**

### Property 2: Applying a patch set twice gives identical files (SUMO)

*For any* valid patch set over the Zona Río fixture (generated from canonical edges, signalized junctions, stops and base routes of the reference network), running `apply_patch_set` twice in Local_Runner_Mode with the same Pinned_Sumo_Version gives a Candidate_Network, `tls.add.xml`, `transit.add.xml`, `transit.rou.xml` and `candidate-id-map.json` with identical SHA-256 checksums. When the patch set has no topology-changing direction operation, the Candidate_Network checksum equals the network revision's.

**Validates: Requirements 3.7, 3.8**

### Property 3: Run routability never loses a trip

*For any* generated requested and candidate `RoutabilityReport` pair, `compose_routability` returns per-Vehicle_Class counts with `requestedTrips` = `routedTrips` + `unroutableTrips`, top-level counts equal to the per-class sums, no `bus` key, and unroutable IDs equal to the requested IDs minus the routed IDs. *For any* `maxUnroutableFraction` string, `unroutable_gate` fails exactly when `Fraction(unroutable, requested)` exceeds `Fraction(limit)`, and passes with a warning when the fraction is above zero and within the limit.

**Validates: Requirements 3.11, 3.12, 3.13, 3.19, 3.20**

### Property 4: A corrupted output set is never accepted

*For any* valid output set written by the Fake_Engine path (labelled fake, with `allowFakeEngine` true) and *for any* single-byte change, deletion or rename of one object in it (`manifest.json` included), `verifyRunOutputs` returns `ok: false`. The finalizer then writes `FAILED` with category `MANIFEST_INVALID`, a message naming the first failed check, and no `resultManifestS3Key`. It never writes `SUCCEEDED`. The unmodified set returns `ok: true`.

**Validates: Requirements 5.4, 5.5, 5.6, 5.7, 5.8, 5.10, 6.12**

### Property 5: Concurrent terminal writers leave exactly one terminal status (DDB)

*For any* non-terminal starting status and *for any* interleaving of a cancel request, a finalizer `SUCCEEDED` write and a failure handler `FAILED` write for one run, `transition` leaves exactly one terminal status. That status belongs to the first conditional write that succeeded, the `ACTIVE_RUNS` counter drops by exactly one, and the losers return `REJECTED` or `ALREADY_APPLIED` with no further change.

**Validates: Requirements 6.6, 6.7**

### Property 6: Concurrent admissions never exceed the limits (DDB)

*For any* `maxConcurrentRuns` in 1..5, `maxRunsPerUserPerDay` in 1..5, set of 1 to 20 concurrent admissions from 1 to 4 callers, and interleaved terminal transitions of existing runs, the number of runs in a Non_Terminal_Status never exceeds `maxConcurrentRuns`. No caller creates more than `maxRunsPerUserPerDay` runs in one UTC day. Every rejected admission returns 429 `RATE_LIMITED` and leaves no run, record or input object.

**Validates: Requirements 7.5, 7.6, 7.8**

### Property 7: Transition sequences stay on the contract table (TypeScript, DDB)

*For any* generated sequence of `TransitionRequest`s for one run, the TypeScript `transition` leaves a status history that is a path in `RUN_TRANSITIONS` from `CREATED`, with at most one terminal status and `updatedAt` set by every applied write. A request whose `to` equals the stored status returns `ALREADY_APPLIED` with no write and no event. A request whose `from` differs from the stored status, or whose pair is not in the table, leaves the item unchanged. Every `APPLIED` outcome publishes exactly one `run.stage` event, plus one `run.completed` event when the status is terminal.

**Validates: Requirements 4.1, 4.3, 8.1, 8.2, 8.3, 8.4, 8.5**

### Property 8: Transition sequences stay on the contract table (Python, DDB)

*For any* generated sequence of transition requests, the Python `transition` in `simtj_runner.transition` satisfies the same statement as Property 7. For every case in `fixtures/transition-cases.json`, `plan_transition` and `classify_condition_failure` return the same results as the TypeScript functions.

**Validates: Requirements 8.1, 8.2, 8.3, 8.4, 8.5**

### Property 9: D-02 metrics equal the reference computation

*For any* generated `tripinfo` document (0 to 500 vehicles, decimal attribute strings with up to 2 decimals, arrivals at or before `durationSeconds`) and matching `summary` last step, `compute_metrics` returns the five D-02 values equal to a reference computation that uses `decimal.Decimal` at 50 digits, each finite and non-negative, and `metrics.json` parses as `RunMetrics`. An empty `tripinfo` returns the `NO_ARRIVALS` failure. A `summary` `arrived` count different from the number of `tripinfo` elements returns `OUTPUT_INCONSISTENT`.

**Validates: Requirements 11.2, 11.3, 11.4, 11.5, 11.6, 11.7, 11.8, 11.9**

### Property 10: SUMO x/y → WGS84 → SUMO x/y round trip within 0.05 m

*For any* point inside the Zona Río Candidate_Network boundary and the recorded projection and `netOffset`, `SumoProjection.to_wgs84` followed by the 7-decimal frame rounding and `SumoProjection.to_sumo` returns a point within 0.05 m of the original. Each output is `[longitude, latitude]` inside `SERVICE_REGION_BBOX_WGS84`.

**Validates: Requirements 12.2, 12.5**

### Property 11: Trajectory vehicle types come from the vehicle's source

*For any* generated set of demand vehicles (vType IDs drawn from `VEHICLE_CLASSES`) and transit vehicles (vType `simtj_bus`) in an FCD stream, every `vehicleType` in the chunks from `chunk_frames` is in `RENDERED_VEHICLE_TYPES` and equals `vehicle_type_for` of that vehicle's vType: the Vehicle_Class itself for demand vehicles and `bus` for transit vehicles. Any other vType ID raises.

**Validates: Requirements 3.17, 12.7, 12.8**

### Property 12: Result manifests round-trip through Pydantic

*For any* valid generated inputs to `build_result_manifest`, the returned manifest parses as `ResultManifest`, has `status` `SUCCEEDED` and `labels` ⊇ {`SIMULATED`, `SYNTHETIC_DEMAND`}, carries every field of 13.4, and serializing then parsing it with the Pydantic `ResultManifest` model gives an equal value.

**Validates: Requirements 13.1, 13.2, 13.4, 13.6**

### Property 13: Error envelopes never leak internals

*For any* generated thrown value (`SimulationError`s, `Error`s whose `message` and `stack` hold stack frames, absolute file paths, 12-digit account IDs, ARNs, bucket names like `simtj-dev-artifacts-123456789012` or presigned URLs, and non-`Error` values), `toSafeEnvelope` returns a valid `ErrorEnvelope` whose `retryable` equals `ERROR_CODE_TABLE[code].retryable`, and whose `message` and `fieldErrors` contain none of those strings. *For any* such string passed to `sanitizeFailureMessage`, the result has at most `MAX_MESSAGE_LENGTH` characters and none of them.

**Validates: Requirements 8.7, 15.4, 15.6**

### Property 14: Run_Api access follows the Permission_Matrix model (DDB)

*For any* Caller_Role (the four roles, none, two values, or an unknown value), Project_Membership (member or not), project state (absent, present, or present with `deleting = true`), Run_Creator_Flag, endpoint (the five Run_Api endpoints), run status, and spoofed `role`, `groups`, `permission` or `createdBy` values in headers, path, query or body, the handler's HTTP status equals the reference model built from `PERMISSION_MATRIX`. The model gives 403 for a missing or invalid role, then 404 for a non-visible, missing or deleting project or a missing run (one message), then 403 for a denied permission, then the endpoint's own outcome (409 for results of a run that is not `SUCCEEDED`). Every 403 and 404 leaves the write log empty: no item, record, S3 object, execution, stop request or status change. The test runs at least 100 generated cases.

**Validates: Requirements 7.1, 14.1, 14.2, 14.4, 18.1, 18.2, 18.3, 18.4, 18.5, 18.6, 18.7, 18.8, 18.9, 18.10, 18.11, 18.12, 18.13, 18.15**

### Property 15: Event sequences increase across both publishers

*For any* generated run lifecycle (a path in `RUN_TRANSITIONS`, with 0 to 50 warnings, progress and telemetry events in `PREPARING` and `RUNNING`, a terminal event, and publish retries), the `sequence` values from `eventSequence` and `event_sequence`, in emission order, strictly increase for that `runId`. The terminal events have the two highest values, and a retried publish carries the same `sequence` and `eventId` as its first attempt.

**Validates: Requirements 4.4**

### Property 16: Published events are valid, bounded and clean

*For any* generated event inputs at their Contract_Constants maxima, every event the TS and Python builders produce parses as `RunEvent`, serializes to at most `MAX_MQTT_PAYLOAD_BYTES` bytes, carries `resultManifestS3Key` only for `SUCCEEDED` and `failureCategory` only for `FAILED`, and contains no `https://` URL, `X-Amz-` parameter, JWT-shaped string, bucket name or trajectory frame array.

**Validates: Requirements 4.3, 4.5, 4.6**

### Property 17: Progress and telemetry are throttled

*For any* generated sequence of (simulated time, wall time) observations, `ProgressThrottle` emits `progressPercent` = `floor(simTime / durationSeconds × 100)`, never two `run.progress` events less than 5 wall seconds apart, and exactly one event with 100 at the end. The telemetry feed emits at most one sample per 2 wall seconds, with at most `MAX_TELEMETRY_VEHICLES` vehicles.

**Validates: Requirements 4.2, 4.8**

### Property 18: Exit codes map to exactly one failure category

*For any* integer exit code, or `null`, `mapExitCode` returns `OK` only for `0`, `INPUT_MISSING` for `2`, `VALIDATION_FAILED` for `3`, `SUMO_ERROR` for `4`, `TIMEOUT` for `5`, `INFRASTRUCTURE_ERROR` for `6` and `null`, and `SUMO_ERROR` for every other integer.

**Validates: Requirements 5.2, 2.4**

### Property 19: Direction operations change only their targets

*For any* generated plain network with twin pairs and lone edges, and *for any* set of direction operations on distinct canonical edges, `apply_direction_ops` gives each target the direction of ED-1. Its edge ID set equals the input set minus the `REMOVED` IDs plus the `ADDED` IDs, its junction ID set equals the input set, and every non-target edge keeps its attributes and shape byte for byte. Its `candidate-id-map` entries are exactly the changed IDs, each with the `opId` that produced it. A `REVERSE_DIRECTION` on a twin pair, or any operation on a non-canonical twin, is rejected.

**Validates: Requirements 3.1, 3.6**

### Property 20: A signal operation changes only its phase

*For any* generated base `tlLogic` and set of `SET_SIGNAL_PHASE` operations on its phases, `build_tls_program` returns a program in which each targeted phase has the operation's `durationSeconds`, and every other phase has its base `duration` and `state` unchanged.

**Validates: Requirements 3.2**

### Property 21: Transit files follow the effective routes

*For any* generated base routes and transit operations, `effective_routes` followed by `transit_files` writes one route and one flow per effective route, with stops in `stopIds` order, `begin` 0, `end` = `durationSeconds` and `period` = `headwayMinutes` × 60. A removed route has no route, flow or vehicle. `simtj_bus` is the only vType with vClass `bus`, and every vehicle with that vType comes from one of these flows.

**Validates: Requirements 3.3, 3.4, 3.17, 3.22**

### Property 22: Bus paths match a reference search

*For any* generated directed graph with per-edge bus permission and lengths, and any ordered stop list, `shortest_bus_path` returns a path for each consecutive pair exactly when a breadth-first reference search over bus-permitting connections finds one. A returned path starts and ends on the stops' edges, uses only bus-permitting edges and connections, and has the minimum total length, with ties broken by edge ID.

**Validates: Requirements 3.9**

### Property 23: Demand files with a bus vType or unknown type are rejected

*For any* generated `vtypes.add.xml` and `routes.rou.xml` that are valid, `check_demand_files` accepts them. *For any* single injected defect (a vType with vClass `bus`, a vType ID outside `VEHICLE_CLASSES`, or a vehicle whose `type` is not a Vehicle_Class), it rejects them with exit code 3 and names the vType or vehicle ID.

**Validates: Requirements 3.18**

### Property 24: Inputs are verified before any processing

*For any* generated Run_Input_Manifest and artifact set, the `roads` artifact included, and *for any* one artifact made missing or changed by one byte, `execute_run` exits 2 and calls no `parse_base_routes`, Patch_Applier, router, engine or uploader function. The unmodified set passes verification.

**Validates: Requirements 2.3, 2.4, 3.21**

### Property 25: The Run_Input_Manifest copies its producers' checksums

*For any* generated version, network manifest and demand manifest, `buildRunInputManifest` returns a document that parses as `RunInputManifest`, has exactly one artifact per role, and lists the `vtypes` and `routes` artifacts with the S3 keys and checksums of the demand manifest, the `network` and `roads` artifacts with those of the network manifest, and the `patchSet` artifact with the version's `interventionsS3Key` and `interventionsChecksum`.

**Validates: Requirements 3.15, 3.21**

### Property 26: Outputs stay under the prefix, are never overwritten, and the manifest is last

*For any* generated output set and Output_Prefix, the `OrderedUploader` write log holds only keys under that prefix, every PUT carries `If-None-Match: *` and `correlation-id` metadata, `manifest.json` is the last PUT and appears once, and `artifactChecksums` equals the SHA-256 of every other uploaded body. A PUT to an existing key with different bytes fails with exit 6.

**Validates: Requirements 2.5, 5.11, 13.3, 13.5**

### Property 27: The SUMO configuration is fixed by its inputs

*For any* seed in 0..`MAX_SEED`, duration in 60..7,200 and generated input file set, `build_sumocfg` returns a config with `seed` = seed, `begin` 0, `end` = duration, `threads` 1, no `random` option, `tripinfo`, `summary`, `statistic` and `fcd` outputs, `device.fcd.period` = `DEFAULT_TRAJECTORY_SAMPLE_SECONDS`, and `demand-vtypes.add.xml` listed before any route file. Changing one byte of any input file changes `sumoConfigChecksum`.

**Validates: Requirements 3.16, 10.1, 10.3, 11.1, 12.1**

### Property 28: Trajectory chunks are bounded, contiguous and complete

*For any* generated FCD stream within Contract_Constants bounds, `chunk_frames` yields chunks with `chunkIndex` 1, 2, …, each parsing as `TrajectoryChunk`, each with at most `MAX_FRAMES_PER_TRAJECTORY_CHUNK` frames and `MAX_VEHICLES_PER_TRAJECTORY_CHUNK` vehicles. Concatenating all chunks gives back every input frame exactly once, in time order per vehicle.

**Validates: Requirements 12.3, 12.4**

### Property 29: Admission decisions follow the rule order

*For any* generated `AdmissionFacts`, `decideAdmission` returns the outcome of the first failing rule in the documented order (missing scenario or version 404, version not `READY` 409, demand not `READY` or network mismatch 409 `NETWORK_REVISION_MISMATCH`, duration out of [`MIN_RUN_DURATION_SECONDS`, min(`MAX_RUN_DURATION_SECONDS`, `maxRunDurationSeconds`)] 400 at `/durationSeconds`, study area above `maxStudyAreaKm2` 409), or `ok` when none fails.

**Validates: Requirements 7.2, 7.3, 7.4, 7.7**

### Property 30: Only listed keys under the prefix are presigned

*For any* generated result manifest whose `metricsKey` and `trajectoryKeys` may include keys of other runs or projects, `presignableKeys(manifest, outputPrefix)` returns exactly the listed keys that start with the run's Output_Prefix.

**Validates: Requirements 14.5**

### Property 31: Lifecycle handlers are idempotent under retry

*For any* generated run state and handler input, invoking `run-validator`, `run-finalizer` or `run-failure-handler` a second time with the same input, against in-memory adapters, leaves the same run item, creates no S3 object and publishes no event.

**Validates: Requirements 6.3**

### Property 32: Measurements follow the formula

*For any* generated task start and stop times (stop ≥ start ≥ run creation), task size and prices, `computeMeasurements` returns `wallClockSeconds` = stop − start, `queueSeconds` = start − createdAt, and `estimatedCostUsd` equal to the vCPU-hour and GB-hour formula within 1e-6 USD, with `costIsEstimate` true. It omits the cost when a price is missing.

**Validates: Requirements 17.1, 17.2**

### Property 33: Limits are never more than 60 seconds stale

*For any* generated sequence of reads, SSM responses and clock advances, `LimitsCache.get` returns a value read at most 60 seconds earlier on the injected clock, and returns an error, never a default, when the refresh fails.

**Validates: Requirements 7.10**

### Property 34: Log records hold only allowed fields

*For any* generated log call with arbitrary extra fields (JWTs, request bodies, presigned URLs, emails), the TypeScript and Python loggers emit a record whose keys are a subset of the closed field set and whose values contain none of the extra strings.

**Validates: Requirements 15.5**

### Property 35: The Effective_Transit_Route_Set matches a reference model

*For any* generated list of 0 to 20 Base_Transit_Routes with distinct `routeId`s, and *for any* generated set of `UPSERT_TRANSIT_ROUTE` and `REMOVE_TRANSIT_ROUTE` operations with at most one operation per `routeId` (`routeId`s drawn from the base routes and from new IDs), `effective_routes` returns the same routes as a reference model. The model is a dictionary keyed by `routeId`: fill it from the base, assign each upsert, delete each removal's key, and sort by `routeId`. The result holds at most one route per `routeId`, holds no route whose `routeId` a removal names, and gives every route set by an upsert that upsert's `opId` and every unchanged base route no `opId`. The test runs at least 100 generated cases.

**Validates: Requirements 3.22, 3.25**

### Property 36: Base route parsing accepts valid lists and names the first defect

*For any* generated list of valid `BaseTransitRoute` entries, `parse_base_routes` returns them unchanged and in order, and an absent `transitRoutes` member returns `[]`. *For any* such list with one injected defect (a removed `routeId`, `stopIds` or `headwayMinutes` at a generated index, or a copy of an earlier entry's `routeId` at a later index), it raises `BASE_ROUTE_INVALID` or `BASE_ROUTE_DUPLICATE` with that entry index, and with the `routeId` whenever the defective entry has one. `execute_run` then exits `3` before any Patch_Applier call.

**Validates: Requirements 3.23, 3.24**

### Property 37: A tailed fcd.xml parses to the steps of the finished file
*For any* generated FCD stream and *for any* split of its bytes into pieces (cuts inside tags included), feeding the pieces to `FcdTail` and parsing each returned segment gives the same steps as `iter_fcd` over the whole file, and `finish` accepts the end. This is the parsing half of 12.9: the overlap reads the same steps the sequential path reads.
**Validates: Requirements 12.9**
### Property 38: Overlapped chunks equal the sequential objects byte for byte
*For any* generated FCD stream written in arbitrary pieces, and any frame cap in 4..12 and vehicle cap in 4..8, the chunks the worker logic emits while tailing the file have the same keys, gzip bytes, indices and windows as the sequential path over the finished file.
**Validates: Requirements 12.9**
## Error Handling

### Run_Api responses

| Situation | HTTP | Code | Req |
|---|---|---|---|
| Missing, multiple or unknown role | 403 | `FORBIDDEN` | 18.2 |
| Bad `Idempotency-Key`, body contract failure, undeclared field | 400 | `VALIDATION_ERROR` + `fieldErrors` | 1.2, 1.3 |
| Project not visible, missing or being deleted (`deleting = true`, at the access check or the step 8 `ConditionCheck`); scenario, version or run missing | 404 | `NOT_FOUND`, message `"Not found."` | 7.1, 14.2, 18.4, geo X-19 |
| Permission denied | 403 | `FORBIDDEN` | 18.5 |
| Same key, different body | 409 | `IDEMPOTENCY_CONFLICT` | 1.7 |
| Fallback_Flag `precomputed` | 503 | `SERVICE_UNAVAILABLE` | 7.9 |
| Limits or flag unreadable | 503 | `SERVICE_UNAVAILABLE` | 7.10 |
| Version not `READY` | 409 | `VALIDATION_ERROR` | 7.2 |
| Demand not `READY` or network mismatch | 409 | `NETWORK_REVISION_MISMATCH` | 7.3 |
| Duration out of range | 400 | `VALIDATION_ERROR` at `/durationSeconds` | 7.4 |
| Study area too large | 409 | `VALIDATION_ERROR` | 7.7 |
| Active or daily limit reached | 429 | `RATE_LIMITED` | 7.5, 7.6 |
| Execution start failed | 503 | `SERVICE_UNAVAILABLE` (run set `FAILED`) | 1.10 |
| Results for a run that is not `SUCCEEDED` | 409 | `VALIDATION_ERROR` | 14.4 |
| Stored item or manifest fails its contract, unexpected error | 500 | `INTERNAL_ERROR` | 15.4 |

Every body is an Error_Envelope from `toSafeEnvelope`, with `correlationId` and the table's `retryable` value (15.4). A 401 or 429 generated by API Gateway itself is not an envelope (infra G-05); clients map those by status.

### Partial failures and recovery

| Failure point | State left | Recovery |
|---|---|---|
| `run-input.json` PUT fails | nothing | 503, the client retries with the same key |
| Transaction cancelled after the PUT | object deleted (1.11). If the delete itself fails, it is logged, and the object stays unreferenced under `inputs/`, outside every reader's path. | none needed |
| `StartExecution` fails | run `FAILED` (`INFRASTRUCTURE_ERROR`), counter released | the user starts a new run |
| Lambda crash after a conditional write | the write stands; the Step Functions retry finds `ALREADY_APPLIED` | built-in (6.3) |
| Publish fails | status unchanged, failure logged | clients poll `GET /runs/{runId}` (4.7) |
| Runner crashes or is killed | status `PREPARING` or `RUNNING`, no `resultManifestChecksum` | `States.TaskFailed` → finalizer → `FAILED` |
| Upload stops partway | some outputs, no manifest | exit 6 → `INFRASTRUCTURE_ERROR`; objects stay unreferenced (6.12) |
| Manifest written, checksum update fails | manifest present, no pointer | exit 6 → `FAILED`; the finalizer never trusts a manifest without its checksum |
| Execution stopped or timed out outside the handlers | non-terminal run | `run-reconciler` (6.11) |
| `ACTIVE_RUNS` counter drift (manual item edits only) | admissions blocked early or late | operator procedure in `services/simulation/README.md`: count non-terminal runs per GSI1 page and reset the counter in a maintenance window; never automated |

### Runner messages

Runner failure messages come from a template table keyed by `detailCode`. `TRANSIT_UNROUTABLE` has two templates. For an operation-set route: `"Transit route {routeId} (operation {opId}) has no bus path between stops {fromStopId} and {toStopId}."`. For an unchanged base route, the same text without the operation clause (3.9). `BASE_ROUTE_INVALID`: `"Base transit route {routeId} at entry {index} is invalid."`, or `"Base transit route entry {index} is invalid."` when the entry has no string `routeId`. `BASE_ROUTE_DUPLICATE`: `"Base transit route {routeId} appears twice (entry {index})."` (3.24). Placeholders accept only values that match `ID_PATTERNS` or `SumoId`, and integer counts. Tool stderr goes to the task log, truncated to the last 20 lines with paths replaced by their base names. It never goes into a message, event or item (8.7, 15.5).

## Testing Strategy

### Layers

| Layer | Tool | Scope |
|---|---|---|
| Pure TS units and properties | Vitest + fast-check | `planTransition`, `classifyConditionFailure`, `eventSequence`, `decideAccess`, `decideAdmission`, `buildRunInputManifest`, `mapExitCode`, `readTaskStop`, `verifyRunOutputs`, `computeMeasurements`, `presignableKeys`, `toSafeEnvelope`, logger |
| Pure Python units and properties | pytest + Hypothesis | `apply_direction_ops`, `build_tls_program`, `parse_base_routes`, `effective_routes`, `transit_files`, `shortest_bus_path`, `check_demand_files`, `routes_to_trips`, `compose_routability`, `unroutable_gate`, `build_sumocfg`, `compute_metrics`, `chunk_frames`, `SumoProjection`, `build_result_manifest`, `OrderedUploader`, `plan_transition` |
| Handlers on DynamoDB Local | Vitest, AWS SDK v3 against `DYNAMODB_LOCAL_ENDPOINT`, Step Functions, ECS and S3 stubs | Properties 1, 5, 6, 7, 14; per-endpoint example tests |
| Runner on DynamoDB Local | pytest, boto3 against the same endpoint | Property 8; runner transition examples |
| SUMO fixture tests (`@pytest.mark.sumo`) | real `netconvert`, `duarouter`, `sumo` from the pinned wheel | Property 2; direction, signal and transit fixtures; 3.5; 6.8 SIGTERM; 10.6 repeat run |
| Cross-language G3 test | Vitest spawns `uv run python -m simtj_runner.cli local`, then runs `verifyRunOutputs` with a filesystem `ObjectReader` | 16.2, 16.3, 9.7, 12.6, 15.3 (local path) |
| Container test | `scripts/test-image.sh` in the CI image job | 2.7, 2.8 |
| Environment-dependent (dev, human-run, recorded) | a real execution in `dev` | G3 cloud evidence, 15.3, 17.5 |

DynamoDB Local is required, not optional. When `DYNAMODB_LOCAL_ENDPOINT` is unset, the suites fail with `"DynamoDB Local endpoint missing"` instead of skipping (SR-09).

### Property test configuration

- fast-check and Hypothesis, never reimplemented. Each property has exactly one test, named `property <n>: <title>` in TS and `test_property_<n>_<slug>` in Python. Its description or docstring carries `Feature: simulation-lifecycle, Property <n>: <title>` and `Validates: Requirements X.Y`.
- Budget: 100 runs per property from the root `vitest.setup.ts` and `conftest.py` profiles, with no per-test override. Property 2 therefore runs 100 patch sets, which is above the requirement's minimum of 20. Property 14 runs 100 cases, the minimum of 18.15.
- SUMO properties need `deadline=None`, which SR-11 asks the root profiles to set, as synthetic-demand X-07 does.
- Generators are bounded by Contract_Constants. Patch-set generators for Property 2 draw from the reference network's canonical edges, signalized junctions and phases, stops and base routes. They also skip `REVERSE_DIRECTION` on twin pairs, which `validatePatchSet` rejects before a run.
- Property 2 CI cost, as a hypothesis until measured: about half the examples hold a direction operation, so about 100 netconvert rebuilds of the Zona Río network at roughly 1 to 3 s each, plus 200 plain exports. A session fixture decompresses and parses the base network once. The `sumo` marker runs as its own parallel CI job.
- A shrunk counterexample is committed as a regular example test once fixed.

### Example and edge-case tests (per requirement, testing.md minimum)

For each requirement: one happy path, one invalid input with its documented code, and one fixture-based boundary test. Specific cases:

- `POST /runs`: missing key, 15-character key (rejected), 16- and 128-character keys (accepted), 129-character key (1.2); body with `status`, `createdBy` or `runId`; defaults (1.12); 202 body; execution name and input (1.9); start failure → `FAILED` + 503 (1.10); `createdBy` from the token when the body or a header carries another value (1.13).
- Project deletion rulings (DynamoDB Local): the `Run` and Idempotency_Record builders set `ProjectItemsPK = projectItemsPartitionValue(projectId)`, and the counter builders do not (one test per builder, geo X-16). A `Run` item is found by a `ProjectItemsIndex` query with its `status` projected (geo X-18). `deleting = true` set on the project between the access check and the transaction gives 404, no `Run`, no record, unchanged counters and the input object deleted. Every Run_Api endpoint on a deleting project gives 404 (geo X-19).
- Base transit routes: an absent `transitRoutes` member gives a run with transit flows from upserts only (3.23); a base route that a direction operation makes unroutable gives exit 3 with the `routeId` and no `opId`, and an upserted one carries its `opId` (3.9); a run over the Zona Río reference network creates `simtj_bus` vehicles from its base routes with no transit operation (3.17); a `REMOVE_TRANSIT_ROUTE` of a base route leaves no vehicle on it (3.4, 3.22).
- Admission: each rule of Property 29 with one concrete fixture; Fallback_Flag `precomputed` (7.9); SSM failure (7.10).
- Cancel: non-terminal (202, both stop calls made, 6.4); terminal (200, 6.5); Scenario Runner on another user's run (403, nothing called, 18.9); stop call failure still 202.
- Finalizer: exit 0 valid (5.9); each non-zero exit; `States.TaskFailed` `Cause` parsing; `null` exit; `-fake` with `allowFakeEngine` false (16.4); `RUNNING → FINALIZING` before checks (5.1).
- Failure handler: `States.Timeout` stops the task and writes `TIMEOUT` (6.9). Reconciler: the full table of 6.11 as an exhaustive example table (3 execution statuses × cancel flag × terminal or not).
- Validator: the bad-patch-set fixture gives `UNKNOWN_REFERENCE`; checksum mismatch gives `PATCH_SET_MISMATCH`; an editor-only issue code is mapped to `VALIDATION_ERROR`.
- Runner: version mismatch exit 4 (2.8); wall-clock limit exit 5 (6.10, injected clock); SIGTERM with the Fake_Engine, then with real SUMO, exits within 30 s with no manifest (6.8); no arrivals exit 4 (11.8); teleport count recorded (10.5); the warning event at a fraction inside the limit (3.12); demand objects unchanged in the blob store after a run (3.10).
- Signal fixture: a Zona Río signalized junction with one changed phase. SUMO's `SaveTLSSwitchTimes` output shows the new duration and the old ones (3.2).
- Direction fixtures: one twin removal, one lone reversal and one lone `TWO_WAY` addition, each checked by reading `candidate.net.xml` with `sumolib` (3.1, 3.5, 3.6).
- Item size: a `Run` item at every contract maximum serializes below 400 KB (8.8).
- Denial log content (18.14), EMF line without user ID (17.4), `sumo` marker failing on a missing binary (16.5).

### Definition of done evidence

The PR records, as observed: the Property 2 and SUMO job runtimes in CI; the Zona Río local baseline wall time, trajectory chunk count and total bytes (R-05); and, after a human-approved `dev` deploy, the G3 run with its `runId`, `wallClockSeconds`, `estimatedCostUsd`, task size and Pinned_Sumo_Version in `services/simulation/MEASUREMENTS.md` (17.5). A cloud run that did not happen is reported as a blocker, never as a result.

## Cross-spec gaps found

| ID | Owner | Gap | Proposed resolution |
|---|---|---|---|
| X-01 | `contracts-agent` | The additions in Data Models: `RunInputManifest`, `CandidateIdMap`, `UnroutableTrips`, `RunnerFailureReport`, `RunResultsView`, the `Run`, `ResultManifest` and `CreateRunRequest` fields, `runOutputKey`, the four constants, `RUN_STATUS_RANK` | One serialized contract PR before the `services/simulation` and runner PRs (A-03, A-13) |
| X-02 | requirements | Idempotency-Key 8..128 (1.2) versus the contract's 16..128 (SL-3) | **Resolved (A-14):** 1.2 now says 16 to 128 |
| X-03 | requirements | 3.17 versus simulating base transit routes (SL-5); 11.5 if SL-7 is changed to demand-only | **3.17 resolved (A-15)** by the Effective_Transit_Route_Set. The 11.5 part stays conditional on SL-7. |
| X-04 | `infra-agent` | SR-01 to SR-11. The permission table lacks `s3:DeleteObject` for `run-create`, `iot:Publish` for `run-create` and `run-cancel`, `ecs:StopTask` for `run-failure-handler`, and the price parameters | Request_Register rows in this spec's first PR |
| X-05 | `geo-agent` | `NetworkRevisionManifest` records `projection` but not `netOffset`, which 12.2 names. With `--offset.disable-normalization` it is always `0.00,0.00` (geo asserts it), so the runner reads it from `<location>` and checks it. | Optional: add `netOffset` to the manifest for self-description |
| X-06 | `geo-agent` | `phaseId` semantics (SL-11) and how joined signals map junctions to `tlLogic` IDs | **Resolved (2026-11-29):** `phaseId` is `phase-<i>` (SL-11), `i` the index over all phases of the first program in sorted `programID` order, as geoprep names them; the runner accepts only that form and picks the same program. No junction → tlLogic map is needed: the node's `tl` attribute resolves joined signals. |
| X-07 | `geo-agent`, `contracts-agent` | `RoadsFeatureCollection.transitRoutes` (ED-4) and stop features are required by the runner for base routes and stop placement (SL-6) | **Resolved (G8, geo GP-25, X-17):** `geospatial-persistence` owns the shape, `BaseTransitRouteSchema` in `@simtj/geospatial` and `simtj_geoprep.roads_model` in Python; the member is always written, possibly empty. This spec imports it (Patch_Applier "Base transit routes"). |
| X-08 | `map-editor-agent` | SL-8: `validatePatchSet` should reject `SET_SIGNAL_PHASE` on a junction at either end of a topology-changing direction operation (`CONFLICTING_OPERATIONS`), so the editor catches what the runner rejects. The 2d-editor G-11 direction mapping itself is answered under Patch_Applier. | **Resolved (2026-10-31, 2d-editor 10.10 to 10.12):** `validatePatchSet` reports `CONFLICTING_OPERATIONS` per conflicting pair, naming both `opId`s. The runner keeps its defensive exit `3`. |
| X-09 | `realtime-mqtt` | The runner imports the Py_Run_Event_Publisher distribution from `services/realtime/python` (realtime A-05); its distribution name and `publish(event, { env, projectId })` signature must be stable before the image PR | Confirm the name |
| X-10 | `realtime-mqtt` | Realtime A-07 expects `run.progress` at least every 10 s while `RUNNING`; this design emits every 5 s of wall time when the simulation advances, and a stuck SUMO step stops progress | Accept; the stale indicator is then correct |
| X-11 | `synthetic-demand` | The runner calls `check_route_file` twice (demand file on base network, rerouted file on candidate) and composes the result; a public `check_routability` with explicit requested trips would avoid the double parse | Optional export |
| X-12 | `geo-agent` | Admission computes the study area km² with `@simtj/geospatial`; it must be the same function as the Area_Service uses (`maxStudyAreaKm2`) | Export the function name |
| X-13 | `infra-agent` | The ruling of geo X-18 makes the Simulations_Table `ProjectItemsIndex` project `status` (`INCLUDE`). The infrastructure-security table list (IS-12) still shows `KEYS_ONLY` for both tables. | Amend the Simulations_Table row to `INCLUDE` `status` (SR-14). This spec keeps `status` as a top-level attribute on the `Run` item either way. |
| X-14 | `map-editor-agent` | 2d-editor G-11 answer: `SET_EDGE_DIRECTION TWO_WAY` on a lone edge `E` must add `-E`. When an edge with ID `-E` already exists but is not `E`'s twin, the runner exits 3 (`DIRECTION_TARGET_INVALID`). | **Resolved (2026-10-31, 2d-editor 10.10 to 10.12):** `validatePatchSet` reports `INVALID_OPERATION_TARGET` with `affectedIds` `[E, -E]`. The runner keeps its defensive exit `3`. |

## Risks and Mitigations

| ID | Risk | Mitigation |
|---|---|---|
| R-01 | The editor preview and the Patch_Applier disagree on direction semantics (requirements R-01). | The ED-1 table is implemented once per language, and both are tested against the same direction fixtures (A-08). `candidate-id-map.json` is checked in the fixture tests. |
| R-02 | The plain-XML round trip renames or splits IDs, or changes geometry (requirements R-02). | Heuristics off in `REBUILD_OPTIONS`; ID-set and `<location>` post-checks exit 4; a fixture test compares base and candidate ID sets. |
| R-03 | Unroutable trips make a candidate look faster (requirements R-03). | Routability in every manifest; the `maxUnroutableFraction` gate; `scenario-comparison` discloses differing counts. |
| R-04 | SUMO nondeterminism, including TraCI stepping (requirements R-04). | One wheel for CI and image (SL-1), `--threads 1`, version check at start, the repeat-run checksum test (10.6) under TraCI. If TraCI changes outputs, the engine falls back to a plain `sumo -c` subprocess with progress read from the `summary` file, recorded as a decision. |
| R-05 | Trajectory volume at 1-second sampling slows the finalizer, which verifies every chunk (requirements R-05). | Measure on Zona Río. The finalizer validates chunks with concurrency 8 inside a 300 s timeout. If too slow, raise `DEFAULT_TRAJECTORY_SAMPLE_SECONDS` through a contract change, never by skipping validation. |
| R-06 | The infrastructure queue (requirements R-06). | All SR rows in the first PR. Lifecycle handlers are tested with stubs until IR-012 merges. |
| R-07 | The `eclipse-sumo` aarch64 wheel lags a release or misses a runtime library on the slim base (requirements R-07). | Pin a version with an aarch64 wheel; the container test runs `sumo --version`, `netconvert` and `duarouter` on the built image. |
| R-08 | Stale role in tokens (requirements R-08). | Membership read per request (18.3); role changes wait for token expiry. |
| R-09 | Regenerated default programs at direction-changed signalized junctions behave differently from the base program (SL-8). | Disclosed through `candidate-id-map.json` (`TLS_PROGRAM REGENERATED`); `scenario-comparison` and the evaluation agent can name it. |
| R-10 | A hot `ACTIVE_RUNS` item throttles under load. | At most `maxConcurrentRuns` (≤ 20) concurrent writers and `run-create` reserved concurrency; measured DynamoDB throttles alarm (infra 18.5). |
| R-11 | Derived stop positions (SL-6) differ from OSM's real stops. | Stops are placed on the same edge as the OSM stop, and the rule is deterministic and documented. The alternative artifact stays open. |
| R-12 | `States.TaskFailed` `Cause` format changes. | `readTaskStop` parses defensively and falls back to `null` (→ `INFRASTRUCTURE_ERROR`), never to success; a recorded `dev` execution payload is committed as a fixture. |
