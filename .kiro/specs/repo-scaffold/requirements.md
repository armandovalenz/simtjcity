# Requirements Document

## Introduction

`repo-scaffold` creates the empty SimTJ City monorepo skeleton. When it is done, every command contract in `.kiro/steering/tech.md` runs green on a workspace that contains no application features. Every later spec's definition-of-done uses these commands, so this spec is the floor the other 13 units build on.

- **Owner:** `infra-agent` (development agent).
- **Owned paths (per `structure.md`):** root workspace manifests: `package.json`, `pnpm-workspace.yaml`, `pyproject.toml`, `uv.lock`, `.nvmrc`, `tsconfig.base.json`, `eslint.config.js`, `.prettierrc`. This spec also claims `pnpm-lock.yaml`, `.npmrc`, `.prettierignore` and `.gitignore`; see Assumptions A-01.
- **Placeholder paths created but not owned:** a minimal `package.json`/`pyproject.toml`, tsconfig and one smoke test inside each workspace directory listed in `structure.md`. Ownership of each placeholder passes to the path owner in `structure.md` when this spec merges (Assumptions A-02).
- **Depends on:** none.
- **AI-DLC wave:** Wave 0 (`docs/AIDLC_SPEC_MAP.md`). **Exit gate G0:** `pnpm install`, `pnpm build`, `pnpm test`, `pnpm lint`, `pnpm typecheck`, `uv sync`, `uv run pytest` and `uv run ruff check .` all pass on the empty workspace.
- **Merge rule:** root manifests are shared files. This spec merges as a single PR with no other open PR touching root manifests.

**Out of scope:**

- Application features of any kind: map, editor, playback, MQTT, comparison, agent logic.
- AWS resources, CDK stacks, IAM, CI workflows under `.github/`. These belong to `infrastructure-security`.
- Contract schemas, Zod/Pydantic models and fixtures. These belong to `data-contracts`.
- The SUMO Dockerfile and runtime image. These belong to `simulation-lifecycle`.
- Runtime dependencies such as MapLibre, Three.js, Strands, sumolib or the AWS SDK. Each owning spec adds its own.
- Real Playwright end-to-end tests. These belong to `integrated-e2e`.

## Glossary

- **Workspace_Root**: The repository root `simtjcity/` and the root manifests listed under Owned paths.
- **TS_Workspace**: The pnpm workspace made of every TypeScript package: `apps/web`, `packages/contracts`, `packages/geospatial`, `packages/scenario-engine`, `packages/playback`, `services/api`, `services/simulation`, `services/realtime`, `services/comparison` and `infrastructure/cdk`.
- **TS_Package**: One member of the TS_Workspace.
- **Python_Workspace**: The uv workspace made of every Python project: `services/agents/planning`, `services/agents/evaluation`, `packages/demand` and `containers/sumo-runner`.
- **Python_Project**: One member of the Python_Workspace.
- **Base_TSConfig**: `tsconfig.base.json` at the Workspace_Root, which every TS_Package extends.
- **Lint_Config**: `eslint.config.js` (ESLint 9 flat config) at the Workspace_Root.
- **Format_Config**: `.prettierrc` and `.prettierignore` at the Workspace_Root.
- **Ruff_Config**: The `[tool.ruff]` section of the root `pyproject.toml`.
- **E2E_Harness**: The Playwright configuration that `pnpm test:e2e` invokes.
- **Ignore_Rules**: The root `.gitignore`.
- **Smoke_Test**: One colocated test per workspace member that imports the member's entry module and asserts one exported constant. It proves the test runner is wired; it does not test behaviour.
- **Property_Smoke_Test**: One property-based test that asserts a trivial JSON round-trip property over generated plain objects. The scaffold contains exactly two: one in `packages/contracts` (fast-check under Vitest) and one in `packages/demand` (Hypothesis under pytest). It proves the property-based test harness is wired; it does not test product behaviour, and it is distinct from a Smoke_Test.
- **Clean_Clone**: A fresh `git clone` of the branch with no `node_modules/`, `.venv/`, `dist/` or cache directories present.
- **Command_Contract**: One command line listed under "Commands" in `.kiro/steering/tech.md`.
- **Fixture_Path**: Any path containing a `fixtures/` directory segment, such as `fixtures/zona-rio/` or `packages/contracts/fixtures/`.
- **Bulk_Geo_Artifact**: A file matching an OSM, SUMO network, SUMO route, SUMO output, trajectory dump or map-tile pattern blocked in the Ignore_Rules.
- **development agent**: A Kiro agent writing this repository through branches and PRs (glossary.md). Distinct from a **product agent**.
- **product agent**: One of the two runtime Python Strands agents on AgentCore, the planning agent and the evaluation agent. `services/agents/planning` and `services/agents/evaluation` hold their code.

