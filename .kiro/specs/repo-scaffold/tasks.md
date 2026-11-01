# Implementation Plan: repo-scaffold

> **Owner:** `infra-agent` — this spec's owned paths are in `.kiro/steering/structure.md`.
> Run these tasks as `infra-agent` (agent picker), or let `simtj-orchestrator` dispatch them.
> An agent whose owned paths differ must delegate to the owner, not edit across the
> boundary. Cross-owner needs go through the "Requests to other owners" flow, and any
> `packages/contracts` change merges first as its own PR. (See `agent-coordination.md`.)

## Overview

The scaffold is built in TypeScript (Node 24 ESM, `.mjs` check scripts) and Python 3.12, as fixed by `design.md`. Tasks run in dependency order. Each task leaves the repository in a state where the commands named in its "Verify" line run and exit 0:

1. Pin runtimes and create the pnpm workspace root, the strict TypeScript base, the shared Vitest setup and Prettier.
2. Fix up the existing `.gitignore` and add `check-ignore-rules.mjs`.
3. Add the ten TypeScript packages, starting with `packages/contracts` so the root `build`, `test` and `typecheck` scripts have a member to recurse into. The TypeScript Property 0 test lands with it.
4. Add the Playwright placeholder.
5. Add ESLint and the two structural check scripts, then wire them into `pnpm lint` and `pnpm typecheck`.
6. Add the uv workspace, the four Python projects, the Hypothesis profiles and the Python Property 0 test.
7. Update `structure.md` for the extra root files.
8. Run gate G0 on a Clean_Clone, run the temporary-breakage checks and record the evidence.

Exact tool versions marked "pinned at implementation" in `design.md` are resolved in task 1.1 and do not change afterwards. Design decisions D-1 to D-7 are accepted as written: pnpm 11.x, no `.npmrc`, ESLint 9.x, root workspace dependencies on the four Python members, root `tsconfig.json`, Prettier excludes Markdown/`design/`/`docs/`/`.kiro/`, TypeScript 6.0.x.

No task starts a watch process or a dev server. Every test command is single-shot (`vitest run`, `pnpm test`, `uv run pytest`). The `dev` script is verified by inspection only (5.6).

## Tasks

