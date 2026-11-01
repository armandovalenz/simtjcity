# repo-scaffold — G0 evidence (scaffold PR description)

> This file stands in for the scaffold PR description (task 9.3). The repository
> has no remote and `gh` is not installed, so no PR was opened. Copy this file
> into the PR body when the branch is pushed.

Branch `main`, commit `a2eced8` (`feat(repo-scaffold): complete TS and Python
workspace scaffold (tasks 1-8)`). Every value below was observed in the task 9.1
clean-clone run or the task 9.2 breakage run. Nothing is filled in from
expectation. Where a log did not capture a value, the table says so.

Raw logs: `/tmp/simtj-g0-logs/` (9.1) and `/tmp/simtj-break-logs/` (9.2), on the
host that ran them. They are scratch files and not committed.

## Host and tools

| Field | Observed |
|---|---|
| Host | macOS 26.6.2, arm64 |
| node | v24.22.2 (user-local install under `/tmp/simtj-node24`; the host default is Node 25) |
| pnpm | 11.28.9 (`packageManager: pnpm@11.28.9`) |
| python | CPython 3.12.13 (uv-managed under `/tmp/simtj-uv-python`, `UV_PYTHON_DOWNLOADS=never`; the host has 3.13 and 3.14) |
| uv | 0.10.11 |
| AWS credentials | `AWS_PROFILE`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_SESSION_TOKEN`, `AWS_DEFAULT_PROFILE` unset by the runner for every command |

Runner: `/tmp/simtj-g0-run.sh` runs each command in the clean clone
`/tmp/simtj-g0-clone`, writes the output to a log and prints the exit code.

### Pinned catalog versions (`pnpm-workspace.yaml`, task 1.1)

| Package | Version | Package | Version |
|---|---|---|---|
| typescript | 6.0.3 | vite | 8.3.5 |
| vitest | 5.0.5 | @vitejs/plugin-react | 6.1.2 |
| fast-check | 4.10.2 | react / react-dom | 19.3.1 |
| eslint | 9.39.5 (npm prints a deprecation notice) | @types/react / @types/react-dom | 19.3.0 |
| @eslint/js | 9.39.5 | @types/node | 24.19.2 |
| typescript-eslint | 8.72.1 | aws-cdk-lib | 2.275.0 |
| eslint-config-prettier | 10.1.8 | aws-cdk (CLI) | 2.1147.0 |
| globals | 17.13.0 | constructs | 10.8.1 |
| prettier | 3.9.10 | @playwright/test | 1.64.1 |

### Python dev group (`uv.lock`, task 7.1)

pytest 9.2.0, hypothesis 6.170.14, ruff 0.17.3. `uv sync --locked` resolved 14
packages and installed 12 (also iniconfig 2.3.1, packaging 26.3, pluggy 1.7.0,
pygments 2.21.0, sortedcontainers 2.4.0 and the four workspace members).

## G0 commands (task 9.1)

Fresh `git clone` into `/tmp/simtj-g0-clone` with no `node_modules/`, `.venv/`,
`dist/` or caches. The eight commands ran in order, then ran again with no file
change.

| # | Command | Pass 1 exit | Pass 1 summary | Pass 2 exit | Pass 2 summary |
|---|---|---|---|---|---|
| 1 | `pnpm install --frozen-lockfile` | 0 | `Packages: +163` … `Done in 1.2s using pnpm v11.28.9` | 0 | `Already up to date` / `Done in 157ms using pnpm v11.28.9` |
| 2 | `pnpm build` | 0 | all 10 packages `build: Done`; web `dist/assets/index-MqUvxpRR.js 219.62 kB` | 0 | same, all `build: Done` |
| 3 | `pnpm test` | 0 | 11 test files, `Tests 1 passed (1)` each: **11 passed**, incl. `src/json-round-trip.property.test.ts` (Property 0, TS) | 0 | **11 passed**, Property 0 (TS) passed |
| 4 | `pnpm lint` | 0 | `check-workspace.mjs`, root ESLint, then 10 packages `lint: Done` | 0 | same |
| 5 | `pnpm typecheck` | 0 | `check-imports.mjs`, root `tsc`, then 10 packages `typecheck: Done` | 0 | same |
| 6 | `uv sync --locked` | 0 | `Using CPython 3.12.13` / `Creating virtual environment at: .venv` / `Installed 12 packages` | 0 | `Checked 12 packages in 1ms` |
| 7 | `uv run pytest` | 0 | `5 passed in 0.51s`, incl. `test_json_round_trip.py .` (Property 0, Python) | 0 | `5 passed in 0.06s` |
| 8 | `uv run ruff check .` | 0 | `All checks passed!` | 0 | `All checks passed!` |

`pnpm test` runs `scripts/check-ignore-rules.mjs` before `pnpm -r test`; it
printed no `IGN` line on either pass.

### Second-run check (13.3)

`git status --porcelain` after the second sequence: **empty** (0 bytes).

### Extra checks

The 9.1 logs hold the output of these checks but not their exit codes, so they
were re-run once on the same clone at the same commit during 9.3
(`/tmp/simtj-g0-logs/y-*.log`) to capture the exit codes.

| Command | Exit | Observed |
|---|---|---|
| `pnpm format`, then `git status --porcelain` | 0, 0 | every file `(unchanged)`; porcelain empty |
| `uv run ruff format --check .` | 0 | `10 files already formatted` |
| `pnpm test:e2e` | 0 | 0 tests, no "No tests found" failure. No Playwright browsers on the host (`~/Library/Caches/ms-playwright` does not exist); `playwright install` was never run |
| `pnpm --filter @simtj/web test` | 0 | `Tests 1 passed (1)` |
| `pnpm --filter infrastructure synth` (no AWS credentials, no `AWS_PROFILE`) | 0 | Template for `ScaffoldPlaceholderStack` with only the `BootstrapVersion` parameter. CDK prints a warning, `Resources section must exist and be non-empty (CloudFormation Validate)`, and `85 feature flags are not configured` |
| `pnpm -r ls --depth -1 --json` | 0 | 11 entries: root `simtjcity` + `@simtj/web`, `@simtj/infrastructure`, `@simtj/contracts`, `@simtj/geospatial`, `@simtj/playback`, `@simtj/scenario-engine`, `@simtj/api`, `@simtj/comparison`, `@simtj/realtime`, `@simtj/simulation` |
| `git ls-files apps/web/src` | 0 | six placeholder READMEs (`app/`, `shared/`, `features/{editor,playback,realtime,comparison}/`) plus `index.ts`, `index.test.ts`, `main.tsx` |

## Breakage checks (task 9.2)

Run in the scratch worktree `/tmp/simtj-g0-break` on a scratch branch, one
mutation at a time, each reverted before the next. None was committed. A
baseline (`base-*.log`) before and a final run (`final-*.log`) after the
mutations both passed.

**Exit codes:** pnpm prints the exit code (`[ELIFECYCLE] … exit code N` or
`Exit status N`), so those values come from the logs. pnpm's own install errors,
`uv` and `pytest` do not print one, and the 9.2 run did not write their codes to
the logs. Those rows say "non-zero (code not logged)": the run reported them
non-zero, but the numeric value was not captured.

Result: **18 of 20 rows behaved as designed**. Rows 7.12 and 7.16 differ from the
design's literal wording and are listed as open spec-wording items below. They
are not counted as passes.

| Row | Mutation | Command | Observed exit | Observed output | Result |
|---|---|---|---|---|---|
| 1.4 | Node v22.23.4 on PATH | `pnpm install --frozen-lockfile` | non-zero (code not logged) | `ERR_PNPM_UNSUPPORTED_ENGINE` … `Expected version: >=24.0.0 <25.0.0` / `Got: v22.23.4` | as designed |
| 1.6 | Only Python 3.13 available | `UV_PYTHON_DOWNLOADS=never uv sync` | non-zero (code not logged) | `No interpreter found for Python ==3.12.*`. With 3.13.7 forced: `incompatible with the project's Python requirement: ==3.12.*` for all five `requires-python` declarations | as designed |
| 3.4 | Catalog bump, no relock | `pnpm install --frozen-lockfile` | non-zero (code not logged) | `ERR_PNPM_LOCKFILE_CONFIG_MISMATCH` … `"catalogs" configuration doesn't match` | as designed |
| 3.5 | `pyproject.toml` pin change, no relock | `uv sync --locked` | non-zero (code not logged) | `The lockfile at uv.lock needs to be updated, but --locked was provided` | as designed |
| 3.6 (a) | `import 'prettier'` in `packages/geospatial/src/index.ts` | `pnpm typecheck` | 1 | `IMP-PHANTOM packages/geospatial/src/index.ts: imports 'prettier' which is not declared …` | as designed |
| 3.6 (b) | import of transitive-only `magic-string` | `pnpm typecheck` | 1 | `IMP-PHANTOM … imports 'magic-string' …`. `check-imports.mjs` runs first and stops the command before `tsc`. Running the package's `tsc -p tsconfig.json --noEmit` on its own gave `error TS2307: Cannot find module 'magic-string'`, `Exit status 2` | as designed (non-zero, TS2307 observed through the package `tsc`) |
| 4.4 | `"strict": false` | `pnpm lint` | 1 | `WS-TSCONFIG packages/geospatial/tsconfig.json: strict is not true` (also reported for `tsconfig.build.json`, which inherits it) | as designed |
| 4.4 | `extends` removed | `pnpm lint` | 1 | `WS-TSCONFIG …: does not extend tsconfig.base.json (Requirement 4.4)` | as designed |
| 4.5 | `export const f = (x) => x;` | `pnpm typecheck` | 2 | `packages/geospatial typecheck: src/index.ts(2,19): error TS7006` | as designed |
| 5.8 | failing package `build` | `pnpm build` | 1 | `ERR_PNPM_RECURSIVE_RUN_FIRST_FAIL @simtj/geospatial … build` | as designed |
| 5.8 | failing package `typecheck` | `pnpm typecheck` | 1 | `ERR_PNPM_RECURSIVE_RUN_FIRST_FAIL … typecheck` | as designed |
| 5.8 | failing package `lint` | `pnpm lint` | 1 | `ERR_PNPM_RECURSIVE_RUN_FIRST_FAIL … lint` | as designed |
| 5.8 | failing package `test` | `pnpm test` | non-zero (`Exit status 1` from the package; root prints `Test failed`) | `ERR_PNPM_RECURSIVE_RUN_FIRST_FAIL … test` | as designed |
| 6.6 | TS Smoke_Test expectation changed | `pnpm test` | non-zero (`Exit status 1` from `@simtj/contracts`) | `expected '@simtj/contracts' to be '@simtj/contracts-x'` | as designed |
| 6.6 | Python Smoke_Test expectation changed | `uv run pytest` | non-zero (code not logged) | `1 failed, 4 passed` | as designed |
| 7.11 / 7.13 | TS property inverted | `pnpm test` | non-zero (`Exit status 1` from `@simtj/contracts`) | `{ seed: 421948334, path: "0:0", endOnFailure: true }`, `Counterexample: [{}]` | as designed |
| 7.12 / 7.13 | Python property inverted, `local` profile | `uv run pytest` | non-zero (code not logged) | `Failing test case: test_property_0_json_round_trip(value={}, …)` and `@reproduce_failure('6.170.14', b'AAA=')`. The literal `Falsifying example` does **not** appear | **differs: open item S-1** |
| 7.12 (R-09) | same, `CI=1` | `CI=1 uv run pytest` | non-zero (code not logged) | `@reproduce_failure('6.170.14', b'AAA=')` **does** appear under the CI profile | recorded for R-09 |
| 7.14 | failing TS mutation twice, `CI=1` | `CI=1 pnpm --filter @simtj/contracts test` | 1, 1 | both runs `seed: 20261031`, `path: "0:0"`, `Counterexample: [{}]` | as designed |
| 7.15 | failing Python mutation twice, `CI=1` | `CI=1 uv run pytest packages/demand` | non-zero ×2 (code not logged) | both runs `value={}` and `@reproduce_failure('6.170.14', b'AAA=')`, `1 failed, 1 passed` | as designed |
| 7.16 | delete `.hypothesis/`, run under CI | `CI=1 uv run pytest` | 0 (`5 passed in 0.50s`) | `.hypothesis/` **is** created again (Hypothesis caches), but contains no `examples/` database | **differs: open item S-2** |
| 7.17 | failing TS mutation twice, no `CI` | `pnpm --filter @simtj/contracts test` | 1, 1 | seeds `-1916307743` and `-719141513` (different) | as designed |
| 8.5 | `features/editor/x.ts` imports `../playback/y` and `../../features/realtime/z` | `pnpm lint` | 1 | `✖ 2 problems (2 errors, 0 warnings)`, both `no-restricted-imports` | as designed |
| 12.6 | `!**/fixtures/**/*.net.xml` line removed | `pnpm test` | non-zero (root prints `Test failed`) | `IGN fixtures/zona-rio/area.net.xml: expected not-ignored, got ignored (Requirement 12.2)`, plus the same for `packages/contracts/fixtures/sample.net.xml` | as designed |
| 10.3 | `--ui` appended to `test:e2e` | `pnpm lint` | 1 | `WS-E2E package.json: "test:e2e" must not pass --ui (Requirement 10.3)` | as designed |
| 11.4 | `'us-west-2'` in `infrastructure/cdk/lib/index.ts` | `pnpm lint` | 1 | `WS-REGION infrastructure/cdk/lib/index.ts:12: literal 'us-west-2' found …` | as designed |