## Requirements

### Requirement 1: Pinned runtimes (REQ-REPO-SCAFFOLD-01, P0)

**User Story:** As a development agent, I want Node, pnpm and Python versions pinned in the repository, so that every agent and CI run uses the runtimes AWS Lambda supports.

#### Acceptance Criteria

1. THE Workspace_Root SHALL contain an `.nvmrc` file whose content is the Node major version `24`.
2. THE root `package.json` SHALL declare `engines.node` as a range that accepts Node 24.x and rejects Node 22.x and Node 26.x.
3. THE root `package.json` SHALL declare a `packageManager` field naming one exact pnpm version.
4. IF `pnpm install` is run with a Node major version other than 24, THEN THE Workspace_Root SHALL cause the install to exit non-zero with an engine mismatch error.
5. THE root `pyproject.toml` SHALL declare `requires-python = ">=3.12,<3.13"`.
6. IF `uv sync` is run with only a Python interpreter outside 3.12.x available and uv interpreter downloads disabled, THEN THE Python_Workspace SHALL cause `uv sync` to exit non-zero.

### Requirement 2: TypeScript workspace layout (REQ-REPO-SCAFFOLD-02, P0)

**User Story:** As a development agent, I want every TypeScript package from `structure.md` to exist as a pnpm workspace member, so that I can start feature work inside my owned path without creating manifests.

#### Acceptance Criteria

1. THE `pnpm-workspace.yaml` SHALL list `apps/*`, `packages/*`, `services/*` and `infrastructure/cdk` as workspace globs, and SHALL exclude `packages/demand` and `services/agents/**`.
2. THE TS_Workspace SHALL contain exactly the ten TS_Packages named in the Glossary, at the directory paths named in `structure.md`.
3. THE TS_Workspace SHALL name each TS_Package `@simtj/<directory-name>` (for example `@simtj/web`, `@simtj/contracts`, `@simtj/scenario-engine`) and SHALL name the `infrastructure/cdk` package so that `pnpm --filter infrastructure <script>` selects it and no other package.
4. WHEN `pnpm -r ls --depth -1 --json` is run after install, THE TS_Workspace SHALL report exactly ten workspace packages plus the root.
5. THE TS_Workspace SHALL declare inter-package dependencies only with the `workspace:*` protocol.
6. THE TS_Workspace SHALL mark every TS_Package `"private": true`.
7. THE TS_Workspace SHALL create the empty feature directories `apps/web/src/features/editor`, `playback`, `realtime` and `comparison`, plus `apps/web/src/shared` and `apps/web/src/app`, each holding one tracked placeholder file.

### Requirement 3: Workspace install (REQ-REPO-SCAFFOLD-03, P0)

**User Story:** As a development agent, I want a reproducible install from a clean clone, so that my local results match every other agent's.

#### Acceptance Criteria