- [x] 1. Pin runtimes and create the workspace root
  - [x] 1.1 Create `.nvmrc`, root `package.json` and `pnpm-workspace.yaml`, then generate `pnpm-lock.yaml`
    - `.nvmrc` contains `24`.
    - Root `package.json` as in design "Root files → package.json": `name: simtjcity`, `private: true`, `type: module`, `packageManager: pnpm@11.<x>.<y>` (latest 11.x patch, D-1), `engines.node: ">=24.0.0 <25.0.0"`, and the root `devDependencies` list, all `catalog:`. Add no `scripts` yet; later tasks add each script together with what it runs.
    - `pnpm-workspace.yaml` with the `packages` globs (`apps/*`, `packages/*`, `services/*`, `infrastructure/cdk`, `!packages/demand`, `!services/agents/**`), the settings block (`engineStrict: true`, `nodeLinker: isolated`, `publicHoistPattern: []`, `strictPeerDependencies: true`, `saveWorkspaceProtocol: rolling`) and the full `catalog`.
    - Resolve every catalog entry to one exact version with no range operator: TypeScript 6.0.x, Vitest 5.x, Vite 8.x, ESLint 9.x with matching `@eslint/js`, typescript-eslint 8.72.x, Prettier 3.x, `@types/node` 24.x, `aws-cdk-lib` 2.x, `aws-cdk` CLI 2.1xxx (not older than `aws-cdk-lib`), `constructs` 10.x, plus `fast-check`, `eslint-config-prettier`, `globals`, `@playwright/test`, `@vitejs/plugin-react`, `react`, `react-dom`, `@types/react`, `@types/react-dom`. Record the resolved versions in the PR description; task 9.3 copies them into the evidence table.
    - Do not create `.npmrc` (D-2).
    - Run `pnpm install` once to create `pnpm-lock.yaml`, and commit it. If the pinned pnpm build-script allowlist blocks a native dependency, add the allowlist setting to `pnpm-workspace.yaml` and note it in the PR.
    - Verify: `pnpm install --frozen-lockfile` exits 0 under Node 24.
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 2.1, 2.5, 3.1, 3.2, 3.6, 7.1_

  - [x] 1.2 Create `tsconfig.base.json`
    - Content exactly as design "Root files → tsconfig.base.json": `target`/`lib` `es2024`, `module`/`moduleResolution` `nodenext`, `types: ["node"]`, `strict`, `noUncheckedIndexedAccess`, `noImplicitOverride`, `exactOptionalPropertyTypes` all `true`, plus the remaining explicit options. Set every option explicitly because TypeScript 6 changed several defaults.
    - Verify: the file parses with `node -e "require('typescript').readConfigFile('tsconfig.base.json', require('fs').readFileSync)"` (or the ESM equivalent) without an error.
    - _Requirements: 4.1, 4.2_

  - [x] 1.3 Create the shared Vitest setup file `vitest.setup.ts` and the root `tsconfig.json`
    - `vitest.setup.ts` as in design: exports `PBT_NUM_RUNS = 100` and `PBT_CI_SEED = 20261031`, and calls `fc.configureGlobal` with `{ numRuns, seed }` when `CI` is present and non-empty, `{ numRuns }` otherwise.
    - Root `tsconfig.json` (D-5): extends `./tsconfig.base.json`, `noEmit: true`, includes `vitest.setup.ts` and `tests/e2e/**/*.ts`.
    - Verify: `pnpm exec tsc -p tsconfig.json --noEmit` exits 0.
    - _Requirements: 7.8, 7.14, 7.17_

  - [x] 1.4 Create `.prettierrc`, `.prettierignore` and the root `format` script
    - `.prettierrc`: `singleQuote`, `trailingComma: all`, `printWidth: 100`, `semi`.
    - `.prettierignore` with the lines from design: `pnpm-lock.yaml`, `uv.lock`, `packages/contracts/schema/`, `**/fixtures/**`, build output directories, `*.md`, `design/`, `docs/`, `.kiro/` (8.4, D-6).
    - Add root script `"format": "prettier --write ."`.
    - Verify: run `pnpm format`, then `git status --porcelain` shows only files this task created or changed, and running `pnpm format` again changes nothing.
    - _Requirements: 5.1, 5.5, 8.4_

- [x] 2. Ignore rules and the ignore-rule check
  - [x] 2.1 Update the existing `.gitignore` without removing any rule
    - Replace the comment "see packages/contracts fixtures" with "see `fixtures/` paths" (A-03).
    - Add Playwright output directories: `test-results/`, `playwright-report/`, `blob-report/`, `playwright/.cache/`.
    - _Requirements: 12.1, 12.2, 12.3, 12.4, 12.5, 13.3_

  - [x] 2.2 Implement `scripts/check-ignore-rules.mjs`
    - Dependency-free Node ESM. Resolve the repository root with `git rev-parse --show-toplevel`.
    - Commit the frozen case table from design "Check scripts → check-ignore-rules.mjs": bulk extensions under `data/` and `services/api/` (12.1), `fixtures-old/area.net.xml` (12.1), the fixture allowlist (12.2), tiles and `tile-cache/` inside fixtures (12.3), secrets and build output (12.4), `.env.example` (12.5), the two `.hypothesis/` paths (7.18), and the sanity paths that must stay not-ignored.
    - Make one call: `git check-ignore --no-index --verbose --non-matching -z --stdin`. Parse the NUL-separated `source, line, pattern, path` records. A non-empty pattern without a leading `!` means ignored.
    - Treat `git check-ignore` exit status 0 and 1 as normal. Any other status, a missing `git` or a path outside a repository exits 2 with `internal error: …`.
    - Print `IGN <path>: expected <x>, got <y> (Requirement N.M)` for each mismatch and exit 1 if there is any mismatch. Never print file contents or environment values.
    - Verify: `node scripts/check-ignore-rules.mjs` exits 0.
    - _Requirements: 7.18, 12.1, 12.2, 12.3, 12.4, 12.5, 12.6_

