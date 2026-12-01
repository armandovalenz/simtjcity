# Implementation Plan: 2d-editor

> **Owner:** `map-editor-agent` — this spec's owned paths are in `.kiro/steering/structure.md`.
> Run these tasks as `map-editor-agent` (agent picker), or let `simtj-orchestrator` dispatch them.
> An agent whose owned paths differ must delegate to the owner, not edit across the
> boundary. Cross-owner needs go through the "Requests to other owners" flow, and any
> `packages/contracts` change merges first as its own PR. (See `agent-coordination.md`.)

## Overview

`2d-editor` builds the pure `@simtj/scenario-engine` package and the editor Feature_Module under `apps/web/src/features/editor/`, following the package layout in `design.md`. Tasks run in dependency order, and each task leaves its workspace in a state where its "Verify" commands exit 0:

1. Build `@simtj/scenario-engine`: package setup with the purity lint, the Network_Context builder with twin pairs and base routes from `roads.transitRoutes`, the Effective_Network, canonical serialization with the contract `operationTargetKey`, `applyEdit`, the Edit_History, the `validatePatchSet` stages with their issue codes, the `./testing` generators, the README and the 200-operation benchmark. Close with the engine checkpoint.
2. Build the editor core: the feature skeleton and route parsing, the `endpoints.ts` table, the closed log type, the session state, Control_Permission_Map, Run_Gate, Camera_Store, polling, the pure reducer for load, edit, Read_Only_Mode, save and conflict, and the Effect_Runner. Then the map overlay (sources with `promoteId: 'fid'`, layers before the first `symbol` layer, images guarded by `hasImage`), the direction, signal and transit panels, the issue list, save, conflict and the unsaved-changes guard. Close with the core editing checkpoint.
3. Add the Proposal_Review_Panel with the contract merge preview, Area_Mode with the Create_Scenario_Dialog, the Study_Area_Selector, the zone views and Zone_Drawing_Tool, and the demand views (Traffic_Inputs, OD table, Time_Profile, desire lines, build panel, demand switch, `validateDemandDraft` against the shared fixtures).
4. Finish with the mid-session `NOT_FOUND` handling for a project under deletion, the catalog key check in `en-US` and `es-MX`, the accessibility text twins, wiring, the cross-cutting reducer properties, the static checks, the browser tests and the G3 flow test. Then the performance instrumentation and `PERFORMANCE.md`, and the gate G3 checkpoint.

**Copy checklist.** Every task that renders user-visible text applies these steps, and the task text does not repeat them:

- Take every string from the Message_Catalog through `useT()` or `t()`, in the `editor` namespace. The feature never writes catalog values; a missing key goes into the G-05 request to `web-shell-agent` (see "Requests to other owners") and task 19.2 checks the key list.
- Use "road segment" and "intersection" in copy, never "edge" or "junction" (glossary exception 1). Keep `edge` and `junction` in code, types and logs.
- Announce only through `announce()` with a `Translated` value. Show errors only through the shell's `ErrorMessage`, with `correlationId` and "Try again" only when `retryable`. Render success UI only from `ApiResult.ok === true`.
- Render a denied control not at all: no hidden or disabled element in the DOM (15.7, 18.2, 20.2, 21.7, 24.4, 25.8).
- Write example tests per criterion (`testing.md`): one happy path with explicit input and output, one invalid input asserting the documented code or message, and, where they apply, missing field, duplicate idempotency key, unauthorized caller, malformed payload and timeout. Render each view in both Supported_Locales at least once.
- Verify: `pnpm --filter @simtj/web test`, `pnpm --filter @simtj/web typecheck` and `pnpm --filter @simtj/web lint` exit 0 for feature tasks; `pnpm --filter @simtj/scenario-engine test`, `pnpm --filter @simtj/scenario-engine typecheck` and `pnpm --filter @simtj/scenario-engine lint` for engine tasks.

**Property tests.** All 56 Correctness Properties are required, never optional (`testing.md`). Each has exactly one test, in TypeScript with fast-check under Vitest, in its own file named `<module>.property-<N>.test.ts` beside the unit under test. Properties 1 to 8 and 10 to 18 run in `pnpm --filter @simtj/scenario-engine test`; Properties 9 and 19 to 56 run in the jsdom suite of `pnpm --filter @simtj/web test`. Property 9 sits in the feature because it covers both `newRouteId` from the engine and `newZoneId` from `zones/zone-draft.ts`, and only the feature can import both. Tests sit in `describe('Feature: 2d-editor')` with the title `Property N: <title> (Validates: Requirements X.Y)` and the tag comment `// Feature: 2d-editor, Property N: <property text>`. The budget of 100 runs and the deterministic CI seed come only from repo-scaffold's root `vitest.setup.ts` (`PBT_NUM_RUNS`, `PBT_CI_SEED`, `fc.configureGlobal`). No test passes `numRuns` or `seed`, which the WS-PBT check enforces. Property 21 enumerates its whole domain (4 Roles × every `ControlId`) in one loop inside the same test, so it needs no budget override. Generators for shared shapes come from `@simtj/contracts/testing`; Network_Context, edit sequences and defect injection come from `@simtj/scenario-engine/testing`. Clocks, randomness, storage, ID sources and the Api_Client are injected; no test reads wall-clock time or the network. A shrunk counterexample becomes a committed example test once fixed. Browser-only checks (real MapLibre sources and layers, axe with `color-contrast`, dialog focus traps, BoxHandle arrow keys not panning the map) run in `pnpm --filter @simtj/web test:browser` (task 19.11), never in the jsdom suite.

**Path ownership.** `map-editor-agent` edits only `packages/scenario-engine/**` and `apps/web/src/features/editor/**`. It edits nothing under `apps/web/src/shared/**`, `apps/web/src/app/**`, the `apps/web/*` config files, `packages/contracts/**`, `packages/geospatial/**`, `services/**`, `fixtures/**` or `tests/e2e/**`; those needs are requests below. `packages/scenario-engine/**` is not a serialized shared file, but `geospatial-persistence` imports `validatePatchSet` from it, so a change to its public API or issue codes is announced on the PR. Follow the `agent-coordination` steering for branch naming (`feat/2d-editor-<task>`).

**Requests to other owners.** These are consumed only after they merge; the contract prerequisite tests (tasks 1.1 and 8.1) fail naming each missing item with its gap ID.

- `web-shell-agent` (shared paths, serialized merge): the `editor` namespace Message_Catalog values in `en-US.json` and `es-MX.json` for every key of Requirements 1 to 25, `editor.issue.<CODE>`, `editor.proposal.mergeSummary` and `editor.createScenario.inFlight` (G-05, A-13, with `es-MX` fluent-speaker review); a data router (`createBrowserRouter`) so `useBlocker` works (G-08); `SendArgs.idempotencyKey?: string` in the Api_Client, used for every attempt and retry when present (G-07, ED-10); the `src/features/**/*.browser.test.tsx` glob in `vitest.browser.config.ts` and the editor views in the browser axe run (G-13); `@simtj/scenario-engine` and `@simtj/geospatial` (`workspace:*`) in `apps/web/package.json`; the editor entry in `src/app/features/registry.ts` if the repo-scaffold placeholder does not already register it.
- `contracts-agent` (`packages/contracts/**`): `MIN_SIGNAL_CYCLE_SECONDS` 30 and `MAX_SIGNAL_CYCLE_SECONDS` 300; the five editor issue codes in `FIELD_ERROR_CODES` with `retryable: false`; `FeatureIndex`, the geo X-03 views including `CreateScenarioRequest`, `ScenarioPage`, `PresignedArtifact`, `FixtureBoundaryResponse`, `CreateStudyAreaRequest`, `ZoneSetPointer`, `DemandPointerView`, `DemandOdInputs`, the planning request, status and GET contracts with `risks` and `expectedDirection`, and `ApproveCandidateRequest` (G-03); `operationTargetKey` and `mergeCandidateOperations` (data-contracts 25); the `@simtj/contracts/testing` arbitraries; and the shared `demand-drafts` fixtures under `DEMAND_DRAFT_FIXTURES_DIR`, including `od-duplicate-key`, `slice-not-minute-aligned`, `slice-count-mismatch` and `od-bus` (G-06, synthetic-demand X-01).
- `geo-agent`: `gatewayCandidateEdges(featureIndex, box, toleranceMeters)` exported from `@simtj/geospatial`, and the box parity fixture run through `checkCreateAreaBoundary` in `services/api` (G-04); `RoadsFeatureCollectionSchema` and `BaseTransitRouteSchema` with `transitRoutes` (G8, GP-25); the Zona Río reference, zone and demand fixtures under `fixtures/zona-rio/` (consumed read-only); `@simtj/geospatial` depending on no `@simtj/scenario-engine` (G-14).
- `integration-owner`: the keyboard-only E2E tests of 7.7, 18.28, 20.20, 22.36, 25.21 and 27.18 under `tests/e2e/**` (G-09).
- `simulation-agent`: how netconvert applies `SET_EDGE_DIRECTION` to a twin pair and `TWO_WAY` to a lone edge (G-11). **Resolved** by simulation-lifecycle X-14 and X-08 (A-26); the resulting rules are 10.10 and 10.11 in task 5.2. `planning-agent`: canonical edge IDs only in planning tools (G-12). The owner of the "Run simulation" control that reads `editor.runGate` (G-08, A-09).

No task deploys anything, starts a watch process or a dev server. Every command is single-shot, as listed in `.kiro/steering/tech.md`.

## Tasks

- [x] 1. `@simtj/scenario-engine` package setup and purity lint
  - [x] 1.1 Configure `packages/scenario-engine`
    - Extend the repo-scaffold member: `package.json` with `exports` for `.` and `./testing`, dependencies `@simtj/contracts` and `@simtj/geospatial` (`workspace:*`), dev dependency `fast-check` (`catalog:`); `vitest.config.ts` with the root `vitest.setup.ts` in `setupFiles`, `environment: node`, `watch: false`.
    - `eslint.config.js`: root config plus, for `src/**` except `*.test.ts` and `testing/**`, `no-restricted-imports` for `react`, `react-dom`, `maplibre-gl`, `three`, `@aws-sdk/*`, `node:*`, `fs`, `path`, `http`, `https` and `@simtj/web/**`, and `no-restricted-globals` for `window`, `document`, `navigator`, `localStorage`, `sessionStorage`, `fetch`, `XMLHttpRequest`, `WebSocket` and `process`. Ignore `eslint-fixtures/` in the normal lint run.
    - `src/contract-prerequisites.test.ts` imports `PatchSet`, the five operation types, `NetworkIdIndex`, `checkPatchSetReferences`, `operationTargetKey`, `canonicalJson`, `parseContract`, `MAX_FIELD_ERRORS`, `MIN_SIGNAL_CYCLE_SECONDS`, `MAX_SIGNAL_CYCLE_SECONDS` from `@simtj/contracts` and `RoadsFeatureCollectionSchema`, `BaseTransitRouteSchema` from `@simtj/geospatial`, failing with the gap ID (G-03, G8) of each missing name.
    - Verify: `pnpm install --frozen-lockfile` and `pnpm --filter @simtj/scenario-engine test` exit 0.
    - _Requirements: 9.1, 9.3_

  - [x] 1.2 Write the purity lint fixture test
    - `eslint-fixtures/imports-node-fs.ts` (imports `node:fs`) and `eslint-fixtures/uses-fetch.ts` (calls `fetch`). `src/purity-lint.test.ts` runs the ESLint Node API with the package config on each fixture and asserts the rule IDs; one clean fixture asserts zero messages.
    - _Requirements: 9.3_

