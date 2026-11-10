# Implementation Plan: web-shell-auth

> **Owner:** `web-shell-agent` — this spec's owned paths are in `.kiro/steering/structure.md`.
> Run these tasks as `web-shell-agent` (agent picker), or let `simtj-orchestrator` dispatch them.
> An agent whose owned paths differ must delegate to the owner, not edit across the
> boundary. Cross-owner needs go through the "Requests to other owners" flow, and any
> `packages/contracts` change merges first as its own PR. (See `agent-coordination.md`.)

## Overview

`web-shell-auth` builds the React 18 + TypeScript (strict) frame of `@simtj/web` under `apps/web/src/app/` and `apps/web/src/shared/`, following the package layout in `design.md`. Tasks run in dependency order, and each task leaves `apps/web` in a state where its "Verify" commands exit 0:

1. Extend the repo-scaffold `apps/web` skeleton: dependencies, Vite and Vitest configs (jsdom and browser suites), the directory layout, the contract prerequisite test and the ESLint boundaries (feature isolation, `src/shared` and `src/app` import rules, i18n literal rules).
2. Build the shared pure cores in this order: Runtime_Config schema, I18n_Module with the `en-US` and `es-MX` Message_Catalog files and their checks, the Banned_Wording_List, ids, the Error_Presenter, retry and error-body mapping, the Api_Client, the App_Event_Bus with the `realtime.runState` slot, session readers and the Permission_Check, the Label_Bar, accessibility helpers and the Client_Logger. Then assemble the `src/shared/index.ts` read surface.
3. Build the Auth_Module: PKCE, the authorize URL with `lang`, callback classification, token checks, the Token_Store, refresh, sign-out and the Session_Hook test build.
4. Build the Route_Guard and the Route_Permission_Table (live route on `run.replay`), then the Layout_Shell with Primary_Navigation, Account_Menu and language switcher, then the Map_Provider (MapLibre v6 `setWorkerUrl`, attribution, terrain source).
5. Build the screens: Sign_In_Page and callback pages, Project_Picker, Overview with the Delete_Project_Dialog and recovery note, Members_Page, Users_Page and the error pages, then wire bootstrap and routes.
6. Add the feature registry, Feature_Boundary and the Realtime_Host with its injected loader, then the bundle and secret checks, the browser suite, and close with the gate G2 checkpoint.

**Copy checklist.** Every task that renders user-visible text applies these steps, and the task text does not repeat them:

- Take every string from the Message_Catalog through `useT()` or `t()`. Task 3.3 writes every shell key quoted in Requirements 1 to 21 and in the design copy tables into both `en-US.json` and `es-MX.json`, so later tasks only consume keys. A task that finds a missing key adds it to both files in the same commit and runs the catalog check (task 3.6).
- Use "road segment" and "intersection" in copy, and the 15.17 terminology table. Format numbers with `formatNumber` and dates with `formatDateTime` (`America/Tijuana`).
- Announce only through `announce()` with a `Translated` value. Show errors only through `ErrorMessage`. Render success UI only from `ApiResult.ok === true`.
- Write example tests per criterion (`testing.md`): one happy path with explicit input and output, one invalid input asserting the documented code or message, and, where they apply, missing field, duplicate idempotency key, unauthorized caller, malformed payload and timeout. Render each screen in both Supported_Locales at least once.
- Verify: `pnpm --filter @simtj/web test`, `pnpm --filter @simtj/web typecheck` and `pnpm --filter @simtj/web lint` exit 0.

**Property tests.** All 40 Correctness Properties are required, never optional (`testing.md`). Each has exactly one test, in TypeScript with fast-check under Vitest in the jsdom suite (`pnpm --filter @simtj/web test`, design WS-8), in its own file named `<module>.property-<N>.test.ts` beside the unit under test. Tests sit in `describe('Feature: web-shell-auth')` with the title `Property N: <title> (Validates: Requirements X.Y)` and the tag comment `// Feature: web-shell-auth, Property N: <property text>`. The budget of 100 runs and the deterministic CI seed come only from repo-scaffold's root `vitest.setup.ts` (`PBT_NUM_RUNS`, `PBT_CI_SEED`, `fc.configureGlobal`). No test passes `numRuns` or `seed`, which the WS-PBT check enforces. Properties 9, 10 and 11 cover their whole input space by also looping over the precomputed list of every case in the same test, so they need no budget override; the override the design's "Property test configuration" allows is not used. Clocks, randomness, storage, `history`, `location` and `fetch` are injected; no test reads wall-clock time or the network. A shrunk counterexample becomes a committed example test once fixed. Browser-only checks (axe-core, the 1,280 px layout test, focus order and dialog focus, computed contrast, no service worker and no Cache Storage) run in `pnpm --filter @simtj/web test:browser` (task 18), never in the jsdom suite.

**Path ownership.** `web-shell-agent` edits only `apps/web/src/app/**`, `apps/web/src/shared/**` and the `apps/web/*` config files and scripts (`package.json`, `vite.config.ts`, `vitest.config.ts`, `vitest.browser.config.ts`, `eslint.config.js`, `index.html`, `config.local.example.json`, `scripts/`, `eslint-fixtures/`, `test/`). These are shared files under `structure.md`: one open PR at a time, serialized merge, and `packages/contracts` changes merge first and this spec rebases on them. No task edits anything under `apps/web/src/features/**`; the four feature placeholders from repo-scaffold stay as they are, and every feature-side need (the `createRealtimeController` export, feature catalog values, the `RunStateSnapshot` schema) is requested from the owning development agent. Follow the `agent-coordination` steering for branch naming (`feat/web-shell-auth-<task>`).

**Requests to other owners.** The root pnpm `catalog` entries (`react-router`, `maplibre-gl` ≥ 6.13.0, `msw`, `axe-core`, `@vitest/browser-playwright`, `playwright`, `jsdom`, `@testing-library/react`, `@testing-library/user-event`, `eslint-plugin-react`) are an `infra-agent` root-manifest change (G-9). The CI job that runs `pnpm --filter @simtj/web test:browser` with Chromium installed, and optional wiring of `scripts/scan-secrets.mjs` into the repository secret scan, are `infra-agent` requests (`.github/**`, G-9). Contract additions (G-1: `ProjectPage`, `AllowlistUserPage`, `CreateMembershipRequest`, `ROLE_CONFLICT`; plus `ProjectMemberView`, `ProjectMemberListResponse`, `ProjectDeletionRecord`, `CreateAllowlistUserRequest`, `ChangeRoleRequest`, `LAST_ADMIN`, `USER_NOT_ALLOWLISTED`, `PROJECT_HAS_ACTIVE_RUNS`, `PROJECT_DELETION_FAILED`, `admin.users.manage`, `project.delete`) belong to `contracts-agent`. The `createRealtimeController: RealtimeControllerFactory` export and the content of `src/shared/events/run-state-snapshot.ts` (`RunStateSnapshotSchema`, X-13) belong to `realtime-agent`; G-11 is resolved by those rulings (A-27), and this spec only consumes them after they merge. The `evaluation` namespace values come from `comparison-agent` by request (`scenario-comparison` G-12, SC-13, design G-14); the shell owns the namespace, its key list and its check. The `es-MX` values of `evaluation.label` and `evaluation.inProgress` are pending user review (open assumption, A-27).

No task deploys anything, starts a watch process or a dev server. Every command is single-shot, as listed in `.kiro/steering/tech.md`.

## Tasks

- [x] 1. `apps/web` skeleton, dependencies and lint boundaries
  - [x] 1.1 Add the web dependencies to `apps/web/package.json` (shared-file task, after the `infra-agent` catalog PR)
    - Dependencies, all `catalog:` or `workspace:*`: `@simtj/contracts`, `react-router`, `maplibre-gl` (≥ 6.13.0). Dev dependencies: `jsdom`, `@testing-library/react`, `@testing-library/user-event`, `msw`, `axe-core`, `@vitest/browser-playwright`, `playwright`, `eslint-plugin-react`, `fast-check`. Keep the repo-scaffold scripts and add `test:browser: vitest run --config vitest.browser.config.ts`. The `build`, `build:test` and `lint` chains are added in tasks 10.9 and 17.1.
    - The catalog entries are an `infra-agent` root-manifest change (G-9). Confirm it has merged and no other open PR touches `apps/web` shared files before committing. Run `pnpm install` and commit `pnpm-lock.yaml` only as part of the coordinated change.
    - Verify: `pnpm install --frozen-lockfile` and `pnpm --filter @simtj/web test` exit 0.
    - _Requirements: 4.1, 8.1; design "`apps/web` configuration", G-9_

  - [x] 1.2 Configure Vite and the two Vitest suites
    - `vite.config.ts`: React plugin; `define` for `__SIMTJ_TEST_BUILD__` (`process.env.SIMTJ_TEST_BUILD === '1'`) and `__SIMTJ_E2E_CLIENT_ID__`; `build: { sourcemap: false, assetsDir: 'assets', manifest: true, target: 'es2022', outDir: testBuild ? 'dist-test' : 'dist' }` (WS-12, WS-15); the dev-only plugin that serves `/config.json` from the git-ignored `config.local.json`; nothing in `public/`.
    - `vitest.config.ts`: jsdom environment, `setupFiles` including the root `vitest.setup.ts` from repo-scaffold, `define` with `__SIMTJ_TEST_BUILD__: true` so the Session_Hook module is testable, excludes `*.browser.test.ts(x)`.
    - `vitest.browser.config.ts`: Chromium through `@vitest/browser-playwright`, headless, includes only `*.browser.test.ts(x)`, same root setup file.
    - `config.local.example.json` with obviously fake values that pass the schema but match no `BundleRule`; `apps/web/.gitignore` for `config.local.json`, `dist/` and `dist-test/`.
    - Verify: `pnpm --filter @simtj/web test` and `pnpm --filter @simtj/web typecheck` exit 0.
    - _Requirements: 13.1, 13.4, 16.2, 16.7; design WS-8, WS-12, WS-15_

  - [x] 1.3 Create the directory layout, the `ClientLogger` interface and the contract prerequisite test
    - Create the `src/app/` and `src/shared/` directories of design "Package layout" with a `src/shared/index.ts` that exports nothing yet. Replace the repo-scaffold placeholder `README.md` files in `src/app/` and `src/shared/` with short READMEs naming `web-shell-agent` and the rule that `src/shared/index.ts` is the only import surface for Feature_Modules.
    - `src/shared/logging/types.ts`: the `LogLevel`, `LogEntry` and `ClientLogger` interfaces, plus `src/shared/logging/testing.ts` with a recording fake logger used by later tests.
    - `test/contract-prerequisites.test.ts`: imports every name in design "Consumed contracts" and the codes and Permissions listed under "Requests to other owners" from `@simtj/contracts`, and fails naming each missing one with its gap ID (G-1, G-2). This test must pass before task 5.5 starts.
    - _Requirements: 5.9, 17.8; design "Consumed contracts", G-1_

  - [x] 1.4 Add the web ESLint rules in `apps/web/eslint.config.js`
    - Import the root config and append: `no-restricted-imports` for each `src/features/<a>/**` forbidding `src/features/<b>/**` for every `<b> ≠ <a>` and forbidding `src/app/**`; `src/shared/**` forbidding `src/app/**` and `src/features/**`; `src/app/**` allowed to import features only from `src/app/features/registry.ts` and only through `import()` (4.3, WS-16).
    - For `src/{app,shared,features}/**/*.{ts,tsx}` (tests excluded): `react/jsx-no-literals` with `noStrings: true`, `ignoreProps: false`, covering text and the `aria-label`, `aria-description`, `title`, `alt` and `placeholder` attributes; `no-restricted-syntax` for `document.title = <Literal|TemplateLiteral>` and for `+` or template literals that mix a `t(...)` call with a numeric expression (15.5, 15.11); `no-console` everywhere except `src/shared/logging/client-logger.ts`.
    - _Requirements: 4.3, 15.4, 15.5, 15.11; design "`apps/web` configuration"_

  - [x] 1.5 Write the lint fixture tests
    - `apps/web/eslint-fixtures/` with files that must fail: a cross-feature import, a feature importing `src/app/`, a `src/shared/` file importing `src/features/`, a JSX text literal, `aria-label="x"`, `document.title = 'x'`, `t('a') + n`, a `console.log` outside the logger. `test/lint-fixtures.test.ts` runs the ESLint Node API on each fixture with the web config and asserts the expected rule ID; one clean fixture asserts zero messages. The fixtures directory is ignored by the normal `pnpm lint` run.
    - _Requirements: 4.3, 15.5, 15.11_