- [x] 3. TypeScript workspace packages
  - [x] 3.1 Create `packages/contracts` from the TS member template and add the root `build`, `test` and `typecheck` scripts
    - Files from design "TS member template": `package.json` (`@simtj/contracts`, `private: true`, `type: module`, `version: 0.0.0`, `exports`/`types` pointing at `dist/`, scripts `build: tsc -p tsconfig.build.json`, `typecheck: tsc -p tsconfig.json --noEmit`, `lint: eslint . --max-warnings 0`, `test: vitest run`, devDependencies `typescript`, `vitest`, `fast-check`, `eslint`, `@types/node`, all `catalog:`), `tsconfig.json`, `tsconfig.build.json`, `vitest.config.ts` (with `setupFiles` pointing at the root `vitest.setup.ts`, `environment: node`, `watch: false`, `include: ['src/**/*.test.ts']`), `src/index.ts` exporting `PACKAGE_NAME`, and the Smoke_Test `src/index.test.ts`.
    - Do not create `packages/contracts/schema/`, `python/` or `fixtures/`. They belong to `data-contracts`.
    - Root scripts: `"build": "pnpm -r build"`, `"test": "node scripts/check-ignore-rules.mjs && pnpm -r test"`, `"typecheck": "tsc -p tsconfig.json --noEmit && pnpm -r typecheck"`. Task 5.3 later prepends `check-imports.mjs` to `typecheck`.
    - Run `pnpm install` to update `pnpm-lock.yaml`.
    - Verify: `pnpm install --frozen-lockfile`, `pnpm build`, `pnpm test`, `pnpm typecheck` each exit 0. `pnpm test` reports 1 passing test.
    - _Requirements: 2.2, 2.3, 2.6, 4.3, 5.1, 5.2, 5.3, 5.8, 6.1, 6.2, 7.1, 7.8_

  - [x] 3.2 Write the TypeScript Property_Smoke_Test (required, not optional)
    - **Property 0: JSON round-trip preserves plain objects (TypeScript)**
    - **Validates: Requirements 7.5**
    - File `packages/contracts/src/json-round-trip.property.test.ts`, shape as in design "Property_Smoke_Test shapes": `describe('Feature: repo-scaffold')`, test title `Property 0: JSON round-trip preserves plain objects (Validates: Requirements 7.5)`.
    - Generator: `fc.dictionary(fc.string(), fc.oneof(fc.string(), fc.integer(), fc.boolean(), fc.constant(null)), { noNullPrototype: true })`.
    - Before the property, assert `fc.readConfigureGlobal().numRuns === 100` so a split `fast-check` instance fails loudly (R-08).
    - Pass no `numRuns`, `seed` or other parameters to `fc.assert` or `fc.property` (7.10).
    - If the property shrinks to a real counterexample (for example a `__proto__` key), handle it under `testing.md`: fix or correct the requirement, never weaken the property.
    - Verify: `pnpm test` reports 2 passing tests and exits 0, with and without `CI=1`.
    - _Requirements: 7.2, 7.5, 7.7, 7.8, 7.10, 7.11, 7.14, 7.17_

  - [x] 3.3 Create the seven remaining library and service packages from the TS member template
    - `packages/geospatial` (`@simtj/geospatial`), `packages/scenario-engine` (`@simtj/scenario-engine`), `packages/playback` (`@simtj/playback`), `services/api` (`@simtj/api`), `services/simulation` (`@simtj/simulation`), `services/realtime` (`@simtj/realtime`), `services/comparison` (`@simtj/comparison`).
    - Each gets the same file set as 3.1 with its own `PACKAGE_NAME` and Smoke_Test, and declares `fast-check` as a `catalog:` devDependency even without a property test (7.1).
    - Do not create anything under `services/agents/`; it is a Python path (task 6.1).
    - Run `pnpm install` to update `pnpm-lock.yaml`.
    - Verify: `pnpm install --frozen-lockfile`, `pnpm build`, `pnpm test`, `pnpm typecheck` each exit 0. `pnpm test` reports 9 passing tests.
    - _Requirements: 2.2, 2.3, 2.5, 2.6, 4.3, 6.1, 6.2, 7.1_

  - [x] 3.4 Create `apps/web` with a minimal Vite + React config, the feature placeholders and the root `dev` script
    - `package.json` (`@simtj/web`): scripts `dev: vite`, `build: vite build`, `typecheck`, `lint`, `test: vitest run`. Dependencies `react`, `react-dom`. devDependencies add `vite`, `@vitejs/plugin-react`, `@types/react`, `@types/react-dom` to the template list. All `catalog:`.
    - `tsconfig.json` extends the base and overrides `module: esnext`, `moduleResolution: bundler`, `jsx: react-jsx`, `lib: ["es2024", "dom", "dom.iterable"]`, `types: ["vite/client"]`, `noEmit: true`, and includes `src`, `vite.config.ts`, `vitest.config.ts`.
    - `vite.config.ts` with `@vitejs/plugin-react` only (A-08); no MapLibre or Three.js. `vitest.config.ts` from the template. `index.html`, `src/main.tsx` mounting a placeholder root component, `src/index.ts` exporting `PACKAGE_NAME`, Smoke_Test `src/index.test.ts` that imports `src/index.ts` and needs no DOM.
    - Tracked placeholder `README.md` in `src/app/` and `src/shared/` (owner `web-shell-agent`), and in `src/features/editor/` (`map-editor-agent`), `playback/` (`3d-agent`), `realtime/` (`realtime-agent`), `comparison/` (`comparison-agent`). Each names its owning development agent (A-02).
    - Root script `"dev": "pnpm --filter @simtj/web dev"`. Check it by reading the script only. Do not run `pnpm dev` or `vite` (5.6).
    - Run `pnpm install` to update `pnpm-lock.yaml`.
    - Verify: `pnpm install --frozen-lockfile`, `pnpm build`, `pnpm test` (10 passing), `pnpm typecheck` and `pnpm --filter @simtj/web test` (1 passing, other packages not run) each exit 0.
    - _Requirements: 2.2, 2.3, 2.6, 2.7, 4.3, 5.1, 5.6, 5.7, 6.1, 6.2, 7.1_

  - [x] 3.5 Create `infrastructure/cdk` as an empty CDK v2 app
    - `package.json` (`@simtj/infrastructure`): dependencies `aws-cdk-lib`, `constructs`. devDependency `aws-cdk` (CLI) on top of the template list. Scripts from the template plus `synth: tsc -p tsconfig.build.json && cdk synth` and `diff: tsc -p tsconfig.build.json && cdk diff`.
    - `cdk.json`: `{ "app": "node dist/bin/app.js" }`, with no region in context.
    - `tsconfig.json` includes `bin`, `lib` and `vitest.config.ts`. `tsconfig.build.json` uses `rootDir: "."` and emits `bin` and `lib` to `dist`, excluding tests. `vitest.config.ts` includes `lib/**/*.test.ts`.
    - `lib/index.ts` exports `PACKAGE_NAME` and `resolveTargetRegion(context, env)`: CDK context `region` first, then `CDK_DEFAULT_REGION`, then `AWS_REGION`. No `us-west-2` literal anywhere under `bin/` or `lib/`.
    - `lib/index.test.ts` Smoke_Test. `bin/app.ts`: `new App()`, zero stacks, `app.synth()`. `lib/stacks/.gitkeep`, `lib/constructs/.gitkeep`.
    - Run `pnpm install` to update `pnpm-lock.yaml`.
    - Verify R-01: run `env -u AWS_PROFILE -u AWS_ACCESS_KEY_ID -u AWS_SECRET_ACCESS_KEY -u AWS_SESSION_TOKEN pnpm --filter infrastructure synth`. If it exits non-zero with zero stacks, apply the design fallback: one `ScaffoldPlaceholderStack` with no resources and no `env`, described as a placeholder and commented `// remove in infrastructure-security`. Record the deviation for task 9.3. Never suppress the exit code.
    - Verify: `pnpm --filter infrastructure synth` exits 0, `pnpm build`, `pnpm test` (11 passing), `pnpm typecheck` exit 0, and `pnpm -r ls --depth -1 --json` lists exactly ten workspace packages plus the root.
    - _Requirements: 2.2, 2.3, 2.4, 4.3, 6.1, 6.2, 6.3, 7.1, 11.1, 11.2, 11.3, 11.4_