1. THE Workspace_Root SHALL commit `pnpm-lock.yaml` and `uv.lock`.
2. WHEN `pnpm install --frozen-lockfile` is run on a Clean_Clone with Node 24, THE TS_Workspace SHALL exit 0.
3. WHEN `uv sync --locked` is run on a Clean_Clone with Python 3.12, THE Python_Workspace SHALL exit 0 and install every Python_Project into a single `.venv` at the Workspace_Root.
4. IF a manifest dependency differs from `pnpm-lock.yaml`, THEN `pnpm install --frozen-lockfile` SHALL exit non-zero.
5. IF a `pyproject.toml` dependency differs from `uv.lock`, THEN `uv sync --locked` SHALL exit non-zero.
6. THE Workspace_Root SHALL configure pnpm so that a TS_Package importing a package absent from the TS_Package's own `package.json` fails `pnpm typecheck` (no phantom dependencies through hoisting).

### Requirement 4: Strict TypeScript base configuration (REQ-REPO-SCAFFOLD-04, P0)

**User Story:** As a development agent, I want one strict TypeScript baseline, so that type safety does not vary between packages.

#### Acceptance Criteria

1. THE Base_TSConfig SHALL set `strict`, `noUncheckedIndexedAccess`, `noImplicitOverride` and `exactOptionalPropertyTypes` to `true`.
2. THE Base_TSConfig SHALL set `module` and `moduleResolution` to a matching ESM-compatible pair and `target` to an ECMAScript version supported by Node 24.
3. THE TS_Workspace SHALL extend the Base_TSConfig from every TS_Package `tsconfig.json`.
4. IF a TS_Package `tsconfig.json` sets `strict` to `false` or omits the `extends` of the Base_TSConfig, THEN `pnpm lint` SHALL exit non-zero, enforced by a repository check script under `scripts/` or an equivalent lint rule.
5. WHEN a file containing an implicit `any` parameter is added to any TS_Package, THE `pnpm typecheck` command SHALL exit non-zero and name that file.

### Requirement 5: Root command contracts (REQ-REPO-SCAFFOLD-05, P0)

**User Story:** As a development agent, I want the root commands in `tech.md` to work across every workspace, so that a definition-of-done means the same thing in every spec.

#### Acceptance Criteria

1. THE root `package.json` SHALL define the scripts `dev`, `build`, `test`, `lint`, `typecheck`, `format` and `test:e2e`.
2. WHEN `pnpm build` is run after install, THE TS_Workspace SHALL run each TS_Package `build` script and exit 0.
3. WHEN `pnpm typecheck` is run, THE TS_Workspace SHALL run `tsc --noEmit` for every TS_Package and exit 0.
4. WHEN `pnpm lint` is run, THE TS_Workspace SHALL run ESLint against every TS_Package and exit 0 with zero errors and zero warnings.
5. WHEN `pnpm format` is run on an unmodified Clean_Clone, THE Format_Config SHALL leave `git status --porcelain` empty.
6. THE root `dev` script SHALL delegate to the `dev` script of `@simtj/web` only; acceptance for this criterion is by script inspection, because development agents do not start dev servers.
7. WHEN `pnpm --filter @simtj/web test` is run, THE TS_Workspace SHALL run only the `@simtj/web` tests and exit 0.
8. IF any TS_Package `build`, `typecheck`, `lint` or `test` script exits non-zero, THEN the corresponding root command SHALL exit non-zero.

### Requirement 6: Single-run unit tests (REQ-REPO-SCAFFOLD-06, P0)

**User Story:** As a development agent, I want unit tests that run once and exit, so that automation never hangs on a watcher.

#### Acceptance Criteria

1. THE TS_Workspace SHALL configure every TS_Package `test` script to invoke Vitest in single-run mode (`vitest run` or `vitest --run`).
2. THE TS_Workspace SHALL include one Smoke_Test, named `*.test.ts`, colocated beside the entry module in every TS_Package.
3. WHEN `pnpm test` is run, THE TS_Workspace SHALL execute ten Smoke_Tests and one Property_Smoke_Test, report eleven passes, and exit 0 without waiting for input.
4. THE Python_Workspace SHALL include one Smoke_Test, named `test_*.py`, beside the package module in every Python_Project.
5. WHEN `uv run pytest` is run from the Workspace_Root, THE Python_Workspace SHALL collect four Smoke_Tests and one Property_Smoke_Test, report five passes, and exit 0.
6. IF a Smoke_Test assertion is changed to fail, THEN the matching root test command SHALL exit non-zero.