- [x] 2. Network_Context
  - [x] 2.1 Implement `src/network-context.ts`
    - `Direction`, `EdgeInfo`, `JunctionInfo`, `TransitRouteDef` (= `BaseTransitRoute` from `@simtj/geospatial`, never redeclared), `NetworkContext`, `NetworkContextError` and `buildNetworkContext(index, roads)` as in design.
    - Checks: equal `networkRevisionId`; equal edge and junction ID sets; every edge junction exists; every stop `edgeId` exists; signal phase IDs equal index `phaseIds`; `transitRoutes` `routeId` set equals the index transit route IDs and every route `stopId` is a known stop. Each failure returns its `NetworkContextError` with `path`.
    - Twin pairs (ED-1): pair E (a→b) with T (b→a) when T's ID is `-` + E's ID; the ID without `-` is canonical with base `TWO_WAY`; a lone edge is `ONE_WAY_FORWARD`. `baseTransitRoutes` keyed by `osm-route-<relationId>`.
    - _Requirements: 1.3, 1.9, 4.6, 4.10, 13.3_

  - [x] 2.2 Implement the Network_Context generators in `src/testing/network.ts`
    - `arbNetworkContext()` and `arbConsistentArtifacts()` (a consistent `NetworkIdIndex` and `RoadsFeatureCollection` pair) as small random directed graphs with twin pairs, lone edges (some with a non-twin `-E` edge, for 10.10), bus permissions, signal phases at junctions incident to direction-editable edges, stops and base routes, plus a sampled sub-graph mode over `fixtures/zona-rio/reference/`. Build on `@simtj/contracts/testing` arbitraries for `NetworkIdIndex` and `SumoId`; stay inside Contract_Constants bounds. Export through `src/testing/index.ts`.
    - _Requirements: 1.3, 4.6, 10.10, 10.11_

  - [x] 2.3 Write property test for the Network_Context builder
    - **Property 17: The Network_Context builder accepts consistent artifacts and rejects each inconsistency**
    - **Validates: Requirements 1.3, 4.6**

  - [x] 2.4 Write unit tests for `buildNetworkContext`
    - The Zona Río reference artifacts build with the expected twin pair count (recorded, R-01); each `NetworkContextError` detail has one example; an empty `transitRoutes` array is accepted.
    - _Requirements: 1.3, 4.6, 13.3_

- [x] 3. Effective_Network, serialization and IDs
  - [x] 3.1 Implement `src/serialize.ts` and `src/ids.ts`
    - `normalizePatchSet` (operations sorted by `type`, then `operationTargetKey` imported from `@simtj/contracts`, code-unit order) and `serializePatchSet` (`canonicalJson(normalizePatchSet(p))`). No local target key.
    - `OpIdSource` and `newRouteId(taken, random)`: `route-` plus 8 `[a-z0-9]`, redrawn on collision, `taken` including every base `routeId`.
    - _Requirements: 4.1, 9.1, 9.7_

  - [x] 3.2 Implement `src/effective-network.ts`
    - `EffectiveNetwork`, `Arc`, `applyPatchSet(ctx, patchSet)` with the operation semantics table (unresolved targets skipped), `arcsOf(ctx, eff)` sorted by `arcId` with virtual reverse arcs `E~r` for lone edges set to `ONE_WAY_REVERSE`, and `effectiveNetworkKey(eff)` as canonical JSON. Never mutates an argument.
    - _Requirements: 9.2, 9.6_

  - [x] 3.3 Write property test for `applyPatchSet` purity
    - **Property 6: `applyPatchSet` is pure**
    - **Validates: Requirements 9.2**

  - [x] 3.4 Write property test for operation order and the Effective_Network
    - **Property 7: Operation order does not change the Effective_Network**
    - **Validates: Requirements 9.6**

  - [x] 3.5 Write property test for canonical serialization
    - **Property 8: Equal patch sets serialize to identical JSON**
    - **Validates: Requirements 9.7**

  - [x] 3.6 Write unit tests for the Effective_Network
    - One example per operation type and per arc rule (forward, reverse with twin, reverse virtual, two-way); an unknown target is skipped; `effectiveNetworkKey` of two equal networks is identical.
    - _Requirements: 9.2_

- [x] 4. Edits and Edit_History
  - [x] 4.1 Implement `src/edits.ts`
    - `EditAction`, `EditRejection`, `EditResult` and `applyEdit(ctx, current, action, ids)`: one operation per contract `operationTargetKey`, no operation equal to the base, operations normalized, replaced operations keep their `opId`.
    - `reverseDirection` (ED-2, A-21): target is the opposite one-way of the effective direction; record `REVERSE_DIRECTION` when the base is `ONE_WAY_FORWARD`, remove the operation when the target equals the base, otherwise `SET_EDGE_DIRECTION`. Two-way effective state returns `TWO_WAY_NOT_REVERSIBLE`.
    - Rejections: `NOT_CANONICAL`, `DURATION_OUT_OF_RANGE` (integer 1 to 300), `TOO_FEW_STOPS`, `DUPLICATE_STOP`, `HEADWAY_OUT_OF_RANGE` (integer 1 to 120), `UNKNOWN_TARGET`, `TOO_MANY_OPERATIONS`. `removeRoute` records `REMOVE_TRANSIT_ROUTE` for a base route and deletes the upsert of a patch-set-only route.
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 3.2, 3.3, 3.5, 4.1, 4.2, 4.3, 4.5, 4.6, 4.7_

  - [x] 4.2 Implement `src/history.ts`
    - `MAX_UNDO_ENTRIES = 200`, `EditHistory`, `emptyHistory`, `record` (push, clear future, drop oldest past 200), `undo` and `redo` returning `null` on an empty stack.
    - _Requirements: 5.1, 5.2, 5.3, 5.4_

  - [x] 4.3 Implement the edit generators in `src/testing/edits.ts`
    - `arbPatchSetFor(ctx)`, `arbEditActionFor(ctx)` (including `reverseDirection` on twin pairs and lone edges in every base and effective state, and invalid inputs) and `arbEditSequence(ctx)`. Export through `src/testing/index.ts`.
    - _Requirements: 9.4, 9.5, 9.8_

  - [x] 4.4 Write property test for rejected edits
    - **Property 2: Invalid edit inputs are rejected and change nothing**
    - **Validates: Requirements 2.3, 3.3, 4.3, 4.5**

  - [x] 4.5 Write property test for edit then undo
    - **Property 3: Edit then undo restores the previous state**
    - **Validates: Requirements 5.1, 5.2, 9.4**

  - [x] 4.6 Write property test for undo all then redo all
    - **Property 4: Undo everything then redo everything returns to the end state**
    - **Validates: Requirements 5.3, 9.5**

  - [x] 4.7 Write property test for the undo cap
    - **Property 5: The undo stack keeps the newest 200 entries**
    - **Validates: Requirements 5.4**

  - [x] 4.8 Write property test for route removal
    - **Property 10: Removing a route undoes its creation and marks base routes removed**
    - **Validates: Requirements 4.7**

  - [x] 4.9 Write unit tests for `applyEdit`
    - The ED-2 mapping table (base `ONE_WAY_FORWARD`, base `TWO_WAY` currently one-way, target equal to base); replacing a phase keeps the `opId`; a duration equal to the base removes the operation; editing a base route records `UPSERT_TRANSIT_ROUTE`.
    - _Requirements: 2.2, 2.5, 3.5, 4.6_

- [x] 5. `validatePatchSet`
  - [x] 5.1 Implement `src/issue-codes.ts`, `src/validate/schema.ts` and `src/validate/order.ts`
    - `ISSUE_CODES` and `ISSUE_SEVERITY` for the nine codes of the Issue codes table, including `CONFLICTING_OPERATIONS` (ED-18).
    - Schema step: `parseContract('PatchSet')`; each field error becomes one `VALIDATION_ERROR` carrying the raw operation's `opId` and target IDs when the path starts with `/operations/{j}`; RF-01 and RF-02 field errors are replaced by `groupConflicts(rawOperations)`, reported once per member operation (ED-5). Stop counts outside 2 to 100 carry the `routeId`.
    - `order.ts`: sort by `code`, `opId` (absent first), `affectedIds` joined with U+0000, then `message`; keep `MAX_FIELD_ERRORS`; set `truncated`; `valid` from `ERROR` severity over the uncapped list. Messages are stable `en-US` developer text up to `MAX_MESSAGE_LENGTH` (ED-14).
    - _Requirements: 4.4, 10.1, 10.5, 10.6, 10.7, 12.5_

  - [x] 5.2 Implement `src/validate/references.ts` and `src/validate/targets.ts`
    - References: `checkPatchSetReferences(patchSet, ctx.index)`; `NETWORK_REVISION_MISMATCH` returned alone with both IDs in `message`; each `UNKNOWN_REFERENCE` with `opId` and `[unresolvedId]`.
    - Targets: reclassify a `SET_SIGNAL_PHASE` reference on a known unsignalized junction as `INVALID_OPERATION_TARGET` (ED-6); `INVALID_OPERATION_TARGET` for `REVERSE_DIRECTION` on a base `TWO_WAY` edge and for any direction operation on a non-canonical twin (ED-1); `INVALID_OPERATION_TARGET` for `SET_EDGE_DIRECTION` `TWO_WAY` on a lone canonical edge E when `ctx.edges` holds a non-twin `-E`, with `opId` and `[E, -E]` (10.10, X-14).
    - Conflicts (ED-18, SL-8): a direction operation changes E when it is `REVERSE_DIRECTION` or a `SET_EDGE_DIRECTION` whose `direction` differs from E's base direction. For each pair of a `SET_SIGNAL_PHASE` on junction J and a changing direction operation on E with J at either end of E, one `CONFLICTING_OPERATIONS` `ERROR` with the signal operation's `opId`, `relatedOpIds: [directionOpId]`, `affectedIds: [J, E]` and both `opId`s in `message`. Only operations with resolved, otherwise valid targets form pairs. These are target-stage issues (10.12).
    - _Requirements: 10.2, 10.3, 10.10, 10.11, 10.12_

  - [x] 5.3 Implement the semantic steps: `src/graph.ts` and `src/validate/{signals,topology,transit,warnings}.ts`
    - Signals: `SIGNAL_CYCLE_OUT_OF_RANGE` with `[junctionId]` only for junctions with a `SET_SIGNAL_PHASE` operation (ED-3).
    - Signals, amended 2026-11-29 (A-30): a cycle outside the bounds that is on the same side as, and no further out than, an already out-of-range base cycle is the `WARNING` `SIGNAL_CYCLE_STILL_OUT_OF_RANGE`; the `ERROR` message states the resulting and original cycles and the range. Tests: `src/validate/signals.test.ts`.
    - Topology: `TOPOLOGY_DEAD_END` with `[junctionId, ...changed canonical edgeIds incident, sorted]` over vehicle arcs, base versus effective.
    - Transit: `graph.ts` builds the effective adjacency once per call and runs one memoized BFS per distinct source stop edge; `TRANSIT_ROUTE_UNROUTABLE` with `[routeId, fromStopId, toStopId]` and the route `opId` if any; upserted routes always checked; base routes checked when a direction operation exists and reported only when routable in the base.
    - Warnings: one `TRIPS_MAY_REROUTE` `WARNING` per direction operation with `[edgeId]`.
    - _Requirements: 3.4, 4.8, 4.9, 10.4, 12.1_

  - [x] 5.4 Assemble `src/validate/index.ts` and the package barrel `src/index.ts`
    - `ValidationIssue` with the optional `relatedOpIds` (ED-18). `validatePatchSet(patchSet: unknown, ctx)` runs steps 1 to 3 (schema, references, targets including the 10.10 and 10.11 rules), returns early on any issue (10.12), then `applyPatchSet` and steps 5 to 8, then `order.ts`. Export `validatePatchSet`, `ValidationResult`, `ValidationIssue`, `IssueCode`, `buildNetworkContext`, `applyPatchSet`, `arcsOf`, `effectiveNetworkKey`, `applyEdit`, the history functions, `normalizePatchSet`, `serializePatchSet`, `newRouteId` and their types.
    - _Requirements: 10.8, 10.12, 12.5_

  - [x] 5.5 Implement `arbDefectivePatchSetFor(ctx, code)` in `src/testing/defects.ts`
    - One injected defect per kind of Property 14 (schema violation including 1 or 101 stops, foreign `baseNetworkRevisionId`, unknown edge, junction, phase, stop or route, signal on an unsignalized junction, reverse on a base two-way edge, direction on a non-canonical twin, `TWO_WAY` on a lone edge E while a non-twin `-E` exists, a `SET_SIGNAL_PHASE` on an end junction of an edge a direction operation changes, cycle out of bounds), returning the patch set and the expected code, `opId`, `relatedOpIds` (conflict defect only) and `affectedIds`. Export through `src/testing/index.ts`.
    - _Requirements: 3.4, 4.4, 10.1, 10.2, 10.3, 10.10, 10.11_

  - [x] 5.6 Write property test for edit sequences
    - **Property 1: Edit sequences produce normalized, schema-valid patch sets**
    - **Validates: Requirements 2.1, 2.2, 2.4, 2.5, 3.2, 3.5, 9.8**

  - [x] 5.7 Write property test for deterministic, sorted validation
    - **Property 11: Validation is deterministic and sorted**
    - **Validates: Requirements 10.6**

  - [x] 5.8 Write property test for validation order independence
    - **Property 12: Operation order does not change the Validation_Result**
    - **Validates: Requirements 10.7**

  - [x] 5.9 Write property test for validity and the cap
    - **Property 13: Validity counts errors only, and the cap is exact**
    - **Validates: Requirements 10.5, 12.1, 12.5**

  - [x] 5.10 Write property test for injected defects
    - **Property 14: One injected defect is reported with its code and IDs**
    - **Validates: Requirements 3.4, 4.4, 10.1, 10.2, 10.3, 10.10, 10.11, 10.12**

  - [x] 5.11 Write property test for dead-end detection
    - **Property 15: Dead-end detection equals a brute-force degree count**
    - **Validates: Requirements 10.4**

  - [x] 5.12 Write property test for transit routability
    - **Property 16: Transit routability equals a reference path search**
    - **Validates: Requirements 4.8, 4.9**

  - [x] 5.13 Write the Zona Río fixture tests
    - One invalid patch set per issue code on `fixtures/zona-rio/reference/`, each asserting the code and `affectedIds`, plus its valid counterpart as a happy path. A patch set with an unknown edge yields one issue, not a cascade.
    - 10.10: a context built from the reference artifacts plus one injected non-twin `-E` edge; `TWO_WAY` on the lone edge E yields `INVALID_OPERATION_TARGET` with `[E, -E]`.
    - 10.11: a `SET_SIGNAL_PHASE` on a signalized Zona Río junction with a changing direction operation on an incident edge yields exactly one `CONFLICTING_OPERATIONS` with both `opId`s and `[junctionId, edgeId]`, and no step 5 to 8 issue; the counterpart with the direction operation on a non-incident edge yields no conflict.
    - _Requirements: 10.9, 10.10, 10.11, 10.12_