- [x] 4. End-to-end harness placeholder
  - [x] 4.1 Create `tests/e2e/playwright.config.ts` and the root `test:e2e` script
    - Config as in design: `testDir: '.'` (resolves to `tests/e2e`), `forbidOnly` true when `CI` is present and non-empty, `retries: 0`, `reporter: 'list'`, `projects: []`. Add no test files.
    - Root script `"test:e2e": "playwright test --config tests/e2e/playwright.config.ts --pass-with-no-tests"`, with no `--ui` and no `--watch`.
    - Confirm `tests/e2e` is outside every package's Vitest `include`, so `pnpm test` still reports 11 tests.
    - Verify R-02: `pnpm test:e2e` exits 0 and reports zero tests on a checkout where `playwright install` has not been run. If the pinned version needs browser binaries anyway, record that for task 9.3; `integrated-e2e` owns the install step.
    - Verify: `pnpm exec tsc -p tsconfig.json --noEmit` exits 0 with the config file included.
    - _Requirements: 5.1, 10.1, 10.2, 10.3, 10.4_

- [x] 5. Lint configuration and structural check scripts
  - [x] 5.1 Create `eslint.config.js` and the root `lint` script
    - Flat config as in design: `globalIgnores` for `**/dist/`, `**/build/`, `**/coverage/`, `**/cdk.out/`, `**/node_modules/`, `packages/contracts/schema/`; `js.configs.recommended`; `tseslint.configs.strictTypeChecked` with `projectService: true` and `tsconfigRootDir: import.meta.dirname`; `disableTypeChecked` for `*.{js,mjs,cjs}`; one `featureBoundary` block per feature (`editor`, `playback`, `realtime`, `comparison`) using `no-restricted-imports` regex patterns; `eslint-config-prettier` last.
    - If the pinned ESLint 9.x does not support the `regex` pattern option, use gitignore-style `group` patterns with the same coverage and note it in the PR.
    - Root script: `"lint": "eslint --max-warnings 0 eslint.config.js vitest.setup.ts scripts tests/e2e && pnpm -r lint"`. Task 5.2 later prepends `check-workspace.mjs`.
    - Fix any lint finding in files created so far. Do not disable rules to get a clean run.
    - Verify: `pnpm lint` exits 0 with zero errors and zero warnings, and `pnpm format` leaves `git status --porcelain` unchanged.
    - _Requirements: 5.1, 5.4, 5.8, 8.1, 8.2, 8.3, 8.5_

  - [x] 5.2 Implement `scripts/check-workspace.mjs` and run it from `pnpm lint`
    - Repository root from `git rev-parse --show-toplevel`. Parse `package.json` files as JSON and `tsconfig*.json` files with `ts.readConfigFile` and `ts.parseJsonConfigFileContent`.
    - Carry the expected list of ten TS_Package directories. Implement every check ID from design "Check scripts → check-workspace.mjs": WS-NAME (2.3), WS-SET (2.2), WS-PRIVATE (2.6), WS-PROTO (2.5), WS-CATALOG (7.1, root included, `fast-check` in every package and the root), WS-TSCONFIG (4.3, 4.4: every `tsconfig*.json` reaches `tsconfig.base.json` through `extends` and the effective `strict` is `true`), WS-TEST (6.1), WS-E2E (10.3), WS-PBT (7.10: no `numRuns`/`seed` in `*.test.ts`; no `@settings`, `max_examples=` or `settings(` in `test_*.py`, which also covers the Python files added in task 6), WS-REGION (11.4).
    - Output `<CHECK-ID> <path>: <message> (Requirement X.Y)` per failure. Exit 1 on any failure, 2 on an internal error, 0 otherwise. Print no file contents beyond the offending specifier.
    - Root script becomes `"lint": "node scripts/check-workspace.mjs && eslint … && pnpm -r lint"`.
    - Verify: `pnpm lint` exits 0.
    - _Requirements: 2.2, 2.3, 2.5, 2.6, 4.3, 4.4, 6.1, 7.1, 7.10, 10.3, 11.4_

  - [x] 5.3 Implement `scripts/check-imports.mjs` and run it from `pnpm typecheck`
    - For each TS_Package, list the files in its `tsconfig.json` with `ts.parseJsonConfigFileContent`, extract specifiers with `ts.preProcessFile` (this includes `import type` and `/// <reference types>`), keep bare specifiers and reduce each to a package name.
    - Allow a name only if it is in that package's `dependencies`, `devDependencies` or `peerDependencies`, is a Node built-in (`node:` prefix or `module.builtinModules`), or is the package's own name. Otherwise print `IMP-PHANTOM <file>: imports '<name>' which is not declared in <package>/package.json`.
    - Exit 1 on any failure, 2 on an internal error, 0 otherwise.
    - Root script becomes `"typecheck": "node scripts/check-imports.mjs && tsc -p tsconfig.json --noEmit && pnpm -r typecheck"`.
    - Verify: `pnpm typecheck` and `pnpm lint` exit 0.
    - _Requirements: 3.6, 4.5, 5.3_