### Requirement 7: Property-based test harness (REQ-REPO-SCAFFOLD-13, P0)

**User Story:** As a development agent, I want fast-check and Hypothesis installed and proven in the empty workspace, so that every spec can add property tests without toolchain work.

#### Acceptance Criteria

1. THE TS_Workspace SHALL declare `fast-check` as a devDependency in every TS_Package `package.json` and in the root `package.json`, all at one identical version. Per-package declaration keeps criterion 3.6 (no phantom dependencies) satisfied; the root declaration serves the shared Vitest setup file in criterion 7.8.
2. WHEN `pnpm test` is run, THE TS_Workspace SHALL execute every fast-check property test through Vitest in the same single-run invocation as the Smoke_Tests, with no additional command or flag.
3. THE root `pyproject.toml` SHALL declare `hypothesis` in the Python_Workspace development dependency group.
4. WHEN `uv run pytest` is run from the Workspace_Root, THE Python_Workspace SHALL execute every Hypothesis property test in the same invocation as the Smoke_Tests, with no additional command or flag.
5. FOR ALL generated plain objects with string keys and string, integer, boolean or null values, THE Property_Smoke_Test in `packages/contracts` SHALL assert that `JSON.parse(JSON.stringify(value))` deep-equals the generated value (round-trip property).
6. FOR ALL generated dictionaries with string keys and string, integer, boolean or `None` values, THE Property_Smoke_Test in `packages/demand` SHALL assert that `json.loads(json.dumps(value))` equals the generated value (round-trip property).
7. THE Property_Smoke_Tests SHALL demonstrate the naming convention in `testing.md`: the TypeScript test name SHALL contain `Property 0` and `Validates: Requirements 7.5`, and the Python test name or docstring SHALL contain `Property 0` and `Validates: Requirements 7.6`.
8. THE TS_Workspace SHALL set the default budget of 100 runs per property once, by calling `fc.configureGlobal` in one shared Vitest setup file at the Workspace_Root (`vitest.setup.ts`) that every TS_Package Vitest configuration lists in `setupFiles`.
9. THE Python_Workspace SHALL register two Hypothesis settings profiles, `local` and `ci`, each with `max_examples=100` and `print_blob=True`, once in a `conftest.py` at the Workspace_Root, and SHALL load the `ci` profile when the `CI` environment variable is set and the `local` profile otherwise.
10. THE Property_Smoke_Tests SHALL take their run count and seed from the central configuration in criteria 7.8 and 7.9 only, and SHALL pass no `numRuns`, `seed`, `max_examples` or `@settings` override of their own.
11. WHEN a fast-check property fails during `pnpm test`, THE TS_Workspace SHALL print the failing property's `seed`, its replay `path` and the shrunk `Counterexample` in the test output.
12. WHEN a Hypothesis property fails during `uv run pytest`, THE Python_Workspace SHALL print the `Falsifying example` and the `@reproduce_failure` decorator line in the test output.
13. IF the property asserted by a Property_Smoke_Test is changed to fail, THEN the matching root test command (`pnpm test` or `uv run pytest`) SHALL exit non-zero.
14. WHILE the `CI` environment variable is set, THE TS_Workspace SHALL configure fast-check with one fixed seed committed in the shared Vitest setup file, so that two consecutive runs generate identical inputs.
15. WHILE the `CI` environment variable is set, THE Python_Workspace SHALL run Hypothesis under the `ci` profile with `derandomize=True`, so that two consecutive runs generate identical inputs.
16. WHILE the `CI` environment variable is set, THE Python_Workspace SHALL run Hypothesis under the `ci` profile with `database=None`, so that CI writes no example database.
17. WHILE the `CI` environment variable is unset, THE TS_Workspace and THE Python_Workspace SHALL draw a fresh random seed for each property run.
18. WHEN `git check-ignore` is run on `.hypothesis/examples/x` or `packages/demand/.hypothesis/x`, THE Ignore_Rules SHALL report each path as ignored.

