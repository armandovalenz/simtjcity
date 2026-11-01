# Design Document: repo-scaffold

## Overview

`repo-scaffold` produces the empty SimTJ City monorepo: root manifests, ten TypeScript workspace packages, four Python projects, one smoke test per member, two Property_Smoke_Tests, shared lint/format/type configuration, a Playwright placeholder, an empty CDK v2 app and three repository check scripts. It contains no product behaviour. Its only output is that the eight G0 commands exit 0 on a Clean_Clone (Requirement 13), and that every later spec can add code inside its owned path without editing root manifests.

The design is organised around four mechanisms:

1. **One pnpm workspace, one uv workspace.** pnpm drives every TypeScript package through recursive scripts (`pnpm -r <script>`). uv drives every Python project from one root `pyproject.toml` and one `.venv`.
2. **Central configuration, thin members.** Strictness (`tsconfig.base.json`), lint rules (`eslint.config.js`), formatting (`.prettierrc`), ruff and the property-test budget (`vitest.setup.ts`, `conftest.py`) are each defined once at the Workspace_Root. Members only extend or reference them.
3. **One version per tool.** A pnpm catalog in `pnpm-workspace.yaml` holds every shared devDependency version, so `fast-check`, `vitest`, `typescript` and `eslint` resolve to one store entry across the workspace (Requirement 7.1).
4. **Checks that would otherwise be review comments are scripts.** `scripts/check-workspace.mjs` (run by `pnpm lint`), `scripts/check-imports.mjs` (run by `pnpm typecheck`) and `scripts/check-ignore-rules.mjs` (run by `pnpm test`) turn the structural criteria (4.4, 3.6, 12.6 and others) into exit codes.

### Research findings that shape the design

Content from the sources below was rephrased for compliance with licensing restrictions. Versions marked "pinned at implementation" must be resolved to one exact version in the lockfiles and recorded in the G0 evidence (13.2).