- [x] 6. README, static checks and benchmark
  - [x] 6.1 Write `packages/scenario-engine/README.md` and its checks
    - README: the `validatePatchSet` signature, Network_Context and `buildNetworkContext`, the twin pair rule, every `IssueCode` with severity, `opId`, `relatedOpIds` and `affectedIds`, and the `./testing` generators.
    - `src/readme.test.ts` fails when an `IssueCode` is missing from the README. `src/static.test.ts` fails on any `function operationTargetKey`, `mergeCandidateOperations` declaration, or local `BaseTransitRouteSchema` or `RoadsFeatureCollectionSchema` declaration under `src/**`.
    - _Requirements: 10.8, 17.25_

  - [x] 6.2 Write `src/validate.bench.test.ts`
    - A 200-operation patch set on the Zona Río reference network, `validatePatchSet` run 20 times, median and p95 printed. It does not assert the 300 ms hypothesis.
    - _Requirements: 14.4_

- [x] 7. Checkpoint: scenario engine
  - Run `pnpm --filter @simtj/scenario-engine test`, `pnpm --filter @simtj/scenario-engine typecheck` and `pnpm --filter @simtj/scenario-engine lint`. Record the benchmark output. Ensure all pass, and ask the user if questions arise.
  - Local evidence (2026-11-01, worktree `simtjcity-ed` at main 8b128e7 plus the 24.x change, `pnpm install --frozen-lockfile` and `uv sync --frozen --all-packages` first; not a fresh clone): `pnpm build`, `pnpm test` (web 2,149, scenario-engine 103, api 690, simulation 402, cdk 1,400 passed), `pnpm lint`, `pnpm typecheck`, `pnpm format:check`, `pnpm --filter @simtj/scenario-engine test` and `pnpm --filter @simtj/web test:browser` (163 passed, run twice in a row) all exit 0. The G3 flow test (`g3-flow.test.tsx`, MSW-style fakes, no deployment) is in the web run. axe: zero violations in every browser suite that runs it.
  - Not done here and left open: the E2E keyboard-only criteria (G-09, `integration-owner` suite did not run), any cloud or deployed check, and the human-run measurements of 14.1 and the es-MX fluent-speaker review (A-13). Property count and benchmark output were not re-recorded; `PERFORMANCE.md` is unchanged.

- [x] 8. Editor skeleton, routes, endpoints and log type
  - [x] 8.1 Create the feature skeleton, `session/route-params.ts` and the contract prerequisite test
    - Replace the repo-scaffold placeholder in `apps/web/src/features/editor/` with `index.tsx` (default export `EditorEntry(props: FeatureEntryProps)` rendering nothing yet) and a README naming `map-editor-agent`. Create the directories of design "Package layout".
    - `route-params.ts`: parse `?scenarioId`, `versionId`, `areaId`, `view=studyArea` with `ID_PATTERNS` and `VersionIdSchema` into `EditorRoute`; `areaId` without `scenarioId` gives `mode: 'area'`; invalid values give the scenario picker (ED-8).
    - `contract-prerequisites.test.ts` imports every name of design "Consumed contracts" (including the † pending ones) and the `@simtj/geospatial` and shell names, failing with the gap ID of each missing one (G-03, G-04, G-07, G8).
    - _Requirements: 1.1, 25.1_

  - [x] 8.2 Implement `endpoints.ts`
    - Every row of design "Editor endpoints" through `defineEndpoint`, with request and response contracts. Only `GET` and `POST`; no `PUT`, `PATCH` or `DELETE`, and no update or delete route for zone sets or scenario versions.
    - _Requirements: 11.4, 13.1, 19.15, 20.15_

  - [x] 8.3 Implement `session/editor-log.ts`
    - `EditorLogEntry` as a closed type over `event`, `projectId`, `areaId`, `scenarioId`, `scenarioVersionId`, `correlationId`, `operationCount`, `issueCodes`, `durationMs`, `failureCategory`, `demandBuildId`, `zoneSetRevisionId`, `demandRevisionId`, `odCellCount`, and `editorLog(entry)` returning a shell `LogEntry` with only those keys.
    - _Requirements: 13.4, 17.22, 22.30, 25.18_

  - [x] 8.4 Write unit tests for route parsing and the log type
    - Each `EditorRoute` form parses; an invalid `versionId` gives the picker; `editorLog` drops an extra key passed through a cast.
    - _Requirements: 1.1, 13.4, 25.1_