- [x] 2. Runtime_Config
  - [x] 2.1 Implement `src/shared/config/runtime-config.ts`
    - `RuntimeConfigSchema` (`.strict()`) with exactly the 13 fields and rules of design "Runtime_Config": `envName` `dev | demo`, `https:` URLs for `apiBaseUrl`, `cognitoDomain`, `tileStyleUrl` and the optional `terrainSourceUrl`, `cognitoRegion` pattern, `cognitoUserPoolId` refinement on the region prefix, `cognitoClientId`, `iotEndpoint` host pattern, `tileApiKey` not `UNSET`, `tileAttribution` 1..500 characters, `fallbackMode` `off | precomputed`, boolean `emailSandbox`.
    - `parseRuntimeConfig` (pure), `loadRuntimeConfig(fetchFn)` fetching `new URL('/config.json', location.origin)` with `cache: 'no-store'` and `credentials: 'same-origin'`, returning `CONFIG_INVALID` on a non-200 status, network error, body over 16 KiB, invalid JSON or schema failure. The logger records only the category and HTTP status, never the body. `RuntimeConfigProvider` and `useRuntimeConfig()` (throws outside the provider).
    - _Requirements: 13.1, 13.2, 13.3, 13.5, 13.6_

  - [x] 2.2 Write property test for the Runtime_Config schema
    - **Property 25: The Runtime_Config schema accepts exactly the documented shape**
    - **Validates: Requirements 13.2, 13.3**

  - [x] 2.3 Write unit tests for the config loader
    - A valid fixture parses; missing file (404), 403, network failure, non-JSON, a 17 KiB body and an extra key each return `CONFIG_INVALID`; the fake logger entry holds the category and status only and no `tileApiKey` value; omitting `terrainSourceUrl` is accepted.
    - _Requirements: 13.1, 13.2, 13.3, 13.5_

- [x] 3. I18n_Module, Message_Catalog and Banned_Wording_List
  - [x] 3.1 Implement `locale.ts` and `i18n.tsx`
    - `SUPPORTED_LOCALES`, `DEFAULT_LOCALE = 'es-MX'`, `LOCALE_STORAGE_KEY = 'simtj.locale'`, `SHELL_NAMESPACES`, `FEATURE_NAMESPACES` (`editor`, `playback`, `realtime`, `comparison` and the shell-owned `evaluation`, 15.21), `selectInitialLocale(saved, languages)` (pure, 15.7). `MessageKey` derived from `en-US.json` through `resolveJsonModule`, so an unknown key fails `pnpm typecheck`. Create both catalog files with the namespace skeleton so the type resolves.
    - `translate(catalog, key, params)` (pure, `{name}` placeholders) returning the branded `Translated`; `I18nProvider`, `useT()`, `useLocale()` whose setter updates React context without remounting routes, writes only the Locale string to `simtj.locale` through an injected storage, and sets `document.documentElement.lang` (15.9, 15.10).
    - _Requirements: 15.1, 15.4, 15.6, 15.7, 15.9, 15.10, 15.21_

  - [x] 3.2 Implement `format.ts`
    - `formatNumber`, `formatPercent`, `formatUnit` over `Intl.NumberFormat`, and `formatDateTime` and `formatSimClock` over `Intl.DateTimeFormat` with `timeZone: 'America/Tijuana'` and a short time-zone name (WS-11). Memoize formatters per locale and options. No API, log or storage code imports these.
    - _Requirements: 15.11, 15.12, 15.13_

  - [x] 3.3 Write the `en-US.json` and `es-MX.json` Message_Catalog files
    - One file per Supported_Locale with an identical key set across every `SHELL_NAMESPACES` entry and an empty object for each of `editor`, `playback` and `comparison` (filled later by their owners through serialized PRs, WS-5).
    - `realtime` holds `openReplay` "Open replay" / "Abrir repetición" and `liveNotConnected` "Live updates aren't connected." / "Las actualizaciones en vivo no están conectadas." (20.13, X-14); further `realtime` values come from the X-04 request.
    - `src/shared/i18n/evaluation-keys.ts` exports `EVALUATION_KEYS`, the Report_Panel key list of design "`evaluation` namespace". `evaluation` holds every one of those keys, with `requestNotAllowed` "Your role can't request AI evaluations." / "Tu rol no puede solicitar evaluaciones de IA." and the other values as supplied by `comparison-agent` (15.21, SC-13). Record in the PR that the `es-MX` values of `label` and `inProgress` await user review (A-27).
    - Every quoted string of Requirements 1, 2, 4, 6, 7, 8, 9, 10, 11, 12, 13, 17, 18, 19 and 21, and the copy of design "Delete_Project_Dialog copy", WS-18 and WS-19, with `en-US` values equal to the requirement literals and `es-MX` drafts for A-09 review. Include: `auth.signInButton` "Iniciar sesión con correo electrónico" (1.20); the `labels` values of 15.15 with explanatory texts in both locales; `roles` names of 17.9 and 19.24; one `permissions` key per Write_Permission including the four texts of 17.14; one `errors.<CODE>` key per `ERROR_CODES` entry plus `errors.unknown` and `errors.reference`; `fieldErrors.*` including `AMBIGUOUS_EMAIL` and `generic`; `titles.<routeId>` for every route; `locale.esMX` "Español" and `locale.enUS` "English"; the 15.17 terminology in copy.
    - _Requirements: 1.20, 6.3, 6.7, 7.12, 9.7, 11.4, 15.1, 15.2, 15.6, 15.14, 15.15, 15.17, 15.21, 17.9, 17.14, 17.24, 18.23, 19.24, 20.13, 21.13_

  - [x] 3.4 Implement `banned-wording.ts`
    - The Banned_Wording_List constant in `src/shared/i18n/` with an `en-US` phrase list and an `es-MX` list holding at least "reducirá", "mejorará", "aumentará", "causa", "provocado por", "predice", "garantiza" and "demuestra" (15.18). `scenario-comparison` supplies further phrases later through a serialized shared-file PR (WS-6, A-12, A-22). Export a case-insensitive `findBannedWording(locale, text)`.
    - _Requirements: 15.18; design WS-6_

  - [x] 3.5 Implement `catalog-check.ts` and `longest-catalog.ts`
    - `checkCatalogs(catalogs, rules)` (pure) returning `CatalogDefect[]` for identical key sets, non-empty non-whitespace values, equal placeholder sets per key, every shell and feature namespace present, Banned_Wording_List phrases per locale, `/\b(edges?|junctions?)\b/i` in any value, `labels.*` equal to the 15.15 approved values, one `permissions` key per `PERMISSION_KIND === 'WRITE'` permission, the two `realtime` keys with their 20.13 values, and every `EVALUATION_KEYS` entry in `evaluation` with the 15.21 `requestNotAllowed` values.
    - `buildLongestCatalog(catalogs)` (pure): the longer value per key by grapheme count (`Intl.Segmenter`), `en-US` on a tie.
    - _Requirements: 6.3, 15.2, 15.3, 15.6, 15.15, 15.18, 15.19, 15.21, 17.14, 20.13_

  - [x] 3.6 Write the shipped-catalog check test
    - `catalog.test.ts` runs `checkCatalogs` on the real `en-US.json` and `es-MX.json` and fails on any defect, listing each defect's kind, locale and key. It also asserts that `FEATURE_NAMESPACES` includes `evaluation`.
    - _Requirements: 15.1, 15.2, 15.3, 15.6, 15.15, 15.18, 15.21, 20.13_

  - [x] 3.7 Write property test for the catalog checker
    - **Property 29: The catalog checker reports every injected defect**
    - **Validates: Requirements 6.3, 15.1, 15.2, 15.3, 15.6, 15.18, 15.21**

  - [x] 3.8 Write property test for initial Locale selection
    - **Property 30: The initial Locale follows the stated precedence**
    - **Validates: Requirements 15.7**

  - [x] 3.9 Write property test for Locale changes
    - **Property 31: Locale changes store only the Locale and set `<html lang>`**
    - **Validates: Requirements 15.10**

  - [x] 3.10 Write property test for the layout-test catalog
    - **Property 32: The layout-test catalog uses the longer value of each key**
    - **Validates: Requirements 15.19**

  - [x] 3.11 Write unit tests for formatting and translation
    - `formatNumber('es-MX', 1280)` and `formatNumber('en-US', 1280)` give the locale separators; a fixed UTC instant formats in `America/Tijuana` in both locales, across a DST change; `translate` fills `{name}` and returns the key's value in each locale; a Locale change re-renders a translated child without remounting a stateful sibling (15.9).
    - _Requirements: 15.9, 15.11, 15.12_