### Requirement 8: Lint and format configuration (REQ-REPO-SCAFFOLD-07, P0)

**User Story:** As a development agent, I want one lint and format configuration for the repository, so that reviews do not argue about style.

#### Acceptance Criteria

1. THE Lint_Config SHALL use the ESLint 9 flat config format and apply type-aware TypeScript rules to every `*.ts` and `*.tsx` file in the TS_Workspace.
2. THE Lint_Config SHALL disable ESLint rules that conflict with Prettier formatting.
3. THE Lint_Config SHALL ignore `dist/`, `build/`, `coverage/`, `cdk.out/`, `node_modules/` and `packages/contracts/schema/`.
4. THE Format_Config SHALL exclude `pnpm-lock.yaml`, `uv.lock`, generated JSON Schema under `packages/contracts/schema/`, and all files under Fixture_Paths.
5. IF a file in `apps/web/src/features/<a>/` imports a module from `apps/web/src/features/<b>/` where `<a>` differs from `<b>`, THEN `pnpm lint` SHALL report an error on that import (P1 criterion; enforces the no-sibling-feature-import rule in `structure.md`).

### Requirement 9: Python workspace (REQ-REPO-SCAFFOLD-08, P0)

**User Story:** As a development agent working on a product agent, demand builder or SUMO runner, I want a single uv workspace with shared test and lint configuration, so that Python code follows the same gates as TypeScript.

#### Acceptance Criteria

1. THE root `pyproject.toml` SHALL declare `[tool.uv.workspace]` with exactly the four Python_Project paths named in the Glossary as members.
2. THE Python_Workspace SHALL give each Python_Project its own `pyproject.toml` with a `snake_case` import package name and a `src/` layout.
3. THE root `pyproject.toml` SHALL configure pytest `testpaths` so that `uv run pytest` from the Workspace_Root discovers tests in all four Python_Projects.
4. WHEN `uv run ruff check .` is run from the Workspace_Root, THE Ruff_Config SHALL lint every Python_Project and exit 0.
5. WHEN `uv run ruff format --check .` is run on an unmodified Clean_Clone, THE Ruff_Config SHALL exit 0.
6. THE Ruff_Config SHALL set `target-version = "py312"` and exclude `.venv/`.
7. THE Python_Workspace SHALL declare no runtime dependencies; development dependencies SHALL be limited to pytest, hypothesis and ruff.

### Requirement 10: End-to-end harness placeholder (REQ-REPO-SCAFFOLD-09, P1)

**User Story:** As the integration owner, I want `pnpm test:e2e` wired to Playwright from day one, so that I add tests without touching root manifests.

#### Acceptance Criteria

1. THE E2E_Harness SHALL place its Playwright configuration at `tests/e2e/playwright.config.ts` with `testDir` set to `tests/e2e`.
2. WHEN `pnpm test:e2e` is run with no test files present, THE E2E_Harness SHALL exit 0 and report zero tests.
3. THE E2E_Harness SHALL disable Playwright watch and UI modes and SHALL set `forbidOnly` to `true` when the `CI` environment variable is set.
4. THE E2E_Harness SHALL exclude `tests/e2e` from `pnpm test`, so that unit test runs do not require Playwright browsers.

### Requirement 11: Infrastructure package skeleton (REQ-REPO-SCAFFOLD-10, P1)

**User Story:** As `infra-agent` working on `infrastructure-security`, I want an empty CDK v2 TypeScript app in place, so that I add stacks without restructuring the package.

#### Acceptance Criteria

1. THE `infrastructure/cdk` TS_Package SHALL contain `bin/` and `lib/stacks/` and `lib/constructs/` directories as named in `structure.md`.
2. THE `infrastructure/cdk` TS_Package SHALL define `synth` and `diff` scripts so that `pnpm --filter infrastructure synth` and `pnpm --filter infrastructure diff` resolve to `cdk synth` and `cdk diff`.
3. WHEN `pnpm --filter infrastructure synth` is run with no AWS credentials and no `AWS_PROFILE` set, THE `infrastructure/cdk` TS_Package SHALL exit 0 and define zero stacks.
4. THE `infrastructure/cdk` TS_Package SHALL read the target region from CDK context or the environment and SHALL contain no literal `us-west-2` string in source files.