- [x] 9. Session state, permissions, Run_Gate, reducer and Effect_Runner
  - [x] 9.1 Implement `session/editor-state.ts`, `events.ts`, `effects.ts` and `attempts.ts`
    - `EditorState` as in design (every slice, including `preview`, `zones`, `demand`, `studyArea`, `createScenario`), the full `EditorEvent` and `Effect` unions for all slices (API request with `idempotencyKey`, artifact fetch, announce, log, bus write, camera write, poll schedule and stop, navigate, `beforeunload` register and unregister), `ReducerEnv` (`newAttemptKey`, `nextOpId`, `random`, `now`, `ControlAvailability`), `SaveState` and `Attempt` (one key per user action, reused on manual Retry, ED-10).
    - `hasUnsavedChanges(state)` by `serializePatchSet` comparison with the loaded patch set.
    - _Requirements: 5.6, 11.5_

  - [x] 9.2 Implement `session/control-permissions.ts`
    - `ControlId`, `CONTROL_PERMISSION_MAP` with every row of design's ControlId table, and `deriveControlAvailability(check)`. No grant table; the runtime `check` is the shell's `can` through `useCan`.
    - _Requirements: 15.2, 15.3, 16.1, 17.1, 18.1, 20.1, 21.1, 22.1, 24.1, 25.7_

  - [x] 9.3 Write property test for control availability
    - **Property 21: Control availability equals the Permission_Matrix (exhaustive)**
    - **Validates: Requirements 15.18, 25.7**

  - [x] 9.4 Implement `session/run-gate.ts`
    - `deriveRunGate` with the design rules: hidden with no reason when `run.create` is denied or in Area_Mode; Read_Only_Mode enabled exactly when valid, else `VALIDATION_ERRORS`; editing `UNSAVED_CHANGES` when unsaved or preview open, else `VALIDATION_ERRORS` when invalid, else enabled with `scenarioVersionId`. Returns the shell's `RunGate` shape.
    - _Requirements: 6.5, 6.7, 12.5, 16.2, 16.3, 16.4, 16.5, 25.5_

  - [x] 9.5 Write property test for the Run_Gate
    - **Property 22: The Run_Gate follows its rule table**
    - **Validates: Requirements 6.5, 6.7, 12.5, 16.2, 16.3, 16.4, 16.5, 25.5**

  - [x] 9.6 Implement `session/camera-store.ts`
    - `cameraStoreKey`, strict Zod `parseCameraEntry` (finite, lon/lat, zoom 0..24, bearing −180..180, pitch 0..85), `serializeCameraEntry`, `CAMERA_WRITE_INTERVAL_MS = 500` and `cameraWriter(now)` with a trailing write.
    - _Requirements: 1.6, 1.7_

  - [x] 9.7 Write property test for camera persistence
    - **Property 33: Camera persistence round-trips and is throttled**
    - **Validates: Requirements 1.6, 1.7**

  - [x] 9.8 Implement `session/poll.ts`
    - `nextPollDelay(lastRequestStartedAt, now)` = `max(0, 2000 − (now − last))` and `pollPlan(events)`; no read after a terminal status or a `NOT_FOUND`.
    - _Requirements: 17.3, 18.17, 22.22_

  - [x] 9.9 Write property test for poll spacing
    - **Property 34: Status polls are at least 2 seconds apart**
    - **Validates: Requirements 17.3, 18.17, 22.22**

  - [x] 9.10 Implement `session/reduce.ts`: load, edit, validation and Read_Only_Mode
    - Version-mode load sequence of design "Load sequence": scenario head, version, area, the four network artifacts, revision check (1.3), `buildNetworkContext`, Working_Patch_Set from the loaded patch set, zone and demand reads as independent effects. A network artifact failure shows the error with "Retry" and no partial overlay; a parse or context failure shows "The network data is invalid." with the `correlationId`.
    - Edit events through `applyEdit`, then `validatePatchSet`, `deriveRunGate` (bus write only when changed), announce and log effects. Undo and redo through the history. Selection and `highlight`.
    - `readOnly = !availability.save`; in Read_Only_Mode edit, undo, redo and shortcut events change nothing and emit no `beforeunload` registration; a role change keeps the Working_Patch_Set and Edit_History and sets `roleChangedNotice`; the read-only announcement once on open.
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.8, 5.1, 5.2, 5.3, 6.1, 6.5, 6.7, 13.3, 15.5, 15.8, 15.10, 15.13, 15.14_

  - [x] 9.11 Extend `session/reduce.ts`: save, conflict, branch and reload
    - `saveRequested` emits `versions.create` with `parentVersionId` (loaded `versionId`), `expectedHeadVersionId` (head at load), the loaded `demandRevisionId` and `normalizePatchSet(working)`, under a new attempt key; 201 loads the new version, clears the history and announces; non-conflict errors keep everything; `VERSION_CONFLICT` opens the ConflictDialog state; "Save as branch" re-reads the head and starts a new attempt; "Reload latest version" asks to discard first; manual "Try again" reuses the attempt key.
    - While a save is in flight, edit events return the same state and no effect. `FORBIDDEN`, `NOT_FOUND`, `DEMAND_SWITCH_REQUIRED` and server scenario-engine codes map as in design "Write failures" (the latter logged as `VALIDATION_DRIFT`, codes only).
    - _Requirements: 5.5, 5.6, 5.7, 5.8, 5.9, 11.1, 11.2, 11.3, 15.15, 15.16, 24.13, 24.14_

  - [x] 9.12 Implement `session/effect-runner.ts` and `session/store.tsx`
    - The runner performs every `Effect`: Api_Client `send` with `idempotencyKey` (G-07), `fetchArtifact(url, schema)` as the only `fetch` (no credentials, no custom headers, URL never logged or stored, `RoadsFeatureCollectionSchema` for `roads`), `announce`, `editorLog` to the Client_Logger, `editor.runGate` and `map.view` bus writes, Camera_Store writes through `cameraWriter`, poll timers through `nextPollDelay`, and the `loadToken` check that drops late responses.
    - `store.tsx`: `EditorStoreProvider` with `useReducer` over `reduce` and the runner, `useEditorState` and `useDispatch`, `ControlAvailability` from `useCan` so a role change re-renders.
    - _Requirements: 1.6, 6.5, 13.1, 13.2, 13.3, 15.13_

  - [x] 9.13 Write property test for save request lineage
    - **Property 24: Save requests carry the loaded lineage and demand**
    - **Validates: Requirements 5.5, 11.2, 24.14**

  - [x] 9.14 Write property test for the unsaved-changes flag
    - **Property 28: "Unsaved changes" means the patch set differs from the loaded one**
    - **Validates: Requirements 11.5**

  - [x] 9.15 Write property test for Read_Only_Mode
    - **Property 29: Read_Only_Mode records nothing and keeps unsaved work after a role change**
    - **Validates: Requirements 15.8, 15.14**

  - [x] 9.16 Write reducer example tests for load and save
    - Explicit effect lists for: a full load, a 1.3 revision mismatch, an artifact failure with "Retry", a 13.3 parse failure, a save 201, a 409 then "Save as branch", a 409 then "Reload latest version", a 403 keeping the draft, a manual retry reusing the key, the effect runner dropping a late response.
    - _Requirements: 1.3, 1.8, 5.7, 5.8, 11.1, 11.2, 11.3, 13.3, 15.15_

- [x] 10. Map overlay
  - [x] 10.1 Implement `map/map-port.ts`, `map/layer-ids.ts` and the `FakeMap` test double
    - `MapPort` as in design, the `ed-*` source and layer IDs, and `map/testing/fake-map.ts` implementing `MapPort` in jsdom (records sources, layers with their `beforeId`, feature state and images; `addImage` throws on an existing ID, like MapLibre).
    - _Requirements: 1.4, 13.1_

  - [x] 10.2 Implement the network sources in `map/sources.ts`
    - `edgeSourceData` (`fid` = `edgeId`, `canonical`, `editable` = `inStudyArea`), `junctionSourceData`, `stopSourceData`, `changeSourceData(ctx, eff, patch, proposalOpIds)` (one feature per changed canonical edge, coordinates reversed for `ONE_WAY_REVERSE`, `TWO_WAY` double arrow, `label` `'proposal'` or `'user'`) and `routeSourceData`. WGS84 `[lon, lat]` only; new objects on every call.
    - _Requirements: 1.4, 1.9, 2.6, 2.7, 17.6, 17.7_

  - [x] 10.3 Write property test for overlay sources
    - **Property 19: Overlay sources mirror the network and the changes**
    - **Validates: Requirements 1.4, 2.6, 17.6, 17.7**

  - [x] 10.4 Implement `map/layers.ts`, `map/images.ts` and `map/feature-state.ts`
    - `networkLayers()` returning `LayerPlan[]` for `ed-edges`, `ed-changes`, `ed-routes`, `ed-junctions`, `ed-stops` and `ed-preview` as in the sources table (dashed and solid variants as filtered layers), and `firstSymbolLayerId(style)`. Line and fill layers are placed before the first `symbol` layer; symbol layers on top.
    - `images.ts`: arrow, double arrow, signal, bus stop, diamond, ▶/◀ and the 16 × 16 hatch drawn on `OffscreenCanvas` (fallback canvas), SDF for single-color glyphs, `pixelRatio: 2`, each add guarded by `hasImage`, re-registered on every `style.load`.
    - `featureStateDiff(prev, next)` (pure) for `selected` and `issue`.
    - _Requirements: 2.6, 6.3, 7.4_

  - [x] 10.5 Implement `map/NetworkOverlay.tsx` and `map/interactions.ts`
    - Add every source with `promoteId: 'fid'` (base sources `setData` once per load, derived sources on every change), add layers through the plan, apply feature-state diffs, remove layers and sources on unmount.
    - Clicks: `lookupFeature(featureIndex, [lng, lat], 15)`; `null` clears the selection and announces "No road segment or intersection here."; a foreign `networkRevisionId` shows the mismatch message; edge matches normalized to the canonical edge. "Show on map" fits the camera to the affected features.
    - _Requirements: 1.4, 6.3, 8.1, 8.2, 8.3_

  - [x] 10.6 Write overlay unit tests with `FakeMap`
    - Every source has `promoteId: 'fid'`; every line and fill layer has the first symbol layer as `beforeId`; a second `style.load` re-registers images without an `addImage` error; an SUMO ID such as `-123#1` gets feature state; unmount removes everything.
    - _Requirements: 1.4, 2.6, 6.3, 8.1, 8.2, 8.3_

- [x] 11. Panels: feature list, Inspector, direction, signal, transit and issues
  - [x] 11.1 Implement `featureListEntries` and `inspectorControls` and `panels/FeatureList.tsx`
    - Pure functions in `session/editor-state.ts`: in-study-area canonical edges and junctions labeled with the street name or ID, case-insensitive filter; direction controls only for canonical, in-study-area edges with `direction.*` available, signal controls for signalized junctions, none in Area_Mode.
    - `FeatureList.tsx`: labeled search input and `listbox`; arrow keys move, Enter selects, centers and highlights; Escape anywhere in the editor clears the selection and focuses the list.
    - _Requirements: 8.4, 8.5, 8.7, 19.13, 25.5_

  - [x] 11.2 Write property test for the feature list and Inspector controls
    - **Property 20: Only in-study-area canonical features are listed and editable**
    - **Validates: Requirements 8.4, 19.13**

  - [x] 11.3 Implement `panels/DirectionControls.tsx`
    - Radio group "One-way (forward)", "One-way (reverse)", "Two-way" and "Reverse direction", disabled with "Two-way road segments cannot be reversed." while the effective state is two-way.
    - _Requirements: 2.1, 2.2, 2.3_

  - [x] 11.4 Implement `panels/SignalControls.tsx`
    - Phase table with base and effective durations, one integer input per phase labeled "Phase {phaseId} duration (seconds)", the total cycle length, and the inline "Phase duration must be a whole number from 1 to 300 seconds." with no event dispatched on invalid input.
    - _Requirements: 3.1, 3.3_

  - [x] 11.5 Implement `panels/TransitRouteEditor.tsx`
    - Base routes from `ctx.baseTransitRoutes` (`roads.transitRoutes`) and patch-set routes; "New bus route" with `newRouteId` and the local `routeDraft` until 2 stops; ordered stops with "Move up", "Move down", "Remove"; stops only from `transitStopIds` through map selection or a stop list, with "This stop is already on the route."; "Headway (minutes)" accepting integers 1 to 120; "Remove route". No stop creation control.
    - _Requirements: 4.1, 4.2, 4.3, 4.5, 4.6, 4.7, 4.10_

  - [x] 11.6 Implement `panels/Inspector.tsx`
    - Type "Road segment" or "Intersection", street name, ID and Effective_Network state; renders DirectionControls, SignalControls or TransitRouteEditor from `inspectorControls`; the 3.6 note for unsignalized intersections; the 19.14 note for features outside the study area box; details only in Read_Only_Mode.
    - _Requirements: 3.6, 8.6, 15.6, 19.14_

  - [x] 11.7 Implement `panels/IssueList.tsx` and `panels/issue-text.ts`
    - One row per issue with the severity word and icon shape, `editor.issue.<CODE>` text with `{roadSegment}`, `{intersection}`, `{route}`, `{stop}` resolved from `roads.geojson` names (IDs as fallback), and "Show on map". The engine `message` is never rendered (ED-14). The `TRIPS_MAY_REROUTE` text of 12.2.
    - _Requirements: 6.1, 6.2, 6.3, 7.4, 12.2_

  - [x] 11.8 Implement `panels/ReadOnlyBanner.tsx`, `panels/RunGateNotice.tsx` and the disclosure labels
    - ReadOnlyBanner above the Inspector and the role-changed notice; RunGateNotice with the 6.6 reason text beside the slot it is told about; "Synthetic demand" with the `demandRevisionId` and "Planned changes, not simulated" with no traffic values.
    - _Requirements: 6.6, 12.3, 12.4, 15.9, 15.14_

  - [x] 11.9 Write per-role component tests for the editing panels
    - With `FakeMap` and MSW over the Zona Río fixture, one test per Role (`simtj-admin`, `simtj-scenario-admin`, `simtj-scenario-runner`, `simtj-3d-player`) asserting presence or absence of every editing control and the published Run_Gate `visible` and reason; focus order feature list, Inspector, issue list, save controls in both modes; every input has a visible label with its unit; Escape returns focus to the list.
    - _Requirements: 7.1, 7.2, 8.5, 8.7, 15.6, 15.7, 15.11, 15.17, 16.6_