### Open spec-wording items (not passes)

- **S-1 (7.12):** Hypothesis 6.170.14 prints `Failing test case:` where the
  design and the 9.2 task text expect `Falsifying example`. The failing value
  and the `@reproduce_failure` blob are both printed, which is what the criterion
  is after. The requirement owner decides whether to reword 7.12 and the
  design's Error Handling row to match the pinned version, or to require
  another output.
- **S-2 (7.16):** with `CI=1` the run still creates `.hypothesis/` for
  Hypothesis's own caches, but writes no `examples/` database
  (`database=None` holds). The criterion says no `.hypothesis/` directory is
  created. The requirement owner decides whether to reword it to "no example
  database", or to require the directory to be absent (for example by
  redirecting Hypothesis storage under CI).

## Deviations

| Item | What happened | Reason |
|---|---|---|
| R-01 placeholder stack | `bin/app.ts` defines one `ScaffoldPlaceholderStack`, with no resources, no `env`, description `SimTJ City repo-scaffold placeholder. Contains no resources; not for deployment.`, comment `// remove in infrastructure-security`. `new App({ analyticsReporting: false })` keeps the `AWS::CDK::Metadata` resource out, so the template has no resources. 11.3's "zero stacks" becomes "one empty placeholder stack". | The pinned `aws-cdk` 2.1147.0 CLI exits 1 on a zero-stack app. The design's R-01 fallback was applied; the exit code was not suppressed. |
| R-02 browser need | None. `pnpm test:e2e` exits 0 with 0 tests and no Playwright browsers installed. | `projects: []` plus `--pass-with-no-tests` is enough on @playwright/test 1.64.1. `integrated-e2e` still owns `playwright install` when it adds tests. |
| R-09 CI-profile output | `@reproduce_failure` is printed under the `ci` profile as well as `local` (rows 7.12 and 7.15). | Observed on hypothesis 6.170.14. |
| `conftest.py` profiles | The `local` and `ci` profiles are registered with explicit `parent=` arguments. | Hypothesis auto-loads its own built-in `ci` profile whenever a `CI` variable is present, so the project profiles must not inherit from whatever profile is active. |
| ruff excludes `*.md` | `pyproject.toml` `extend-exclude` includes `"*.md"`. | ruff 0.17 formats Python code blocks inside Markdown; specs and docs are prose (D-6). |
| CDK package exports | `@simtj/infrastructure` `exports` point at `./dist/lib/index.{js,d.ts}`. | The CDK `tsconfig.build.json` has `rootDir: "."` and `outDir: "dist"` (it compiles `bin/` and `lib/`), so the library lands in `dist/lib`. |
| ESLint `regex` fallback | Not needed. The pinned ESLint 9.39.5 accepts the `regex` key in `no-restricted-imports` patterns (row 8.5 reports both errors). | — |
| pnpm build-script allowlist | Not needed. No allowlist setting in `pnpm-workspace.yaml`; install completed without a blocked build. | — |
| `tech.md` change under 13.4 | None. Every Command_Contract ran as written. | — |
| Toolchain installs | Node 24 and Python 3.12 are user-local installs under `/tmp`. | The host has Node 25 and Python 3.13/3.14. Neither is a repository change. |
| Not yet covered | G0 has run only on macOS arm64. | R-06: `infrastructure-security` repeats G0 on Linux CI. |