- [x] 6. Checkpoint: TypeScript side complete
  - Run `pnpm install --frozen-lockfile`, `pnpm build`, `pnpm test` (11 passing), `pnpm lint`, `pnpm typecheck`, `pnpm test:e2e` and `pnpm format` followed by `git status --porcelain`. Ensure all pass, and ask the user if questions arise.

- [x] 7. Python workspace
  - [x] 7.1 Create the root `pyproject.toml`, the root `conftest.py` and the four Python_Projects, then generate `uv.lock`
    - Root `pyproject.toml` as in design: `name = "simtj-workspace"`, `requires-python = ">=3.12,<3.13"`, `dependencies` listing the four members, `[tool.uv] package = false`, `[tool.uv.workspace] members` with exactly the four paths, `[tool.uv.sources]` with `{ workspace = true }` per member (D-4), `[dependency-groups] dev` with exact pins of `pytest`, `hypothesis` (6.x) and `ruff` and nothing else, `[tool.pytest.ini_options]` with the four `src` testpaths and `--import-mode=importlib --strict-markers`, `[tool.ruff]` with `target-version = "py312"`, `line-length = 100`, `extend-exclude` including `.venv`, and `[tool.ruff.lint] select`.
    - Members from the design template: `services/agents/planning` (`simtj-planning-agent` / `simtj_planning_agent`), `services/agents/evaluation` (`simtj-evaluation-agent` / `simtj_evaluation_agent`), `packages/demand` (`simtj-demand` / `simtj_demand`), `containers/sumo-runner` (`simtj-sumo-runner` / `simtj_sumo_runner`, no Dockerfile). Each has a `pyproject.toml` with `dependencies = []` and a `uv_build` build backend, `src/<pkg>/__init__.py` with `PACKAGE_NAME = "<dist>"`, and the Smoke_Test `src/<pkg>/test_package.py`.
    - Root `conftest.py` as in design: `local` and `ci` profiles, both `max_examples=100` and `print_blob=True`; `ci` adds `derandomize=True` and `database=None`; load `ci` when `CI` is present and non-empty, else `local`.
    - Run `uv lock` and commit `uv.lock`.
    - Verify: `uv sync --locked` exits 0 and creates a single `.venv` at the Workspace_Root. `uv run python -c "import simtj_planning_agent, simtj_evaluation_agent, simtj_demand, simtj_sumo_runner"` exits 0. `uv run pytest` reports 4 passing tests. `uv run ruff check .` and `uv run ruff format --check .` exit 0. `pnpm lint` still exits 0, so WS-PBT accepts the Python files.
    - _Requirements: 1.5, 1.6, 3.1, 3.3, 3.5, 6.4, 7.3, 7.9, 7.15, 7.16, 7.17, 9.1, 9.2, 9.3, 9.4, 9.5, 9.6, 9.7_

  - [x] 7.2 Write the Python Property_Smoke_Test (required, not optional)
    - **Property 0: JSON round-trip preserves plain dictionaries (Python)**
    - **Validates: Requirements 7.6**
    - File `packages/demand/src/simtj_demand/test_json_round_trip.py`, shape as in design: `@given(st.dictionaries(st.text(), st.one_of(st.text(), st.integers(), st.booleans(), st.none())))`, test `test_property_0_json_round_trip`, docstring containing `Feature: repo-scaffold, Property 0` and `Validates: Requirements 7.6`, asserting `json.loads(json.dumps(value)) == value`.
    - No `@settings`, no `max_examples`, no seed (7.10). The run count and profile come only from the root `conftest.py`.
    - Verify: `uv run pytest` reports 5 passing tests, with and without `CI=1`. `uv run ruff check .`, `uv run ruff format --check .` and `pnpm lint` exit 0.
    - _Requirements: 6.5, 7.4, 7.6, 7.7, 7.9, 7.10, 7.12, 7.15, 7.16, 7.17_