- [x] 12. Save controls, conflict and the unsaved-changes guard
  - [x] 12.1 Implement `panels/Toolbar.tsx` and the undo shortcuts
    - "Undo", "Redo", "Unsaved changes" text, "Save as new version" disabled with "Fix N errors before saving." while invalid and with every editing control while a save is in flight. Ctrl+Z, Ctrl+Shift+Z (Cmd on macOS) on the editor root, ignored inside `input`, `textarea` and `contenteditable` (ED-11).
    - _Requirements: 5.2, 5.3, 5.9, 6.4, 11.5_

  - [x] 12.2 Implement `panels/ConflictDialog.tsx`
    - Shell ConfirmDialog with "Reload latest version", "Save as branch" and "Keep editing"; "Reload latest version" asks "Discard your unsaved changes?" first.
    - _Requirements: 11.1, 11.2, 11.3_

  - [x] 12.3 Implement `session/unsaved-guard.tsx`
    - **Done in the feature; app activation awaits G-08.** `beforeunload` and the `useBlocker` prompt (patch set and Zone_Draft) are tested under `createMemoryRouter` (`session/unsaved-guard.test.tsx`). In the app the prompt renders once web-shell-agent mounts `createBrowserRouter` (in progress); `contract-prerequisites.test.ts` flips then.
    - `useBlocker` with the ConfirmDialog "Leave without saving? Your changes will be lost." and "Stay" focused, and a `beforeunload` listener registered only while unsaved changes or `zoneDraftDirty` exist and the session is not read-only (G-08). In Area_Mode only the Zone_Draft counts.
    - _Requirements: 11.6, 11.7, 15.8, 20.17_

  - [x] 12.4 Write component tests for save, conflict and the guard
    - MSW flows: save 201 loads the new version and announces; 409 shows the dialog and "Save as branch" sends a new key; 403 keeps the draft; a retryable 503 "Try again" re-sends the same `Idempotency-Key`; `DEMAND_SWITCH_REQUIRED` shows its message; Ctrl+Z inside a number input does not undo; route change asks to leave; `beforeunload` is registered and removed with the flag.
    - _Requirements: 5.6, 5.7, 5.8, 11.1, 11.2, 11.6, 11.7, 15.15, 24.13_

- [x] 13. Checkpoint: core editing
  - Run `pnpm --filter @simtj/web test`, `pnpm --filter @simtj/web typecheck`, `pnpm --filter @simtj/web lint` and `pnpm --filter @simtj/scenario-engine test`. Ensure all pass, and ask the user if questions arise.

- [x] 14. Proposal_Review_Panel
  - [x] 14.1 Implement `proposals/proposal-preview.ts` and `proposals/merge-summary.ts`
    - `buildProposalPreview(loaded, proposal, candidateId)` = `{ schemaVersion: CURRENT_SCHEMA_VERSION.PatchSet, baseNetworkRevisionId: loaded.baseNetworkRevisionId, operations: mergeCandidateOperations(loaded.operations, candidate.operations) }`, not normalized, with `mergeCandidateOperations` and `operationTargetKey` imported from `@simtj/contracts`; `networkMismatch` from the candidate's `baseNetworkRevisionId`.
    - `mergeSummary(source, candidate)` and `approveControlState({ allowed, validation, networkMismatch })` returning `absent`, `disabled` with `editor.proposal.networkMismatch`, `disabled` with `editor.proposal.invalid` and the `ERROR` count, or `enabled`.
    - _Requirements: 17.7, 17.9, 17.13, 17.14, 17.15, 17.24, 17.25, 17.26_

  - [x] 14.2 Write property test for the Proposal_Preview merge
    - **Property 55: The Proposal_Preview is the contract merge, and the summary counts add up**
    - **Validates: Requirements 17.7, 17.24, 17.26**

  - [x] 14.3 Write property test for the approve control
    - **Property 23: "Approve as new version" follows its rule table**
    - **Validates: Requirements 17.9, 17.13, 17.14, 17.15**

  - [x] 14.4 Extend `session/reduce.ts`: planning, preview and approval
    - Planning request with `areaId`, `sourceScenarioVersionId`, `goal`, `locale` and `note`, then status polls through `nextPollDelay`; `FAILED` or an envelope shows the error and no candidate. "Preview" builds and validates the merged preview against the same Network_Context; editing events are ignored while open; "Close preview" restores nothing because nothing changed; "Approve" sends `proposals.approve` with `{ expectedHeadVersionId }` under an approval attempt key; success closes the preview, loads the version and announces; errors keep the preview, `VERSION_CONFLICT` adds "Reload latest version".
    - _Requirements: 17.3, 17.4, 17.7, 17.8, 17.10, 17.11, 17.12, 17.17, 17.18, 17.19, 17.20_

  - [x] 14.5 Write property test for preview open and close
    - **Property 30: Opening and closing a preview is a no-op for the user's work**
    - **Validates: Requirements 17.7, 17.10, 17.11, 17.12**

  - [x] 14.6 Implement `proposals/ProposalReviewPanel.tsx`
    - Rendered only with `proposal.ask`; goal select over the five goals, optional note, "Ask for AI suggestions"; each candidate with `rationale`, `assumptions`, `risks`, the Expected_Direction as text and "AI-suggested, not simulated"; "Preview", `ed-preview` drawing through `changeSourceData(…, candidateOpIds)`, the `editor.proposal.mergeSummary` text, "Close preview"; "Approve as new version" only with `proposal.approve`, with its ConfirmDialog naming the candidate, merged operation count and parent `versionId`, the merge summary and "Cancel" focused. Editing controls and "Save as new version" are not rendered while a preview is open.
    - _Requirements: 17.2, 17.5, 17.6, 17.10, 17.13, 17.14, 17.15, 17.16, 17.21, 17.24_

  - [x] 14.7 Write component tests for the Proposal_Review_Panel
    - One test per Role for the panel and "Approve as new version"; the merge summary text in panel and dialog; a candidate replacing `SET_EDGE_DIRECTION` with `REVERSE_DIRECTION` on one edge shows one replaced operation; MSW 403, 400, 404 and 409 approval errors keep the preview; a failed planning request shows no candidate.
    - _Requirements: 17.4, 17.19, 17.20, 17.23, 17.24_

- [x] 15. Area_Mode and Create_Scenario_Dialog
  - [x] 15.1 Implement `area-mode/create-scenario.ts`
    - `createControlState` in the design order (`noDemand`, `inFlight`, `nameRequired`, `demandRequired`, `enabled`) and `toCreateScenarioRequest(name, areaId, demandRevisionId)` returning exactly `{ name: name.trim(), areaId, demandRevisionId }`.
    - _Requirements: 25.10, 25.11, 25.12, 25.19_

  - [x] 15.2 Write property test for the "Create" state
    - **Property 56: "Create" is enabled exactly when the dialog is complete**
    - **Validates: Requirements 25.10, 25.11, 25.19**

  - [x] 15.3 Extend `session/reduce.ts`: Area_Mode load and scenario creation
    - Area_Mode load: `GET /areas/{areaId}`; not `READY` stops with the status text and no overlay; otherwise network artifacts with the 1.2 to 1.4, 1.8 and 1.9 checks, the newest `READY` zone set as Active_Zone_Set, and `initialDemandDraft({ odInputs: null, seed: 0, … })`. The Run_Gate is published hidden.
    - Create scenario: revisions from `demandRevisions.list?zoneSetRevisionId=`; "Create" starts a `createScenario` attempt with `scenarios.create`; 201 sets the route to `?scenarioId=…&versionId=v000001` and announces `editor.createScenario.done`; 400 places field errors by path; any other envelope keeps the inputs and offers "Retry" only when retryable.
    - _Requirements: 25.1, 25.2, 25.5, 25.6, 25.9, 25.12, 25.13, 25.14, 25.15_

  - [x] 15.4 Implement `area-mode/AreaModeBanner.tsx` and `area-mode/CreateScenarioDialog.tsx`
    - The `editor.areaMode.banner` above the Inspector; "Create scenario" only with `scenarioVersion.save` and a `READY` study area; the dialog with "Scenario name", the radio group labeled `editor.createScenario.demandOption`, the Synthetic_Demand_Banner, "Cancel" and "Create" with its reason linked by `aria-describedby`; focus to the name on open, trapped, Escape cancels, focus returns on close. Toolbar, Proposal_Review_Panel and Demand_Switch_Control are not mounted in Area_Mode.
    - _Requirements: 25.3, 25.4, 25.5, 25.7, 25.8, 25.9, 25.16, 25.17_

  - [x] 15.5 Write component tests for Area_Mode
    - One test per Role for "Create scenario" in Area_Mode; the banner and the absent editing controls; the exact 25.12 request body; MSW 201 navigates to `v000001`; 400 places field errors; 403, 404 and 409 keep the inputs; a non-`READY` area shows the status text and no overlay.
    - _Requirements: 25.2, 25.3, 25.5, 25.12, 25.13, 25.14, 25.15, 25.20_

- [x] 16. Study_Area_Selector
  - [x] 16.1 Implement `study-area/box-draft.ts`
    - `BoxDraft`, `NUDGE_STEP`, `NUDGE_STEP_LARGE`, `COORD_DECIMALS`, `boxFromCorners`, `nudgeBox`, `resizeBox` (east and north edges, keeping at least one step), `boxDraftToPolygon` (counterclockwise from the south-west corner), `polygonToBoxDraft` (through `isAxisAlignedBox` and `boxExtent` from `@simtj/geospatial`), `roundCoord` and `formatCorner` (6 decimals).
    - _Requirements: 18.4, 18.5, 18.6, 18.7, 18.26_

  - [x] 16.2 Write property test for the Box_Draft round trip
    - **Property 37: Box_Draft and Box_Polygon round-trip**
    - **Validates: Requirements 18.26**

  - [x] 16.3 Write property test for box corners, nudges and resizes
    - **Property 38: Box corners, nudges and resizes keep the box well formed**
    - **Validates: Requirements 18.4, 18.6, 18.7**

  - [x] 16.4 Write property test for the imported Box_Validator
    - **Property 35: The Box_Validator matches the reference model**
    - **Validates: Requirements 18.24**

  - [x] 16.5 Write property test for contained boxes
    - **Property 36: Boxes inside an accepted box are accepted**
    - **Validates: Requirements 18.25**

  - [x] 16.6 Implement `study-area/area-status.ts` and extend `session/reduce.ts` for study areas
    - Read `fixtureBoundary.get` once; run `validateStudyAreaBox(boxDraftToPolygon(draft), fixtureBoundary, maxStudyAreaKm2)` on every Box_Draft change; "Prepare network" state (invalid, empty name, in flight); `areas.create` with `{ name, boundary }` under an attempt key; `areas.get` polls with status announcements; `FAILED` with `failure.code` and reason counts; server `/boundary` field errors shown even when the local result was valid; `READY` announces "Network ready" and offers "Open study area" to `?areaId=`.
    - _Requirements: 18.9, 18.14, 18.16, 18.17, 18.18, 18.19, 18.20, 18.21, 18.22_

  - [x] 16.7 Implement `study-area/StudyAreaSelector.tsx`, `study-area/BoxHandle.tsx` and `map/BoxLayer.tsx`
    - `boxSourceData` in `map/sources.ts` and `boxLayers()` in `map/layers.ts` (`ed-fixture-dim`, `ed-fixture-outline` "Zona Río curated area", `ed-box-valid` solid, `ed-box-invalid` dashed red). Selector only with `studyArea.prepare`: pointer down and up set corners; the four labeled corner inputs; size text; messages of 18.10 to 18.13; the comparability note.
    - `BoxHandle`: focusable `role="group"` named "Study area box" with the corners in its description; arrow keys nudge, Shift+arrow resizes, Ctrl or Cmd uses the large step, `preventDefault` so the map never pans; keyboard help announced on focus.
    - _Requirements: 18.2, 18.3, 18.4, 18.5, 18.6, 18.7, 18.8, 18.10, 18.11, 18.12, 18.13, 18.15, 18.23_

  - [x] 16.8 Write the box parity fixture test and study area component tests
    - Done on the editor side (14 boundaries). The geo half, `checkCreateAreaBoundary` over the same file, is the G-04 request to geo-agent.
    - `study-area/__fixtures__/boundaries.json` with at least 10 boundaries, including the Fixture_Boundary and one box per code, with the expected codes committed; `validateStudyAreaBox` returns them (geo runs the same file through `checkCreateAreaBoundary`, G-04). Component tests: absent for denied roles; MSW 202 → polls → `READY`; `FAILED` with `PREPARATION_TASK_FAILED`; a server `/boundary` error after a valid local check.
    - _Requirements: 18.2, 18.19, 18.20, 18.22, 18.27_

