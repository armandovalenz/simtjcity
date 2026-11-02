# SimTJ City — spec task execution progress

_Last updated 2026-11-01 after `data-contracts` group 10. Source of truth: the
checkbox markers in `.kiro/specs/<spec>/tasks.md` and the DAG task tool. Leaf
counts for `data-contracts` come from the task tool (authoritative); other specs
are counted from their `tasks.md` sub-task checkboxes._

## Summary

- **Specs:** 14 total — 1 complete, 1 in progress, 12 not started
- **Leaf tasks:** 93 of 1394 complete (7%), rest not started
- **Overall:** `█░░░░░░░░░░░░░░░░░░░` 7%
- **Wave 0:** `repo-scaffold` complete, gate G0 passed.
- **Wave 1:** `data-contracts` 52% through (72/139), 10 of 19 sections done;
  `infrastructure-security` not yet started (depends on contracts merging first).

## Progress by spec

Ordered most to least complete. "Tasks" counts leaf (sub) tasks; section headers excluded.

| Spec | Status | Done | Remaining | Total | % | |
|---|---|--:|--:|--:|--:|---|
| `repo-scaffold` | Complete | 21 | 0 | 21 | 100% | `████████████` |
| `data-contracts` | In progress | 72 | 67 | 139 | 52% | `██████░░░░░░` |
| `2d-editor` | Not started | 0 | 145 | 145 | 0% | `░░░░░░░░░░░░` |
| `integrated-e2e` | Not started | 0 | 127 | 127 | 0% | `░░░░░░░░░░░░` |
| `web-shell-auth` | Not started | 0 | 113 | 113 | 0% | `░░░░░░░░░░░░` |
| `geospatial-persistence` | Not started | 0 | 111 | 111 | 0% | `░░░░░░░░░░░░` |
| `scenario-comparison` | Not started | 0 | 111 | 111 | 0% | `░░░░░░░░░░░░` |
| `infrastructure-security` | Not started | 0 | 107 | 107 | 0% | `░░░░░░░░░░░░` |
| `ai-evaluation-agent` | Not started | 0 | 105 | 105 | 0% | `░░░░░░░░░░░░` |
| `simulation-lifecycle` | Not started | 0 | 98 | 98 | 0% | `░░░░░░░░░░░░` |
| `ai-planning-agent` | Not started | 0 | 90 | 90 | 0% | `░░░░░░░░░░░░` |
| `3d-playback` | Not started | 0 | 88 | 88 | 0% | `░░░░░░░░░░░░` |
| `realtime-mqtt` | Not started | 0 | 73 | 73 | 0% | `░░░░░░░░░░░░` |
| `synthetic-demand` | Not started | 0 | 66 | 66 | 0% | `░░░░░░░░░░░░` |
| **Total** | | **93** | **1301** | **1394** | **7%** | `█░░░░░░░░░░░` |

## Detail — specs with activity

### `repo-scaffold` — 100% (21/21 leaf tasks)

All 10 sections complete; gate G0 passed (clean-clone run, breakage checks, evidence).

### `data-contracts` — 52% (72/139 leaf tasks)

Sections 1–10 complete; 11–19 remaining. Latest contracts suite: 884 TS + 1109
Python tests passing; `build` (idempotent), `check:generated`, `typecheck`,
`lint`, `ruff` all clean on the owned paths.

| # | Section | Status |
|---|---|---|
| 1 | Shared root manifests and package skeleton | ✅ done |
| 2 | Constants and primitives | ✅ done |
| 3 | Validation adapter, error envelope and fixture runners | ✅ done |
| 4 | Generation pipeline | ✅ done |
| 4.6–4.12 | String_Length (code points), Well_Formed_String, DC-22 tuple tests, recipe fixtures | ✅ done |
| 5 | Checkpoint: pipeline end to end | ✅ done |
| 6 | Access control (Requirement 23) | ✅ done |
| 7 | Project, study area and network manifests | ✅ done |
| 8 | Zones and demand (Requirement 24) | ✅ done |
| 9 | Scenario, patch set, version and reference checker | ✅ done |
| 10 | Run, results, events and trajectories (Req 10, 11, 12) | ✅ done |
| 11 | Comparison and AI (Req 5, 13, 14, 15) | ⬜ not started |
| 12 | Project deletion record and evaluation report list (Req 26, 27) | ⬜ not started |
| 13 | Key builders and run fingerprint (Req 21, 22, 24.42–24.44, 26.14–26.17) | ⬜ not started |
| 14 | Cross-contract checks | ⬜ not started |
| 15 | Checkpoint: every contract family in place | ⬜ not started |
| 16 | Parity artifacts and drift check | ⬜ not started |
| 17 | Documentation and decision records | ⬜ not started |
| 18 | Gate G1 evidence | ⬜ not started |
| 19 | Gate G1 checkpoint | ⬜ not started |

**Correctness Properties proven so far:** 6, 7, 8, 9, 14, 18, 19, 20, 21, 23,
29, 30, 32, 33, 34, 35, 37, 42, 43, 44, 45, 57, 58 (TS + Python, 100-run budget,
deterministic CI seed).

**Decisions recorded this run:** DC-21 (String_Length = Unicode code points,
decision 1A as corrected), DC-22 (datamodel-code-generator config + tuple
before-validator + short-tuple path mapping), DC-23 (recipe fixtures over 256 KiB),
DC-24 (Well_Formed_String; lone surrogates rejected in both languages).

**DC-3 MQTT payload evidence (section 10.4):** measured bytes for max-size
`RunEvent` members against the 65,536-byte limit — `run.progress` 268,
`run.stage` 248, `run.warning` 790, `run.completed` 1275, `run.telemetry` 45,257.
The 200-vehicle telemetry cap keeps the largest member near 45 KB, under the limit.

**Bugs found by property tests and fixed:** tuple-element path parity (TS vs
Python), refinement-loc parity for absent-field couplings (RF-22), spurious
Pydantic `too_short` on out-of-range tuple elements, `utcTimestampArbitrary`
invalid-date crash.

## Not started

- `2d-editor` — 0 of 145 tasks
- `3d-playback` — 0 of 88 tasks
- `ai-evaluation-agent` — 0 of 105 tasks
- `ai-planning-agent` — 0 of 90 tasks
- `geospatial-persistence` — 0 of 111 tasks
- `infrastructure-security` — 0 of 107 tasks
- `integrated-e2e` — 0 of 127 tasks
- `realtime-mqtt` — 0 of 73 tasks
- `scenario-comparison` — 0 of 111 tasks
- `simulation-lifecycle` — 0 of 98 tasks
- `synthetic-demand` — 0 of 66 tasks
- `web-shell-auth` — 0 of 113 tasks

## Method and caveats

- `data-contracts` leaf counts come from the DAG task tool (the orchestrator's
  authoritative state, 139 leaf tasks). Other specs are counted from `tasks.md`
  sub-task checkboxes; their tasks.md still use `[~]` staging markers, so their
  leaf totals are structural, not status.
- Counts reflect what the orchestrator marked complete after verified
  `build`/`test`/`typecheck`/`lint` runs per task, not an independent re-run.
- Point-in-time snapshot; update after each group or checkpoint.