- [x] 8. Update `structure.md` for the extra root files (shared-file change)
  - [x] 8.1 Edit `.kiro/steering/structure.md`
    - In the `repo-scaffold` row of the path-ownership table, add `pnpm-lock.yaml`, `.prettierignore`, `.gitignore` (A-01), `vitest.setup.ts`, `conftest.py` (A-09) and the root `tsconfig.json` (D-5). Note `.npmrc` as reserved for future auth/registry settings and not created (D-2).
    - Change nothing else in the file.
    - `.kiro/steering/**` is a shared path under the serialized-merge rule. Before opening the PR, confirm that no other open PR touches `.kiro/steering/**` or the root manifests. Follow the `agent-coordination` steering for branch and PR naming.
    - _Requirements: A-01, A-09 (Assumptions); supports 13.4_

- [x] 9. Gate G0: clean-clone run, breakage checks and evidence
  - [x] 9.1 Run the eight G0 commands twice on a Clean_Clone
    - Make a fresh `git clone` of the branch into a scratch directory, with no `node_modules/`, `.venv/`, `dist/` or caches. Use Node 24 and Python 3.12.
    - Run in order: `pnpm install --frozen-lockfile`, `pnpm build`, `pnpm test`, `pnpm lint`, `pnpm typecheck`, `uv sync --locked`, `uv run pytest`, `uv run ruff check .`. Capture each exit code and final summary line. `pnpm test` must report 11 passes and `uv run pytest` 5 passes, with both Property 0 tests listed as passed.
    - Then run the extra checks: `pnpm format` followed by `git status --porcelain` (empty), `uv run ruff format --check .`, `pnpm test:e2e` (0 tests, exit 0), `pnpm --filter @simtj/web test`, `pnpm --filter infrastructure synth` with no AWS credentials or `AWS_PROFILE`, `pnpm -r ls --depth -1 --json` (ten packages plus root), and `git ls-files apps/web/src` (six placeholders).
    - Run the eight-command sequence a second time with no file change, then confirm `git status --porcelain` is empty.
    - If any Command_Contract in `tech.md` cannot be met as written, update `tech.md` in this PR with the replacement command and the reason. It is a shared steering file, so the 8.1 serialized-merge check applies.
    - _Requirements: 2.4, 2.7, 3.2, 3.3, 5.2, 5.3, 5.4, 5.5, 5.7, 6.3, 6.5, 7.2, 7.4, 9.4, 9.5, 10.2, 11.3, 13.1, 13.3, 13.4, 13.5_

  - [x] 9.2 Run the temporary-breakage checks in a scratch worktree
    - Use `git worktree add` on a scratch branch. Apply one breakage at a time, run the command, record the exit code and the relevant output, then revert. Commit none of it.
    - Run every row of design "Negative checks (layer 4)":
      - 1.4: Node 22 with `pnpm install --frozen-lockfile` → engine error.
      - 1.6: only Python 3.13 available, `UV_PYTHON_DOWNLOADS=never uv sync` → non-zero.
      - 3.4: catalog bump without relock → `pnpm install --frozen-lockfile` non-zero.
      - 3.5: `pyproject.toml` pin change without relock → `uv sync --locked` non-zero.
      - 3.6 (a): `import 'prettier'` in `packages/geospatial/src/index.ts` → `pnpm typecheck` non-zero with `IMP-PHANTOM`.
      - 3.6 (b): import of a transitive-only dependency → `pnpm typecheck` non-zero with `TS2307`.
      - 4.4: `"strict": false` in one package `tsconfig.json`, and separately a removed `extends` → `pnpm lint` non-zero with `WS-TSCONFIG` both times.
      - 4.5: `export const f = (x) => x;` → `pnpm typecheck` non-zero, naming the file.
      - 5.8: one failing package `build`, `typecheck`, `lint` and `test` script in turn → the matching root command fails each time.
      - 6.6: a TS and a Python Smoke_Test expectation changed → `pnpm test` and `uv run pytest` fail.
      - 7.11 and 7.13: TS property inverted → `pnpm test` fails, and the output shows `seed`, `path` and `Counterexample`.
      - 7.12 and 7.13: Python property inverted → `uv run pytest` fails, and the output shows `Falsifying example` and `@reproduce_failure` under the `local` profile. For R-09, also record whether `@reproduce_failure` appears under `CI=1`.
      - 7.14: failing TS mutation run twice with `CI=1` through `pnpm --filter @simtj/contracts test` → same seed and counterexample.
      - 7.15: failing Python mutation run twice with `CI=1 uv run pytest packages/demand` → same falsifying example.
      - 7.16: delete `.hypothesis/`, run `CI=1 uv run pytest` → no `.hypothesis/` directory is created.
      - 7.17: failing TS mutation run twice without `CI` → different seeds.
      - 8.5: in `features/editor/x.ts`, import `../playback/y` and `../../features/realtime/z` → `pnpm lint` reports two `no-restricted-imports` errors.
      - 12.6: delete the `!**/fixtures/**/*.net.xml` line → `pnpm test` fails with `IGN fixtures/zona-rio/area.net.xml`.
      - 10.3: append `--ui` to `test:e2e` → `pnpm lint` fails with `WS-E2E`.
      - 11.4: add `'us-west-2'` to `infrastructure/cdk/lib/index.ts` → `pnpm lint` fails with `WS-REGION`.
    - Remove the worktree afterwards with `git worktree remove`. Do not run `git reset --hard` on the main checkout.
    - _Requirements: 1.4, 1.6, 3.4, 3.5, 3.6, 4.4, 4.5, 5.8, 6.6, 7.11, 7.12, 7.13, 7.14, 7.15, 7.16, 7.17, 8.5, 10.3, 11.4, 12.6_

  - [x] 9.3 Record the G0 evidence in the scaffold PR description
    - Fill the table from design "G0 evidence record": host OS version and CPU architecture; `node`, `pnpm`, `python` and `uv` versions plus the pinned catalog and dev-group versions from 1.1 and 7.1; each G0 command with exit code and final summary line; the second-run `git status --porcelain` output; each breakage check from 9.2 with the command and observed exit code; and the deviations (R-01 placeholder stack, R-02 browser need, R-09 CI-profile output, ESLint `regex` fallback, pnpm allowlist, any `tech.md` change under 13.4).
    - Enter only values observed in 9.1 and 9.2. If a check failed or could not run, say so, with the reason and what unblocks it.
    - _Requirements: 13.2, 13.4, 13.5_