### Requirement 12: Bulk artifact ignore rules (REQ-REPO-SCAFFOLD-11, P0)

**User Story:** As a development agent, I want git to reject bulk geodata, SUMO output, tiles and secrets by default, so that licensed or oversized files cannot be committed by accident.

#### Acceptance Criteria

1. WHEN `git check-ignore` is run on a path outside any Fixture_Path ending in `.osm`, `.osm.xml`, `.osm.pbf`, `.net.xml`, `.rou.xml`, `.net.xml.gz`, `.rou.xml.gz`, `.mbtiles` or `.pmtiles`, THE Ignore_Rules SHALL report the path as ignored.
2. WHEN `git check-ignore` is run on `fixtures/zona-rio/area.osm.xml`, `fixtures/zona-rio/area.net.xml` or `fixtures/zona-rio/area.rou.xml`, THE Ignore_Rules SHALL report the path as not ignored.
3. WHEN `git check-ignore` is run on a `.mbtiles`, `.pmtiles` or `tile-cache/` path inside a Fixture_Path, THE Ignore_Rules SHALL report the path as ignored.
4. WHEN `git check-ignore` is run on `.env`, `.env.local`, `cdk.out/x`, `node_modules/x`, `.venv/x`, `foo.pem` or `foo-private.pem.key`, THE Ignore_Rules SHALL report each path as ignored.
5. WHEN `git check-ignore` is run on `.env.example`, THE Ignore_Rules SHALL report the path as not ignored.
6. THE Workspace_Root SHALL include a script under `scripts/` that runs the checks in criteria 1–5 against a fixed path list and exits non-zero on any mismatch, and `pnpm test` SHALL invoke that script.

### Requirement 13: Empty-workspace gate (REQ-REPO-SCAFFOLD-12, P0)

**User Story:** As the integration owner, I want gate G0 proven in a single recorded run, so that wave 1 specs can start on a known-good base.

#### Acceptance Criteria

1. WHEN the eight G0 commands (`pnpm install --frozen-lockfile`, `pnpm build`, `pnpm test`, `pnpm lint`, `pnpm typecheck`, `uv sync --locked`, `uv run pytest`, `uv run ruff check .`) are run in that order on a Clean_Clone, THE Workspace_Root SHALL exit 0 for each command.
2. THE scaffold PR SHALL record the exit code and the final summary line of each G0 command, the Node, pnpm, Python and uv versions used, and the host OS and CPU architecture.
3. WHEN the G0 sequence is run a second time without any file change, THE Workspace_Root SHALL leave `git status --porcelain` empty (no build output or cache tracked by git).
4. IF any Command_Contract in `tech.md` cannot be satisfied as written, THEN the scaffold PR SHALL update `tech.md` in the same PR with the replacement command and the reason.
5. WHEN the G0 sequence in criterion 13.1 is run, THE Workspace_Root SHALL report both Property_Smoke_Tests as passed inside the `pnpm test` and `uv run pytest` output, with no additional G0 command.

## Assumptions and open decisions