- [x] 4. Ids and Error_Presenter
  - [x] 4.1 Implement `src/shared/ids.ts`
    - `newCorrelationId()` and `newIdempotencyKey()` over `crypto.randomUUID()` (lowercase UUID v4), with an injectable source for tests.
    - _Requirements: 5.4, 5.5_

  - [x] 4.2 Implement the Error_Presenter in `src/shared/errors/`
    - `error-messages.ts`: `ERROR_MESSAGE_KEYS: { readonly [C in ErrorCode]: MessageKey }`, exhaustive by type over `ERROR_CODES` (6.1, 15.14). `present-error.ts`: `presentError(envelope, knownFieldPaths)` returning the message key (`errors.unknown` for a code outside the bundle's enum), the Correlation_Id, `retry === retryable`, and placed and unplaced field errors in input order (6.4, 6.5). `ErrorMessage.tsx`: `role="alert"`, the message, `errors.reference` "Reference: <correlationId>", and "Try again" only when `retry` is true (6.2, 6.6). The server `message` is never rendered (15.14).
    - _Requirements: 6.1, 6.2, 6.4, 6.5, 6.6, 6.7, 15.14_

  - [x] 4.3 Write property test for error presentation
    - **Property 18: Error presentation never shows server text and always shows the reference**
    - **Validates: Requirements 6.1, 6.2, 6.5, 6.6, 15.14**

  - [x] 4.4 Write property test for field error placement
    - **Property 19: Field errors are placed or listed, never lost**
    - **Validates: Requirements 6.4**

  - [x] 4.5 Write unit tests for `ErrorMessage`
    - A retryable `SERVICE_UNAVAILABLE` shows "Try again" and calls `onRetry`; a non-retryable `FORBIDDEN` shows no retry action; an unknown code shows "Something went wrong." and the reference; field errors render next to a matching input and in a list otherwise; the `es-MX` render shows the `es-MX` reference text.
    - _Requirements: 6.2, 6.4, 6.5, 6.6, 17.23_

- [x] 5. Api_Client
  - [x] 5.1 Implement the pure Api_Client helpers
    - `shared/api/types.ts`: `ApiResult`, `ClientError`, `UnknownEnvelope`, `SendArgs` (with `idempotencyKey`, 21.5). `define-endpoint.ts`: `EndpointDef` and `defineEndpoint` (method, path, ID param schemas, request and response contract names, success statuses, `cache`, `sendsTargetEmail`).
    - `classify-error.ts`: `classifyErrorBody(status, body, requestCorrelationId)` — a valid `ErrorEnvelope` as is; an envelope-shaped body with an unknown code → `UNKNOWN` with the body's UUID or the request's Correlation_Id; otherwise WS-9 by status (401 `UNAUTHENTICATED`, 429 `RATE_LIMITED`, 400, 403, 404, 413, 500, 502/503/504, other), `retryable` from `ERROR_CODE_TABLE`.
    - `retry.ts`: `MAX_RETRIES = 3`, `BASE_DELAY_MS = 500`, `retryDelayMs(i, random) = random() · 500 · 2^i`.
    - _Requirements: 3.5, 5.6, 5.7, 6.5; design WS-9_

  - [x] 5.2 Write property test for error-body mapping
    - **Property 17: Error bodies map to one envelope**
    - **Validates: Requirements 3.5, 5.6, 5.7, 6.5**

  - [x] 5.3 Implement `response-cache.ts`
    - In-memory `Map` keyed by `cacheKey(userSub, method, url)` = `` `${userSub}␟${method}␟${url}` ``; `get`, `set`, `invalidate(pathPrefix)` and `clear()`. Only `GET` endpoints with `cache: true` are stored; `/admin/**` and `/members` endpoints never are.
    - _Requirements: 1.13, 2.5, 7.6, 17.20, 18.15, 19.22_

  - [x] 5.4 Implement `api-client.ts` and `use-action.ts`
    - `buildRequestHeaders` (pure): `Authorization: Bearer`, `X-Correlation-Id` (caller's or new), `Idempotency-Key` on `POST`, `PUT`, `PATCH` and `DELETE` (caller's `idempotencyKey` or new), `Content-Type` only with a body.
    - `createApiClient(deps).send`: client `FORBIDDEN` with no `fetch` while the Current_Role is `null` (17.16); request body through `parseContract(def.request)` before sending (5.8); path params through their ID schema and `encodeURIComponent`; each attempt awaits `auth.getAccessToken()` (2.2); 30 s per-attempt timeout; success body through `parseContract(def.response)` or `VALIDATION_ERROR` with no data (5.1, 5.2); errors through `classifyErrorBody`; retries per `retryable` with `retryDelayMs`, same Correlation_Id and Idempotency_Key on every retry (5.5 to 5.7); a network failure → `SERVICE_UNAVAILABLE`; a caller `AbortSignal` stops retries; a final `UNAUTHENTICATED` calls `auth.endSession('expired')` (3.5, WS-14); caching and write invalidation through `response-cache.ts`; `clearCache()` and `invalidate()`.
    - `use-action.ts`: a hook that exposes success UI only from `result.ok === true` and an `ErrorMessage`-ready `ClientError` otherwise (17.23).
    - Uses the `SessionSnapshot` type from task 7.1.
    - _Requirements: 1.15, 2.2, 3.5, 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 5.8, 5.9, 7.2, 17.16, 17.20, 17.23_

  - [x] 5.5 Implement `shell-endpoints.ts`
    - The 13 endpoints of the design table (`projects.list`, `projects.get`, `projects.create`, `projects.delete`, `projects.deletion`, `members.list`, `members.add`, `members.remove`, `users.list`, `users.add`, `users.changeRole`, `users.disable`, `users.enable`) with their contracts, success statuses and cache flags. Only `members.add` and `users.add` set `sendsTargetEmail`. Every type is `ContractOf<…>` from `@simtj/contracts`.
    - _Requirements: 1.15, 5.9, 7.1, 18.3, 19.3, 21.5, 21.6_

  - [x] 5.6 Write property test for the null-role block
    - **Property 12: No API request leaves the browser without a Current_Role**
    - **Validates: Requirements 17.16**

  - [x] 5.7 Write property test for request headers
    - **Property 13: Every request carries the required headers**
    - **Validates: Requirements 5.3, 5.4, 5.5**

  - [x] 5.8 Write property test for request identity
    - **Property 14: Requests carry no user identity except the access token and the two target emails**
    - **Validates: Requirements 1.15, 7.2, 15.13**

  - [x] 5.9 Write property test for retries
    - **Property 15: Retries follow the envelope's `retryable` flag with bounded full jitter**
    - **Validates: Requirements 5.5, 5.6, 5.7**

  - [x] 5.10 Write property test for contract validation
    - **Property 16: Only contract-valid data crosses the Api_Client**
    - **Validates: Requirements 5.1, 5.2, 5.8**

  - [x] 5.11 Write property test for the response cache
    - **Property 20: The response cache never crosses users or survives a session change**
    - **Validates: Requirements 1.13, 2.5, 7.6, 17.20**

  - [x] 5.12 Write the Api_Client fixture boundary tests with MSW
    - MSW Node interceptors over the endpoint table: valid and invalid documents from `packages/contracts/fixtures`; recorded gateway bodies `401 {"message":"Unauthorized"}` (session ends), `429 {"message":"Too Many Requests"}` and `503` (retried, then `API_RETRY_EXHAUSTED` logged); a 30 s timeout with a fake clock; `members.add` 201 and 200; a write invalidating a cached list.
    - _Requirements: 3.5, 5.1, 5.2, 5.6, 5.7, 5.8_

- [x] 6. App_Event_Bus
  - [x] 6.1 Implement `src/shared/events/event-map.ts`
    - `BusEvents` (`realtime.telemetrySample`, `realtime.replayReady`) and `BusState` (`project.active`, `map.view`, `editor.runGate`, `labels.dataMode`, `labels.simulated`, `realtime.runState`) with the shapes of design "App_Event_Bus shapes". `BUS_GUARDS` as strict Zod parsers from `TelemetrySampleSchema`, `ID_PATTERNS`, `UuidSchema` and the shell-owned `SharedViewState`, `RunGate` and `DataModeClaims` schemas (WGS84 `[longitude, latitude]` bounds from the contracts `Position` schema).
    - The `realtime.runState` slot (`RunStateSnapshot = { runId, displayedState, connection } | null`) is added now. Its guard is `RunStateSnapshotSchema.nullable()` imported from `src/shared/events/run-state-snapshot.ts`, whose content `realtime-agent` supplies (X-13); the strict schema rejects any token, URL, client ID, S3 key or email key (4.7). Until that file merges, the guard is `z.null()`, so no unvalidated payload is delivered.
    - _Requirements: 4.4, 4.7, 8.5, 9.4; design G3, A-24, X-13_

  - [x] 6.2 Implement `event-bus.ts` and `use-bus.ts`
    - `createEventBus(logger)` returning `BusAdmin`: `emit`, `on`, `get`, `set` (no `project.active`), `subscribe`, `setProjectActive` and `reset()` (every slot to its initial value, subscriptions kept). `emit` and `set` run the guard first; a rejected payload is dropped, returns `false` and logs `{ event: name, failureCategory: 'EVENT_PAYLOAD_INVALID' }` with no payload content. `useBusState` over `useSyncExternalStore`, `useBusEvent`, `claimSimulatedLabel(owner)` and `setDataModeLabel(source, value)`.
    - _Requirements: 2.5, 4.4, 4.5, 9.2, 9.4, 17.21_

  - [x] 6.3 Write property test for bus guards
    - **Property 21: The App_Event_Bus delivers only payloads that pass their guards**
    - **Validates: Requirements 4.5, 4.7, 8.5**

  - [x] 6.4 Write unit tests for the bus
    - State replays to a new subscriber; `reset()` sets `realtime.runState` and `project.active` to `null` and keeps subscriptions; `claimSimulatedLabel` release removes only its owner; a payload with a token-like extra key is rejected.
    - `run-state-guard.prerequisite.test.ts` imports `RunStateSnapshotSchema` from `src/shared/events/run-state-snapshot.ts` and fails naming gap X-13 while it is missing. Once present, the `realtime.runState` guard accepts `null` and a valid snapshot and rejects a snapshot with an added `token`, `url`, `clientId`, `s3Key` or `email` key.
    - _Requirements: 2.5, 4.4, 4.5, 4.7, 9.2, 17.21_

- [x] 7. Session readers and Permission_Check
  - [x] 7.1 Implement `src/shared/session/`
    - `session-store.ts`: `SessionSnapshot` (`status`, `claims`, `role`, `activeProjectId`, `visibleProjectIds`) and `createSessionStore()` returning a reader and a `SessionWriter` (`setClaims`, `setActiveProject`, `addVisibleProjects`, `clearVisibleProjects`). Only the reader is exported through `src/shared/index.ts`; the writer handle is created and held in `src/app/` (17.4).
    - `permission-check.ts`: `checkPermission(snapshot, permission, ctx)` = `authorize({ role, permission, isProjectMember, isRunCreator: ctx?.isRunCreator ?? false }).allowed` with `isProjectMember` from the Visible_Project set (17.5, A-20); `can` and `useCan`. `useCurrentRole`, `useSessionClaims`. `access-token.ts`: `getAccessToken()` delegating to the Auth_Module.
    - Claims and cache keys use `userSub` only (1.13).
    - _Requirements: 1.13, 17.4, 17.5, 17.6, 17.8, 17.17_

  - [x] 7.2 Write property test for the Permission_Check (exhaustive)
    - **Property 9: The Permission_Check equals the Permission_Matrix (exhaustive)**
    - **Validates: Requirements 17.5, 17.6, 17.7**
    - Covers all 660 cases in a loop plus the generated Visible_Project sequence part of the A-20 amendment.

  - [x] 7.3 Write unit tests for session readers and the no-local-table rule
    - `useCan` re-renders when the writer publishes a new role; the reader module exposes no setter; a source scan test asserts that `src/**` declares no role list, permission list or grant table and imports `ROLES`, `PERMISSIONS`, `PERMISSION_MATRIX` and `authorize` only from `@simtj/contracts`.
    - _Requirements: 17.4, 17.6, 17.8, 17.17_

- [x] 8. Labels, accessibility helpers, Client_Logger and the shared surface
  - [x] 8.1 Implement the Label_Bar in `src/shared/labels/`
    - `label-ids.ts` (`PRECOMPUTED`, `LIVE`, `REPLAY`, `NO_RUN` until `data-contracts` adds `PRECOMPUTED`, G-2); `SIMULATED` and `SYNTHETIC_DEMAND` imported from `@simtj/contracts` (9.6). `label-state.ts`: `deriveLabels(inputs)` (pure, fixed order `SYNTHETIC_DEMAND`, `PRECOMPUTED`, `SIMULATED`, data mode). `LabelBar.tsx`: `role="region"` with an `aria-label`, text labels from `labels.*`, `--label-fg` on `--label-bg`, no dismiss control.
    - _Requirements: 9.1, 9.2, 9.3, 9.4, 9.5, 9.6, 9.7_

  - [x] 8.2 Write property test for label derivation
    - **Property 22: The Label_Bar always shows the required labels and at most one data mode**
    - **Validates: Requirements 9.1, 9.2, 9.3, 9.4**

  - [x] 8.3 Write the Label_Bar locale test
    - Render `LabelBar` with every 15.15 label active in each Supported_Locale and compare each rendered label with the approved literal (`SYNTHETIC DEMAND` / `DEMANDA SINTÉTICA`, `SIMULATED` / `SIMULADO`, `LIVE` / `EN VIVO`, `REPLAY` / `REPETICIÓN`, `PRECOMPUTED` / `PRECALCULADO`); assert no button exists inside the region.
    - _Requirements: 9.5, 9.7, 15.15, 15.16_

  - [x] 8.4 Implement the accessibility helpers in `src/shared/a11y/`
    - `contrast.ts` (`contrastRatio`, WCAG 2.2 relative luminance); `tokens.css` and `tokens.ts` with the color tokens from `design/DESIGN.md` including `--focus-ring`, `--surface`, `--surface-raised`, `--label-fg` and `--label-bg`, and the 2 px focus outline with `outline-offset: 2px`.
    - `LiveRegion.tsx` (one `role="status"` `aria-live="polite"` `aria-atomic="true"` element) and `announce(message: Translated)` (clear, then set on the next animation frame).
    - `ConfirmDialog.tsx`: native `<dialog>` with `showModal()`, `role="alertdialog"`, `aria-labelledby` and `aria-describedby`, initial focus on "Cancel" unless the caller names another element, Escape fires `cancel`, every close path restores focus to the opener.
    - _Requirements: 10.4, 10.5, 18.19, 18.20, 19.19, 19.20, 21.9, 21.10_

  - [x] 8.5 Write property test for the contrast ratio
    - **Property 23: Contrast ratio is a well-formed WCAG measure**
    - **Validates: Requirements 9.5, 10.5**
    - The same file holds the example assertions on the shipped tokens: `--label-fg` on `--label-bg` ≥ 4.5 and `--focus-ring` on each surface ≥ 3.

  - [x] 8.6 Implement the Client_Logger in `src/shared/logging/`
    - `sanitize.ts`: `REDACT_KEYS` (case-insensitive, any depth, including `name`, `username`, `cognito:username`, `given_name`, `family_name`), `JWT_PATTERN`, `EMAIL_PATTERN`, `MAX_TEXT_LENGTH = 256`, `sanitizeEntry` (recursive, depth ≤ 4, arrays ≤ 20 items, functions dropped). `client-logger.ts`: `shouldEmit(level, production)` and `createClientLogger({ production, sink })` emitting `JSON.stringify(sanitizeEntry(entry))` to `console[level]`, with `route` always the matched route pattern.
    - _Requirements: 1.16, 14.1, 14.2, 14.3, 14.4, 14.5, 15.13_

  - [x] 8.7 Write property test for production log filtering
    - **Property 28: Production drops debug entries and nothing else**
    - **Validates: Requirements 14.5**

  - [x] 8.8 Implement `src/shared/layout-check/find-layout-defects.ts`
    - `findLayoutDefects(boxes)` (pure): `TRUNCATED` for scroll overflow, `CLIPPED` for flagged boxes, `OVERLAP` for unordered pairs with positive-area intersection; touching edges are not an overlap. Used by the browser layout test of task 18.3.
    - _Requirements: 15.19_

  - [x] 8.9 Write property test for layout defect detection
    - **Property 33: Layout defects are found exactly**
    - **Validates: Requirements 15.19**

  - [x] 8.10 Assemble the `src/shared/index.ts` read surface
    - Export to Feature_Modules: `useRuntimeConfig`, `useT`, `useLocale`, formatters, `findBannedWording` and the Banned_Wording_List, `defineEndpoint`, the Api_Client hook and types, `useAction`, `ErrorMessage`, the bus hooks and helpers, `useCurrentRole`, `useSessionClaims`, `can`, `useCan`, `getAccessToken`, `LabelBar` helpers, `announce`, `ConfirmDialog`, `newCorrelationId`, `newIdempotencyKey` and the logger hook. A test asserts the module exports no `TokenStore`, `SessionWriter`, `BusAdmin`, `setProjectActive` or `reset`.
    - _Requirements: 4.4, 10.4, 17.4; design principle 4_

- [x] 9. Checkpoint: shared cores
  - Run `pnpm --filter @simtj/web test`, `pnpm --filter @simtj/web typecheck` and `pnpm --filter @simtj/web lint`. Ensure all pass, and ask the user if questions arise.
  - **Status 2026-11-08 (not complete):** `pnpm build`, `pnpm lint`, `pnpm typecheck`, `pnpm test` and `build:test` fail on cross-owner gaps (missing `features/*/index.tsx` entries, X-13). `install` and `test:browser` pass. Evidence and owners: `apps/web/G2_EVIDENCE.md`. Leave `[-]` until those merge and the gate is rerun.

- [x] 10. Auth_Module
  - [x] 10.1 Implement `pkce.ts` and `authorize-url.ts`
    - `createPkcePair(random)` (64-character base64url verifier, S256 challenge through `crypto.subtle`), `createState(random)` (32 bytes, 43 characters). `MANAGED_LOGIN_LANG` (`es-MX` → `es`, `en-US` → `en`, WS-2), `buildAuthorizeUrl` with exactly `response_type=code`, `client_id` (Public_Client ID from Runtime_Config), `redirect_uri=<origin>/auth/callback`, `scope=openid email profile`, `state`, `code_challenge`, `code_challenge_method=S256` and `lang`; `buildLogoutUrl` with `logout_uri=<origin>/signed-out`. No client secret anywhere.
    - _Requirements: 1.2, 1.12, 13.5; design WS-2_

  - [x] 10.2 Write property test for the authorize request
    - **Property 1: The authorize request is a well-formed PKCE request**
    - **Validates: Requirements 1.2, 1.12**
    - The same file holds the RFC 7636 Appendix B vector as an example test.

  - [x] 10.3 Implement `callback.ts`
    - `PendingSignIn` and `classifyCallback(search, pending, newCorrelationId)` (pure): `error=access_denied` → `accessDenied`; any other `error`, a missing `code` or no pending item → `failed`; a `state` mismatch → `failed` with `STATE_MISMATCH`; otherwise `exchange`. Every failure carries the pending Correlation_Id when present.
    - _Requirements: 1.5, 1.6, 1.7, 1.8_

  - [x] 10.4 Write property test for callback classification
    - **Property 2: Callback classification**
    - **Validates: Requirements 1.5, 1.6, 1.7, 1.8**

  - [x] 10.5 Implement `jwt.ts`, `validate-tokens.ts` and `current-role.ts`
    - `decodeJwtPayload` (no signature check, design rationale); `validateTokens(tokens, { issuer, clientId, nowSeconds })` checking, in fixed order, malformed input, `iss` on both, ID `aud` and `token_use = 'id'`, access `client_id` and `token_use = 'access'`, `exp > now` on both, the same UUID `sub`. The issuer is built from `cognitoRegion` and `cognitoUserPoolId` (13.6). `deriveCurrentRole(groupsClaim)`: the single element when the claim is an array of exactly one string in `ROLES`, else `null`.
    - _Requirements: 1.5, 13.6, 16.4, 17.1, 17.2, 17.3_

  - [x] 10.6 Implement `token-store.ts` and `refresh.ts`
    - `createTokenStore()`: a closure holding `{ idToken, accessToken, refreshToken }`, never placed in React state, the bus, a URL or storage. `REFRESH_LEAD_SECONDS = 300`, `refreshDueAtSeconds(exp) = exp − 300`, `createSingleFlight(task)`, and a scheduler with an injected clock that also checks on `visibilitychange`.
    - _Requirements: 1.9, 2.1, 2.2, 2.4_

  - [x] 10.7 Write property test for refresh timing
    - **Property 6: Refresh is due exactly in the last 300 seconds**
    - **Validates: Requirements 2.1**

  - [x] 10.8 Implement `auth-module.ts`
    - `createAuthModule(deps)` with the behavior of design "Auth_Module": `signIn(returnTo)` writes `simtj.auth.pending` and navigates to the authorize URL with the active Locale's `lang`; `completeCallback` removes the pending item first, classifies, exchanges the code at `/oauth2/token`, validates tokens, sets the store, derives the Current_Role and calls `replaceUrl` without `code` and `state` on every outcome; `getAccessToken` waits on an in-flight or due refresh; refresh keeps the old refresh token when none is returned and re-derives the role; `onRoleChanged(prev, next)` publishes the role, clears the Api_Client cache and the Visible_Project set, announces "Your role changed to <role name>." and, for `null`, resets the bus (17.17 to 17.21); `endSession` clears the store, calls `onSessionCleared`, announces "Your session ended. Sign in again." and routes to `/sign-in` with the sanitized return target; `signOut` clears the store, Current_Role, bus, cache and Visible_Project set, revokes with a 3 s timeout ignoring failure, and navigates to the logout URL.
    - _Requirements: 1.5, 1.9, 1.10, 1.11, 1.12, 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 13.6, 17.1, 17.3, 17.17, 17.18, 17.20, 17.21, 17.22_

  - [x] 10.9 Implement the Session_Hook and the `build:test` script
    - `session-hook.ts`, loaded only through `if (__SIMTJ_TEST_BUILD__) { void import('./session-hook') }`, installs `window.__simtjSessionHook = { establish({ idToken, accessToken, refreshToken }) }`. `establish` runs `validateTokens` with `__SIMTJ_E2E_CLIENT_ID__` (a build-time define, never Runtime_Config), sets the store with `origin: 'sessionHook'` on success, and returns `{ ok: false, reason }` leaving the store empty on any failure. Refresh and logout use the client ID the session was established with.
    - Add `build:test` to `apps/web/package.json`: `SIMTJ_TEST_BUILD=1` Vite build into `dist-test/`, followed by `check-bundle.mjs` without the `SESSION_HOOK` and `TEST_BUILD_FLAG` rules (wired in task 17.1).
    - Verify: `SIMTJ_TEST_BUILD=1 SIMTJ_E2E_CLIENT_ID=testclient123 pnpm --filter @simtj/web build:test` exits 0 and `dist-test/` contains `__simtjSessionHook`.
    - _Requirements: 16.1, 16.2, 16.4, 16.5, 16.6, 16.7; design WS-15_

  - [x] 10.10 Write property test for token memory and pending-item lifetime
    - **Property 3: Tokens never leave memory, and the pending item never outlives the callback**
    - **Validates: Requirements 1.9, 1.10, 16.6**

  - [x] 10.11 Write property test for token validation
    - **Property 4: Token validation accepts exactly matching claims**
    - **Validates: Requirements 1.5, 16.4, 16.5**

  - [x] 10.12 Write property test for single-flight refresh
    - **Property 7: Concurrent callers share one refresh**
    - **Validates: Requirements 2.2**

  - [x] 10.13 Write property test for Current_Role derivation
    - **Property 8: The Current_Role comes only from a single valid group claim**
    - **Validates: Requirements 17.1, 17.2, 17.3**

  - [x] 10.14 Write unit tests for the Auth_Module with recorded Cognito responses
    - Recorded token, refresh and revoke responses: a fake clock at `exp − 300` sends one refresh with no reload (2.1); refresh `invalid_grant` → store cleared, session-ended announcement, `/sign-in` with return target (2.3); revoke rejecting or timing out → logout URL still navigated and all local state cleared (2.5, 2.6); `replaceUrl` called without `code` and `state` after success and failure (1.11); a reload starts with an empty store (2.4); a refresh fixture with a changed `cognito:groups` triggers `onRoleChanged`; the authorize URL carries `lang=es` for `es-MX` and `lang=en` for `en-US`.
    - _Requirements: 1.11, 2.1, 2.3, 2.4, 2.5, 2.6, 17.17, 17.22_

- [x] 11. Route_Guard and routing
  - [x] 11.1 Implement `src/app/guard/return-target.ts`
    - `DEFAULT_RETURN_TARGET = '/projects'` and `sanitizeReturnTarget(raw, origin)` (pure) with the rules of design "Route_Guard and routes"; public routes fall back to `/projects`.
    - _Requirements: 3.2, 3.3_

  - [x] 11.2 Write property test for return targets
    - **Property 5: Return targets stay same-origin and relative**
    - **Validates: Requirements 3.2, 3.3**

  - [x] 11.3 Implement `route-permissions.ts` and `route-decision.ts`
    - `ROUTE_PERMISSION_TABLE` exactly as 17.10 and A-24: overview and editor `project.view`, playback and the live route `run.replay`, comparison `comparison.view`, members `project.members.manage`; no `scenarios` entry (A-23). `PRIMARY_TABS` (overview, plan, simulate, compare, members), `ADMIN_ROUTE` (`admin.users.manage`). `decideRoute(role, permission)` (`noRole`, `notFound`, `render`, membership presumed, WS-3) and `visibleTabs(role)` in `PRIMARY_TABS` order.
    - An example test asserts the table equals the 17.10 mapping literally.
    - _Requirements: 17.10, 17.11, 17.12, 17.13, 17.15, 18.1, 18.2, 19.1, 19.2, 20.10_

  - [x] 11.4 Write property test for Primary_Navigation tabs (exhaustive)
    - **Property 10: Primary_Navigation shows exactly the tabs the matrix allows (exhaustive)**
    - **Validates: Requirements 17.11, 17.12, 18.1**

  - [x] 11.5 Implement `RouteGuard.tsx` and `project-context.tsx`
    - `RouteGuard` protects every route except `/sign-in`, `/auth/callback` and `/signed-out`; renders a loading state with no protected content while the callback or a refresh resolves; with no session stores the sanitized return target in `simtj.auth.returnTo` and redirects to `/sign-in`; with a session runs `decideRoute` before any child mounts and renders the `notFound` or `noRole` element passed in as a prop (the real pages are wired in task 15.19) without mounting the child or sending a request; reacts to role changes.
    - `ProjectContext` loads `projects.get`; `NOT_FOUND` or `FORBIDDEN` shows "Project not found or not available to you." with no child; a 200 adds the ID to the Visible_Project set (17.5, A-20).
    - _Requirements: 3.1, 3.2, 3.4, 7.4, 17.5, 17.13, 17.15, 17.16, 17.19, 17.21_

  - [x] 11.6 Write property test for route decisions
    - **Property 11: Route decisions follow the Route_Permission_Table**
    - **Validates: Requirements 17.13, 17.15, 17.19, 18.2, 19.2, 20.10**

  - [x] 11.7 Write unit tests for the guard and project context
    - Loading state renders no outlet (3.4); an unauthenticated deep link stores `/projects/prj-…/editor` and redirects (3.2); a public route is reachable signed out (3.1); a `simtj-player` on `/projects/:projectId/members` renders the not-found element with a fetch spy at zero calls (18.2); `GET /projects/{projectId}` 404 shows the 7.4 text (7.4); a role change at refresh to a denied route swaps content (17.19).
    - _Requirements: 3.1, 3.2, 3.4, 7.4, 17.13, 17.19, 18.2_

- [x] 12. Layout_Shell, navigation and language switcher
  - [x] 12.1 Implement `PrimaryNav.tsx`, `AccountMenu.tsx` and `LanguageSwitcher.tsx`
    - `PrimaryNav`: `<nav aria-label>` with links for `visibleTabs(role)` and `aria-current="page"` on the active tab. `AccountMenu`: disclosure button with name and email from the ID token claims (the only place they appear, 1.14), `roles.<role>` (17.9), "Signed in with email code" only for `origin === 'managedLogin'` (1.17, 1.18), the "Users" link only when `decideRoute(role, 'admin.users.manage') === 'render'` (19.1, 19.2), and "Sign out". `LanguageSwitcher`: labeled native `<select>` with "Español" and "English", value equal to the active Locale.
    - _Requirements: 1.14, 1.17, 1.18, 10.1, 15.8, 17.9, 17.11, 19.1, 19.2_

  - [x] 12.2 Implement `LayoutShell.tsx`, `Header.tsx`, `SkipLink.tsx`, `RouteFocus.tsx` and `NarrowNotice.tsx`
    - DOM and focus order of design "Layout_Shell": skip link to `#main` first, header with product name, Primary_Navigation, language switcher and Account_Menu, `NarrowNotice` while `matchMedia('(min-width: 1280px)')` does not match with the number from `formatNumber(locale, 1280)`, `LabelBar`, `<main id="main" tabIndex={-1}>`, one `LiveRegion`. The header scrolls horizontally below 1,280 px so "Sign out" stays reachable. `RouteFocus` sets `document.title` from `titles.<routeId>` and focuses the view's `<h1 tabIndex={-1}>`, falling back to `#main`. A `noRole` variant renders the header with only the language switcher and Account_Menu (17.15).
    - _Requirements: 9.1, 10.2, 10.3, 10.4, 11.1, 11.2, 11.3, 11.4, 17.15_

  - [x] 12.3 Write unit tests for the Layout_Shell
    - Tabs per Role (`simtj-player` sees no "Members"); Account_Menu content for `managedLogin` and `sessionHook` sessions and per Role, the "Users" link only for Admin; selecting "English" re-renders header and route text without remounting a stateful route child and sets `<html lang>` (15.9, 15.10); the narrow notice appears and disappears with a fake `matchMedia` and "Sign out" stays in the DOM (11.1 to 11.3); a role-change fixture announces the 17.18 text in the single Live_Region; `document.title` updates on navigation.
    - _Requirements: 1.14, 1.17, 1.18, 10.3, 10.4, 11.1, 11.2, 11.3, 15.8, 15.9, 17.9, 17.11, 17.17, 17.18, 19.1_

- [x] 13. Map_Provider
  - [x] 13.1 Implement `src/shared/map/`
    - `maplibre.ts`: the only file importing `maplibre-gl`, with named imports, the CSS import, and `setWorkerUrl(workerUrl)` once at module load from `maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url` (MapLibre v6, ≥ 6.13.0). `tile-url.ts`: `withTileKey(url, key)` (sets `key` only on `api.maptiler.com` URLs). `attribution.ts`: `composeAttribution(tileAttribution)`. `MapAttribution.tsx`: always-visible, non-collapsible overlay with "© OpenStreetMap contributors" linked to `https://www.openstreetmap.org/copyright` and the remaining `tileAttribution`. `terrain.ts`: `TERRAIN_SOURCE_ID = 'simtj-terrain'` and `registerTerrainSource` adding a `raster-dem` source with `encoding: 'mapbox'` and `tileSize: 512` when `terrainSourceUrl` is present, else `null`.
    - `MapProvider.tsx` and `useMap()`: one `Map` per mount with `style: withTileKey(tileStyleUrl, tileApiKey)`, `attributionControl: false`, a `transformRequest` adding `key` to `api.maptiler.com` requests only, `[longitude, latitude]` `initialView.center`, `map.remove()` on unmount; a style failure shows "Map tiles could not be loaded." with a new Correlation_Id and logs `MAP_STYLE_FAILED` with the status only; no WebGL2 shows `map.webglUnavailable`. Export `MapProvider`, `useMap` and `TERRAIN_SOURCE_ID` from `src/shared/index.ts`. No service worker, Cache Storage or IndexedDB.
    - _Requirements: 8.1, 8.3, 8.4, 8.5, 8.6_

  - [x] 13.2 Write property test for map attribution
    - **Property 24: OpenStreetMap is credited once, with its link, and the tile attribution is kept**
    - **Validates: Requirements 8.4**

  - [x] 13.3 Write unit tests for the Map_Provider
    - With `maplibre-gl` mocked: `setWorkerUrl` is called once before any `Map`; the style URL carries the key; `transformRequest` leaves non-MapTiler hosts untouched; a style `error` before `load` shows the 8.6 text and the log entry holds no key or URL; terrain is registered only when `terrainSourceUrl` is present; the attribution overlay renders in both locales.
    - _Requirements: 8.1, 8.4, 8.5, 8.6_

- [x] 14. Checkpoint: auth, guard, layout and map
  - Run `pnpm --filter @simtj/web test`, `pnpm --filter @simtj/web typecheck` and `pnpm --filter @simtj/web lint`. Ensure all pass, and ask the user if questions arise.

- [x] 15. Screens
  - [x] 15.1 Implement `SignInPage.tsx`, `CallbackPage.tsx` and `SignedOutPage.tsx`
    - Sign_In_Page: one native `<button>` "Sign in with email" whose accessible name equals its label, calling `auth.signIn(returnTo)`; no email, code or password input and no sign-up, password or reset flow (1.1, 1.3, 1.4, 1.19); shows the 1.6 or 1.7 message with "Reference: <correlationId>" after a failed callback. CallbackPage runs `completeCallback` and renders the loading state. SignedOutPage is public and links to `/sign-in`.
    - Example tests: one button and no `input` element; Enter and Space activate it; es-MX label; each callback outcome shows its message and Correlation_Id.
    - _Requirements: 1.1, 1.3, 1.4, 1.6, 1.7, 1.8, 1.19, 1.20, 3.1_

  - [x] 15.2 Implement `ProjectPicker.tsx` and `CreateProjectForm.tsx`
    - `projects.list` with "Load more" while `nextCursor` is non-null, items in server order, each page added to the Visible_Project set; selecting a project calls `bus.setProjectActive` and `SessionWriter.setActiveProject` and navigates to `/projects/:projectId`; Admin and non-Admin empty states; "Create project" only while `useCan('project.create')`; the form validates `name` with `CreateProjectRequest`, navigates on 201, and on error shows `ErrorMessage`, keeps `name` and adds nothing; refetch on role change.
    - _Requirements: 7.1, 7.2, 7.3, 7.5, 7.7, 7.8, 7.9, 7.10, 7.11, 7.12, 17.20_

  - [x] 15.3 Write the Project_Picker tests and the G2 fixture test
    - G2 gate with MSW: a Scenario Runner fixture session sees exactly the projects the fake API returns for its `userSub` and sends only the access token as identity; an Admin fixture sees every project and the "Create project" control; after sign-out, a second user in the same tab sees none of the first user's projects (7.6). Also: both empty states, create success and error with `name` kept.
    - _Requirements: 7.1, 7.2, 7.5, 7.6, 7.7, 7.8, 7.9, 7.10, 7.11_

  - [x] 15.4 Implement `src/app/projects/delete-project.ts`
    - `DELETION_POLL_MS = 5000`, `RECOVERY_WINDOW_DAYS = { dev: 30, demo: 90 }` (WS-18), `confirmEnabled(typed, name)` (exact `===`, no trimming or normalization), `stepDeletion(phase, input)` with the transitions of WS-17, and `failureAsClientError(record, correlationId)`.
    - _Requirements: 21.4, 21.5, 21.6, 21.7, 21.8; design WS-17, WS-18_

  - [x] 15.5 Write property test for delete confirmation
    - **Property 38: Delete confirmation requires the exact project name**
    - **Validates: Requirements 21.4**

  - [x] 15.6 Write property test for the deletion state machine
    - **Property 39: Project deletion succeeds only on `DELETED` and every attempt reuses one key**
    - **Validates: Requirements 21.5, 21.6, 21.7, 21.8**

  - [x] 15.7 Implement `ProjectOverview.tsx` and `DeleteProjectDialog.tsx`
    - Overview at `/projects/:projectId`: project name and creation date (no metrics, no scenario-creation control, WS-7), and "Delete project" only while `useCan('project.delete')`. The dialog reuses `ConfirmDialog` with `projects.deleteBody`, the `projects.deleteRecoveryNote` paragraph with `{days}` from `RECOVERY_WINDOW_DAYS[config.envName]`, an input labelled "Type the project name to confirm" with initial focus, and "Delete project" and "Cancel". One Idempotency_Key per opening through `SendArgs.idempotencyKey`; effects from `stepDeletion`; "Deleting project…" with both actions disabled and Escape ignored while deleting; `ErrorMessage` plus "Try again" in `failed`; on `finish`, clear `project.active`, the active project, the Visible_Project entry and `api.invalidate('/projects')`, navigate to `/projects` and announce "Project deleted."; the poll timer is cleared on unmount; the typed text lives only in dialog state.
    - _Requirements: 21.1, 21.2, 21.3, 21.5, 21.6, 21.7, 21.8, 21.9, 21.10, 21.11, 21.13_

  - [x] 15.8 Write property test for typed-name containment
    - **Property 40: The typed project name never leaves the dialog**
    - **Validates: Requirements 21.11**

  - [x] 15.9 Write unit tests for the Overview and Delete_Project_Dialog
    - "Delete project" present for Admin and absent for the other three Roles with no `DELETE` sent (21.1, 21.2); the 21.3 text and the recovery note with 30 days for `dev` and 90 for `demo`; an MSW flow 202 `DELETING` → `DELETING` → `DELETED` with a fake clock polls at 5 s, navigates, clears the cache and announces once (21.6, 21.7); `409 PROJECT_HAS_ACTIVE_RUNS` shows the WS-19 text and "Try again" re-sends the same `Idempotency-Key` (21.8); a `FAILED` record shows `PROJECT_DELETION_FAILED`; Cancel sends nothing (21.9).
    - _Requirements: 21.1, 21.2, 21.3, 21.6, 21.7, 21.8, 21.9_

  - [x] 15.10 Implement the members and users pure helpers
    - `members/eligible-members.ts`: `eligibleMembers(users, memberSubs)` (enabled non-members, once, ordered by email). `members/row-views.ts`: `memberRowView` with the `userSub` and "Role not available" fallbacks. `admin/users-reducer.ts`: `applyRowResult(rows, target, result, op)`, unchanged unless `result.ok`.
    - _Requirements: 18.3, 18.4, 18.5, 18.8, 18.21, 19.21_

  - [x] 15.11 Write property test for the "Add member" list
    - **Property 34: The "Add member" list holds exactly the enabled non-members**
    - **Validates: Requirements 18.8**

  - [x] 15.12 Write property test for failed row results
    - **Property 36: Failed requests never change the displayed list**
    - **Validates: Requirements 18.21, 19.21**

  - [x] 15.13 Implement `MembersPage.tsx`
    - `members.list` with "Load more" on `nextCursor`; rows from `memberRowView` with `addedAt` through `formatDateTime`; "This project has no members yet." for an empty first page; the "Add member" form with the eligible-user picker (all pages of `users.list` and `members.list` loaded when the form opens, capped at 20 pages each) and the "Email" input, validated with `CreateMembershipRequest` before sending; the 201, 200, `USER_NOT_ALLOWLISTED`/`NOT_FOUND` (with a link to `/admin/users`), `AMBIGUOUS_EMAIL` and other-error outcomes of design "Members_Page"; "Remove" per row with an accessible name including the display name or `userSub`, the confirmation dialog, `DELETE` on confirm, row removal and "Member removed." on 204. The email lives only in form state and the request body.
    - _Requirements: 18.3, 18.4, 18.5, 18.6, 18.7, 18.8, 18.9, 18.10, 18.11, 18.12, 18.13, 18.14, 18.15, 18.16, 18.17, 18.18, 18.19, 18.21, 18.23_

  - [x] 15.14 Write unit tests for the Members_Page
    - MSW fixtures: list with `null` `displayName`, `email` and `role` fallbacks; "Load more"; empty state; invalid email shows a field error and sends nothing; 201 clears, reloads and announces; 200 shows the already-member text; `404 USER_NOT_ALLOWLISTED` and `404 NOT_FOUND` show the 18.13 text and link; `AMBIGUOUS_EMAIL` shows the 18.14 text next to the input; a 500 leaves the list unchanged with no announcement; Cancel on remove sends nothing; the fake logger, storage and bus spies hold no typed email.
    - _Requirements: 18.3, 18.4, 18.5, 18.6, 18.7, 18.10, 18.11, 18.12, 18.13, 18.14, 18.15, 18.17, 18.18, 18.21_

  - [x] 15.15 Implement `admin/row-views.ts` and `UsersPage.tsx`
    - `userRowView(u)` (status key, `disable` or `enable` action, `null` last sign-in shown as "Not available"). Users_Page: `users.list` with "Load more"; rows with email, `roles.<role>`, status and last sign-in; the "Add user" form with "Email", a required "Role" `<select>` over `ROLES`, validation with `CreateAllowlistUserRequest`, 201 clear-reload-announce, 200 or `ROLE_CONFLICT` showing "This email is already on the allowlist."; the SES sandbox note while `emailSandbox` is `true`; "Change role" `<select>` per row with an accessible name including the email; "Disable" and "Enable" with their confirmation dialogs; row updates only from a successful `AllowlistUser` response through `applyRowResult`; `LAST_ADMIN` shows the 19.18 text with the row unchanged; other errors through `ErrorMessage`. Emails live only in page component state.
    - _Requirements: 19.3, 19.4, 19.5, 19.6, 19.7, 19.8, 19.9, 19.10, 19.11, 19.12, 19.13, 19.14, 19.15, 19.16, 19.17, 19.18, 19.19, 19.21, 19.22, 19.24, 19.25_

  - [x] 15.16 Write property test for row views
    - **Property 35: Row views fall back where data is missing and offer the right action**
    - **Validates: Requirements 18.3, 18.4, 18.5, 19.4, 19.13**

  - [x] 15.17 Write unit tests for the Users_Page
    - MSW fixtures: list and "Load more"; invalid email or no role shows field errors and sends nothing; 201 announces "User added."; a 200 reply and `409 ROLE_CONFLICT` show the 19.10 text; change role announces the 19.12 text; disable and enable confirmations update the status and announce; `409 LAST_ADMIN` leaves the row unchanged with the 19.18 text; the sandbox note shows only when `emailSandbox` is `true`; the `es-MX` render shows the four `es-MX` role names; spies hold no email outside component state.
    - _Requirements: 19.3, 19.5, 19.7, 19.9, 19.10, 19.12, 19.16, 19.17, 19.18, 19.21, 19.22, 19.24, 19.25_

  - [x] 15.18 Implement the error pages
    - `NotFoundPage.tsx` ("Page not found."), `NoRolePage.tsx` ("Your account has no SimTJ City role. Ask your administrator.", rendered inside the no-role Layout_Shell variant) and `ConfigErrorPage.tsx` ("SimTJ City is not configured for this environment.", localized with the initial Locale, no router).
    - _Requirements: 13.3, 17.13, 17.15_

  - [x] 15.19 Wire `bootstrap.ts`, `App.tsx`, `routes.tsx` and `main.tsx`
    - `bootstrap()`: select the initial Locale and set `<html lang>`, load Runtime_Config before rendering any route, render only `ConfigErrorPage` on `CONFIG_INVALID`; otherwise create the logger, the session store and writer, the event bus, the Api_Client and the Auth_Module with `onSessionCleared` clearing bus, cache and Visible_Project set; register a `securitypolicyviolation` listener that logs `CSP_VIOLATION` with the directive and blocked origin only; render the router.
    - `routes.tsx`: public routes, `/projects`, `/projects/:projectId` (Overview inside `ProjectContext`), `/projects/:projectId/members`, `/admin/users` and the catch-all, all through `RouteGuard` with `NotFoundPage` and `NoRolePage`. Feature routes are added in task 16.1.
    - _Requirements: 2.4, 3.1, 13.1, 13.3, 13.6, 17.13, 17.15, 17.16, 18.1, 19.1_

  - [x] 15.20 Write unit tests for bootstrap
    - Missing, 404, non-JSON and invalid configs each render only the config error page and no route (13.3); no route element renders before the config resolves (13.1); a session with a `null` role renders the No_Role_Page on every protected route with sign-out and the language switcher, and the fetch spy sees no project, study area, scenario, run or membership request (17.15, 17.16); an unknown path renders the Not_Found_Page.
    - _Requirements: 13.1, 13.3, 17.15, 17.16_

- [x] 16. Feature registry, Feature_Boundary and Realtime_Host
  - [x] 16.1 Implement `src/app/features/` and the feature routes
    - `retryable-lazy.ts` (`retryableLazy(loader)` with `reset()` that builds a new lazy component, R-04). `feature-error-log.ts`: `buildFeatureErrorLog(feature, error, correlationId)` = `{ event: 'feature.error', feature, correlationId, failureCategory, errorName }`. `FeatureBoundary.tsx`: class error boundary around `<Suspense>`; `CHUNK_LOAD_FAILED` shows "This view failed to load." with "Retry" (calls `reset()`), `RENDER_ERROR` shows "This view failed." with "Reload view"; only the subtree is replaced, with no success indicator, cached result or placeholder metric.
    - `registry.ts`: `FEATURES` with `retryableLazy(() => import('../../features/<name>'))` for `editor`, `playback`, `realtime` and `comparison`, and `loadRealtimeController = () => import('../../features/realtime').then(…)`, which checks at runtime that the module has a `createRealtimeController` function and rejects otherwise, so the shell lands before `realtime-agent`'s `createRealtimeController` export merges (WS-16). No file under `src/features/**` is edited.
    - Add the four feature routes to `routes.tsx` through `RouteGuard` and `FeatureBoundary`: `/projects/:projectId/editor`, `/projects/:projectId/playback`, `/projects/:projectId/runs/:runId/live` and `/projects/:projectId/comparison`, passing `FeatureEntryProps`.
    - _Requirements: 4.1, 4.2, 4.6, 12.1, 12.2, 12.3, 12.4, 20.8, 20.10_

  - [x] 16.2 Write property test for log sanitizing
    - **Property 27: Log entries carry no secret, token, email or long text**
    - **Validates: Requirements 1.16, 12.4, 14.2, 14.3, 14.4, 18.15, 19.22**

  - [x] 16.3 Implement the Realtime_Host in `src/shared/realtime-host/`
    - `active-run-id.ts`: `activeRunFromLocation(pathname, search)` for the two route shapes, rejecting a `runId` that fails `ID_PATTERNS.runId`. `realtime-host.ts`: `RealtimeControllerDeps`, `RealtimeControllerHandle` with `start(target?: { projectId: string; runId: string }): void` and `stop(): void` (X-12), `RealtimeControllerFactory`, `decideRealtimeTarget` (pure) and `createRealtimeHost` with serialized `sync`, same-`runId` no-op, stop-before-start, at most one handle, `load()` only for a non-null target without a handle, memoized factory, `start({ projectId, runId })` called with the same ids passed in the deps (20.12), and `REALTIME_HOST_START_FAILED` logging with `runId` and Correlation_Id on load, factory or `start` failure, keeping no handle and setting no `LIVE` claim. `RealtimeHostMount.tsx`: renders nothing, calls `host.sync(decideRealtimeTarget({ activeRun, liveAllowed: can('run.viewLive'), sessionActive }))` on location, session and role changes.
    - Mount `RealtimeHostMount` once in `LayoutShell.tsx`. In `bootstrap.ts`, create the host with `loadRealtimeController` and the shared services (bus, Api_Client, `getAccessToken`, logger, Runtime_Config), and run `host.sync(null)` before the bus reset in sign-out, `endSession` and the role-change path; `dispose()` on Layout_Shell unmount. Export the host types from `src/shared/index.ts`.
    - _Requirements: 20.1, 20.2, 20.3, 20.4, 20.5, 20.6, 20.7, 20.8, 20.9, 20.12_

  - [x] 16.4 Write property test for the Realtime_Host (model-based)
    - **Property 37: The Realtime_Host runs a controller exactly while the route has a run and the Role may watch live (model-based)**
    - **Validates: Requirements 20.2, 20.3, 20.4, 20.5, 20.6, 20.7, 20.8, 20.9, 20.11, 20.12**

  - [x] 16.5 Write unit tests for feature hosting and the Realtime_Host
    - A rejecting feature import shows "This view failed to load." and "Retry" loads it after `reset()`, with the header and Label_Bar still mounted (4.6); a throwing feature shows "This view failed." with no success indicator (12.2, 12.3); `RealtimeHostMount` is mounted once and survives five route changes (20.1); a `simtj-player` fixture on `/runs/:runId/live` renders the `realtime` route and no controller starts (20.10); a module without `createRealtimeController` logs `REALTIME_HOST_START_FAILED` and leaves the route content mounted (20.9); an ESLint fixture importing `features/realtime/model/*` from `src/app` fails (20.8); a stubbed controller records `start` called once with `{ projectId, runId }` equal to its deps (20.12).
    - _Requirements: 4.6, 12.1, 12.2, 12.3, 20.1, 20.8, 20.9, 20.10, 20.12_

- [x] 17. Bundle and secret checks
  - [x] 17.1 Implement the build scanners and wire the scripts
    - `scripts/scan-rules.mjs`: `scanText(file, text, rules)` (pure) with every `BundleRule` pattern of design "Build checks", and `scripts/bundle-allowlist.json` for reviewed false positives with a reason each. `scripts/check-bundle.mjs`: scans every file in `dist/` with all rules, fails if `dist/config.json` exists, and reads `dist/.vite/manifest.json` to fail unless each `src/features/<name>/index.tsx` is its own dynamic entry (4.1); a `--test-build` flag scans `dist-test/` without `SESSION_HOOK` and `TEST_BUILD_FLAG`. `scripts/scan-secrets.mjs`: scans `apps/web/**` sources (excluding `node_modules`, `dist*` and `*.fixture.*`) with `TILE_KEY`, `AWS_ACCESS_KEY` and `CLIENT_SECRET`.
    - `package.json`: `build: node scripts/scan-secrets.mjs && tsc -p tsconfig.json --noEmit && vite build && node scripts/check-bundle.mjs`, `build:test` ending with `check-bundle.mjs --test-build`, `lint: node scripts/scan-secrets.mjs && eslint . --max-warnings 0`.
    - Verify: `pnpm --filter @simtj/web build` and `pnpm --filter @simtj/web lint` exit 0, and `pnpm build` at the root exits 0.
    - _Requirements: 4.1, 8.2, 8.3, 13.4, 13.5, 16.2, 16.3_

  - [x] 17.2 Write property test for the build scanners
    - **Property 26: The build scanners find every forbidden literal**
    - **Validates: Requirements 8.2, 13.4, 13.5, 16.3**

  - [x] 17.3 Write the build check example tests
    - `scripts/scan-rules.test.ts`: one fixture string per rule is reported with its rule and offset; an allowlisted offset is skipped; a synthetic `*.fixture.*` file is excluded from the source scan. `scripts/check-bundle.test.ts` runs the checker on small temporary `dist` trees: a `__simtjSessionHook` string, a `dist/config.json`, a `caches.open` call and a manifest with merged feature chunks each exit 1; a clean tree exits 0.
    - _Requirements: 4.1, 8.2, 8.3, 13.4, 16.2, 16.3_

- [x] 18. Browser suite (`pnpm --filter @simtj/web test:browser`)
  - [x] 18.1 Complete the browser test harness
    - Finish `vitest.browser.config.ts` and add `test/browser/harness.tsx`: renders the app or a screen with injected fakes (fake `fetch` over recorded fixtures instead of MSW, because MSW in the browser registers a service worker that would break the 8.3 check), a fixture Runtime_Config, a chosen Locale and Role, and a 1,280 × 800 viewport; `runAxe(container)` over `axe-core` with the WCAG 2.2 AA tags, returning violations.
    - The CI job for this suite and its Chromium install are an `infra-agent` request (G-9); this task does not edit `.github/**`.
    - _Requirements: 10.6, 15.20; design WS-8_

  - [x] 18.2 Write the axe-core tests
    - `a11y.browser.test.tsx`: zero WCAG 2.2 AA violations on `/sign-in`, `/projects`, the Layout_Shell, the Members_Page with its list, form and open confirmation dialog, the Users_Page with its list, "Add user" form and open confirmation dialog, and the open Delete_Project_Dialog, each run once per Supported_Locale.
    - _Requirements: 10.6, 15.20, 18.22, 19.23, 21.12_

  - [x] 18.3 Write the 1,280 px layout test
    - `layout.browser.test.tsx`: render `/sign-in`, `/projects` and the Layout_Shell at 1,280 CSS pixels with `buildLongestCatalog`, measure sign-in, sign-out, the language switcher, Primary_Navigation, Project_Picker entries, Error_Presenter actions and Label_Bar labels into `MeasuredBox` values, and fail on any `findLayoutDefects` result.
    - _Requirements: 15.19_

  - [x] 18.4 Write the focus and keyboard tests
    - `focus.browser.test.tsx`: the skip link is the first focusable element and moves focus to `#main` (10.2); Tab order matches visual order across header, navigation and main (10.1); a route change focuses the view heading and updates `document.title` (10.3); the sign-in button activates with Enter and Space (1.3); the computed focus outline contrast is ≥ 3:1 against adjacent colors (10.5); in the Members_Page, Users_Page and Delete_Project_Dialog confirmations focus stays inside the dialog, the dialog has `role="alertdialog"` and an accessible name, and Escape or Cancel returns focus to the opener (18.19, 18.20, 19.19, 19.20, 21.9, 21.10).
    - _Requirements: 1.3, 10.1, 10.2, 10.3, 10.5, 18.19, 18.20, 19.19, 19.20, 21.9, 21.10_

  - [x] 18.5 Write the map, storage and chunk-retry browser tests
    - `map.browser.test.tsx`: `MapProvider` with a local style fixture (no network) shows the attribution overlay with the OSM link and `tileAttribution`; after load, `navigator.serviceWorker.getRegistrations()` is empty and `caches.keys()` resolves to `[]` (8.3, 8.4). `feature-retry.browser.test.tsx`: a feature chunk that fails once, then loads after "Retry" (4.6, R-04).
    - _Requirements: 4.6, 8.3, 8.4_

- [-] 19. Gate G2 checkpoint
  - On a clean clone, run `pnpm install --frozen-lockfile`, `pnpm build`, `pnpm test`, `pnpm lint`, `pnpm typecheck`, `pnpm --filter @simtj/web build:test` (with `SIMTJ_TEST_BUILD=1` and a fake `SIMTJ_E2E_CLIENT_ID`) and `pnpm --filter @simtj/web test:browser`. Confirm in the PR that the G2 fixture test of task 15.3 passed: a signed-in Scenario Runner sees only its own projects and an Admin sees every project, verified against fakes and MSW with no deployment. List every open request (G-1, G-2, G-9), state whether `RunStateSnapshotSchema` (X-13) has merged or the null-only guard is still in place, list the `es-MX` values of `evaluation.label` and `evaluation.inProgress` as pending user review (A-27), and report what actually ran. Ensure all pass, and ask the user if questions arise.

## Notes

- Property-test sub-tasks are required, never optional. No sub-task in this plan is optional.
- Each task references specific criteria for traceability; the copy checklist adds the per-criterion example and boundary tests of `testing.md`.
- Task 1.1 depends on an `infra-agent` root-manifest PR and merges before any task that imports the new dependencies. Every task here edits serialized shared files, so PRs land one at a time.
- Task 5.4 uses the `SessionSnapshot` type from task 7.1; the dependency graph orders them accordingly.
- The dev-only checks of design "Environment-dependent checks" (real Managed_Login sign-in in both languages, the non-allowlisted redirect, revoke CORS, CSP violation count, MapTiler style and terrain loading, measured chunk size and timings, the Members_Page full allowlist load) are human-run, and their results are recorded in the PR. They are not tasks here.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2"] },
    { "id": 2, "tasks": ["1.3", "1.4"] },
    { "id": 3, "tasks": ["1.5", "2.1", "3.1", "3.4", "4.1", "6.1", "8.6", "8.8", "10.5", "10.6", "11.1"] },
    { "id": 4, "tasks": ["2.2", "2.3", "3.2", "3.3", "3.8", "3.9", "5.1", "6.2", "7.1", "8.4", "8.7", "8.9", "10.1", "10.3", "10.7", "11.2"] },
    { "id": 5, "tasks": ["3.5", "3.11", "4.2", "5.2", "5.3", "5.5", "6.3", "6.4", "7.2", "7.3", "8.1", "8.5", "10.2", "10.4", "11.3", "15.4", "15.10"] },
    { "id": 6, "tasks": ["3.6", "3.7", "3.10", "4.3", "4.4", "4.5", "5.4", "8.2", "8.3", "11.4", "15.5", "15.6", "15.11", "15.12"] },
    { "id": 7, "tasks": ["5.6", "5.7", "5.8", "5.9", "5.10", "5.11", "5.12", "8.10", "10.8"] },
    { "id": 8, "tasks": ["10.9", "10.12", "10.13", "10.14", "11.5", "12.1", "13.1", "15.1", "15.2", "15.13", "15.15", "15.18"] },
    { "id": 9, "tasks": ["10.10", "10.11", "11.6", "11.7", "12.2", "13.2", "13.3", "15.3", "15.7", "15.14", "15.16", "15.17"] },
    { "id": 10, "tasks": ["12.3", "15.8", "15.9", "15.19"] },
    { "id": 11, "tasks": ["15.20", "16.1"] },
    { "id": 12, "tasks": ["16.2", "16.3", "17.1"] },
    { "id": 13, "tasks": ["16.4", "16.5", "17.2", "17.3", "18.1"] },
    { "id": 14, "tasks": ["18.2", "18.3", "18.4", "18.5"] }
  ]
}
```