- [x] 17. Zones
  - [x] 17.1 Implement `zones/active-zone-set.ts`
    - `chooseActiveZoneSet({ userChoice, versionDemandZoneSet, readyPointers })`: user choice, else the demand revision's zone set, else the newest `READY` pointer by `createdAt`, else `null`.
    - _Requirements: 19.1_

  - [x] 17.2 Write property test for the Active_Zone_Set
    - **Property 39: The Active_Zone_Set follows its precedence**
    - **Validates: Requirements 19.1**

  - [x] 17.3 Implement the zone sources and layers and `map/ZoneLayer.tsx`
    - `zoneSourceData` and `gatewaySourceData` in `map/sources.ts` (diamond and ▶/◀ at the polyline end closer to the box ring) and `zoneLayers()` in `map/layers.ts` (`ed-zones-*`, `ed-gateways`, `ed-traffic-input`). `ZoneLayer.tsx` with the 19.7 legend; no Zone_Layer on a manifest network mismatch.
    - _Requirements: 19.2, 19.5, 19.6, 19.7, 19.8, 21.5_

  - [x] 17.4 Write property test for zone and gateway sources
    - **Property 40: Zone and gateway sources mirror the zone set**
    - **Validates: Requirements 19.5, 19.8, 21.5**

  - [x] 17.5 Implement `zones/zone-draft.ts`
    - `ZoneDraftZone`, `ZoneDraft`, `zoneDraftFromZoneSet`, `VertexOp` and `applyVertexOp` (at least 3 distinct vertices, `MIN_VERTICES`, `OUT_OF_RANGE`), `setZoneKind` (clears gateways for INTERNAL), `newZoneId(taken, random)`, `toCreateZoneSetRequest` (closes each ring) and `zoneDraftEquals`.
    - _Requirements: 20.3, 20.4, 20.5, 20.7, 20.8, 20.10, 20.17_

  - [x] 17.6 Write property test for the Zone_Draft round trip
    - **Property 41: A Zone_Draft round-trips to the stored zones**
    - **Validates: Requirements 20.3**

  - [x] 17.7 Write property test for vertex edits and zone kinds
    - **Property 42: Vertex edits keep a polygon, and internal zones have no gateways**
    - **Validates: Requirements 20.7, 20.10**

  - [x] 17.8 Write property test for generated route and zone IDs
    - **Property 9: Generated route and zone IDs are fresh**
    - **Validates: Requirements 4.1, 20.8**

  - [x] 17.9 Implement `zones/zone-errors.ts`
    - `zoneSetErrorRows(fieldErrors, draft)`: one row per field error, zone name from `/zones/features/{i}`, catalog key per code, no zone name for a path without an index.
    - _Requirements: 20.12_

  - [x] 17.10 Write property test for zone set field errors
    - **Property 43: Zone set field errors are listed by zone name**
    - **Validates: Requirements 20.12**

  - [x] 17.11 Extend `session/reduce.ts`: zone reads, choice and the Zone_Draft
    - Version-mode zone reads (demand revision → `zoneSetRevisionId`, zone set, `zonesGeojson`), "This study area has no zone set yet." without a `READY` pointer, "Choose zone set", failures kept in the zone panel only; Zone_Drawing_Tool events changing only `state.zones`; `zoneSets.create` under an attempt key; 201 sets the new Active_Zone_Set and announces; 400 rows; `NETWORK_NOT_READY` and other errors; events ignored while a zone save is in flight.
    - _Requirements: 19.1, 19.2, 19.3, 19.12, 19.15, 19.16, 20.11, 20.12, 20.13, 20.14, 20.16, 20.18_

  - [x] 17.12 Implement `zones/ZoneList.tsx`, `zones/ZoneDrawingTool.tsx` and `zones/VertexListEditor.tsx`
    - Vertex drag on the map is `map/ZoneVertexLayer.tsx` (handles, 12 px hit test, one `move` operation on pointer up; tested on a FakeMap in `zones/ZoneVertexDrag.test.tsx`). The gateway list is `gatewayCandidateEdges` within the manifest's Gateway_Tolerance (default 15 m).
    - ZoneList for every role: name, kind text, source and sink counts, each Gateway_Edge's name with its Traffic_Input state, Enter highlights, fits and announces, "Zone set {id}" with "Choose zone set".
    - ZoneDrawingTool only with `zones.draw`: "Draw zone" by map clicks, vertex drag, "Zone name" and "Zone kind", "Link gateway road segment" from the Spatial_Lookup or from `gatewayCandidateEdges` (G-04), "Delete zone", "Save zone set", "Unsaved zone changes". VertexListEditor with "Vertex {n} longitude/latitude" inputs, "Move up", "Move down", "Remove".
    - _Requirements: 19.4, 19.9, 19.10, 19.11, 19.12, 20.2, 20.4, 20.5, 20.6, 20.8, 20.9, 20.16, 20.17, 20.19, 21.6_

  - [x] 17.13 Write zone component tests
    - One test per Role on the Zona_Rio_Zone_Fixture for the Zone_Layer, Zone_List and Zone_Drawing_Tool; one stubbed 400 per Zone_Validator code naming the zone; the Zone_Layer sends only the allowed reads; a zone read failure keeps the Network_Overlay.
    - _Requirements: 19.4, 19.15, 19.16, 19.17, 20.2, 20.21_

- [x] 18. Demand
  - [x] 18.1 Implement `demand/logic/demand-draft.ts`, `time-profile.ts` and `traffic-inputs.ts`
    - `OdRow`, `DemandDraft`, `DEFAULT_TIME_PROFILE` (25200, 28800, 900, [0.2, 0.3, 0.3, 0.2]), `initialDemandDraft`, `toCreateDemandBuildRequest` (the five fields only, no `rowKey`, row order); `cellTripTotal` and `sliceLabels` (HH:MM of simulation time); `setTrafficInputFlags` and `trafficInputState`.
    - _Requirements: 21.2, 21.4, 22.6, 22.7, 22.8, 22.21_

  - [x] 18.2 Write property test for the initial Demand_Draft
    - **Property 44: The Demand_Draft starts from the matching revision or the defaults**
    - **Validates: Requirements 21.2**

  - [x] 18.3 Write property test for Traffic_Input flags
    - **Property 45: Traffic_Input checkboxes set exactly one state per edge**
    - **Validates: Requirements 21.4**

  - [x] 18.4 Implement `demand/logic/validate-demand-draft.ts`
    - Schema layer `parseContract('CreateDemandBuildRequest')` returning only schema issues on failure (`OD_BUS_NOT_ALLOWED` by field code, else `VALIDATION_ERROR`, duplicate cells at `/odMatrix/{k}`); otherwise builder checks 1 and 3 to 13 in order with the codes and paths of the design table, Source and Sink_Edges per `effective_zones`, checks 12 and 13 skipping unknown zones.
    - _Requirements: 21.8, 22.10, 22.11, 22.12, 22.13, 22.14, 22.15, 22.16, 22.37_

  - [x] 18.5 Write property test for injected demand defects
    - **Property 46: One injected demand defect yields the builder's code and path**
    - **Validates: Requirements 21.8, 22.10, 22.11, 22.12, 22.13, 22.14, 22.15, 22.16, 22.31, 22.37**

  - [x] 18.6 Write property test for valid demand drafts
    - **Property 47: Valid demand drafts have no errors in any order**
    - **Validates: Requirements 22.32**

  - [x] 18.7 Write the shared demand-drafts fixture test
    - Every case under `DEMAND_DRAFT_FIXTURES_DIR` (from `contracts-agent`) through `validateDemandDraft`: schema-layer code and paths when the schema rejects, builder `{ code, path }` otherwise, no `ERROR` for `null`; includes `od-duplicate-key`, `slice-not-minute-aligned`, `slice-count-mismatch` and `od-bus`.
    - _Requirements: 22.35_

  - [x] 18.8 Implement `demand/logic/class-totals.ts`
    - `classTotals(odMatrix, timeProfile)` per Vehicle_Class with `vehiclesPerHour` and `trips` (`null` when the window is not a multiple of 3600).
    - _Requirements: 22.18_

  - [x] 18.9 Write property test for class totals
    - **Property 48: Per-class trip totals add up**
    - **Validates: Requirements 22.18, 22.33**

  - [x] 18.10 Write property test for the build request
    - **Property 49: The build request holds exactly the five input fields**
    - **Validates: Requirements 22.21**

  - [x] 18.11 Implement `demand/logic/desire-lines.ts` and `desire-line-width.ts`
    - `MIN_DESIRE_LINE_WIDTH_PX = 1`, `MAX_DESIRE_LINE_WIDTH_PX = 12`, `desireLineWidth`, `deriveDesireLines` (sum per ordered pair over selected classes, `through` for two Surrounding_Zones, same-zone group, `lineId` encoded for `promoteId`), `zoneCentroid`, `sortDesireRows` (ties by `lineId`) and `desireTableRows`.
    - _Requirements: 23.1, 23.2, 23.7, 23.8, 23.9_

  - [x] 18.12 Write property test for desire line width monotonicity
    - **Property 50: Desire line width is monotone in volume**
    - **Validates: Requirements 23.12**

  - [x] 18.13 Write property test for zero and maximum volume
    - **Property 51: Zero volume draws nothing, and the largest volume draws the widest line**
    - **Validates: Requirements 23.13**

  - [x] 18.14 Write property test for width bounds
    - **Property 52: Desire line widths stay inside their bounds**
    - **Validates: Requirements 23.14**

  - [x] 18.15 Write property test for desire line conservation
    - **Property 53: Desire lines conserve volume and match the table**
    - **Validates: Requirements 23.1, 23.2, 23.4, 23.7, 23.9, 23.15**

  - [x] 18.16 Write property test for table sorting
    - **Property 54: Table sorting is a sorted permutation that toggles**
    - **Validates: Requirements 23.8**

  - [x] 18.17 Write `demand/logic/purity.test.ts`
    - Fails on any `react`, `react-dom`, DOM global, `fetch` or `src/shared/api` import under `demand/logic/` (ED-7).
    - _Requirements: 22.9_

  - [x] 18.18 Extend `session/reduce.ts`: demand draft, build and switch
    - Demand events change only `state.demand`: draft init from `odInputs`, Traffic_Input changes with announcements, OD rows, Time_Profile and seed edits, `validateDemandDraft` on every change; "Build demand" with `demandBuilds.create` under an attempt key, `demandBuilds.get` polls and status announcements, `FAILED` and envelope mapping (top-level `OD_BUS_NOT_ALLOWED` and mixed `VALIDATION_ERROR` mapped by field code), `READY` offering the revision. Demand switch with `versions.demandSwitch` `{ expectedHeadVersionId, demandRevisionId }`, disabled while unsaved, success loads the version, `DEMAND_REVISION_UNCHANGED`, `VERSION_CONFLICT` and other errors.
    - _Requirements: 21.2, 21.9, 21.10, 22.9, 22.21, 22.22, 22.23, 22.24, 22.25, 22.26, 22.27, 24.7, 24.8, 24.9, 24.10, 24.11, 24.12_

  - [x] 18.19 Implement `demand/TrafficInputEditor.tsx`, `demand/OdTableEditor.tsx` and `demand/SyntheticDemandBanner.tsx`
    - TrafficInputEditor with "Traffic enters (source)" and "Traffic leaves (sink)" for `demand.edit`, text state otherwise. OdTableEditor as a native `<table>` with `<th scope="col">`, zone selects by name, class select without `bus` (`bicycle` only where enabled), vehicles-per-hour inputs named "{origin} to {destination}, {class}, vehicles per hour", Time_Profile inputs, shares total, default note, "Random seed", per-class totals, issue list; text cells without `demand.edit`. Sticky SyntheticDemandBanner for every role.
    - _Requirements: 21.3, 21.6, 21.7, 21.11, 22.2, 22.3, 22.4, 22.5, 22.6, 22.7, 22.8, 22.17, 22.18, 22.19, 22.28, 22.29_

  - [x] 18.20 Implement `map/DesireLineLayer.tsx` and `demand/DesireLineTable.tsx`
    - `desireLineSourceData` in `map/sources.ts` (`widthPx`, `bearing`, `through`) and `desireLineLayers()` in `map/layers.ts` (`ed-desire-solid`, `ed-desire-dashed`, `line-offset` by width, SDF arrowhead, selection). Legend, "Vehicle classes shown" filter, sortable table with Enter or Space on headers, same-zone row group, Enter on a row highlights the line. Read-only for every role.
    - _Requirements: 23.2, 23.3, 23.4, 23.5, 23.6, 23.7, 23.8, 23.9, 23.10, 23.11_

  - [x] 18.21 Implement `demand/DemandBuildPanel.tsx` and `demand/DemandSwitchControl.tsx`
    - "Build demand" disabled with "Fix {count} errors before building demand.", status texts, failure display, the `READY` revision offer. "Current demand: {id} (synthetic)" for every role; for `demand.edit` the revision list, the comparability warning, the ConfirmDialog with "Cancel" focused and focus returned to "Change demand revision", disabled with `editor.demandSwitch.unsaved`.
    - _Requirements: 22.20, 22.22, 22.23, 22.24, 22.25, 22.26, 24.2, 24.3, 24.4, 24.5, 24.6, 24.7, 24.15_

  - [x] 18.22 Write demand component tests
    - One test per Role for the Demand_Switch_Control, Traffic_Input_Editor and OD_Table_Editor; MSW build 202 → polls → `READY`; `FAILED` with `DEMAND_TRIP_CAP_EXCEEDED`; `ZONE_SET_NOT_READY`; a top-level `OD_BUS_NOT_ALLOWED` envelope; a switch with `DEMAND_REVISION_UNCHANGED` and with `VERSION_CONFLICT`; the Zona Río demand fixture drives the desire line and OD table examples.
    - _Requirements: 21.7, 22.24, 22.25, 22.28, 22.36, 24.10, 24.11, 24.12, 24.16_

  - [x] 18.23 Write property test for demand and zone slice isolation
    - **Property 31: Demand and zone editing stay in their own slice**
    - **Validates: Requirements 20.18, 21.10, 22.26, 22.27, 22.34**