- [x] 10. Final checkpoint
  - Ensure all G0 commands pass and the evidence table is complete, and ask the user if questions arise.

## Notes

- No task is marked optional. `testing.md` forbids optional property tests, so tasks 3.2 and 7.2 are required. The Smoke_Tests and breakage checks are acceptance evidence for Requirements 6, 13 and the `IF … THEN` criteria, so they are required too.
- Root scripts are added in the task that creates what they run, so no root command ever points at a missing script: `format` (1.4), `build`/`test`/`typecheck` (3.1), `dev` (3.4), `test:e2e` (4.1), `lint` (5.1), then `check-workspace.mjs` (5.2) and `check-imports.mjs` (5.3) are prepended.
- The check scripts have no unit tests of their own. Adding them would change the fixed test counts in 6.3 and 6.5, so the 9.2 breakage checks cover their failure paths.
- The scaffold creates placeholders in paths owned by other development agents (A-02). Ownership passes to the `structure.md` owner when the PR merges.
- The whole spec is one PR. Root manifests and `.kiro/steering/**` are shared files: no other PR touching them may be open at the same time.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "1.2", "2.1"] },
    { "id": 1, "tasks": ["1.3", "1.4", "2.2"] },
    { "id": 2, "tasks": ["3.1"] },
    { "id": 3, "tasks": ["3.2", "3.3"] },
    { "id": 4, "tasks": ["3.4"] },
    { "id": 5, "tasks": ["3.5"] },
    { "id": 6, "tasks": ["4.1"] },
    { "id": 7, "tasks": ["5.1", "8.1"] },
    { "id": 8, "tasks": ["5.2"] },
    { "id": 9, "tasks": ["5.3", "7.1"] },
    { "id": 10, "tasks": ["7.2"] },
    { "id": 11, "tasks": ["9.1"] },
    { "id": 12, "tasks": ["9.2"] },
    { "id": 13, "tasks": ["9.3"] }
  ]
}
```
