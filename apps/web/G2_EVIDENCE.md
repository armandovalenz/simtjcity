# Gate G2 evidence (web-shell-auth task 19)

Status: **G2 NOT PASSED.** 2 of 7 listed commands exit 0. Task 19 stays `[-]`.

## Environment

- Date: 2026-11-08, branch `feat/web-shell-auth-1.3`, HEAD `b5b7d991` plus uncommitted `tasks.md` and this file.
- Machine: Apple M5, macOS 26.6.2, arm64. Node v24.22.2, pnpm 11.28.9, uv present.
- Worktree `/Users/armandovalenz/Code/simtjcity-web`, not a fresh clone (existing `node_modules`).
- The worktree had no `.venv`. The first `pnpm build` failed in `@simtj/contracts` with `GEN-ENV: uv unavailable or lockfile out of date`. Running `uv run --frozen datamodel-codegen --version` created `.venv` (git-ignored, `uv.lock` untouched). Contracts then built. This is a worktree setup issue, not a code defect.
- Exit codes were captured directly from each command (`$?`). Logs were in `/tmp/g2/` (not committed). The table gives the last run of each command.
- No `numRuns` overrides. No test weakened or skipped by me.

## Commands

| # | Command | Exit | Duration | Result |
|---|---|---|---|---|
| 1 | `pnpm install --frozen-lockfile` | 0 | 4 s | pass |
| 2 | `pnpm build` | 2 | 12 s | **fail**: `apps/web` tsc, 5x TS2307 for `features/{editor,playback,realtime,comparison}` (registry.ts lines 8-11, 16). The other workspaces built. The first attempt (no `.venv`) failed earlier in contracts. |
| 3 | `pnpm test` | 1 | 44 s | **fail**: 1 failing test in apps/web, see below |
| 4 | `pnpm lint` | 1 | 19 s | **fail**: `apps/web/src/app/features/registry.ts:16:72` `no-unsafe-argument` (`any` into `RealtimeControllerModule`), caused by the missing realtime entry |
| 5 | `pnpm typecheck` | 2 | 6 s | **fail**: same 5x TS2307 in `apps/web` |
| 6 | `SIMTJ_TEST_BUILD=1 SIMTJ_E2E_CLIENT_ID=fake-e2e-client-id pnpm --filter @simtj/web build:test` | 1 | under 1 s | **fail**: Vite `UNRESOLVED_IMPORT` x5 on the same feature entries (scan-secrets passed) |
| 7 | `pnpm --filter @simtj/web test:browser` | 0 | 5 s (vitest 3.4 s) | pass: 5 files, 40 tests, headless Chromium |

`pnpm -r --no-bail lint` and `typecheck` were also run for diagnosis. `apps/web` is the only failing workspace in each. The root scripts stop at the first failure, so the no-bail run is what shows nothing else is red.

`check:generated` is not a script in the root `package.json` and task 19 does not list it, so it was not run. No `uv` test commands are listed in task 19, so none were run for the gate.

### Test counts (`pnpm test`, last run)

| Workspace | Files | Tests |
|---|---|---|
| packages/contracts | 81 passed | 1474 passed |
| packages/geospatial | 22 passed | 139 passed |
| services/api | 49 passed | 604 passed |
| comparison, scenario-engine, playback, realtime, simulation | 1 each | 1 each |
| apps/web | 71 passed, **1 failed** | 417 passed, **1 failed**, 2 skipped (420) |

The first `pnpm test` run, before the build had produced `packages/geospatial/dist`, also failed 14 `services/api` files with "Failed to resolve entry for @simtj/geospatial". That was an ordering effect of the failed build. It was gone on the second run.

The failing web test is `src/shared/events/run-state-guard.prerequisite.test.ts`: "run-state-snapshot.ts exports RunStateSnapshotSchema (gap X-13)". It fails by design until `realtime-agent` supplies the file. Its 2 sibling tests are skipped by `it.skipIf` for the same reason. I did not change it.

## What "a signed-in user sees only their own projects" was verified by

`apps/web/src/app/projects/ProjectPicker.test.tsx`, describe `G2 gate: project visibility follows the access token` (task 15.3), 3 tests, passed (14 of 14 in the file, run alone and inside the web suite). It runs in jsdom with:

- a **fake API router** (`createRouter`) that maps `Bearer access-token-of-<sub>` to a hard-coded project list per user;
- a **fake session** (`renderScreen` with a claims writer and reader). No Cognito, no Managed Login, no real tokens.

Asserted:

- A Scenario Runner renders only the projects the fake returns for its `sub` and has no "Create project" control.
- The request carries only `Authorization` and `X-Correlation-Id`, with no `sub` in the URL or body.
- An Admin sees the fake's list and "Create project".
- After sign-out, a second user in the same tab sees none of the first user's projects, and `visibleProjectIds` is cleared.

What this does **not** show: that the real API enforces per-user visibility. That is server behavior in `services/api` plus Cognito, which the fake stands in for. No deployed environment, real Cognito, real API Gateway or real browser sign-in was used. The Chromium suite (command 7) also uses local fakes, with MapLibre on a local style fixture and SwiftShader software WebGL. MSW is used in `api-client.msw.test.ts`, not in the G2 picker test.

## Open requests and gaps

| Gap | Owner | State today | What unblocks it |
|---|---|---|---|
| Feature entries `features/editor/index.tsx`, `playback/index.tsx`, `comparison/index.tsx` | `map-editor-agent` (2d-editor), `3d-agent` (3d-playback), `comparison-agent` | Missing; only `README.md` in each directory. Root `build`, `typecheck` and `build:test` fail on this. Unit tests pass only because `vitest.config.ts` stubs missing modules. | Each agent merges a default-export entry in its own `src/features/<name>/`. The shell must not create them. |
| `features/realtime/index.tsx` exporting `createRealtimeController` | `realtime-agent` | Missing. Also causes the lint error at registry.ts:16. | `realtime-agent` merges the entry. |
| X-13 `RunStateSnapshotSchema` in `src/shared/events/run-state-snapshot.ts` | `realtime-agent` supplies; `web-shell-agent` swaps the guard | **Not merged.** The null-only `z.null()` guard is still in place. Prerequisite test fails by design, 2 sibling tests skipped. | `realtime-agent` supplies the file; then a serialized shell PR swaps `z.null()` for `RunStateSnapshotSchema.nullable()` in `event-map.ts`. |
| G-1 page contracts and error codes | `contracts-agent` | `test/contract-prerequisites.test.ts` passes, so the names it checks exist. Not audited beyond that test. | Nothing found open. |
| G-2 `PRECOMPUTED` | `contracts-agent` | Exported by `@simtj/contracts`; `label-ids.ts` re-exports it. Appears resolved. | Nothing open on the shell side. |
| G-9 CI | `infra-agent` | Catalog entries are in place (install passes). `.github/workflows/ci.yml` has no `test:browser`, Chromium install or `build:test` step (grep found none). | `infra-agent` adds the CI job with Chromium. |
| G-10 `locale` on agent requests | `planning-agent`, `evaluation-agent` | Listed open in design; not checked in this run. | Add `locale` to both request contracts. |
| G-12 recovery-window constant | `infra-agent`, `contracts-agent` | Listed open in design; not checked in this run. | CDK assertion or contract constant. |
| G-13 copy of criterion 21.3 vs WS-18 | requirements owner / user | Listed open in design; not checked in this run. | User confirmation. |
| A-27 `es-MX` copy | user | Present and unreviewed (below). | User approval before release. |
| Environment-dependent checks (real Managed Login, revoke CORS, CSP, MapTiler, chunk sizes, Members_Page allowlist load) | human-run | Not run. | A deployed `dev` environment. |
| `.venv` missing in new worktrees | whoever creates worktrees | Created by `uv run` during this run. | Run `uv sync` in a new worktree before `pnpm build`. |

### es-MX values pending user review (A-27)

- `evaluation.label`: "Interpretación de IA de resultados simulados. Los números vienen de la comparación calculada."
- `evaluation.inProgress`: "Evaluación en curso"

## Conclusion

Everything in the shell's own paths that ran passes: 417 web unit tests (excluding the intentional X-13 gate), 40 Chromium tests, and the G2 project-visibility fixture tests. Gate G2 is blocked by cross-owner work, mainly the four missing feature entries and X-13. Rerun all seven commands after those merge. Do not mark 19 `[x]` before that.