| Finding | Source | Design consequence |
|---|---|---|
| From pnpm 11, `.npmrc` is read only for auth and registry settings. All other settings (`nodeLinker`, hoisting, `engineStrict`, …) live in `pnpm-workspace.yaml`. | [pnpm v10→v11 migration](https://pnpm.io/11.x/migration), [pnpm 11.0 release notes](https://github.com/pnpm/pnpm.io/blob/main/blog/releases/11.0.md) | Settings go in `pnpm-workspace.yaml`. No `.npmrc` is created (deviation from A-01, see Decision D-2). |
| pnpm 12 is the current release line; 12.0 (2026-08-26) is a rewrite of pnpm in Rust. | [pnpm installation](https://pnpm.io/installation), [Wikipedia: pnpm](https://en.wikipedia.org/wiki/Pnpm) | Default pin is the latest pnpm **11.x** patch; moving to 12.x is a recorded decision (D-1). |
| TypeScript 7.0 (native Go compiler, GA 2026-07-08) ships no programmatic API, so typescript-eslint cannot run on it; 6.0.x is the last JavaScript-based line (6.0.3, 2026-04-16). | [OpenReplay: Should you upgrade to TS 7](https://blog.openreplay.com/upgrade-typescript-7/), [dev.to: TS 7 and typescript-eslint](https://dev.to/gabrielanhaia/typescript-7-has-no-stable-compiler-api-yet-thats-why-typescript-eslint-wont-install-4pa) | Pin `typescript` to **6.0.x** (6.0.3 at time of writing). Type-aware linting (8.1) depends on it. |
| TypeScript 6.0 changes defaults, including `types: []`, `module: esnext`, `moduleResolution: bundler`. | [typescript-eslint issue #12123](https://github.com/typescript-eslint/typescript-eslint/issues/12123) | `tsconfig.base.json` sets `module`, `moduleResolution`, `target` and `types` explicitly instead of relying on defaults. |
| typescript-eslint 8.72.1 was released 2026-10-26. | [typescript-eslint releases](https://github.com/typescript-eslint/typescript-eslint/releases) | Pin `typescript-eslint` 8.72.x (pinned at implementation). Use `projectService`. |
| ESLint 10 (2026) removed eslintrc entirely; flat config is the only format. | [InfoQ: ESLint v10](https://infoq.com/news/2026/04/eslint-10-release) | `tech.md` locks **ESLint 9** flat config. Pin latest ESLint **9.x**; upgrading to 10 is a `tech.md` change and out of scope (D-3). |
| Vitest 5.0.0 was released 2026-09-03; Vitest 4.1 added Vite 8 support and uses the installed Vite. | [Vitest 5 announcement](https://main.vitest.dev/blog/vitest-5), [Vitest 4.1](https://main.vitest.dev/blog/vitest-4-1), [workers-sdk issue #15618](https://github.com/cloudflare/workers-sdk/issues/15618) | Pin Vitest **5.x** and Vite **8.x** (exact patch pinned at implementation). |
| fast-check exposes global configuration for run count and seed. | [fast-check configuration](https://fast-check.dev/docs/configuration/) | `fc.configureGlobal` in `vitest.setup.ts` (7.8, 7.14). |
| Hypothesis `settings` accepts `max_examples`, `derandomize`, `database`, `print_blob`; current docs are 6.155.x. | [Hypothesis settings](https://hypothesis.readthedocs.io/en/latest/healthchecks.html), [Hypothesis settings tutorial](https://hypothesis.readthedocs.io/en/latest/tutorial/settings.html) | Two profiles in root `conftest.py` (7.9, 7.15, 7.16). Pin Hypothesis 6.x (pinned at implementation). |
| uv locks the whole workspace at once; `uv sync` and `uv run` act on the workspace root by default. | [uv workspaces](https://docs.astral.sh/uv/concepts/projects/workspaces) | The root project depends on the four members as workspace sources so a plain `uv sync --locked` installs all of them (3.3, D-4). |
| Playwright fails on "No tests found" unless `--pass-with-no-tests` is given. | [Playwright CLI](https://playwright.dev/docs/test-cli) | `test:e2e` passes the flag (10.2, R-02). |
| The CDK CLI is versioned separately from `aws-cdk-lib` (CLI line 2.1000.0+); the CLI must be at least as new as the library. Zero-stack apps print "This app contains no stacks". | [aws-cdk issue #32775](https://github.com/aws/aws-cdk/issues/32775), [CDK troubleshooting](https://docs.aws.amazon.com/cdk/v2/guide/troubleshooting.html), [aws-cdk issue #29797](https://github.com/aws/aws-cdk/issues/29797) | Pin `aws-cdk` CLI and `aws-cdk-lib` separately; verify zero-stack exit code (R-01). |

Other tools are pinned at implementation: Prettier 3.x, `eslint-config-prettier`, `@eslint/js` (matching ESLint 9), `@playwright/test`, `aws-cdk-lib` 2.x, `aws-cdk` CLI 2.1xxx, `constructs` 10.x, React 18+ (latest stable major), `@vitejs/plugin-react`, `@types/node` 24.x, pytest, ruff, `uv_build`.

### Design decisions that need confirmation

| ID | Decision | Default | Alternative and trade-off |
|---|---|---|---|
| D-1 | pnpm release line | Latest **11.x** patch in `packageManager` | 12.x is current but a ground-up Rust rewrite less than three months old. Both read `pnpm-workspace.yaml`; switching later is a one-line change plus lockfile regeneration. |
| D-2 | `.npmrc` | **Not created.** Settings live in `pnpm-workspace.yaml`. | A-01 assumed `.npmrc` for `engine-strict` and linking. Under pnpm ≥ 11 those keys would be ignored there. The `structure.md` update (A-01) lists `.npmrc` as reserved for future auth/registry settings. |
| D-3 | ESLint major | **9.x**, as locked in `tech.md` | ESLint 10 needs a `tech.md` change in its own PR. |
| D-4 | How `uv sync` installs all four members | Root `[project].dependencies` lists the four members as `{ workspace = true }` sources | 9.7 says "no runtime dependencies". This design reads that as "no third-party runtime dependencies"; internal workspace members are not third-party. The alternative, `uv sync --all-packages`, changes the `tech.md` command contract. |
| D-5 | Root-level TypeScript files | A root `tsconfig.json` covers `vitest.setup.ts` and `tests/e2e/**/*.ts` | Without it these files are neither type-checked nor type-aware linted. It is one more root file for the A-01 `structure.md` update. |
| D-6 | Prettier scope | Code and config files only. Markdown, `design/**` and `docs/**` are excluded. | Formatting Markdown would rewrite steering, spec and docs files owned by other agents or by humans in the scaffold PR, breaking 5.5 or the ownership rules. |
| D-7 | TypeScript version | **6.0.x** | TypeScript 7 cannot host typescript-eslint yet. Revisit when typescript-eslint supports it. |

## Architecture

### Command flow

```mermaid
flowchart LR
  subgraph Root["Workspace_Root scripts (package.json)"]
    install["pnpm install"]
    build["pnpm build"]
    test["pnpm test"]
    lint["pnpm lint"]
    typecheck["pnpm typecheck"]
    e2e["pnpm test:e2e"]
    format["pnpm format"]
  end

  subgraph Checks["scripts/"]
    cir["check-ignore-rules.mjs"]
    cws["check-workspace.mjs"]
    cim["check-imports.mjs"]
  end

  subgraph TS["TS_Workspace (10 packages)"]
    pbuild["build: tsc / vite build"]
    ptest["test: vitest run"]
    plint["lint: eslint --max-warnings 0"]
    ptc["typecheck: tsc --noEmit"]
  end

  subgraph Py["Python_Workspace (4 projects)"]
    uvsync["uv sync --locked"]
    pytest["uv run pytest"]
    ruff["uv run ruff check ."]
  end

  install --> TS
  build -->|pnpm -r build| pbuild
  test --> cir --> |pnpm -r test| ptest
  lint --> cws --> |eslint root files| plint
  typecheck --> cim --> |tsc root + pnpm -r typecheck| ptc
  e2e --> pw["playwright test --pass-with-no-tests"]
  format --> prettier["prettier --write ."]

  ptest -. setupFiles .-> vsetup["vitest.setup.ts (fc.configureGlobal)"]
  pytest -. auto-loaded .-> conf["conftest.py (Hypothesis profiles)"]
  uvsync --> pytest
```

Recursive pnpm commands (`pnpm -r`) exclude the workspace root by default, so root scripts never recurse into themselves. They run in topological order and stop with a non-zero exit when any member script fails, which gives Requirement 5.8 without extra wiring.

### Configuration inheritance

```mermaid
flowchart TB
  base["tsconfig.base.json (strict baseline)"]
  rootts["tsconfig.json (root files)"]
  pkg["<pkg>/tsconfig.json (typecheck: src + tests + config)"]
  pkgb["<pkg>/tsconfig.build.json (emit: src minus tests)"]
  web["apps/web/tsconfig.json (bundler + DOM + JSX overrides)"]
  base --> rootts
  base --> pkg --> pkgb
  base --> web

  eslint["eslint.config.js"] -->|found by upward lookup| lintpkg["each package: eslint ."]
  setup["vitest.setup.ts"] -->|setupFiles| vit["each package vitest.config.ts"]
  catalog["pnpm-workspace.yaml catalog"] -->|catalog: protocol| deps["every package.json devDependency"]
  pyroot["pyproject.toml ([tool.ruff], [tool.pytest], [dependency-groups])"] --> members["4 member pyproject.toml"]
  conftest["conftest.py"] -->|ancestor of all testpaths| pytests["all pytest collection"]
```

### Ownership after merge

The scaffold writes files in paths owned by other development agents (A-02). On merge, ownership follows `structure.md`. Root files listed in the "Root files" table below stay with `infra-agent`; the A-01/A-09 `structure.md` update in this PR adds `pnpm-lock.yaml`, `.prettierignore`, `.gitignore`, `vitest.setup.ts`, `conftest.py`, root `tsconfig.json`, and reserves `.npmrc`.

## Components and Interfaces

### File tree created or modified

Files marked `(M)` already exist and are modified. Everything else is new. `<pkg>` files follow the TS member template below.

```
simtjcity/
├── .gitignore                         (M) comment fix (A-03) + Playwright output dirs
├── .nvmrc                             24
├── .prettierrc
├── .prettierignore
├── package.json                       root scripts, engines, packageManager, root devDeps
├── pnpm-workspace.yaml                packages, settings, catalog
├── pnpm-lock.yaml                     generated, committed
├── tsconfig.base.json
├── tsconfig.json                      root files only (D-5)
├── eslint.config.js
├── vitest.setup.ts                    fc.configureGlobal (7.8, 7.14)
├── pyproject.toml                     uv workspace root, ruff, pytest, dev group
├── uv.lock                            generated, committed
├── conftest.py                        Hypothesis profiles (7.9, 7.15, 7.16)
├── scripts/
│   ├── check-ignore-rules.mjs         Requirement 12.6
│   ├── check-workspace.mjs            Requirements 2.3, 2.5, 2.6, 4.4, 6.1, 7.1, 7.10, 10.3, 11.4
│   └── check-imports.mjs              Requirement 3.6
├── apps/web/
│   ├── package.json                   @simtj/web (dev, build, test, lint, typecheck)
│   ├── tsconfig.json                  bundler/DOM/JSX overrides
│   ├── vite.config.ts                 React plugin only (A-08)
│   ├── vitest.config.ts
│   ├── index.html
│   └── src/
│       ├── index.ts                   export const PACKAGE_NAME
│       ├── index.test.ts              Smoke_Test
│       ├── main.tsx                   mounts a placeholder root component
│       ├── app/README.md              placeholder → web-shell-agent
│       ├── shared/README.md           placeholder → web-shell-agent
│       └── features/
│           ├── editor/README.md       placeholder → map-editor-agent
│           ├── playback/README.md     placeholder → 3d-agent
│           ├── realtime/README.md     placeholder → realtime-agent
│           └── comparison/README.md   placeholder → comparison-agent
├── packages/
│   ├── contracts/                     @simtj/contracts  (TS member template)
│   │   └── src/json-round-trip.property.test.ts   Property_Smoke_Test (7.5)
│   ├── geospatial/                    @simtj/geospatial
│   ├── scenario-engine/               @simtj/scenario-engine
│   ├── playback/                      @simtj/playback
│   └── demand/                        Python member template, simtj_demand
│       └── src/simtj_demand/test_json_round_trip.py   Property_Smoke_Test (7.6)
├── services/
│   ├── api/                           @simtj/api
│   ├── simulation/                    @simtj/simulation
│   ├── realtime/                      @simtj/realtime
│   ├── comparison/                    @simtj/comparison
│   └── agents/
│       ├── planning/                  Python member, simtj_planning_agent
│       └── evaluation/                Python member, simtj_evaluation_agent
├── containers/sumo-runner/            Python member, simtj_sumo_runner (no Dockerfile)
├── infrastructure/cdk/                @simtj/infrastructure
│   ├── package.json                   build, synth, diff, test, lint, typecheck
│   ├── cdk.json
│   ├── tsconfig.json / tsconfig.build.json / vitest.config.ts
│   ├── bin/app.ts                     new App(); zero stacks; app.synth()
│   └── lib/
│       ├── index.ts                   PACKAGE_NAME, resolveTargetRegion()
│       ├── index.test.ts              Smoke_Test
│       ├── stacks/.gitkeep
│       └── constructs/.gitkeep
└── tests/e2e/
    └── playwright.config.ts           testDir: tests/e2e, no test files
```

`fixtures/` and `packages/contracts/{schema,python,fixtures}/` are not created. Their owners (`geo-agent`, `contracts-agent`) create them; the Ignore_Rules already cover them, and `check-ignore-rules.mjs` tests paths that do not need to exist.

### TS member template

Applies to the nine non-web packages. `<dir>` is the directory name; `<entry>` is `src` except for `infrastructure/cdk`, where it is `lib`.

| File | Content |
|---|---|
| `package.json` | `name: "@simtj/<dir>"` (cdk: `@simtj/infrastructure`), `private: true`, `type: "module"`, `version: "0.0.0"`, `exports`/`types` pointing at `dist/index.js` and `dist/index.d.ts`, scripts below, devDependencies from the catalog. |
| `tsconfig.json` | `extends: "../../tsconfig.base.json"`, `compilerOptions: { rootDir: ".", noEmit: true }`, `include: ["<entry>", "vitest.config.ts"]` (cdk adds `bin`). |
| `tsconfig.build.json` | `extends: "./tsconfig.json"`, `compilerOptions: { noEmit: false, rootDir: "<entry>", outDir: "dist" }`, `exclude: ["**/*.test.ts"]` (cdk: `rootDir: "."`, includes `bin` and `lib`). |
| `vitest.config.ts` | See "Vitest configuration" below. |
| `<entry>/index.ts` | `export const PACKAGE_NAME = '@simtj/<dir>' as const;` |
| `<entry>/index.test.ts` | Smoke_Test: `import { PACKAGE_NAME } from './index.js'; it('exports its package name', () => expect(PACKAGE_NAME).toBe('@simtj/<dir>'))`. |

Member scripts:

| Script | Command |
|---|---|
| `build` | `tsc -p tsconfig.build.json` |
| `typecheck` | `tsc -p tsconfig.json --noEmit` |
| `lint` | `eslint . --max-warnings 0` |
| `test` | `vitest run` |

devDependencies (all `catalog:`): `typescript`, `vitest`, `fast-check`, `eslint`, `@types/node`. Every TS_Package declares `fast-check` (7.1) even if it has no property test yet, so the first property test in any package needs no manifest change and no phantom resolution.

`apps/web` differs as follows. Scripts: `dev: vite`, `build: vite build`, plus the four above. Dependencies: `react`, `react-dom`; devDependencies add `vite`, `@vitejs/plugin-react`, `@types/react`, `@types/react-dom`. `tsconfig.json` overrides `module: "esnext"`, `moduleResolution: "bundler"`, `jsx: "react-jsx"`, `lib: ["es2024", "dom", "dom.iterable"]`, `types: ["vite/client"]`, `noEmit: true`, and includes `src`, `vite.config.ts`, `vitest.config.ts`. Its Smoke_Test imports `src/index.ts`, not `main.tsx`, so the test needs no DOM.

`infrastructure/cdk` differs as follows. Dependencies: `aws-cdk-lib`, `constructs`. devDependency: `aws-cdk` (CLI). Extra scripts: `synth: tsc -p tsconfig.build.json && cdk synth`, `diff: tsc -p tsconfig.build.json && cdk diff`. `cdk.json` is `{ "app": "node dist/bin/app.js" }` with no region in context.

### Root files

#### `.nvmrc`

```
24
```

#### `package.json` (root)

```json
{
  "name": "simtjcity",
  "private": true,
  "type": "module",
  "packageManager": "pnpm@11.<x>.<y>",
  "engines": { "node": ">=24.0.0 <25.0.0" },
  "scripts": {
    "dev": "pnpm --filter @simtj/web dev",
    "build": "pnpm -r build",
    "test": "node scripts/check-ignore-rules.mjs && pnpm -r test",
    "lint": "node scripts/check-workspace.mjs && eslint --max-warnings 0 eslint.config.js vitest.setup.ts scripts tests/e2e && pnpm -r lint",
    "typecheck": "node scripts/check-imports.mjs && tsc -p tsconfig.json --noEmit && pnpm -r typecheck",
    "format": "prettier --write .",
    "test:e2e": "playwright test --config tests/e2e/playwright.config.ts --pass-with-no-tests"
  },
  "devDependencies": {
    "@eslint/js": "catalog:",
    "@playwright/test": "catalog:",
    "@types/node": "catalog:",
    "eslint": "catalog:",
    "eslint-config-prettier": "catalog:",
    "fast-check": "catalog:",
    "globals": "catalog:",
    "prettier": "catalog:",
    "typescript": "catalog:",
    "typescript-eslint": "catalog:",
    "vitest": "catalog:"
  }
}
```

- `engines.node` accepts 24.x and rejects 22.x and 26.x (1.2). pnpm fails an install when the project's own `engines.node` does not match the running Node, regardless of `engineStrict`; `engineStrict: true` additionally rejects incompatible dependencies (1.4).
- `packageManager` names one exact version (1.3); `<x>.<y>` is pinned at implementation (D-1).
- `pnpm test` runs the ignore check first because it is fast and has no install-order dependency.

#### `pnpm-workspace.yaml`

```yaml
packages:
  - apps/*
  - packages/*
  - services/*
  - infrastructure/cdk
  - '!packages/demand'
  - '!services/agents/**'

# pnpm >= 11 reads these from here, not from .npmrc (D-2)
engineStrict: true
nodeLinker: isolated
publicHoistPattern: []
strictPeerDependencies: true
saveWorkspaceProtocol: rolling   # inter-package deps written as workspace:* (2.5)

catalog:
  typescript: 6.0.<x>
  vitest: 5.<x>.<y>
  fast-check: <exact>
  eslint: 9.<x>.<y>
  '@eslint/js': 9.<x>.<y>
  typescript-eslint: 8.72.<x>
  eslint-config-prettier: <exact>
  globals: <exact>
  prettier: 3.<x>.<y>
  '@playwright/test': <exact>
  '@types/node': 24.<x>.<y>
  vite: 8.<x>.<y>
  '@vitejs/plugin-react': <exact>
  react: <exact>
  react-dom: <exact>
  '@types/react': <exact>
  '@types/react-dom': <exact>
  aws-cdk-lib: 2.<x>.<y>
  aws-cdk: 2.1<xxx>.<y>
  constructs: 10.<x>.<y>
```

Catalog entries are exact versions (no `^`), so "one identical version" (7.1) holds by construction. `services/*` would also match `services/agents`; the negation keeps it out even if someone adds a `package.json` there. If pnpm's build-script allowlist blocks a native dependency during implementation, the allowlist setting is added here and recorded in the PR.

**Phantom dependencies (3.6).** The isolated linker keeps transitive dependencies inside `node_modules/.pnpm/`, which is not on Node's or TypeScript's resolution path from a package's source. `publicHoistPattern: []` stops anything being hoisted into the root `node_modules`. That closes transitive phantoms, and `tsc` reports `TS2307` for them. One path remains: a package can resolve a **root** devDependency (for example `prettier`) by walking up to `/node_modules`. `scripts/check-imports.mjs` closes it (see below), and it runs inside `pnpm typecheck`, so the criterion's "fails `pnpm typecheck`" wording holds.

#### `tsconfig.base.json`

```json
{
  "compilerOptions": {
    "target": "es2024",
    "lib": ["es2024"],
    "module": "nodenext",
    "moduleResolution": "nodenext",
    "types": ["node"],
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "noImplicitOverride": true,
    "exactOptionalPropertyTypes": true,
    "noFallthroughCasesInSwitch": true,
    "verbatimModuleSyntax": true,
    "isolatedModules": true,
    "resolveJsonModule": true,
    "declaration": true,
    "sourceMap": true,
    "skipLibCheck": true,
    "forceConsistentCasingInFileNames": true
  }
}
```

`module`/`moduleResolution` are the matching ESM pair `nodenext`/`nodenext`, and `es2024` is fully supported by Node 24 (4.2). Every option is explicit because TypeScript 6 changed several defaults. `nodenext` requires `.js` extensions on relative imports, which the smoke tests follow.

#### `tsconfig.json` (root, D-5)

`extends: "./tsconfig.base.json"`, `compilerOptions: { noEmit: true }`, `include: ["vitest.setup.ts", "tests/e2e/**/*.ts"]`. Root `.mjs` scripts are plain JavaScript and linted without type information.

#### `eslint.config.js`

```js
import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import prettier from 'eslint-config-prettier';
import globals from 'globals';
import { defineConfig, globalIgnores } from 'eslint/config';

const FEATURES = ['editor', 'playback', 'realtime', 'comparison'];

const featureBoundary = (feature) => {
  const others = FEATURES.filter((f) => f !== feature).join('|');
  return {
    files: [`apps/web/src/features/${feature}/**/*.{ts,tsx}`],
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [{
          regex: `(^|/)features/(${others})(/|$)|^(\\.\\./)+(${others})(/|$)`,
          message: 'Features must not import sibling features (structure.md). Move shared code to src/shared.',
        }],
      }],
    },
  };
};

export default defineConfig(
  globalIgnores(['**/dist/', '**/build/', '**/coverage/', '**/cdk.out/',
                 '**/node_modules/', 'packages/contracts/schema/']),
  js.configs.recommended,
  tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      globals: globals.node,
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
  },
  { files: ['**/*.{js,mjs,cjs}'], extends: [tseslint.configs.disableTypeChecked] },
  ...FEATURES.map(featureBoundary),
  prettier,
);
```

- Type-aware rules apply to every `*.ts`/`*.tsx` file through `projectService`, which finds the nearest `tsconfig.json` (8.1). Each package's `tsconfig.json` includes its config files so no file falls outside a project.
- `eslint-config-prettier` comes last and turns off formatting rules (8.2).
- Ignores cover 8.3. Paths in a flat config resolve relative to the config file, so `eslint .` run from a package directory applies the same ignores.
- The feature boundary rule (8.5, P1) matches the import string. It catches `../playback/x`, `../../features/playback/x` and any future `@/features/playback` alias. A known false positive is a local directory inside one feature that shares a sibling feature's name and is reached through `../`. If path aliases are added, `web-shell-agent` can replace this with a resolver-based rule (`import-x/no-restricted-paths`).
- The `regex` pattern option must be present in the pinned ESLint 9.x. If it is not, the implementation uses gitignore-style `group` patterns with the same coverage.

#### `.prettierrc` and `.prettierignore`

`.prettierrc`:

```json
{ "singleQuote": true, "trailingComma": "all", "printWidth": 100, "semi": true }
```

`.prettierignore`:

```
pnpm-lock.yaml
uv.lock
packages/contracts/schema/
**/fixtures/**
**/dist/
**/coverage/
**/cdk.out/
*.md
design/
docs/
.kiro/
```

The first four lines are 8.4. The Markdown, `design/`, `docs/` and `.kiro/` lines are D-6. Prettier also skips `.gitignore`d files by default. `pnpm format` on a Clean_Clone produces no diff (5.5) because every file the scaffold commits inside Prettier's scope is written already formatted; the implementation runs `pnpm format` before committing and the G0 run confirms an empty `git status --porcelain`.

#### `pyproject.toml` (root)

```toml
[project]
name = "simtj-workspace"
version = "0.0.0"
requires-python = ">=3.12,<3.13"
dependencies = [
  "simtj-planning-agent",
  "simtj-evaluation-agent",
  "simtj-demand",
  "simtj-sumo-runner",
]

[tool.uv]
package = false            # the root is never built or installed itself

[tool.uv.workspace]
members = [
  "services/agents/planning",
  "services/agents/evaluation",
  "packages/demand",
  "containers/sumo-runner",
]

[tool.uv.sources]
simtj-planning-agent   = { workspace = true }
simtj-evaluation-agent = { workspace = true }
simtj-demand           = { workspace = true }
simtj-sumo-runner      = { workspace = true }

[dependency-groups]
dev = ["pytest==<x>", "hypothesis==<x>", "ruff==<x>"]

[tool.pytest.ini_options]
testpaths = [
  "services/agents/planning/src",
  "services/agents/evaluation/src",
  "packages/demand/src",
  "containers/sumo-runner/src",
]
addopts = ["--import-mode=importlib", "--strict-markers"]

[tool.ruff]
target-version = "py312"
line-length = 100
extend-exclude = [".venv", "node_modules", "**/dist"]

[tool.ruff.lint]
select = ["E", "F", "W", "I", "UP", "B"]
```

- `requires-python` is exactly 1.5. With only a non-3.12 interpreter and downloads disabled (`UV_PYTHON_DOWNLOADS=never`), `uv sync` cannot satisfy it and exits non-zero (1.6).
- `members` lists exactly the four Python_Projects (9.1). The root is a virtual, non-packaged project (`package = false`); it exists to carry `requires-python`, the dev group and the workspace dependencies (D-4).
- `uv sync` installs the default `dev` group, so pytest, hypothesis and ruff land in the single root `.venv` (3.3, 7.3). Those are the only dev dependencies (9.7).
- `--import-mode=importlib` lets four projects each contain a `test_package.py` without pytest's basename collision.
- `extend-exclude` keeps ruff's built-in excludes and names `.venv` explicitly (9.6).

#### Python member template

For each member `<path>` with distribution name `<dist>` and import package `<pkg>`:

| Member path | `<dist>` | `<pkg>` |
|---|---|---|
| `services/agents/planning` | `simtj-planning-agent` | `simtj_planning_agent` |
| `services/agents/evaluation` | `simtj-evaluation-agent` | `simtj_evaluation_agent` |
| `packages/demand` | `simtj-demand` | `simtj_demand` |
| `containers/sumo-runner` | `simtj-sumo-runner` | `simtj_sumo_runner` |

```
<path>/
├── pyproject.toml             [project] name=<dist>, version 0.0.0, requires-python ">=3.12,<3.13",
│                              dependencies = []; [build-system] uv_build
└── src/<pkg>/
    ├── __init__.py            PACKAGE_NAME = "<dist>"
    └── test_package.py        Smoke_Test: assert PACKAGE_NAME == "<dist>"
```

`uv_build` uses the `src/` layout and derives `<pkg>` from `<dist>` (9.2). Members declare no dependencies and no dev groups; tests use the root dev group.

#### `conftest.py` (root)

```python
"""Central Hypothesis configuration. Property tests must not override it (Requirement 7.10)."""

import os

from hypothesis import settings

PBT_MAX_EXAMPLES = 100

settings.register_profile("local", max_examples=PBT_MAX_EXAMPLES, print_blob=True)
settings.register_profile(
    "ci",
    max_examples=PBT_MAX_EXAMPLES,
    print_blob=True,
    derandomize=True,   # 7.15: same inputs on every CI run
    database=None,      # 7.16: CI writes no example database
)


def _ci_enabled() -> bool:
    return os.environ.get("CI", "") != ""


settings.load_profile("ci" if _ci_enabled() else "local")
```

pytest loads a `conftest.py` in the rootdir before collecting the test paths below it, so this runs once for all four projects (7.9). The `local` profile keeps Hypothesis' default random generation and the default `.hypothesis/` database, which is already ignored (7.17, 7.18). "CI is set" means present and non-empty, in both languages.

#### `vitest.setup.ts` (root)

```ts
import fc from 'fast-check';

/** Central property-test budget. Property tests must not override it (Requirement 7.10). */
export const PBT_NUM_RUNS = 100;
/** Fixed CI seed. Changing it changes CI inputs; record the reason in the PR. */
export const PBT_CI_SEED = 20261031;

const ciEnabled = (process.env['CI'] ?? '') !== '';

fc.configureGlobal(
  ciEnabled ? { numRuns: PBT_NUM_RUNS, seed: PBT_CI_SEED } : { numRuns: PBT_NUM_RUNS },
);
```

- Outside CI no seed is set, so fast-check draws a new seed per run (7.17). In CI the committed seed makes consecutive runs generate identical inputs (7.14).
- `fc.assert` failures already print `seed`, `path` and the shrunk `Counterexample` in the thrown error, and Vitest prints that error (7.11).
- **Single module instance.** `configureGlobal` mutates module state, so the setup file and the test must load the same `fast-check` instance. The setup file resolves `fast-check` from the root `node_modules`; the test resolves it from the package's `node_modules`. With one catalog version both are symlinks to the same `.pnpm/fast-check@<v>` directory, and Vite resolves symlinks to the real path, so there is one instance. The Property_Smoke_Test asserts `fc.readConfigureGlobal().numRuns === 100` before running its property, so a split instance fails loudly instead of silently running a different budget.

#### Vitest configuration (per package)

```ts
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],          // cdk: 'lib/**/*.test.ts'
    setupFiles: [fileURLToPath(new URL('../../vitest.setup.ts', import.meta.url))],
    environment: 'node',
    watch: false,
  },
});
```

All ten packages sit two levels below the root, so the relative path is the same everywhere. `watch: false` backs up `vitest run` (6.1). `tests/e2e` is outside every package's `include`, which keeps Playwright out of `pnpm test` (10.4).

#### `tests/e2e/playwright.config.ts`

```ts
import { defineConfig } from '@playwright/test';

const ciEnabled = (process.env['CI'] ?? '') !== '';

export default defineConfig({
  testDir: '.',            // resolves to tests/e2e (10.1)
  forbidOnly: ciEnabled,   // 10.3
  retries: 0,
  reporter: 'list',
  projects: [],            // integrated-e2e adds browser projects
});
```

`testDir` is resolved relative to the config file, so `'.'` is `tests/e2e`. Playwright has no config switch for watch or UI mode; both exist only as CLI flags (`--ui`). 10.3 is therefore met by `test:e2e` never passing `--ui`, and `check-workspace.mjs` fails if the root `test:e2e` script contains `--ui` or `--watch`. With an empty `projects` list Playwright needs no browser binaries, so 10.2 runs on a Clean_Clone without `playwright install`; this is verified at implementation (R-02).

#### `infrastructure/cdk`

`lib/index.ts`:

```ts
export const PACKAGE_NAME = '@simtj/infrastructure' as const;

/** Reads the target region from CDK context, then the environment. Never a literal (11.4). */
export function resolveTargetRegion(
  context: { tryGetContext(key: string): unknown },
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  const fromContext = context.tryGetContext('region');
  if (typeof fromContext === 'string' && fromContext !== '') return fromContext;
  return env['CDK_DEFAULT_REGION'] ?? env['AWS_REGION'];
}
```

`bin/app.ts` creates `new App()`, defines no stacks and calls `app.synth()` (11.3). `resolveTargetRegion` is exported for `infrastructure-security`; the scaffold does not call it because there is no stack to place. `lib/stacks/` and `lib/constructs/` hold a `.gitkeep` each (11.1). R-01 covers the zero-stack exit code.

#### `.gitignore` changes (A-03)

- Replace the comment "see packages/contracts fixtures" with "see `fixtures/` paths".
- Add Playwright output: `test-results/`, `playwright-report/`, `blob-report/`, `playwright/.cache/`, so 13.3 holds after `pnpm test:e2e`.
- No existing rule is removed. The existing rules already satisfy 12.1–12.5 and 7.18; `check-ignore-rules.mjs` proves it.

### Check scripts

All three are dependency-free Node ESM scripts (they may import `typescript`, a root devDependency). Each resolves the repository root with `git rev-parse --show-toplevel`, so it behaves the same from any working directory. Each prints one line per failure in the form `<CHECK-ID> <path>: <message> (Requirement X.Y)` and exits 1 if any failure was found, 0 otherwise, and 2 on an internal error such as a missing `git` binary.

#### `scripts/check-ignore-rules.mjs` (Requirement 12.6)

- **Case table.** A frozen array of `{ path, expect: 'ignored' | 'not-ignored', criterion }`, committed in the script:

| Group | Paths | Expect | Criterion |
|---|---|---|---|
| Bulk extensions outside fixtures | `data/sample<ext>` and `services/api/sample<ext>` for each of `.osm`, `.osm.xml`, `.osm.pbf`, `.net.xml`, `.rou.xml`, `.net.xml.gz`, `.rou.xml.gz`, `.mbtiles`, `.pmtiles` | ignored | 12.1 |
| Look-alike directory | `fixtures-old/area.net.xml` (not a Fixture_Path) | ignored | 12.1 |
| Fixture allowlist | `fixtures/zona-rio/area.osm.xml`, `area.net.xml`, `area.rou.xml`; `packages/contracts/fixtures/sample.net.xml` | not-ignored | 12.2 |
| Tiles inside fixtures | `fixtures/zona-rio/tiles.mbtiles`, `fixtures/zona-rio/tiles.pmtiles`, `fixtures/zona-rio/tile-cache/0.png` | ignored | 12.3 |
| Secrets and build output | `.env`, `.env.local`, `cdk.out/x`, `node_modules/x`, `.venv/x`, `foo.pem`, `foo-private.pem.key` | ignored | 12.4 |
| Env template | `.env.example` | not-ignored | 12.5 |
| Hypothesis database | `.hypothesis/examples/x`, `packages/demand/.hypothesis/x` | ignored | 7.18 |
| Sanity | `packages/contracts/src/index.ts`, `pyproject.toml` | not-ignored | guards against an over-broad rule |

Directories such as `data/` and `services/api/` were chosen because no other rule ignores them, so each case tests the extension rule rather than an unrelated directory rule.

- **Execution.** One call: `git check-ignore --no-index --verbose --non-matching -z --stdin`, with all paths written to stdin NUL-separated. `--no-index` evaluates rules only, so a tracked fixture does not mask a rule bug; `-z` avoids quoting issues.
- **Parsing.** Output is a sequence of `source, line, pattern, path` NUL-separated records. A path is **ignored** when `pattern` is non-empty and does not start with `!`; an empty pattern (no match) or a `!` pattern (re-included) means **not ignored**.
- **Exit status.** `git check-ignore` exits 0 or 1 depending on whether anything matched; both are normal. Any other status is an internal error (exit 2). Then each case's actual result is compared to `expect`.

#### `scripts/check-workspace.mjs` (run by `pnpm lint`)

The script carries the expected list of ten TS_Package directories from the requirements glossary and compares it with the directories that actually contain a `package.json` under the `pnpm-workspace.yaml` globs; any difference is a failure (2.2). It parses each `package.json` as JSON and each `tsconfig*.json` with `ts.readConfigFile`, which tolerates comments.

| Check ID | Rule | Criterion |
|---|---|---|
| WS-NAME | Package names are `@simtj/<dir>`; `infrastructure/cdk` is `@simtj/infrastructure` and is the only name ending in `infrastructure`. | 2.3 |
| WS-SET | Exactly the ten expected directories have a `package.json`. | 2.2 |
| WS-PRIVATE | Every package has `"private": true`. | 2.6 |
| WS-PROTO | Any dependency on an `@simtj/*` package uses `workspace:*`. | 2.5 |
| WS-CATALOG | Every external devDependency, root included, uses `catalog:`; `fast-check` appears in every package and the root. | 7.1 |
| WS-TSCONFIG | Every `tsconfig*.json` in a package reaches `tsconfig.base.json` through its `extends` chain, and the effective options from `ts.parseJsonConfigFileContent` have `strict === true`. | 4.3, 4.4 |
| WS-TEST | Every package `test` script is `vitest run` or contains `vitest --run`, and never `--watch`. | 6.1 |
| WS-E2E | The root `test:e2e` script contains no `--ui` and no `--watch`. | 10.3 |
| WS-PBT | No `*.test.ts` file passes `numRuns` or `seed` to `fc.assert`/`fc.property`; no `test_*.py` file uses `@settings`, `max_examples=` or `settings(` overrides. | 7.10 |
| WS-REGION | No file under `infrastructure/cdk/{bin,lib}` contains the literal `us-west-2`. | 11.4 |

WS-PBT is a text check. It is deliberately strict: a later spec that needs a higher budget for one property must change the check in the same PR and state the reason, which is the `testing.md` rule for raising a budget.

#### `scripts/check-imports.mjs` (run by `pnpm typecheck`, Requirement 3.6)

For each TS_Package, it lists every `.ts`/`.tsx` file included by that package's `tsconfig.json` (via `ts.parseJsonConfigFileContent`), extracts import specifiers with `ts.preProcessFile`, and keeps bare specifiers (not relative, not absolute). Each is reduced to a package name (`@scope/name` or `name`). It fails with `IMP-PHANTOM <file>: imports '<name>' which is not declared in <package>/package.json` unless the name is:

- in that package's `dependencies`, `devDependencies` or `peerDependencies`;
- a Node built-in (`node:` prefix or listed in `module.builtinModules`);
- the package's own name.

`ts.preProcessFile` also returns `import type` and `/// <reference types>` targets, so type-only phantoms are caught as well.

## Data Models

The scaffold has no runtime data. Its "data" is the shape of configuration and the evidence record.

### Workspace inventory

| Kind | Path | Name | Entry module | Smoke_Test | Property_Smoke_Test |
|---|---|---|---|---|---|
| TS | `apps/web` | `@simtj/web` | `src/index.ts` | `src/index.test.ts` | — |
| TS | `packages/contracts` | `@simtj/contracts` | `src/index.ts` | `src/index.test.ts` | `src/json-round-trip.property.test.ts` |
| TS | `packages/geospatial` | `@simtj/geospatial` | `src/index.ts` | `src/index.test.ts` | — |
| TS | `packages/scenario-engine` | `@simtj/scenario-engine` | `src/index.ts` | `src/index.test.ts` | — |
| TS | `packages/playback` | `@simtj/playback` | `src/index.ts` | `src/index.test.ts` | — |
| TS | `services/api` | `@simtj/api` | `src/index.ts` | `src/index.test.ts` | — |
| TS | `services/simulation` | `@simtj/simulation` | `src/index.ts` | `src/index.test.ts` | — |
| TS | `services/realtime` | `@simtj/realtime` | `src/index.ts` | `src/index.test.ts` | — |
| TS | `services/comparison` | `@simtj/comparison` | `src/index.ts` | `src/index.test.ts` | — |
| TS | `infrastructure/cdk` | `@simtj/infrastructure` | `lib/index.ts` | `lib/index.test.ts` | — |
| Py | `services/agents/planning` | `simtj-planning-agent` | `src/simtj_planning_agent/__init__.py` | `test_package.py` | — |
| Py | `services/agents/evaluation` | `simtj-evaluation-agent` | `src/simtj_evaluation_agent/__init__.py` | `test_package.py` | — |
| Py | `packages/demand` | `simtj-demand` | `src/simtj_demand/__init__.py` | `test_package.py` | `test_json_round_trip.py` |
| Py | `containers/sumo-runner` | `simtj-sumo-runner` | `src/simtj_sumo_runner/__init__.py` | `test_package.py` | — |

Expected counts: `pnpm test` reports 11 passing tests (10 smoke + 1 property, 6.3); `uv run pytest` reports 5 (4 smoke + 1 property, 6.5).

### Property_Smoke_Test shapes

**TypeScript (`packages/contracts/src/json-round-trip.property.test.ts`).**

```ts
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

type PlainValue = string | number | boolean | null;

const plainObject = fc.dictionary(
  fc.string(),
  fc.oneof(fc.string(), fc.integer(), fc.boolean(), fc.constant(null)),
  { noNullPrototype: true },
);

describe('Feature: repo-scaffold', () => {
  it('Property 0: JSON round-trip preserves plain objects (Validates: Requirements 7.5)', () => {
    expect(fc.readConfigureGlobal().numRuns).toBe(100);
    fc.assert(
      fc.property(plainObject, (value: Record<string, PlainValue>) => {
        expect(JSON.parse(JSON.stringify(value))).toEqual(value);
      }),
    );
  });
});
```

`fc.integer()` stays inside 32-bit range and never produces `-0`, `NaN` or `Infinity`, which are the values JSON does not round-trip, so the generator matches the criterion's value set exactly. `noNullPrototype: true` keeps generated objects comparable with `JSON.parse` output, which always has `Object.prototype`. Keys such as `__proto__` remain possible; if the property shrinks to one, that is a real finding handled under `testing.md` (fix or correct the requirement, never weaken the property).

**Python (`packages/demand/src/simtj_demand/test_json_round_trip.py`).**

```python
import json

from hypothesis import given
from hypothesis import strategies as st

plain_dicts = st.dictionaries(
    st.text(),
    st.one_of(st.text(), st.integers(), st.booleans(), st.none()),
)


@given(plain_dicts)
def test_property_0_json_round_trip(value: dict[str, str | int | bool | None]) -> None:
    """Feature: repo-scaffold, Property 0: JSON round-trip preserves plain dicts.

    Validates: Requirements 7.6
    """
    assert json.loads(json.dumps(value)) == value
```

Python's `json` round-trips arbitrary-size integers and lone surrogates (escaped by `ensure_ascii`), so the strategy needs no filtering. Neither test passes a run count, seed or `@settings` (7.10).

### G0 evidence record (13.2)

The scaffold PR description carries one table:

| Field | Example shape |
|---|---|
| Host | `macOS <ver>, arm64` |
| Tool versions | `node vX`, `pnpm X`, `python 3.12.X`, `uv X` |
| Per G0 command | command, exit code, final summary line (for example `Tests 11 passed (11)` / `5 passed in 0.8s`) |
| Second-run check | `git status --porcelain` output after the second G0 sequence (expected empty, 13.3) |
| Negative checks | each mutation from the Testing Strategy, the command run, and the observed non-zero exit |
| Deviations | any `tech.md` change made under 13.4, with reason |

Values are what was observed on the run. Nothing is filled in from expectation.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system-essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

The scaffold has no product logic, so it has exactly two `FOR ALL` criteria: 7.5 and 7.6. Both state the same JSON round-trip law, one per language, and exist to prove that each property-based test harness is wired. Per A-09 and criterion 7.7, both carry the label **Property 0**: they demonstrate the naming convention rather than a product property. They are listed separately below because each has its own test and validates a different criterion, which keeps the `testing.md` rule "one property test per property" intact per language.

Every other criterion was classified in the prework as a smoke, example, edge-case or integration check. Most are statements about static configuration or about external tool behaviour (pnpm, uv, git, Playwright, CDK), where 100 generated inputs find nothing that two or three chosen examples miss. The ignore rules (12.1–12.5) were considered for a property over generated path stems and rejected: random directory names collide with unrelated ignore rules (`logs/`, `tmp/`, `build/`) and add flakiness rather than coverage. The fixed case table in `check-ignore-rules.mjs` covers them.

### Property 0: JSON round-trip preserves plain objects (TypeScript)

*For all* plain objects whose keys are strings and whose values are strings, integers, booleans or `null`, `JSON.parse(JSON.stringify(value))` deep-equals `value`. The test runs under Vitest inside `pnpm test`, takes its run count (100) and CI seed only from `vitest.setup.ts`, and is titled `Property 0: … (Validates: Requirements 7.5)` under the `Feature: repo-scaffold` describe block.

**Validates: Requirements 7.5**

### Property 0: JSON round-trip preserves plain dictionaries (Python)

*For all* dictionaries whose keys are strings and whose values are strings, integers, booleans or `None`, `json.loads(json.dumps(value)) == value`. The test runs inside `uv run pytest`, takes `max_examples` (100) and the CI profile only from the root `conftest.py`, and its docstring carries `Feature: repo-scaffold, Property 0` and `Validates: Requirements 7.6`.

**Validates: Requirements 7.6**

## Error Handling

The scaffold's "errors" are failing commands. The rule is that every failure is a non-zero exit with a message that names the file and the criterion, so an agent can fix it without reading this design.

| Failure | Where it surfaces | Behaviour |
|---|---|---|
| Wrong Node major | `pnpm install` | pnpm refuses the install because the root `engines.node` does not match (`ERR_PNPM_UNSUPPORTED_ENGINE` or the equivalent in the pinned version). Non-zero exit (1.4). |
| Wrong pnpm version | any `pnpm` command | pnpm compares itself with `packageManager` and either switches version or errors, depending on the pinned line's behaviour. Recorded in G0 evidence. |
| No Python 3.12 | `uv sync` | uv reports that no interpreter satisfies `>=3.12,<3.13`. Non-zero exit (1.6). |
| Lockfile drift | `pnpm install --frozen-lockfile`, `uv sync --locked` | Both tools refuse to update the lockfile and exit non-zero (3.4, 3.5). |
| Phantom import | `pnpm typecheck` | Transitive: `tsc` reports `TS2307` with file and line. Root-declared: `IMP-PHANTOM <file>: imports '<name>' …` from `check-imports.mjs`. Both non-zero (3.6). |
| Weakened tsconfig | `pnpm lint` | `WS-TSCONFIG <path>: strict is not true` or `… does not extend tsconfig.base.json (Requirement 4.4)`. |
| Implicit `any` | `pnpm typecheck` | `tsc` prints `<file>(<line>,<col>): error TS7006` (4.5). |
| Sibling feature import | `pnpm lint` | ESLint `no-restricted-imports` error with the message from `eslint.config.js` (8.5). |
| Member script failure | any root recursive script | `pnpm -r` stops, prints the failing package and exits non-zero (5.8). |
| Failing smoke or property test | `pnpm test`, `uv run pytest` | Runner exits non-zero. fast-check's error includes `seed`, `path` and `Counterexample`; Hypothesis prints `Falsifying example` and `@reproduce_failure(...)` because `print_blob=True` (6.6, 7.11–7.13). |
| Global PBT config not applied | `pnpm test` | The `readConfigureGlobal().numRuns` assertion fails in the Property_Smoke_Test, so a split `fast-check` instance cannot pass silently. |
| Ignore-rule regression | `pnpm test` | `IGN <path>: expected ignored, got not-ignored (Requirement 12.1)`, exit 1, before any Vitest run. |
| `git` unavailable or not a repository | any check script | Exit 2 with `internal error: …`. Distinct from a rule failure so CI does not report it as a policy violation. |
| Zero-stack synth exits non-zero | `pnpm --filter infrastructure synth` | Handled by the R-01 fallback below; never by suppressing the exit code. |

Check scripts never print environment values, file contents beyond the offending specifier, or credentials; they only print paths, rule IDs and criterion numbers.

## Testing Strategy

### Approach

The scaffold is configuration, so most of its verification is example-based and integration-based, in line with the PBT guidance for IaC and configuration validation. Property-based testing applies only where the requirements ask for it: the two Property_Smoke_Tests, which prove the harness rather than product logic.

Verification happens in four layers:

1. **Committed tests** (run by every later G0): ten TS Smoke_Tests, four Python Smoke_Tests and the two Property_Smoke_Tests. Expected counts are 11 and 5 (6.3, 6.5).
2. **Committed checks** (run inside root commands): `check-ignore-rules.mjs` in `pnpm test`, `check-workspace.mjs` in `pnpm lint`, `check-imports.mjs` in `pnpm typecheck`. They turn structural criteria into exit codes on every run.
3. **G0 run** (13.1): the eight commands in order on a Clean_Clone, then the same sequence again, then `git status --porcelain` (13.3). Plus `pnpm format`, `uv run ruff format --check .`, `pnpm test:e2e`, `pnpm --filter infrastructure synth` and `pnpm --filter @simtj/web test`.
4. **Negative checks**: each `IF … THEN … SHALL exit non-zero` criterion is proved by a temporary mutation in a scratch worktree (`git worktree add`), never committed. The command and observed exit code go in the G0 evidence.

The check scripts have no unit tests of their own. Adding them would change the test counts fixed by 6.3 and 6.5, so their failure paths are covered by the negative checks in layer 4 instead. If a later spec wants script unit tests, it updates those counts in the same PR.

### Property test configuration

- Libraries: `fast-check` under Vitest, `hypothesis` under pytest. Neither is reimplemented.
- Budget: 100 runs per property, set once in `vitest.setup.ts` (`fc.configureGlobal`) and once in `conftest.py` (`max_examples=100`). Tests pass no overrides (7.10, enforced by WS-PBT).
- CI determinism: fixed fast-check seed `PBT_CI_SEED`; Hypothesis `ci` profile with `derandomize=True` and `database=None`. Local runs use fresh randomness.
- Tagging: TS test title `Property 0: JSON round-trip preserves plain objects (Validates: Requirements 7.5)` inside `describe('Feature: repo-scaffold')`; Python docstring `Feature: repo-scaffold, Property 0: … Validates: Requirements 7.6`.
- Each property is implemented by a single property-based test.

### Negative checks (layer 4)

| Criterion | Mutation | Command | Expected |
|---|---|---|---|
| 1.4 | Run with Node 22 (`nvm use 22`) | `pnpm install --frozen-lockfile` | non-zero, engine error |
| 1.6 | Only Python 3.13 on PATH, `UV_PYTHON_DOWNLOADS=never` | `uv sync` | non-zero |
| 3.4 | Bump a catalog version without relocking | `pnpm install --frozen-lockfile` | non-zero |
| 3.5 | Add `hypothesis` version change in `pyproject.toml` without relocking | `uv sync --locked` | non-zero |
| 3.6 (a) | `import 'prettier'` in `packages/geospatial/src/index.ts` (root devDep, undeclared) | `pnpm typecheck` | non-zero, `IMP-PHANTOM` |
| 3.6 (b) | Import a transitive-only dependency (for example a dependency of `vitest`) | `pnpm typecheck` | non-zero, `TS2307` |
| 4.4 | Set `"strict": false` in one package `tsconfig.json`; separately remove `extends` | `pnpm lint` | non-zero, `WS-TSCONFIG` (both) |
| 4.5 | Add `export const f = (x) => x;` | `pnpm typecheck` | non-zero, names the file |
| 5.8 | Make one package `build`, `typecheck`, `lint` and `test` fail in turn | matching root command | non-zero each |
| 6.6 | Change a TS and a Python Smoke_Test expectation | `pnpm test`, `uv run pytest` | non-zero each |
| 7.11, 7.13 | Change the TS property to `expect(...).not.toEqual(value)` | `pnpm test` | non-zero; output shows `seed`, `path`, `Counterexample` |
| 7.12, 7.13 | Change the Python property to `!=` | `uv run pytest` | non-zero; output shows `Falsifying example` and `@reproduce_failure` |
| 7.14 | Failing TS mutation, run twice with `CI=1` | `pnpm --filter @simtj/contracts test` | same seed and counterexample both times |
| 7.15 | Failing Python mutation, run twice with `CI=1` | `uv run pytest packages/demand` | same falsifying example both times |
| 7.16 | Delete `.hypothesis/`, run with `CI=1` | `uv run pytest` | no `.hypothesis/` directory created |
| 7.17 | Run the failing TS mutation twice without `CI` | `pnpm --filter @simtj/contracts test` | different seeds |
| 8.5 | In `features/editor/x.ts`, import `../playback/y` and `../../features/realtime/z` | `pnpm lint` | non-zero, two `no-restricted-imports` errors |
| 12.6 | Delete the `!**/fixtures/**/*.net.xml` line | `pnpm test` | non-zero, `IGN fixtures/zona-rio/area.net.xml` |
| 10.3 | Append `--ui` to `test:e2e` | `pnpm lint` | non-zero, `WS-E2E` |
| 11.4 | Add `'us-west-2'` to `lib/index.ts` | `pnpm lint` | non-zero, `WS-REGION` |

### Requirement coverage

| Requirement | Verified by |
|---|---|
| 1 Pinned runtimes | Inspection (1.1, 1.3, 1.5); range examples (1.2); negative checks (1.4, 1.6) |
| 2 TS layout | `check-workspace.mjs` WS-SET/NAME/PROTO/PRIVATE; `pnpm -r ls --depth -1 --json` count in G0 (2.4); `git ls-files apps/web/src` for 2.7 |
| 3 Install | G0 (3.2, 3.3, plus `uv run python -c "import simtj_demand, …"`); negative checks (3.4–3.6) |
| 4 Strict TS | Inspection (4.1, 4.2); WS-TSCONFIG (4.3, 4.4); negative check (4.5) |
| 5 Root commands | G0 (5.2–5.5, 5.7); script inspection (5.1, 5.6); negative checks (5.8) |
| 6 Single-run tests | WS-TEST (6.1); G0 counts (6.3, 6.5); negative check (6.6) |
| 7 PBT harness | Property 0, TypeScript and Python (7.5, 7.6); WS-CATALOG (7.1); WS-PBT (7.10); `readConfigureGlobal` assertion (7.8); conftest inspection (7.9); negative and determinism checks (7.11–7.17); ignore case (7.18); G0 output (7.2, 7.4, 13.5) |
| 8 Lint/format | Inspection (8.1–8.4); negative check (8.5); G0 lint and format |
| 9 Python workspace | Inspection (9.1, 9.2, 9.6, 9.7); G0 (9.3–9.5) |
| 10 E2E harness | Inspection (10.1); `pnpm test:e2e` exit 0 with "0 tests" (10.2); WS-E2E (10.3); test count 11 (10.4) |
| 11 CDK skeleton | Inspection (11.1, 11.2); `synth` with `AWS_PROFILE` unset and no credentials (11.3); WS-REGION (11.4) |
| 12 Ignore rules | `check-ignore-rules.mjs` case table (12.1–12.5); negative check (12.6) |
| 13 G0 gate | G0 evidence table (13.1, 13.2, 13.5); second run and `git status` (13.3); PR review (13.4) |

## Risks and Mitigations

| ID | Risk | Mitigation in this design |
|---|---|---|
| R-01 | `cdk synth` on a zero-stack app may warn or exit non-zero, depending on the CLI version. | Verify on the pinned `aws-cdk` CLI. If it exits non-zero, `bin/app.ts` adds one `ScaffoldPlaceholderStack` with no resources, no `env` (so no region and no credentials are needed), a description stating it is a placeholder, and a `// remove in infrastructure-security` comment. 11.3's "zero stacks" then becomes "one empty placeholder stack", recorded as a deviation in the G0 evidence. |
| R-02 | Playwright exits 1 on "No tests found" without `--pass-with-no-tests`, and may require browser binaries. | `test:e2e` passes `--pass-with-no-tests`. `projects: []` avoids a browser requirement; G0 confirms exit 0 on a Clean_Clone without `playwright install`. If the pinned version still needs browsers, the evidence records that and `integrated-e2e` owns the install step. |
| R-03 | `exactOptionalPropertyTypes` and `noUncheckedIndexedAccess` cause friction with MapLibre, AWS SDK or Three.js typings later. | Kept, as the requirements decide. Package `tsconfig.json` files may add options but WS-TSCONFIG forbids turning `strict` off. Relaxing either flag is a locked-decision change in its own PR. |
| R-04 | Serialized merge bottleneck on root manifests. | The PR contains configuration and placeholders only. The catalog in `pnpm-workspace.yaml` means later specs add a dependency with one catalog line plus their own `package.json`; that is still a shared-file edit, so it still follows the serialized-merge rule. |
| R-05 | Lambda runtime drift: a pinned tool drops Node 24 or Python 3.12. | Exact versions in the catalog, `uv.lock` and `packageManager`; versions recorded in G0 evidence. TypeScript is held at 6.0.x for the same reason (D-7). |
| R-06 | macOS ARM64 locally vs Linux x86-64 in CI resolve different native binaries (Vite 8's Rolldown, ruff, Playwright). | pnpm and uv lockfiles record per-platform optional binaries. G0 evidence states host OS and architecture. `infrastructure-security` repeats G0 on Linux CI. |
| R-07 | pnpm line choice (D-1): pnpm 12 is a rewrite; pnpm 11 may reach end of life during the MVP. | Default to the latest 11.x. The switch is one `packageManager` line plus a lockfile regeneration, verified by rerunning G0. |
| R-08 | Two `fast-check` instances (setup file vs test) make `configureGlobal` silently ineffective. | One catalog version (WS-CATALOG) plus the `readConfigureGlobal().numRuns` assertion in the Property_Smoke_Test. |
| R-09 | `print_blob=True` may not print `@reproduce_failure` under `derandomize=True` in the pinned Hypothesis version. | 7.12 is verified under the `local` profile, which is where developers reproduce failures. The CI-profile behaviour is checked in the 7.15 negative check and recorded; if absent, the evidence says so and the requirement owner decides. |
| R-10 | WS-PBT is a text check and can produce false positives (for example, a comment containing `numRuns`). | Messages name the file and line. A later spec that needs a per-property budget changes the check in the same PR and states the reason, as `testing.md` requires. |

## Consistency with assumptions A-01 to A-09

| Assumption | How the design treats it |
|---|---|
| A-01 Extra root files | Claimed: `pnpm-lock.yaml`, `.prettierignore`, `.gitignore`, plus `vitest.setup.ts`, `conftest.py` (A-09) and root `tsconfig.json` (D-5). `.npmrc` is reserved but not created (D-2). One `structure.md` update in this PR lists them. |
| A-02 Placeholder handoff | Placeholders are minimal and named in the file tree; ownership passes on merge. Feature directories carry a `README.md` naming the owning development agent. |
| A-03 `.gitignore` exists | Verified, not rewritten. Only the comment fix and Playwright output directories are added. |
| A-04 `packages/contracts/python` | Not a uv member and not created. `data-contracts` decides. |
| A-05 CDK package name | `@simtj/infrastructure`, selected by `pnpm --filter infrastructure`; WS-NAME checks uniqueness. |
| A-06 Format check | No `format:check` script is added. 5.5 is verified by `pnpm format` plus `git status --porcelain`. |
| A-07 Ignore check in `pnpm test` | Kept: `pnpm test` runs `check-ignore-rules.mjs` first. |
| A-08 Web build tool | Minimal Vite 8 + React config with `@vitejs/plugin-react` only. `web-shell-auth` may replace it. |
| A-09 PBT tooling | Implemented as specified: per-package and root `fast-check`, `vitest.setup.ts`, `conftest.py`, CI seed, `derandomize`, `database=None`, both tests labelled `Property 0`. |

If a decision in D-1 to D-7 is rejected, the affected requirement may need to change. D-4 in particular depends on reading 9.7 as "no third-party runtime dependencies"; if that reading is wrong, the alternative is `uv sync --all-packages`, which requires a `tech.md` update under 13.4.