- [x] 19. Deletion handling, catalog keys, accessibility, wiring and cross-cutting checks
  - [x] 19.1 Extend `session/reduce.ts`: mid-session `NOT_FOUND` for a project under deletion
    - A 404 `NOT_FOUND` on any project route after load (save, poll, create, build, approval, zone set, study area, switch) stops every poll of the session, keeps every draft in state, shows the Error_Presenter copy with the `correlationId` and offers no "Retry" (ED-17). A 404 at load keeps the 15.16 outcome. Add the reducer example test that a mid-session `NOT_FOUND` stops polls.
    - _Requirements: 15.16, 25.15_

  - [x] 19.2 Write `catalog-keys.ts` and the catalog key test
    - `EDITOR_MESSAGE_KEYS` typed as `MessageKey[]`, listing every key the feature uses. `catalog-keys.test.ts` asserts each key exists with a non-empty value in both `en-US.json` and `es-MX.json`, that both values have the same placeholder set, and that `en-US` values of the quoted requirement strings match (sampled table per requirement). Missing keys go into the G-05 request; this task writes no catalog value.
    - _Requirements: 6.2, 12.2, 17.24, 22.17, 25.3_

  - [x] 19.3 Implement and test the accessibility text twins
    - Confirm every map view has its text twin wired (feature list, Zone_List, Desire_Line_Table, issue list, Vertex_List_Editor, box corner inputs) and that state is carried by text or shape as well as color. axe-core in jsdom (every rule except `color-contrast`) on the editor view with the Zona Río fixture, Read_Only_Mode, Study_Area_Selector, Zone_Drawing_Tool with Vertex_List_Editor, OD table, Desire_Line_Table and Proposal_Review_Panel, failing on `serious` or `critical`.
    - _Requirements: 7.2, 7.3, 7.4, 7.6, 15.12, 20.19, 21.11, 22.29_

  - [x] 19.4 Wire `index.tsx`
    - `EditorEntry` mounts `EditorStoreProvider`, the unsaved guard, the overlay layers through `useMap()`, and the panels by mode and view in the fixed DOM order (feature list, Inspector, issue list, save controls), with the ReadOnlyBanner, AreaModeBanner, Proposal_Review_Panel, Study_Area_Selector, zone and demand panels.
    - _Requirements: 7.1, 15.11, 25.4_

  - [x] 19.5 Write property test for unmodified network data
    - **Property 18: The loaded network data is never modified**
    - **Validates: Requirements 2.7**

  - [x] 19.6 Write property test for idempotency keys
    - **Property 25: One idempotency key per attempt**
    - **Validates: Requirements 5.6, 11.2, 17.17, 18.16, 20.11, 22.21, 24.8, 25.12**

  - [x] 19.7 Write property test for failed and in-flight writes
    - **Property 26: Failed or in-flight writes never change the user's work**
    - **Validates: Requirements 5.8, 5.9, 15.15, 17.19, 17.20, 20.16, 25.14, 25.15**

  - [x] 19.8 Write property test for request methods
    - **Property 27: Requests never modify stored resources**
    - **Validates: Requirements 11.4, 19.15, 20.15**

  - [x] 19.9 Write property test for log content
    - **Property 32: Logs carry no user text, values or URLs**
    - **Validates: Requirements 13.4, 17.22, 22.30, 25.18**

  - [x] 19.10 Write the feature static checks
    - `static.test.ts` under `features/editor/` fails on: `fetch(` outside `session/effect-runner.ts`; a role read from route params, storage or a response body; a local grant table or `PERMISSION_MATRIX` copy; any `function operationTargetKey`, `mergeCandidateOperations` declaration or operation concatenation into a preview; a local Box_Validator instead of the `@simtj/geospatial` import; a direct `maplibre-gl` import; a sibling feature import.
    - _Requirements: 13.1, 15.1, 15.2, 17.25, 18.23_

  - [x] 19.11 Write the browser tests
    - `*.browser.test.tsx` under the feature (G-13): real MapLibre with a local style fixture checks sources, layer order before the first symbol layer, feature state on SUMO IDs, runtime images and line offset; axe with `color-contrast` on the editor views; ConfirmDialog focus trap and return for approval, demand switch and Create_Scenario_Dialog; BoxHandle arrow keys do not pan the map.
    - _Requirements: 7.5, 7.6, 17.21, 18.6, 24.15, 25.16_

  - [x] 19.12 Write the G3 flow test
    - `g3-flow.test.tsx` with MSW fakes and the Zona Río fixture: load a scenario version as Scenario Admin, set a direction, change a signal phase, create a transit route with 2 stops, see no `ERROR` issue, "Save as new version". Assert the `versions.create` body (`parentVersionId`, `expectedHeadVersionId`, `demandRevisionId`, normalized patch set with the three operation kinds), one `Idempotency-Key`, the 201 loads the new version, the parent version fake is unchanged, and no `PUT`, `PATCH` or `DELETE` was sent.
    - _Requirements: 2.1, 3.2, 4.1, 5.5, 5.7, 11.4_

- [x] 20. Performance measurements
  - [x] 20.1 Add the performance marks and `PERFORMANCE.md`
    - `performance.mark` and `measure` in the Effect_Runner and overlay for: network artifacts received to first overlay render, click to highlight, `validatePatchSet` duration, box size update, `validateDemandDraft` duration, and Zod parse time of `roads.geojson` and `feature-index.json`, reported through `editorLog` with `durationMs` only.
    - Marks are in and logged; `PERFORMANCE.md` records test-environment numbers (Vitest browser mode, headless Chromium, SwiftShader) and keeps every target a hypothesis. The production-build, 20-run numbers of 14.1 are human-run and still open.
    - `apps/web/src/features/editor/PERFORMANCE.md` with a row per measurement (date, browser, hardware, commit SHA, feature counts, value), each target (1,500 ms, 100 ms, 300 ms) labeled a hypothesis until a measured value sits beside it. The human-run production-build numbers are recorded in this file in the PR.
    - _Requirements: 14.1, 14.2, 14.3_

  - [x] 20.2 Write the `PERFORMANCE.md` check
    - `performance-doc.test.ts` fails when a target row has no measured value and is not labeled "hypothesis", or when a measured row lacks date, browser, hardware, commit SHA or feature counts.
    - _Requirements: 14.2, 14.3_

- [x] 21. Gate G3 checkpoint
  - On a clean clone, run `pnpm install --frozen-lockfile`, `pnpm build`, `pnpm test`, `pnpm lint`, `pnpm typecheck`, `pnpm --filter @simtj/scenario-engine test` and `pnpm --filter @simtj/web test:browser`. Confirm in the PR that the G3 flow test of task 19.12 passed: direction, signal and transit edits saved as an immutable scenario version, verified against MSW fakes with no deployment. Record the property count that ran, the axe violation counts, the benchmark output and the `PERFORMANCE.md` numbers as measured, and the negative checks of design "Negative checks". List every open request (G-03 to G-09, G-11 to G-14) and report what actually ran; E2E results only if `integration-owner`'s suite ran. Ensure all pass, and ask the user if questions arise.