- **A-01 Extra root files.** `structure.md` lists eight root manifests for this spec. `pnpm-lock.yaml`, `.npmrc` (for `engine-strict` and isolated linking), `.prettierignore` and `.gitignore` are root config files no other spec owns. This spec assumes ownership of them; `structure.md` needs a one-line update in the same PR.
- **A-02 Placeholder ownership handoff.** The scaffold writes minimal manifests and Smoke_Tests inside paths owned by other development agents, including `apps/web/*` config files owned by `web-shell-agent` and `tests/e2e/` owned by the integration owner. Ownership transfers on merge. Confirm the owners accept this, or have each owner create its own placeholder in wave 1 (which would make G0 unprovable in wave 0).
- **A-03 `.gitignore` already exists.** The current file covers most of Requirement 12. Requirement 12 verifies it and adds the check script; it does not rewrite it. The comment "see packages/contracts fixtures" in the file is out of date against `structure.md` and should read "see `fixtures/` paths".
- **A-04 `packages/contracts/python`.** Generated Pydantic models live inside a TypeScript package. This spec does not make it a uv workspace member. `data-contracts` decides whether it becomes a fifth Python_Project; G1 needs Python to parse fixtures, so the decision is required before wave 1 closes.
- **A-05 Infrastructure package name.** `tech.md` uses `pnpm --filter infrastructure`. The package can be named `infrastructure` or `@simtj/infrastructure` (pnpm matches an unscoped filter against a scoped name when unique). Default: `@simtj/infrastructure`, checked by criterion 2.3.
- **A-06 Format check command.** `tech.md` has `pnpm format` (write) but no check mode, and Requirement 5.5 relies on `git status` after a write. A `pnpm format:check` script would be cleaner for CI. Adding it changes `tech.md`; decide in this PR or in `infrastructure-security` CI work.
- **A-07 Ignore-rule script in `pnpm test`.** Requirement 12.6 places a repository check inside the unit test command. The alternative is a separate `pnpm check:repo` script, which would also change `tech.md`.
- **A-08 Web build tool.** Vitest implies Vite for `apps/web`. The scaffold uses a minimal Vite + React TypeScript config with no MapLibre or Three.js dependency. `web-shell-auth` may replace the config.
- **A-09 Property-based test tooling.** Added on 2026-10-31 per the "Property-based testing is mandatory" section of `.kiro/steering/testing.md` and the `tech.md` toolchain table: `fast-check` under Vitest and `hypothesis` under pytest, 100 runs per property, seed and shrunk counterexample reported on failure (Requirement 7). Choices made here: `fast-check` is declared per TS_Package plus once at the root (7.1); CI uses a fixed fast-check seed, Hypothesis `derandomize=True` and `database=None` (7.14–7.16). `.hypothesis/` is already in the root `.gitignore`. The central configuration adds two root files not in the A-01 list, `vitest.setup.ts` and `conftest.py`; this spec assumes ownership of them, and the same `structure.md` update covers them. Both Property_Smoke_Tests use the label `Property 0` because they demonstrate the convention rather than a `design.md` property; they validate different criteria (7.5 and 7.6).

## Risks

- **R-01 Empty CDK synth.** `cdk synth` on an app with zero stacks may print a warning or exit non-zero depending on the CDK CLI version. Mitigation: verify on the pinned CDK version; if it fails, Requirement 11.3 falls back to synthesizing one empty placeholder stack with no resources, labeled as a placeholder, and `infrastructure-security` removes it.
- **R-02 Playwright with no tests.** Playwright exits 1 on "No tests found" unless `--pass-with-no-tests` is passed. Requirement 10.2 depends on that flag being present in the pinned Playwright version.
- **R-03 Strictness churn.** `exactOptionalPropertyTypes` and `noUncheckedIndexedAccess` are stricter than many library typings expect, and MapLibre or AWS SDK types may need workarounds later. Relaxing them is a locked-decision change, so the cost lands on feature specs. Mitigation: decide now; downgrade to `strict` only if the team prefers lower friction.
- **R-04 Serialized merge bottleneck.** Every wave 1 spec rebases on this PR, and any later root-manifest change blocks other root-manifest PRs. Mitigation: keep this PR to config only and merge it before any wave 1 branch opens.
- **R-05 Lambda runtime drift.** Node 24 and Python 3.12 are chosen to match Lambda runtimes. If a pinned tool (CDK CLI, Playwright, ruff) drops support for either, the pin conflicts with `tech.md`. Mitigation: pin tool versions in lockfiles and record them in the G0 evidence (13.2).
- **R-06 Apple Silicon vs CI architecture.** Local agents run on macOS ARM64, while CI may run Linux x86-64. Lockfile-resolved native wheels or binaries can differ between hosts. Mitigation: G0 evidence records host OS and architecture; CI in `infrastructure-security` repeats G0 on Linux.