- [x] 22. The network as SUMO understands it
  - [x] 22.1 Load, parse and fall back
    - Add the `networkGeometry` role to the artifacts endpoint, presign it with the other network roles, size-check it against `MAX_NETWORK_GEOMETRY_BYTES` before `JSON.parse`, parse it with `parseContract('NetworkGeometry', …)`, treat `NOT_FOUND` as an absent artifact and show the simplified-view note. Tests: reducer and Effect_Runner example tests (happy, invalid, oversize, absent, mismatch).
    - _Requirements: 26.1, 26.2, 26.8_
  - [x] 22.2 Lane, connection and junction-shape layers
    - Pure source builders and the zoom-aware layers: width in meters through an exponential base-2 `line-width`, junction polygons, internal connection lanes, separators, direction arrows, traffic-light connections, bus-only lanes, hidden closed and non-vehicle lanes with a switch, lane hover tooltip, selection of all lanes of an edge and of a junction polygon with its connections, map colors from the design tokens. Tests: source counts from the sample, width expression property test, FakeMap layer tests, browser test over the sample.
    - _Requirements: 26.3, 26.4, 26.5, 26.9_
  - [x] 22.3 Inspector, Feature_List and accessibility text
    - Lane count and per-lane details for a road segment, control type and turn movements for an intersection, the same information in the Feature_List option names, and axe over the view.
    - _Requirements: 26.6, 26.7, 26.9_
  - [x] 22.4 Performance rows
    - `editor.perf.parse.networkGeometry` and the test-environment rows of `PERFORMANCE.md` on the producer sample.
    - _Requirements: 26.8_
- [x] 23. Default synthetic demand in Area_Mode (D-15)
  - [x] 23.1 Add the Default_Demand_Panel and status reads
    - Region with heading, Synthetic_Demand_Banner, status text per `defaultDemand.status`, bounded polling every 3 s for 10 minutes with `announce()`, Error_Presenter on `FAILED`, the Message_Catalog keys of Requirement 27 in en-US and es-MX. Blocked on the `contracts-agent` PR (A-28).
    - _Requirements: 27.1, 27.2, 27.3, 27.14, 27.15_
  - [x] 23.2 Show the default assumptions
    - Read the demand revision and its `odInputs`, parse `DemandRevisionManifest`, render the assumptions list and feed the Desire_Line_Table with the unit label "vehicles per hour (assumed)"; invalid data state.
    - _Requirements: 27.4, 27.5_
  - [x] 23.3 Add retry and replace under `demand.edit`
    - "Retry default demand" through the Api_Client with a per-attempt `Idempotency-Key`; "Replace default demand" initializes the Demand_Draft from the default `odInputs` and opens the OD_Table_Editor; both in the Control_Permission_Map and absent from the DOM when denied; default stays listed and uneditable; Zone_Drawing_Tool parent is the default zone set.
    - _Requirements: 27.6, 27.7, 27.10, 27.11, 27.12_
  - [x] 23.4 Preselect the default in the Create_Scenario_Dialog
    - Pure `preselectDemandRevision`, the "(synthetic, default)" option label, the current-demand line for default versions, and the `aria-describedby` and focus rules of Requirement 25 criteria 16 and 17 unchanged.
    - _Requirements: 27.8, 27.9, 27.13_
  - [x] 23.5 Write the property test for preselection
    - fast-check over generated revision lists and zone sets.
    - **Validates: Requirements 27.16**
  - [x] 23.6 Write component tests and the Message_Catalog test
    - One test per Role for retry and replace, one per `defaultDemand.status` and the absent case, one for the banner and assumptions on `READY`, and the Message_Catalog scan for "synthetic" and "sintética". axe over the panel.
    - _Requirements: 27.14, 27.17_
  - [x] 23.7 Request the keyboard-only E2E test
    - File the `integration-owner` request (G-09) for the Requirement 27 criterion 18 flow; this spec does not write `tests/e2e/**`.
    - _Requirements: 27.18_

- [x] 24. Visual editing shell (Requirement 28)
  - [x] 24.1 Add the Tool_Rail, top bar, baseline and modification cards, Results area and "Coming soon" controls
    - _Requirements: 28.1, 28.2, 28.3, 28.4, 28.5_
  - [x] 24.2 Replace numeric primary controls by segmented, slider and map-click controls; move numeric fields to "Advanced"
    - Map-tool browser tests in `map-tools.browser.test.tsx` (Directions and Signals gating, Routes clicks, status bar); `DESIGN_CONFORMANCE.md` records the mockup gaps.
    - _Requirements: 28.6, 28.7_
  - [x] 24.3 Hover highlight, pointer cursor and floating label chip; polygon drawing of zones
    - Default zones drawn and replaceable: browser test in `default-demand.browser.test.tsx`.
    - _Requirements: 28.6_
- [x] 25. Area preparation card, advanced zones and non-overlapping inspector (Requirement 29)
  - [x] 25.1 Merge the Area_Mode banner and Default_Demand_Panel into the checklist card; one-click "Create base scenario"; move zones and demand into "Advanced"
    - _Requirements: 29.1, 29.2, 29.3, 29.4_
  - [x] 25.2 Stop flex shrink in the side column, wrap identifiers, collapse turn movements; add the no-overlap browser test
    - _Requirements: 29.5, 29.6_
- [x] 27. Add and remove a traffic signal (Requirement 31, DC-56, 2026-11-29)
  - [x] 27.1 Engine: `EffectiveNetwork.signalized`, `addSignal` and `removeSignal` edits, validation of 31.5 and 31.6, generators, reference model, README and Property 59
    - _Requirements: 31.1, 31.2, 31.3, 31.4, 31.5, 31.6, 31.7, 31.8_
  - [x] 27.2 Editor UI (open, separate task): Inspector controls, catalog keys, overlay state, rejection copy, keyboard and screen-reader path, Playwright check
    - _Requirements: 31.9, 7_
  - [x] 27.3 Remove a signal of a joined group (Requirement 31.10 to 31.13): engine rule and edit rejections, warning, reset state and block in the Inspector, menu, cursor and map mark
    - Tests: `signal-groups.test.ts` including Property 61 (**Validates: Requirements 31.13**), `SignalToggle.test.tsx`, `menu-model.test.ts`, `signal-sources.test.ts`, `tool-cursor.test.ts`.
    - _Requirements: 31.10, 31.11, 31.12, 31.13_
- [x] 28. Context menus on the map (Requirement 32, product owner 2026-11-30)
  - [x] 28.1 Pure model, prompts, hit test and action runner: `deriveMenuItems`, `buildMenuInput`, `promptsFor`, `hitTestTarget`, `runAction`, Property 60
    - Tests: `menu-model.test.ts`, `menu-model.property-60.test.ts` (**Validates: Requirements 32.4, 32.5, 32.13**), `menu-target.test.ts`, `prompts.test.ts`, `actions.test.ts`.
    - _Requirements: 32.1, 32.4, 32.5, 32.6, 32.7, 32.10, 32.13_
  - [x] 28.2 Menu view, host, store and wiring: ARIA menu with the Spín submenu, mouse and keyboard open, closing rules, `useEditorCompose`, focus ids on the signal controls and the route editor, catalog keys in en-US and es-MX
    - Tests: `ContextMenu.test.tsx` (mouse open and drag, keyboard, every edit action and its undo, Spín submenu and compose, no bridge, es-MX).
    - _Requirements: 32.1, 32.2, 32.3, 32.6, 32.7, 32.8, 32.9, 32.10, 32.11, 32.12_
  - [x] 28.3 Browser test on a real MapLibre map: a real right-click opens the menu and stops the browser menu, a real right-drag still rotates and opens none, a wheel zoom closes it
    - `context-menu.browser.test.tsx`.
    - _Requirements: 32.1, 32.2, 32.11_

## Notes

- Property-test sub-tasks are required, never optional. No sub-task in this plan is optional.
- Each task references specific criteria for traceability; the copy checklist adds the per-criterion example and boundary tests of `testing.md`.
- Tasks 9.10, 9.11, 14.4, 15.3, 16.6, 17.11, 18.18 and 19.1 all edit `session/reduce.ts`; tasks 10.2, 10.4, 16.7, 17.3 and 18.20 edit `map/sources.ts` or `map/layers.ts`. The dependency graph puts each group in separate waves. Task 9.1 declares every state slice, event and effect up front so later tasks add only reducer branches.
- Property 9 runs in the web suite (task 17.8) because it covers `newZoneId` from the feature; the design's layer table lists it with the engine properties.
- The E2E keyboard-only criteria (7.7, 18.28, 20.20, 22.36, 25.21, 27.18) are `integration-owner` requests (G-09). The human-run measurements of 14.1 and the `es-MX` fluent-speaker review (A-13) are recorded in the PR, not automated.
- Feature tasks that import pending contracts (†) start only after the `contracts-agent` PR merges and this branch rebases; engine tasks and pure feature logic can proceed against the published shapes in parallel (R-05).

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2", "2.1", "3.1", "8.1"] },
    { "id": 2, "tasks": ["2.2", "2.4", "3.2", "3.5", "4.2", "8.2", "8.3", "8.4", "10.1"] },
    { "id": 3, "tasks": ["2.3", "3.6", "4.1", "9.2", "9.4", "9.6", "9.8", "15.1", "16.1", "17.1", "17.5", "18.1", "18.4", "18.11"] },
    { "id": 4, "tasks": ["4.3", "4.9", "5.1", "9.3", "9.5", "9.7", "9.9", "10.2", "15.2", "16.2", "16.3", "16.4", "17.2", "17.6", "17.7", "17.8", "17.9", "18.2", "18.3", "18.5", "18.6", "18.7", "18.8", "18.10", "18.12", "18.13", "18.14", "18.16", "18.17"] },
    { "id": 5, "tasks": ["3.3", "3.4", "4.4", "4.5", "4.6", "4.7", "4.8", "5.2", "10.3", "10.4", "16.5", "17.10", "18.9"] },
    { "id": 6, "tasks": ["5.3"] },
    { "id": 7, "tasks": ["5.4"] },
    { "id": 8, "tasks": ["5.5", "5.6", "5.7", "5.8", "5.9", "5.11", "5.12", "5.13", "6.1", "6.2", "9.1"] },
    { "id": 9, "tasks": ["5.10", "9.10", "14.1"] },
    { "id": 10, "tasks": ["9.11", "9.12", "9.14", "9.15", "14.2", "14.3"] },
    { "id": 11, "tasks": ["9.13", "9.16", "10.5", "11.1", "11.3", "11.4", "11.5", "11.7", "11.8", "12.1", "12.2", "12.3", "14.4"] },
    { "id": 12, "tasks": ["10.6", "11.2", "11.6", "12.4", "14.5", "14.6", "15.3"] },
    { "id": 13, "tasks": ["14.7", "15.4", "16.6"] },
    { "id": 14, "tasks": ["11.9", "15.5", "16.7", "17.11"] },
    { "id": 15, "tasks": ["16.8", "17.3", "17.12", "18.18"] },
    { "id": 16, "tasks": ["17.4", "17.13", "18.19", "18.20", "18.21", "18.23", "19.1"] },
    { "id": 17, "tasks": ["18.15", "18.22", "19.2", "19.4", "19.5", "19.6", "19.7", "19.8", "19.9"] },
    { "id": 18, "tasks": ["19.3", "19.10", "19.11", "19.12"] },
    { "id": 19, "tasks": ["20.1"] },
    { "id": 20, "tasks": ["20.2"] },
    { "id": 21, "tasks": ["23.1"] },
    { "id": 22, "tasks": ["23.2", "23.4"] },
    { "id": 23, "tasks": ["23.3", "23.5", "23.6", "23.7"] },
    { "id": 24, "tasks": ["26.1", "26.2", "26.3", "26.4"] },
    { "id": 25, "tasks": ["27.1"] },
    { "id": 26, "tasks": ["27.2"] },
    { "id": 27, "tasks": ["28.1"] },
    { "id": 28, "tasks": ["28.2"] },
    { "id": 29, "tasks": ["28.3"] }
  ]
}
```
