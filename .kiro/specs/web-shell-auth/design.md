# Design Document: web-shell-auth

## Overview

The web shell is the React 18 + TypeScript (strict) frame under `apps/web/src/app/` and `apps/web/src/shared/`. It loads `/config.json`, signs the user in through the Cognito Managed_Login with Authorization Code + PKCE, keeps tokens in memory, resolves the Current_Role from the ID token, and renders a role-aware Layout_Shell that hosts the four lazily loaded Feature_Modules. It also provides the shared services those modules consume: the Api_Client, the Error_Presenter, the App_Event_Bus, the Map_Provider, the Label_Bar, `announce()`, the I18n_Module and the Client_Logger. It implements no feature UI. Its own screens are the Sign_In_Page, the Project_Picker, the project Overview with its Delete_Project_Dialog, the Members_Page, the Users_Page and the error pages. It also hosts the `realtime` Feature_Module's headless Realtime_Controller through the Realtime_Host.

**Post-design amendment (2026-10-31, commit d40750b).** The requirements gained `envName` in Runtime_Config (13.2, A-19), the `GET /projects/{projectId}` membership signal (17.5, A-20), the real server codes in 18.13 and 19.10 (A-21), the shell-owned Banned_Wording_List (A-22), the removal of the "Scenarios" tab (17.10, 17.12, A-23), the live route guarded by `run.replay` and the Realtime_Host (17.10, Requirement 20, A-24, G3), the `displayName`, `email` and `role` member fields (18.3, A-25, G5) and the Admin "Delete project" action (Requirement 21, A-26, G6). This design covers them in place. Decisions WS-1, WS-3, WS-4, WS-6, WS-7 and WS-13 are now settled by those amendments and marked "Resolved" below. New decisions are WS-16 to WS-19.

**Cross-spec follow-ups (2026-10-31, A-27).** `RealtimeControllerHandle.start` takes an optional target `{ projectId, runId }`, and the Realtime_Host passes the same ids it put in the deps (X-12, 20.12). The `realtime.runState` guard is the `RunStateSnapshotSchema` that `realtime-agent` supplies in `shared/events/run-state-snapshot.ts`; the null-only guard stays until that file merges (X-13, 4.7). The `realtime` namespace gains `openReplay` and `liveNotConnected` (X-14, 20.13). The shell adds and owns the `evaluation` namespace for the Report_Panel, with values supplied by `comparison-agent` (`scenario-comparison` G-12, SC-13, 15.21). Gap G-11 is resolved.

Design principles:

1. **Pure cores, thin React.** Every rule a requirement states as a decision (PKCE parameters, callback classification, return-target sanitizing, token checks, role derivation, permission and route decisions, retry timing, error-body mapping, error presentation, label derivation, locale selection, log sanitizing, catalog and bundle checks) is a pure function in its own module. Components call them. Property tests target the functions directly (`testing.md`).
2. **Contracts are imported, never copied.** Request and response validation, `ErrorEnvelope`, `ERROR_CODES`, `ROLES`, `PERMISSIONS`, `PERMISSION_MATRIX`, `authorize` and the `SIMULATED` / `SYNTHETIC_DEMAND` label constants come from `@simtj/contracts`. The shell holds no role, permission or grant table (17.8).
3. **Fail closed.** Invalid config renders no route. An invalid response returns no data. A missing role sends no project request. An unknown error code shows a generic message.
4. **Capabilities, not globals.** Writers (the token store, the Current_Role setter, bus reset) exist only inside `src/app/`. `src/shared/index.ts` exports read APIs to Feature_Modules, so a feature cannot set the role or read the refresh token.
5. **Build-time switches, not runtime switches.** The Session_Hook exists only in a build made with the Test_Build_Flag. No Runtime_Config field, URL or storage value enables it.

### Research findings that shape the design

| Finding | Source | Effect on the design |
|---|---|---|
| Managed login text is localized only by a `lang` query parameter on the authorize or login URL. Spanish is `es` and English is `en`; there is no `es-MX`. Cognito stores the choice in a cookie until a request carries a new `lang`. Localization needs the Essentials or Plus plan and managed login branding. | [Cognito: managed login localization](https://docs.aws.amazon.com/cognito/latest/developerguide/cognito-user-pools-hosted-ui-user-experience.html); `infrastructure-security` design ("Managed login text cannot be localized through branding") | `buildAuthorizeUrl` always adds `lang=es` for `es-MX` and `lang=en` for `en-US` (decision WS-2). The shell never relies on the cookie. |
| The Cognito token endpoint returns `Access-Control-Allow-Origin: *`, so a public client can complete an Authorization Code + PKCE exchange from the browser. Custom CORS policies are not supported. | [Cognito: token endpoint](https://docs.aws.amazon.com/cognito/latest/developerguide/token-endpoint.html) | The Auth_Module calls `/oauth2/token` directly with `fetch`. No backend token proxy. CORS on `/oauth2/revoke` is checked in `dev` (environment-dependent check). If it fails, 2.6 already covers it. |
| Refresh-token grants return new ID and access tokens. A new refresh token is returned only when refresh-token rotation is on. | [Cognito: token endpoint](https://docs.aws.amazon.com/cognito/latest/developerguide/token-endpoint.html) | `applyRefreshResponse` keeps the old refresh token when the response has none. |
| MapLibre GL JS v6 is ESM-only with no default export. In a Vite bundle the worker URL must be set once with `setWorkerUrl()` from `maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url`. With plain `?url`, versions 6.0.0 to 6.12.x leave out the shared chunk the worker imports, so no vector tiles load in production. | `.kiro/skills/maplibre-v6-migration` (items 2 and 7); [MapLibre v5→v6 guide](https://maplibre.org/maplibre-gl-js/docs/guides/v5-to-v6-migration-guide/) | `shared/map/maplibre.ts` uses named imports, calls `setWorkerUrl` once at module load with the `?worker&url` import, and pins `maplibre-gl` at ≥ 6.13.0 (exact version pinned at implementation). |
| MapLibre GL JS keeps tiles in memory and relies on the browser HTTP cache. It has no persistent tile cache and no plans for one. | [maplibre-gl-js discussion #6910](https://github.com/maplibre/maplibre-gl-js/discussions/6910) | 8.3 holds if the shell registers no service worker and opens no Cache Storage. A browser test asserts `caches.keys()` is empty and no service worker is registered after the map loads. |
| A `raster-dem` source should use a TileJSON `url`, and `encoding` must match the DEM. MapTiler terrain RGB uses Mapbox encoding. | `.kiro/skills/maplibre-source-wiring`, `.kiro/skills/maplibre-terrain-rendering` | `registerTerrainSource` adds one `raster-dem` source `simtj-terrain` from `terrainSourceUrl` with `encoding: 'mapbox'`. `3d-playback` calls `setTerrain`. The encoding is checked against the live TileJSON at implementation. |
| The CSP of `infrastructure-security` 21.14 is `script-src 'self'`, `worker-src 'self' blob:`, `style-src 'self' https://fonts.googleapis.com`, `font-src 'self' https://fonts.gstatic.com`, `img-src 'self' data: blob: https://api.maptiler.com`, `connect-src 'self'` + API, Cognito domain, IoT WSS and `https://api.maptiler.com`, `form-action 'self'` + Cognito, with no `'unsafe-inline'` or `'unsafe-eval'` in `script-src`. When `terrainSourceUrl` is set, its origin is also in `connect-src` and `img-src` (cross-spec ruling). | `infrastructure-security` requirements 21.14, design `buildCsp`; cross-spec notes 2026-10-31 | `index.html` has no inline script. CSS is extracted to files. MapLibre and React set styles through the CSSOM, which `style-src` does not block. Fonts and Material Symbols load from Google Fonts. Tiles, style, glyphs and sprites must come from `api.maptiler.com`, and terrain from the `terrainSourceUrl` origin (normally also `api.maptiler.com`). The Runtime_Config schema does not restrict that origin, because the CSP built from the same config allows it. A `securitypolicyviolation` listener logs `CSP_VIOLATION`. |
| API Gateway's JWT authorizer returns `401 {"message":"Unauthorized"}` and throttling returns `429 {"message":"Too Many Requests"}`. HTTP APIs cannot customize these bodies. | `infrastructure-security` design, Error Handling and gap G-05 | `classifyErrorBody` maps a non-envelope 401 to `UNAUTHENTICATED` and a non-envelope 429 to `RATE_LIMITED` (retryable), plus other statuses by WS-9. |
| Runtime_Config is written by the Web_Stack with the IS-8 names: `envName`, `apiBaseUrl`, `cognitoRegion`, `cognitoUserPoolId`, `cognitoClientId`, `cognitoDomain` (full `https://` URL), `iotEndpoint` (host name), `tileStyleUrl`, `tileApiKey`, `tileAttribution`, `fallbackMode`, `emailSandbox`, optional `terrainSourceUrl`. The schema is assigned to this spec until a contract exists (G-06). `/config.json` and `/index.html` are served `no-cache`. A missing `/config.json` returns 403 or 404, never `index.html`. | `infrastructure-security` design IS-8, "Runtime_Config document", Web_Stack table | `RuntimeConfigSchema` is strict over exactly those fields (decision WS-1). |
| Access and ID tokens last 60 minutes. The Public_Client allows only `ALLOW_USER_AUTH` and `ALLOW_REFRESH_TOKEN_AUTH`, the Authorization Code grant, scopes `openid email profile`, and token revocation. Callback and logout URLs are `<origin>/auth/callback` and `<origin>/signed-out`. | `infrastructure-security` design, Auth_Stack table | Authorize requests ask for exactly those scopes. Refresh fires 300 s before `exp`. |
| The project and admin routes return `Page<T> = { items, nextCursor: string \| null }`. Members are listed as `ProjectMemberListResponse` items of `ProjectMemberView` (`userSub`, `email`, `displayName`, `role`, `addedBy`, `addedAt`), where `email`, `displayName` and `role` are read from Cognito and may each be `null` (data-contracts 23.30 to 23.32, G5; this replaced the earlier `ProjectMembership`-only rows). `POST /projects/{projectId}/members` returns 201 for a new member and 200 for an existing one. An email that is not allowlisted gets `404 USER_NOT_ALLOWLISTED`, and more than one match gives a `VALIDATION_ERROR` with field code `AMBIGUOUS_EMAIL`. `POST /admin/users` returns 201, 200 (same role, no write) or `409 ROLE_CONFLICT` (other role). Demoting or disabling the last Enabled_Admin returns `409 LAST_ADMIN`. | `geospatial-persistence` design, route table and Error Handling | The endpoint table below follows these routes exactly. The differences from requirement text are in WS-4 and WS-13. |
| `DELETE /projects/{projectId}` returns 202 with a `ProjectDeletionRecord` (`status` `DELETING`) for a new, in-progress, stale or `FAILED` deletion, and 200 with the stored record once it is `DELETED`. `GET /projects/{projectId}/deletion` returns the record. A project with an active run gets `409 PROJECT_HAS_ACTIVE_RUNS` (not retryable). A worker failure leaves the record `FAILED` with `failure { code, retryable }`, and a new `DELETE` restarts it. While `deleting` is `true`, every other route of the project returns 404 and `GET /projects` omits it. The worker deletes only current S3 object versions; noncurrent versions expire after 30 days in `dev` and 90 days in `demo`, which is the operator recovery window. The `Idempotency_Record` rule covers `POST` only, so a repeated `DELETE` is idempotent through the record state, not through a stored response. | `geospatial-persistence` Requirement 29 and Requirement 12; `data-contracts` Requirement 26, 6.9, 6.10 | The endpoint table adds `projects.delete` and `projects.deletion`. The dialog polls the record every 5 s and treats only `DELETED` as success (WS-17). "Try again" after `FAILED` re-sends `DELETE` with the same key, which restarts the worker (29.7). |
| `realtime-mqtt` Requirement 14 defines the Realtime_Controller as `start({ projectId, runId })` and `stop()`, rendering no DOM. It publishes Displayed_State and the Connection_Indicator on the App_Event_Bus state `realtime.runState` (Run_State_Channel), emits `realtime.telemetrySample` and `realtime.replayReady`, holds at most one connection, and keeps its connection when `start` repeats the same `runId`. Its IoT custom authorizer is named `simtj-<env>-authorizer` and is built by `realtime-mqtt`, not by the shell. | `realtime-mqtt` requirements 14.1 to 14.11, 8.5; cross-spec notes 2026-10-31 | The Realtime_Host (WS-16) only decides when to start and stop, passes `projectId`, `runId` and shared services, calls `start({ projectId, runId })` with the same ids (X-12), and adds the `realtime.runState` slot to the event map with the `RunStateSnapshotSchema` guard (X-13). The shell never builds topics, WSS URLs or authorizer names. |
| `authorize({ role, permission, isProjectMember, isRunCreator })` checks a null role, then membership (Admin skips it), then the grant. `resolveRole` picks the highest recognized group. | `data-contracts` design, "Access control" | The Permission_Check delegates to `authorize`. The Current_Role is **not** derived with `resolveRole`, because 17.2 requires `null` when the claim holds more than one value. `deriveCurrentRole` checks "exactly one value, and it is in `ROLES`". |

### Design decisions that need confirmation

| ID | Decision | Default in this design | Alternative and trade-off |
|---|---|---|---|
| WS-1 | Runtime_Config fields | **Resolved by A-19.** IS-8 set, including required `envName` (`dev` \| `demo`), which `realtime-mqtt` A-02 needs for topic names. The glossary and 13.2 now list `envName`. The Zod schema lives in `apps/web/src/shared/config/` until `data-contracts` adopts it as a contract (G-06). | — |
| WS-2 | Managed_Login language | Every authorize request carries `lang=es` (es-MX) or `lang=en` (en-US) from the active Locale. | Rely on Cognito's language cookie. The login page would then show the language of the last request, not the current Locale. |
| WS-3 | Membership signal for the Permission_Check (17.5) | **Resolved by A-20.** `isProjectMember` is true while the active `projectId` is in the Visible_Project set, filled from `GET /projects` pages **and** from a 200 on `GET /projects/{projectId}` (the server returns 404 to non-members). Route checks run before the project loads, with membership presumed (`decideRoute`), so a deep link works. 17.5 now names both sources. | — |
| WS-4 | Members_Page row content | **Resolved by A-25 (G5).** Rows show the `displayName`, `email` and `role` fields of `ProjectMemberView`. A `null` `displayName` or `email` shows `userSub`, and a `null` `role` shows "Role not available" (18.4, 18.5). | — |
| WS-5 | Message_Catalog files | Exactly one file per Supported_Locale, `shared/i18n/en-US.json` and `shared/i18n/es-MX.json` (15.1), with feature namespaces inside. A feature agent's catalog change is a shared-file PR, serialized by `web-shell-agent`. | One file per namespace and locale, with feature-owned files under each feature. This removes a merge bottleneck (R-03) but needs an amendment to 15.1 and `structure.md`. |
| WS-6 | Banned_Wording_List location | **Resolved by A-22.** `apps/web/src/shared/i18n/banned-wording.ts`, owned by this spec, exported through `shared/index.ts` to every Feature_Module. `scenario-comparison` specifies the phrase set (both Locales, A-12) and changes it through a serialized shared-file PR. | — |
| WS-7 | Overview tab | **Scenarios part resolved by A-23:** there is no "Scenarios" tab or `/projects/:projectId/scenarios` route. Overview is `/projects/:projectId`, rendered by the shell: project name, creation date, no metrics, and the Admin "Delete project" action (21.1). "Create scenario" belongs to `2d-editor` (G2); the shell only routes to `/projects/:projectId/editor` and renders no scenario-creation control. | A shell-owned "Create scenario" button on Overview. It would duplicate the editor's form and validation. |
| WS-8 | Where browser-only tests run | axe-core (10.6, 15.20, 18.22, 19.23), the layout test (15.19), dialog focus, contrast and the no-Cache-Storage check run in **Vitest browser mode** (Chromium through Playwright) as `pnpm --filter @simtj/web test:browser`. `pnpm test` runs the jsdom suite, including all property tests and the Label_Bar locale test (15.16). CI runs both. `infra-agent` adds the CI job and the browser install. | Put them in `pnpm test`. A clean clone without browser binaries would then fail G0. |
| WS-9 | Non-envelope error bodies other than 401 and 429 | Map by status: 400 → `VALIDATION_ERROR`, 403 → `FORBIDDEN`, 404 → `NOT_FOUND`, 413 → `PAYLOAD_TOO_LARGE`, 500 → `INTERNAL_ERROR`, 502/503/504 → `SERVICE_UNAVAILABLE` (retryable), any other → `INTERNAL_ERROR`. A network failure or timeout → `SERVICE_UNAVAILABLE` (retryable). `retryable` always comes from `ERROR_CODE_TABLE`. | Treat every non-envelope error as `INTERNAL_ERROR`. Gateway 503s would then never retry. |
| WS-10 | Router and state | `react-router` (declarative mode) for routing. App state is a small typed store on `useSyncExternalStore`, with no state library. Versions pinned at implementation. | Zustand or Redux Toolkit. Both add a dependency for about 150 lines of code. |
| WS-11 | Time zone for displayed dates | `America/Tijuana` for every displayed date and time (member `addedAt`, last sign-in, simulated clocks), with a short time-zone name. 15.12 requires it only for simulated clocks. | The browser's time zone for non-simulated dates. One page would then mix two time zones. |
| WS-12 | Production source maps | Off (`build.sourcemap: false`). `sourcesContent` would otherwise carry the Test_Build_Flag name into `dist/` and fail 16.3. | `hidden` maps without `sourcesContent`. That works, but nothing reads them in MVP. |
| WS-13 | Server codes that differ from requirement text | **Resolved by A-21.** 18.13 is shown for `USER_NOT_ALLOWLISTED` and `NOT_FOUND`. 19.10 is shown for a 200 reply to `POST /admin/users` and for `ROLE_CONFLICT`. | — |
| WS-14 | `UNAUTHENTICATED` from the API (3.5) | End the session at once (literal 3.5). Refresh fires 300 s before `exp`, so an expired token reaching the API is rare. | Try one refresh and replay the request first. That is friendlier after laptop sleep but adds a path the requirements do not state. |
| WS-15 | Session_Hook inputs | The test build is `SIMTJ_TEST_BUILD=1 SIMTJ_E2E_CLIENT_ID=<id> pnpm --filter @simtj/web build:test`, written to `dist-test/`, which the Web_Stack never uploads. The hook is `window.__simtjSessionHook.establish({ idToken, accessToken, refreshToken })`. Refresh and logout use the client ID the session was established with. | A Playwright `addInitScript` that writes tokens into memory. It would need a production entry point. |
| WS-16 | Realtime_Host wiring (Requirement 20) | The host logic lives in `shared/realtime-host/` (20.1), but `src/shared/` may not import `src/features/`. So the host receives its loader by injection: `app/features/registry.ts` defines `loadRealtimeController = () => import('../../features/realtime').then(m => m.createRealtimeController)` and passes it to `createRealtimeHost` at bootstrap. The `realtime` entry `index.tsx` adds the named export `createRealtimeController: RealtimeControllerFactory` next to its default component. One dynamic `import()` loads the same `realtime` chunk the route uses. | A separate `features/realtime/controller.ts` entry. That makes a smaller chunk for `/playback`, but 20.8 names one public entry point. |
| WS-17 | Delete_Project_Dialog flow (Requirement 21) | One Idempotency_Key per dialog opening, passed through the new `SendArgs.idempotencyKey`. Accepted `DELETE` (202 `DELETING` or 200 `DELETED`) starts polling `GET /projects/{projectId}/deletion` every 5 s (`DELETION_POLL_MS = 5000`, A-26 starting value). `DELETED` is the only success. `FAILED`, any `ErrorEnvelope`, or retry exhaustion stops polling and shows the Error_Presenter with "Try again". The poll has no client time limit: a stale `DELETING` record (geo 29.25) keeps showing "Deleting project…" until the Admin closes the page; a repeated `DELETE` restarts it server-side. | Stop polling after `3 × maxProjectDeletionSeconds`. The shell would then need the Limits_Parameter, which is not in Runtime_Config. |
| WS-18 | Recovery-window note in the Delete_Project_Dialog | The dialog shows a second paragraph from `projects.deleteRecoveryNote` with `{days}` = 30 when `envName` is `dev` and 90 when `demo` (`RECOVERY_WINDOW_DAYS`, `projects/delete-project.ts`): "The project disappears from the app at once. Its stored files stay recoverable by an operator for {days} days." This is the copy the G6 ruling asks for. 21.3's "It can't be undone." stays: an Admin cannot undo it from the app. | Leave the note out. The 21.3 text alone would then overstate the loss to an Admin who later asks an operator to restore files. |
| WS-19 | `PROJECT_HAS_ACTIVE_RUNS` text | `errors.PROJECT_HAS_ACTIVE_RUNS` = "This project has simulations that are still running. Wait for them to finish or cancel them, then try again." / "Este proyecto tiene simulaciones en curso. Espera a que terminen o cancélalas y vuelve a intentarlo." `retryable` is `false`, but 21.8 still offers the dialog's own "Try again", which re-sends the same request. `PROJECT_DELETION_FAILED` = "The project could not be fully deleted. Try again." / "No se pudo eliminar el proyecto por completo. Vuelve a intentarlo." | Hide "Try again" for the 409. That contradicts 21.8. |

## Architecture

### Module map

```mermaid
graph TD
  subgraph app["src/app (web-shell-agent, writers)"]
    boot["bootstrap.ts"]
    auth["auth/ (Auth_Module, Token_Store, PKCE, refresh, Session_Hook*)"]
    guard["guard/ (Route_Guard, decideRoute, return target)"]
    layout["layout/ (Layout_Shell, Account_Menu, Primary_Navigation, language switcher)"]
    reg["features/ (registry, Feature_Boundary, retryableLazy)"]
    pages["projects/, members/, admin/, pages/"]
  end
  subgraph shared["src/shared (web-shell-agent, read APIs for features)"]
    cfg["config/ (RuntimeConfigSchema, loader)"]
    api["api/ (Api_Client, endpoints, retry, error mapping, cache)"]
    err["errors/ (Error_Presenter)"]
    bus["events/ (App_Event_Bus, event map, guards)"]
    sess["session/ (Current_Role reader, can, getAccessToken)"]
    labels["labels/ (Label_Bar, deriveLabels)"]
    a11y["a11y/ (Live_Region, announce, ConfirmDialog, contrast)"]
    i18n["i18n/ (Message_Catalog, t, Intl formatters, checks)"]
    map["map/ (Map_Provider, attribution, terrain)"]
    log["logging/ (Client_Logger, sanitize)"]
    rth["realtime-host/ (Realtime_Host, decideRealtimeTarget)"]
  end
  subgraph features["src/features/* (feature agents)"]
    ed["editor"]; pb["playback"]; rt["realtime"]; cmp["comparison"]
  end
  contracts["@simtj/contracts"]
  boot --> cfg --> auth --> guard --> layout --> reg
  reg -. "React.lazy(import())" .-> ed & pb & rt & cmp
  reg -. "injected loader (WS-16)" .-> rth
  rth -. "start / stop" .-> rt
  features --> shared
  app --> shared
  shared --> contracts
  app --> contracts
```

`*` exists only in builds made with the Test_Build_Flag.

Import rules, enforced by `apps/web/eslint.config.js`:

- A file under `src/features/<a>/` imports nothing from `src/features/<b>/` (4.3) and nothing from `src/app/`.
- `src/shared/` imports nothing from `src/app/` or `src/features/`.
- Only `src/app/features/registry.ts` imports feature entry modules, and only through `import()`. The Realtime_Host in `src/shared/realtime-host/` gets the `realtime` loader from the registry by injection (WS-16), so the `src/shared/` rule holds.

### Start-up sequence

```mermaid
sequenceDiagram
  participant B as Browser
  participant S as bootstrap.ts
  participant C as /config.json
  participant I as I18n_Module
  participant A as Auth_Module
  participant R as Router
  B->>S: load index.html + entry chunk
  S->>I: selectInitialLocale(localStorage, navigator.languages)
  S->>C: fetch('/config.json', { cache: 'no-store' })
  alt missing, unreachable or invalid
    S->>R: render ConfigErrorPage only (CONFIG_INVALID)
  else valid
    S->>A: init(config) with empty Token_Store (2.4)
    alt path is /auth/callback
      A->>A: classifyCallback → exchange code → validate tokens
    end
    S->>R: render routes (Route_Guard decides per route)
  end
```

No route renders before the config is valid (13.1, 13.3). The I18n_Module starts before the config fetch, so the config error page is localized.

### Sign-in, refresh and sign-out

```mermaid
sequenceDiagram
  participant U as User
  participant W as Web_Shell
  participant SS as sessionStorage
  participant M as Managed_Login (cognitoDomain)
  participant T as /oauth2/token
  U->>W: "Sign in with email"
  W->>SS: simtj.auth.pending = { verifier, state, correlationId, returnTo }
  W->>M: /oauth2/authorize?…&code_challenge_method=S256&lang=es|en
  M-->>U: email → one-time code (Cognito + SES)
  M->>W: /auth/callback?code&state (or error)
  W->>SS: read and delete simtj.auth.pending (1.10)
  W->>T: grant_type=authorization_code, code_verifier
  T-->>W: id, access, refresh tokens
  W->>W: validateTokens → Token_Store (memory) → deriveCurrentRole
  W->>W: history.replaceState(returnTo) (1.11)
  Note over W,T: exp − 300 s: single-flight refresh_token grant (2.1, 2.2)
  U->>W: "Sign out"
  W->>W: clear Token_Store, bus, cache, role (2.5, 17.22)
  W->>M: POST /oauth2/revoke (3 s timeout; failure ignored, 2.6)
  W->>M: /logout?client_id&logout_uri=<origin>/signed-out
```

### Api_Client request pipeline

```mermaid
flowchart LR
  call["send(endpoint, args)"] --> role{"Current_Role null?"}
  role -- yes --> blocked["client FORBIDDEN, nothing sent (17.16)"]
  role -- no --> vreq{"request body valid? (5.8)"}
  vreq -- no --> verr["client VALIDATION_ERROR"]
  vreq -- yes --> hdr["headers: Bearer, X-Correlation-Id, Idempotency-Key on writes"]
  hdr --> tok["await getAccessToken() (waits on in-flight refresh)"]
  tok --> fetch["fetch apiBaseUrl + path"]
  fetch --> ok{"status in endpoint.success?"}
  ok -- yes --> vres{"body valid? (5.1)"}
  vres -- yes --> data["{ ok: true, status, data }"]
  vres -- no --> rerr["client VALIDATION_ERROR, no data (5.2)"]
  ok -- no --> cls["classifyErrorBody(status, body)"]
  cls --> retry{"retryable and attempts < 4?"}
  retry -- yes --> wait["sleep(fullJitter(500·2^n))"] --> tok
  retry -- no --> unauth{"UNAUTHENTICATED?"}
  unauth -- yes --> sessEnd["Auth_Module.endSession('expired') (3.5)"]
  unauth -- no --> fail["{ ok: false, error }"]
```

## Components and Interfaces

### Package layout (`apps/web`)

```text
apps/web/
├── index.html                    no inline script; Google Fonts + Material Symbols links
├── package.json                  @simtj/web: dev, build, build:test, test, test:browser, lint, typecheck
├── vite.config.ts                React plugin, define flags, dev /config.json plugin, sourcemap off
├── vitest.config.ts              jsdom suite + root vitest.setup.ts
├── vitest.browser.config.ts      Chromium suite (WS-8)
├── eslint.config.js              root config + web rules (feature boundary, i18n literals)
├── config.local.example.json     committed template; config.local.json is git-ignored
├── scripts/
│   ├── check-bundle.mjs          13.4, 16.3 on dist/ (runs after vite build)
│   └── scan-secrets.mjs          8.2 on apps/web sources (runs in build and lint)
└── src/
    ├── main.tsx                  calls bootstrap()
    ├── index.ts                  smoke-test entry (no DOM)
    ├── app/
    │   ├── bootstrap.ts
    │   ├── App.tsx, routes.tsx
    │   ├── route-permissions.ts  ROUTE_PERMISSION_TABLE, PRIMARY_TABS (17.10)
    │   ├── route-decision.ts     decideRoute, visibleTabs
    │   ├── auth/                 pkce.ts, authorize-url.ts, callback.ts, jwt.ts, validate-tokens.ts,
    │   │                         current-role.ts, token-store.ts, refresh.ts, auth-module.ts,
    │   │                         session-hook.ts (test build only), SignInPage.tsx,
    │   │                         CallbackPage.tsx, SignedOutPage.tsx
    │   ├── guard/                RouteGuard.tsx, return-target.ts
    │   ├── layout/               LayoutShell.tsx, Header.tsx, AccountMenu.tsx, PrimaryNav.tsx,
    │   │                         LanguageSwitcher.tsx, NarrowNotice.tsx, SkipLink.tsx, RouteFocus.tsx
    │   ├── features/             registry.ts, FeatureBoundary.tsx, retryable-lazy.ts
    │   ├── projects/             ProjectPicker.tsx, CreateProjectForm.tsx, ProjectOverview.tsx,
    │   │                         project-context.tsx, DeleteProjectDialog.tsx, delete-project.ts
    │   ├── members/              MembersPage.tsx, eligible-members.ts
    │   ├── admin/                UsersPage.tsx, users-reducer.ts
    │   └── pages/                NotFoundPage.tsx, NoRolePage.tsx, ConfigErrorPage.tsx
    └── shared/
        ├── index.ts              the only import surface for Feature_Modules
        ├── ids.ts                newCorrelationId, newIdempotencyKey (crypto.randomUUID)
        ├── config/               runtime-config.ts (schema, loadRuntimeConfig, useRuntimeConfig)
        ├── api/                  api-client.ts, define-endpoint.ts, shell-endpoints.ts,
        │                         classify-error.ts, retry.ts, response-cache.ts
        ├── errors/               error-messages.ts, present-error.ts, ErrorMessage.tsx
        ├── events/               event-map.ts, event-bus.ts, use-bus.ts
        ├── session/              session-store.ts, permission-check.ts, access-token.ts
        ├── labels/               label-state.ts, LabelBar.tsx, label-ids.ts
        ├── a11y/                 LiveRegion.tsx, announce.ts, ConfirmDialog.tsx, contrast.ts
        ├── i18n/                 en-US.json, es-MX.json, i18n.tsx, locale.ts, format.ts,
        │                         catalog-check.ts, longest-catalog.ts, banned-wording.ts
        ├── map/                  maplibre.ts, MapProvider.tsx, tile-url.ts, attribution.ts,
        │                         MapAttribution.tsx, terrain.ts
        ├── layout-check/         find-layout-defects.ts (used by the browser layout test)
        ├── realtime-host/        realtime-host.ts (createRealtimeHost, decideRealtimeTarget),
        │                         RealtimeHostMount.tsx, active-run-id.ts
        └── logging/              client-logger.ts, sanitize.ts
```

### Runtime configuration (`shared/config/runtime-config.ts`, Requirement 13)

```ts
export const RuntimeConfigSchema: z.ZodObject;     // .strict(), fields in Data Models
export type RuntimeConfig = z.infer<typeof RuntimeConfigSchema>;
export type ConfigLoadResult = { ok: true; config: RuntimeConfig } | { ok: false; category: 'CONFIG_INVALID' };
export function parseRuntimeConfig(input: unknown): ConfigLoadResult;           // pure
export async function loadRuntimeConfig(fetchFn: typeof fetch): Promise<ConfigLoadResult>;
export function useRuntimeConfig(): RuntimeConfig;                              // throws outside the provider
```

- `loadRuntimeConfig` fetches `new URL('/config.json', location.origin)` with `cache: 'no-store'` and `credentials: 'same-origin'`. Any non-200 status, a network error, a body larger than 16 KiB, invalid JSON or a schema failure returns `CONFIG_INVALID`. The Client_Logger records only the category and the HTTP status. It never records the body, because the body holds `tileApiKey`.
- On failure, `bootstrap` renders `ConfigErrorPage` ("SimTJ City is not configured for this environment.") and no router (13.3).
- The AWS region is read only from `cognitoRegion` (13.6). The issuer is built at runtime as `` `https://cognito-idp.${cognitoRegion}.amazonaws.com/${cognitoUserPoolId}` ``.
- Local development: a Vite dev-server plugin in `vite.config.ts` serves `/config.json` from `apps/web/config.local.json` (git-ignored). Nothing is placed in `public/`, so no config ever reaches `dist/`. `check-bundle.mjs` fails if `dist/config.json` exists.

### Auth_Module (`app/auth/`, Requirements 1, 2, 16, 17.1 to 17.3)

```ts
// pkce.ts
export interface PkcePair { verifier: string; challenge: string }               // verifier 64 chars base64url
export async function createPkcePair(random: (n: number) => Uint8Array): Promise<PkcePair>;
export function createState(random: (n: number) => Uint8Array): string;          // 32 bytes → 43 chars

// authorize-url.ts
export const MANAGED_LOGIN_LANG: Readonly<Record<Locale, 'es' | 'en'>> = { 'es-MX': 'es', 'en-US': 'en' };
export function buildAuthorizeUrl(i: { cognitoDomain: string; clientId: string; redirectUri: string;
  challenge: string; state: string; locale: Locale }): string;
export function buildLogoutUrl(i: { cognitoDomain: string; clientId: string; logoutUri: string }): string;

// callback.ts
export interface PendingSignIn { verifier: string; state: string; correlationId: string; returnTo: string }
export type CallbackDecision =
  | { kind: 'exchange'; code: string; pending: PendingSignIn }
  | { kind: 'failed'; reason: 'CANCELLED_OR_FAILED' | 'STATE_MISMATCH' | 'NO_PENDING'; correlationId: string }
  | { kind: 'accessDenied'; correlationId: string };
export function classifyCallback(search: URLSearchParams, pending: PendingSignIn | null,
  newCorrelationId: () => string): CallbackDecision;                             // pure

// jwt.ts, validate-tokens.ts
export function decodeJwtPayload(token: string): Record<string, unknown> | null; // no signature check
export interface TokenSet { idToken: string; accessToken: string; refreshToken: string }
export interface TokenExpectations { issuer: string; clientId: string; nowSeconds: number }
export type TokenCheck = { ok: true; claims: SessionClaims } | { ok: false; reason: TokenRejectReason };
export type TokenRejectReason = 'MALFORMED' | 'ISSUER' | 'AUDIENCE' | 'TOKEN_USE' | 'EXPIRED' | 'SUB_MISMATCH';
export function validateTokens(t: TokenSet, e: TokenExpectations): TokenCheck;  // pure

// current-role.ts
export function deriveCurrentRole(groupsClaim: unknown): Role | null;           // pure, uses ROLES

// token-store.ts
export interface TokenStore { get(): Readonly<TokenSet> | null; set(t: TokenSet): void; clear(): void }
export function createTokenStore(): TokenStore;                                   // closure, memory only

// refresh.ts
export const REFRESH_LEAD_SECONDS = 300;
export function refreshDueAtSeconds(accessExp: number): number;                   // accessExp − 300
export function createSingleFlight<T>(task: () => Promise<T>): () => Promise<T>;

// auth-module.ts
export interface AuthModule {
  signIn(returnTo: string): Promise<void>;                     // stores pending, redirects
  completeCallback(search: URLSearchParams): Promise<CallbackOutcome>;
  getAccessToken(): Promise<string>;                           // waits for an in-flight refresh
  endSession(reason: 'expired' | 'refreshFailed'): void;       // 2.3, 3.5
  signOut(): Promise<void>;                                    // 2.5, 2.6
}
export function createAuthModule(deps: AuthDeps): AuthModule;
export interface AuthDeps { config: RuntimeConfig; store: TokenStore; session: SessionWriter;
  fetchFn: typeof fetch; clock: Clock; random: (n: number) => Uint8Array;
  sessionStorage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
  navigate: (url: string) => void; replaceUrl: (path: string) => void;
  onSessionCleared: () => void }                               // clears bus, cache, visible projects
```

Behavior:

- **Sign-in (1.2, 1.10, 3.2).** `signIn` writes one `sessionStorage` item, `simtj.auth.pending`, holding `{ verifier, state, correlationId, returnTo }`, where `returnTo` has already passed `sanitizeReturnTarget`. Then it calls `navigate(buildAuthorizeUrl(…))`. The authorize URL has exactly `response_type=code`, `client_id` (the Public_Client ID from Runtime_Config, 1.12), `redirect_uri=<origin>/auth/callback`, `scope=openid email profile`, `state`, `code_challenge`, `code_challenge_method=S256` and `lang`. No client secret exists anywhere (1.12, 13.5).
- **Callback (1.5 to 1.8, 1.10, 1.11).** `completeCallback` reads `simtj.auth.pending` and **removes it before doing anything else**, so it is deleted after both success and failure. `classifyCallback` decides:
  - `error=access_denied` → `accessDenied` (1.7);
  - any other `error`, a missing `code` or no pending item → `failed` (1.6);
  - `state` ≠ `pending.state` → `failed` with `STATE_MISMATCH` (1.8);
  - otherwise → `exchange`.

  The exchange is `POST {cognitoDomain}/oauth2/token` (`application/x-www-form-urlencoded`: `grant_type=authorization_code`, `client_id`, `code`, `redirect_uri`, `code_verifier`). Tokens pass `validateTokens` before `store.set`. Every outcome ends with `replaceUrl(...)`, which removes `code` and `state` from the address bar: the return target after success, `/sign-in` after failure (1.11). A failure shows the 1.6 or 1.7 message with the attempt's `correlationId` on the Sign_In_Page.
- **Token checks (1.5, 16.4).** `validateTokens` decodes both JWTs. It requires `iss` = issuer on both, ID token `aud` = client ID and `token_use = 'id'`, access token `client_id` = client ID and `token_use = 'access'`, `exp > now` on both, and the same UUID `sub` on both. The signature is not verified in the browser: the CSP does not allow the JWKS host, the tokens arrive over TLS straight from the token endpoint, and every API call is verified by the server. The client ID is the Public_Client ID for the callback and the E2E_Client ID for the Session_Hook.
- **Memory only (1.9, 16.6).** The `TokenStore` is a closure variable. Its contents are never placed in React state, the App_Event_Bus, a URL or any storage API. React components get only `SessionClaims` (`userSub`, `name?`, `email?`, `role`, `origin: 'managedLogin' | 'sessionHook'`).
- **Current_Role (17.1 to 17.3).** `deriveCurrentRole(idClaims['cognito:groups'])` returns the single value when the claim is an array of exactly one string in `ROLES`, and `null` otherwise. It reads nothing else.
- **Refresh (2.1 to 2.3, 17.17 to 17.21).** After each `store.set`, a timer is set for `refreshDueAtSeconds(accessExp)`. A `visibilitychange` to visible also checks whether the due time has passed (timers stall in background tabs). The refresh is wrapped in `createSingleFlight`, so concurrent callers share one `POST /oauth2/token` with `grant_type=refresh_token`. `getAccessToken()` returns the in-flight promise when a refresh is running, or when the token is already past its due time. A failed refresh calls `endSession('refreshFailed')`. A successful refresh re-derives the Current_Role. When the role changed, the session writer publishes it, `onRoleChanged` runs (see "Role-aware shell") and the refresh token is kept if the response has none.
- **endSession (2.3, 3.5).** Clears the Token_Store and calls `onSessionCleared`. Announces "Your session ended. Sign in again." Navigates to `/sign-in` and stores the sanitized current path as the return target in `simtj.auth.returnTo` (sessionStorage). `signIn` copies it into the pending item.
- **Sign-out (2.5, 2.6, 17.22).** Takes a copy of the refresh token, then clears the Token_Store, the Current_Role (set to `null`), the App_Event_Bus state, the Api_Client cache and the Visible_Project set. Then it sends `POST {cognitoDomain}/oauth2/revoke` (`token`, `client_id`) with a 3 s `AbortSignal.timeout`, ignores any failure, and calls `navigate(buildLogoutUrl(…))` with `logout_uri=<origin>/signed-out`.
- **Reload (2.4).** The module starts with an empty store. There is no silent restore.
- **Managed_Login owns code entry (1.4, 1.19).** The shell has no email, code or password input, and no sign-up or reset flow. An expired or wrong code never returns to the shell.
- **Session_Hook (16).** `session-hook.ts` is imported only inside `if (__SIMTJ_TEST_BUILD__) { void import('./session-hook') }`. Vite `define` sets `__SIMTJ_TEST_BUILD__` to `false` in production builds, so Rollup drops the branch and the chunk (16.2). The hook installs `window.__simtjSessionHook = { establish(tokens) }`. `establish` runs `validateTokens` with the E2E_Client ID from `__SIMTJ_E2E_CLIENT_ID__` (a build-time define, never Runtime_Config, A-01). On success it calls `store.set` with `origin: 'sessionHook'`. On any failure it leaves the store empty and returns `{ ok: false, reason }` (16.4, 16.5). Nothing at runtime can enable it (16.7).

### Route_Guard and routes (`app/guard/`, `app/routes.tsx`, Requirements 3, 4.2, 17.10 to 17.16, 18.1, 18.2, 19.1, 19.2)

```ts
// return-target.ts
export const DEFAULT_RETURN_TARGET = '/projects';
export function sanitizeReturnTarget(raw: string | null, origin: string): string;   // pure

// route-permissions.ts
export type ShellRouteId = 'overview' | 'editor' | 'playback' | 'live' | 'comparison' | 'members';
export const ROUTE_PERMISSION_TABLE: Readonly<Record<ShellRouteId, { path: string; permission: Permission; tab?: TabId }>>;
export const PRIMARY_TABS: readonly TabId[];   // overview, plan, simulate, compare, members (A-23)
export const ADMIN_ROUTE = { path: '/admin/users', permission: 'admin.users.manage' } as const;

// route-decision.ts
export type RouteDecision = 'render' | 'notFound' | 'noRole';
export function decideRoute(role: Role | null, permission: Permission): RouteDecision;  // pure
export function visibleTabs(role: Role | null): TabId[];                                // pure
```

| Route | Permission (17.10) | Tab | Content |
|---|---|---|---|
| `/projects/:projectId` | `project.view` | Overview | `ProjectOverview` (shell, WS-7); "Delete project" only with `project.delete` (21.1) |
| `/projects/:projectId/editor` | `project.view` | Plan (2D) | `editor` Feature_Module (owns "Create scenario", G2) |
| `/projects/:projectId/playback` | `run.replay` | Simulate (3D) | `playback` Feature_Module; `?runId` is an Active_Run_Id (20.2) |
| `/projects/:projectId/runs/:runId/live` | `run.replay` (A-24) | none | `realtime` Feature_Module run status view (20.10); `:runId` is an Active_Run_Id |
| `/projects/:projectId/comparison` | `comparison.view` | Compare | `comparison` Feature_Module |
| `/projects/:projectId/members` | `project.members.manage` | Members | `MembersPage` (shell) |
| `/admin/users` | `admin.users.manage` | Account_Menu "Users" link | `UsersPage` (shell) |
| `/projects` | (authenticated, role ≠ null) | none | `ProjectPicker` |
| `/sign-in`, `/auth/callback`, `/signed-out` | public (3.1) | none | auth pages |
| anything else | none | none | `NotFoundPage` |

- `sanitizeReturnTarget` accepts only a string that starts with exactly one `/`, contains no `\`, no ASCII control character and no `://` before the first `?`, and that resolves with `new URL(raw, origin)` to the same origin. The result is `pathname + search + hash`. A public route (`/sign-in`, `/auth/callback`, `/signed-out`) and anything else fall back to `/projects` (3.2, 3.3).
- `RouteGuard` renders a loading state, with no protected content, while the Auth_Module is resolving the callback or a refresh (3.4). With no session it stores the sanitized return target in `simtj.auth.returnTo` and redirects to `/sign-in` (3.2).
- With a session, `decideRoute(role, permission)` runs **before** any child mounts. It returns `noRole` when the role is `null` (17.15). It returns `notFound` when `authorize({ role, permission, isProjectMember: true, isRunCreator: false }).allowed` is false. Membership is presumed here (WS-3). It returns `render` otherwise. `notFound` renders the Not_Found_Page, mounts no Feature_Module and sends no request (17.13, 18.2, 19.2). Because the decision reads the role reactively, a role change at refresh replaces the content with the Not_Found_Page or No_Role_Page with no extra code (17.19, 17.21).
- After `render`, `ProjectContext` loads `GET /projects/{projectId}`. A `NOT_FOUND` or `FORBIDDEN` reply shows "Project not found or not available to you." and renders no child (7.4). A 200 adds the ID to the Visible_Project set (17.5, WS-3). A project whose deletion is in progress returns 404 from the server (geo 29.10), so it gets the same text.
- The live route renders for every Role that holds `run.replay`, including `simtj-player`. Which view the `realtime` module shows there (live or stored) is its own decision under `realtime-mqtt` Requirement 13; the shell only decides whether the Realtime_Controller runs (20.10).
- `visibleTabs(role)` returns the tabs whose permission `authorize({ role, permission, isProjectMember: true, isRunCreator: false })` allows, in `PRIMARY_TABS` order (17.11, 17.12).

### Layout_Shell (`app/layout/`, Requirements 9 to 11, 15.8, 17.9, 17.15)

Structure, in DOM and focus order:

1. `SkipLink` "Skip to main content" → `#main` (10.2), the first focusable element.
2. `<header>`: product name, Primary_Navigation (`<nav aria-label>` with links; `aria-current="page"` on the active tab), `LanguageSwitcher`, `AccountMenu`.
3. `NarrowNotice`, shown while `matchMedia('(min-width: 1280px)')` does not match (11.1, 11.3). The header stays in the layout and scrolls horizontally, so "Sign out" stays reachable (11.2). The number comes from `formatNumber(locale, 1280)` (11.4).
4. `LabelBar` (`role="region"`, `aria-label`).
5. `<main id="main" tabIndex={-1}>` route outlet.
6. `LiveRegion`: exactly one `<div role="status" aria-live="polite" aria-atomic="true">` (10.4).

- `RouteFocus` runs on every location change. It sets `document.title` to `t('titles.<routeId>')` and moves focus to the view's `<h1 tabIndex={-1}>`, falling back to `#main` (10.3).
- `AccountMenu` is a disclosure button with a menu holding: name and email from the ID token, the only place they appear (1.14); the role name from `roles.<role>` (17.9); "Signed in with email code" only when `origin === 'managedLogin'` (1.17, 1.18); the "Users" link only when `decideRoute(role, 'admin.users.manage') === 'render'` (19.1, 19.2); and "Sign out".
- `LanguageSwitcher` is a labeled native `<select>` with the options "Español" and "English", whose `value` is the active Locale. A native select exposes the active option to assistive technology and works with the keyboard (15.8).
- `NoRolePage` renders inside the Layout_Shell header (sign-out and language switcher only, no Primary_Navigation) with "Your account has no SimTJ City role. Ask your administrator." (17.15).
- Focus styling: a 2 px outline with `outline-offset: 2px` in the token `--focus-ring`. Its contrast against `--surface` and `--surface-raised` is checked by `contrastRatio` (10.5).

```ts
// shared/a11y/contrast.ts — WCAG 2.2 relative-luminance contrast
export function contrastRatio(fgHex: string, bgHex: string): number;   // 1..21
// shared/layout-check/find-layout-defects.ts — used by the browser layout test (15.19)
export interface MeasuredBox { id: string; rect: { x: number; y: number; width: number; height: number };
  scrollWidth: number; clientWidth: number; scrollHeight: number; clientHeight: number; clipped: boolean }
export type LayoutDefect = { kind: 'TRUNCATED' | 'CLIPPED'; id: string } | { kind: 'OVERLAP'; a: string; b: string };
export function findLayoutDefects(boxes: readonly MeasuredBox[]): LayoutDefect[];   // pure
```

### Feature hosting (`app/features/`, Requirements 4, 12)

```ts
export type FeatureName = 'editor' | 'playback' | 'realtime' | 'comparison';
export interface FeatureEntryProps { projectId: string; runId?: string }
export function retryableLazy(loader: () => Promise<{ default: ComponentType<FeatureEntryProps> }>):
  { Component: LazyExoticComponent<ComponentType<FeatureEntryProps>>; reset(): void };
export const FEATURES: Readonly<Record<FeatureName, ReturnType<typeof retryableLazy>>>;
// registry.ts: editor: retryableLazy(() => import('../../features/editor')), … (4.1)
```

- Each Feature_Module is reached through `React.lazy` + `import()`, so Rollup emits one chunk per module (4.1). A build test reads Vite's `manifest.json` and checks that each `src/features/<name>/index.tsx` is a separate dynamic entry.
- `FeatureBoundary` is a class error boundary keyed by feature name. It wraps `<Suspense>` and the lazy component (12.1). When it catches an error, it makes a Correlation_Id and sets `failureCategory`:
  - `CHUNK_LOAD_FAILED` when the error came from the dynamic import (a `TypeError` from `import()` or a Vite `vite:preloadError`). It shows "This view failed to load." with "Retry" (4.6). Retry calls `reset()`, which drops React's cached rejected promise, and remounts.
  - `RENDER_ERROR` otherwise. It shows "This view failed." with "Reload view" (12.2), which remounts the module.

  Only the boundary's subtree is replaced. The Layout_Shell, Label_Bar and navigation stay mounted (4.6). The fallback renders only the message, the reference and the action: no success indicator, no cached result, no placeholder metric (12.3).
- The boundary logs `buildFeatureErrorLog(feature, error, correlationId)` = `{ event: 'feature.error', feature, correlationId, failureCategory, errorName }`. It logs no message, no stack and no component stack, so no local file path and no token can reach the log (12.4).

### Realtime_Host (`shared/realtime-host/`, Requirement 20, G3)

```ts
// shared/realtime-host/active-run-id.ts
export type ActiveRun = { projectId: ProjectId; runId: RunId } | null;
export function activeRunFromLocation(pathname: string, search: string): ActiveRun;   // pure (glossary Active_Run_Id)
// shared/realtime-host/realtime-host.ts — the host-facing controller interface realtime-mqtt implements
export interface RealtimeControllerDeps { projectId: ProjectId; runId: RunId; bus: AppEventBus; api: ApiClient;
  getAccessToken: () => Promise<string>; logger: ClientLogger; config: RuntimeConfig }   // 20.8, nothing else
export interface RealtimeControllerHandle { start(target?: { projectId: string; runId: string }): void; stop(): void }   // X-12
export type RealtimeControllerFactory = (deps: RealtimeControllerDeps) => RealtimeControllerHandle;
export type RealtimeTarget = { projectId: ProjectId; runId: RunId } | null;
export function decideRealtimeTarget(i: { activeRun: ActiveRun; liveAllowed: boolean;
  sessionActive: boolean }): RealtimeTarget;                                        // pure
export interface RealtimeHost { sync(target: RealtimeTarget): Promise<void>; dispose(): void;
  current(): RealtimeTarget }                                                        // for tests
export function createRealtimeHost(d: { load: () => Promise<RealtimeControllerFactory>;
  services: Omit<RealtimeControllerDeps, 'projectId' | 'runId'>; logger: ClientLogger;
  newCorrelationId: () => string }): RealtimeHost;
```

- **Mount (20.1).** `RealtimeHostMount` renders nothing and sits once inside the Layout_Shell, so it lives for the whole authenticated session and survives route changes. On every location, session or role change it calls `host.sync(decideRealtimeTarget({ activeRun, liveAllowed: can('run.viewLive'), sessionActive }))`. `can` uses the active project's membership (17.5).
- **Decision (20.2, 20.3, 20.7).** `decideRealtimeTarget` returns the active run when the session is active, an Active_Run_Id exists and `run.viewLive` is allowed, and `null` otherwise. `activeRunFromLocation` reads `:runId` of `/projects/:projectId/runs/:runId/live` and the `runId` query parameter of `/projects/:projectId/playback`. A `runId` that fails `ID_PATTERNS.runId` counts as none, so no controller starts for a malformed URL.
- **Sync (20.4 to 20.6).** `sync` is serialized: a call waits for the previous one. Same `runId` as `current()` → nothing changes, so moving between `/runs/:runId/live` and `/playback?runId=` keeps the connection (20.5). Different target → `stop()` on the old handle first, then start the new one (20.4). `null` → `stop()` and no load. At most one handle exists (20.6). `load()` is called only when a non-null target needs a new handle, so no `realtime` chunk is fetched for a route without an Active_Run_Id or for a Role without `run.viewLive` (20.3). The resolved factory is memoized after the first successful load.
- **Start target (20.12, X-12).** The host starts a new handle with `factory(deps).start({ projectId: deps.projectId, runId: deps.runId })`, so the target always equals the ids in the deps. `start` returns `void`; the host still catches a synchronous throw (20.9).
- **Sign-out and role change (20.7).** `signOut`, `endSession` and `onRoleChanged` run `host.sync(null)` before the bus reset, so the controller stops before its state is cleared. `dispose()` runs when the Layout_Shell unmounts.
- **Failures (20.9).** A rejected `load()` or a throwing `factory(...)` or `start()` logs `{ event: 'realtime.host', failureCategory: 'REALTIME_HOST_START_FAILED', runId, correlationId }`. The host keeps no handle, sets no `LIVE` claim (only the controller sets `labels.dataMode.realtime`), and leaves the route content mounted. The next target change tries again.
- **Boundaries (20.8).** The factory receives only `projectId`, `runId` and the listed shared services. The Realtime_Controller builds topics, the WSS URL and the authorizer name `simtj-<env>-authorizer` from `config.envName` and `config.iotEndpoint` itself (`realtime-mqtt` 8.5). No other Feature_Module imports `realtime`; `playback` reads `realtime.telemetrySample` and `realtime.runState` from the bus.

### App_Event_Bus (`shared/events/`, Requirement 4.4, 4.5, 9.4)

```ts
export interface BusEvents {                                  // fire-and-forget
  'realtime.telemetrySample': TelemetrySampleEvent;          // realtime-mqtt 6.6
  'realtime.replayReady': { runId: RunId; projectId: ProjectId; correlationId: Uuid };
}
export interface BusState {                                   // last value, replayed to new subscribers
  'project.active': { projectId: ProjectId } | null;          // writer: shell only
  'map.view': SharedViewState | null;                         // editor, playback
  'editor.runGate': RunGate | null;                           // editor (2d-editor R6, R16)
  'labels.dataMode': DataModeClaims;                          // playback, realtime (9.4)
  'labels.simulated': readonly string[];                      // claim owners (9.2)
  'realtime.runState': RunStateSnapshot | null;               // realtime → realtime panel, playback (G3, A-24)
}
export interface AppEventBus {
  emit<K extends keyof BusEvents>(name: K, payload: BusEvents[K]): boolean;   // false = dropped
  on<K extends keyof BusEvents>(name: K, fn: (p: BusEvents[K]) => void): () => void;
  get<K extends keyof BusState>(name: K): BusState[K];
  set<K extends Exclude<keyof BusState, 'project.active'>>(name: K, value: BusState[K]): boolean;
  subscribe<K extends keyof BusState>(name: K, fn: (v: BusState[K]) => void): () => void;
}
export interface BusAdmin extends AppEventBus {               // app/ only
  setProjectActive(v: BusState['project.active']): void;
  reset(): void;                                              // 2.5, 17.21
}
export const BUS_GUARDS: { [K in keyof BusEvents | keyof BusState]: (v: unknown) => boolean };
export function createEventBus(logger: ClientLogger): BusAdmin;
export function useBusState<K extends keyof BusState>(name: K): BusState[K];  // useSyncExternalStore
export function useBusEvent<K extends keyof BusEvents>(name: K, fn: (p: BusEvents[K]) => void): void;
// helpers built on the bus, exported from shared/index.ts
export function claimSimulatedLabel(owner: FeatureName): () => void;          // returns release
export function setDataModeLabel(source: 'playback' | 'realtime', value: DataModeValue | null): void;
```

- `emit` and `set` run `BUS_GUARDS[name](payload)` first. A failing payload is dropped and logged as `{ event: name, failureCategory: 'EVENT_PAYLOAD_INVALID' }`, with no payload content (4.5). `emit` and `set` return `false`, so a caller can test for it.
- Guards are Zod parsers built from contract schemas: `TelemetrySampleSchema` extended with `runId`, the `ID_PATTERNS` schemas and `UuidSchema`. Shell-owned shapes (`SharedViewState`, `RunGate`, `DataModeClaims`) have their schemas in `event-map.ts`.
- Payloads carry no token, presigned URL or email. The guards reject unknown keys, so a stray field fails the guard.
- `reset()` sets every state slot to its initial value and keeps subscriptions.
- New event types or slots are added in `event-map.ts` by `web-shell-agent` through a serialized PR (R-03). The `realtime.runState` slot (Run_State_Channel) is one such slot: `RunStateSnapshot = { runId, displayedState, connection }`. Its guard is `RunStateSnapshotSchema.nullable()` from `shared/events/run-state-snapshot.ts`, a file whose content `realtime-agent` supplies from the `realtime-mqtt` Data Models and `web-shell-agent` merges in that PR (X-13, 4.7). The schema is strict, so a token, URL, client ID, S3 key or email key fails it. Until the file merges, the guard is `z.null()`, and the prerequisite test `run-state-guard.prerequisite.test.ts` fails naming gap X-13. `bus.reset()` sets the slot to `null`.

### Session readers and Permission_Check (`shared/session/`, Requirement 17)

```ts
export interface SessionSnapshot { status: 'signedOut' | 'resolving' | 'authenticated';
  claims: SessionClaims | null; role: Role | null; activeProjectId: ProjectId | null;
  visibleProjectIds: ReadonlySet<ProjectId> }
export function useCurrentRole(): Role | null;                 // read-only (17.4)
export function useSessionClaims(): SessionClaims | null;
export function getAccessToken(): Promise<string>;             // realtime-mqtt reconnect (R8.1)
export interface PermissionContext { isRunCreator?: boolean }
export function checkPermission(s: Pick<SessionSnapshot, 'role' | 'activeProjectId' | 'visibleProjectIds'>,
  permission: Permission, ctx?: PermissionContext): boolean;   // pure
export function can(permission: Permission, ctx?: PermissionContext): boolean;     // current snapshot
export function useCan(permission: Permission, ctx?: PermissionContext): boolean;  // re-renders (17.17)
// app/ only:
export interface SessionWriter { setClaims(c: SessionClaims | null): void; setActiveProject(id: ProjectId | null): void;
  addVisibleProjects(ids: readonly ProjectId[]): void; clearVisibleProjects(): void }
```

`checkPermission` returns `authorize({ role, permission, isProjectMember, isRunCreator: ctx?.isRunCreator ?? false }).allowed`, where `isProjectMember = activeProjectId !== null && visibleProjectIds.has(activeProjectId)` (17.5). The Visible_Project set gains an ID from each `GET /projects` page and from each HTTP 200 of `GET /projects/{projectId}` (A-20). A `null` role always returns `false`, because `authorize` returns `ROLE_DENIED` (17.6). The Permission_Check is a UI hint. The server enforces.

**Role change (17.17 to 17.21).** `onRoleChanged(prev, next)` in `app/auth/auth-module.ts`:

1. publishes `next` through `SessionWriter.setClaims`, so every `useCan` and `useCurrentRole` caller re-renders;
2. clears the Api_Client response cache and the Visible_Project set (17.20);
3. when `next` is a role, announces "Your role changed to <role name>." (17.18) and the Project_Picker refetches the list (17.20);
4. when `next` is `null`, calls `bus.reset()`, so project data leaves the App_Event_Bus, and the guard renders the No_Role_Page (17.21).

### Api_Client (`shared/api/`, Requirements 5, 1.15, 17.16, 17.20)

```ts
export interface EndpointDef<Req, Res> {
  id: string;                                       // 'projects.list'
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  path: string;                                     // '/projects/{projectId}/members'
  params?: Readonly<Record<string, z.ZodString>>;   // ID schemas from contracts
  request?: ContractName;                           // validated before send (5.8)
  response: ContractName | null;                    // null only for 204
  success: readonly number[];                       // e.g. [201, 200]
  cache?: boolean;                                  // GET only; never for /admin or /members
  sendsTargetEmail?: true;                          // only members.add and users.add (1.15)
}
export function defineEndpoint<Req, Res>(def: EndpointDef<Req, Res>): EndpointDef<Req, Res>;
export type ApiResult<T> =
  | { ok: true; status: number; data: T; correlationId: string }
  | { ok: false; error: ClientError };
export interface ClientError { envelope: ErrorEnvelope | UnknownEnvelope; status: number | null;
  source: 'server' | 'gateway' | 'network' | 'client' }
export interface UnknownEnvelope { code: 'UNKNOWN'; correlationId: string; retryable: false }
export interface SendArgs<Req> { params?: Record<string, string>; query?: Record<string, string | number>;
  body?: Req; correlationId?: string; idempotencyKey?: string; signal?: AbortSignal }   // idempotencyKey: 21.5
export interface ApiClient { send<Req, Res>(e: EndpointDef<Req, Res>, a?: SendArgs<Req>): Promise<ApiResult<Res>>;
  clearCache(): void; invalidate(pathPrefix: string): void }
export function createApiClient(deps: { config: RuntimeConfig; auth: Pick<AuthModule, 'getAccessToken' | 'endSession'>;
  session: () => SessionSnapshot; fetchFn: typeof fetch; sleep: (ms: number) => Promise<void>;
  random: () => number; logger: ClientLogger }): ApiClient;

// pure helpers
export function buildRequestHeaders(i: { accessToken: string; correlationId: string;
  idempotencyKey: string | null; hasBody: boolean }): Record<string, string>;
export const MAX_RETRIES = 3;
export const BASE_DELAY_MS = 500;
export function retryDelayMs(retryIndex: 0 | 1 | 2, random: () => number): number;   // random() · 500 · 2^i
export function classifyErrorBody(status: number, body: unknown, requestCorrelationId: string):
  { envelope: ErrorEnvelope | UnknownEnvelope; source: 'server' | 'gateway' };
export function cacheKey(userSub: string, method: string, url: string): string;     // `${userSub}␟${method}␟${url}`
```

- **Validation (5.1, 5.2, 5.8, 5.9).** Request bodies go through `parseContract(def.request, body)` before anything is sent. A failure returns `source: 'client'` with `toErrorEnvelope(issues, correlationId)`. Path parameters go through their ID schema and `encodeURIComponent`. Success bodies go through `parseContract(def.response, json)`. A failure returns `VALIDATION_ERROR`, `retryable: false`, the request's Correlation_Id and no data. Every type is `ContractOf<…>` from `@simtj/contracts`. No shape is declared locally.
- **Headers (5.3 to 5.5).** `Authorization: Bearer <access token>`. `X-Correlation-Id` is the caller's value or a new UUID v4 (lowercase, `crypto.randomUUID()`). `Idempotency-Key` (a new UUID v4, or the caller's `idempotencyKey` when given) is sent on every `POST`, `PUT`, `PATCH` and `DELETE`. `Content-Type: application/json` is sent only when there is a body. All three custom headers are in the API's CORS `allowHeaders`. One request keeps the same Correlation_Id and Idempotency_Key across all its retries.
- **Errors and retries (5.6, 5.7, G-05).** A non-success status goes through `classifyErrorBody`:
  - a body that parses as `ErrorEnvelope` is used as is (`source: 'server'`);
  - a body shaped like an envelope whose `code` is not in the bundle's `ERROR_CODES` becomes `UnknownEnvelope` with the body's `correlationId` when that is a UUID, and the request's otherwise (6.5);
  - anything else maps by status with WS-9 (`source: 'gateway'`), using the request's Correlation_Id.

  When `retryable` is true, the client retries up to `MAX_RETRIES` times after `retryDelayMs(i, random)`, which is full jitter over 500, 1,000 and 2,000 ms. Otherwise it returns at once. A `fetch` rejection (network) or an abort through the 30 s per-attempt timeout becomes `SERVICE_UNAVAILABLE` (`source: 'network'`) and follows the same retry rule. A caller's `AbortSignal` stops retries.
- **Session interaction (2.2, 3.5, 17.16).** Each attempt awaits `auth.getAccessToken()`, so requests wait for an in-flight refresh and use the new token. A final `UNAUTHENTICATED` calls `auth.endSession('expired')` (WS-14). While the role is `null`, `send` returns a client-side `FORBIDDEN` without calling `fetch`.
- **Cache (2.5, 7.6, 17.20, 1.13).** An in-memory `Map` keyed by `cacheKey(userSub, method, url)`, for `GET` endpoints with `cache: true` only. A successful write calls `invalidate()` for its resource path prefix. `clearCache()` runs at sign-out, at role change and at `endSession`. The key holds no email, name or username, because no shell endpoint puts one in a URL. `/admin/**` and `/members` endpoints are never cached (18.15, 19.22).
- **Identity (1.13, 1.15, 7.2).** The client sends only the access token as identity. The only email-bearing bodies are `members.add` and `users.add`, both marked `sendsTargetEmail`.

Shell endpoints (`shell-endpoints.ts`). Contract names follow `data-contracts` and the `geospatial-persistence` X-03 requests (gap G-1):

| id | Route | request | response | success | cache |
|---|---|---|---|---|---|
| `projects.list` | `GET /projects?limit&cursor` | – | `ProjectPage` | 200 | yes |
| `projects.get` | `GET /projects/{projectId}` | – | `Project` | 200 | yes |
| `projects.create` | `POST /projects` | `CreateProjectRequest` | `Project` | 201 | – |
| `projects.delete` | `DELETE /projects/{projectId}` | – | `ProjectDeletionRecord` | 202, 200 | – |
| `projects.deletion` | `GET /projects/{projectId}/deletion` | – | `ProjectDeletionRecord` | 200 | no |
| `members.list` | `GET /projects/{projectId}/members?limit&cursor` | – | `ProjectMemberListResponse` | 200 | no |
| `members.add` | `POST /projects/{projectId}/members` | `CreateMembershipRequest` (`{ email }` variant) | `ProjectMembership` | 201, 200 | – |
| `members.remove` | `DELETE /projects/{projectId}/members/{userSub}` | – | `null` | 204 | – |
| `users.list` | `GET /admin/users?limit&cursor` | – | `AllowlistUserPage` | 200 | no |
| `users.add` | `POST /admin/users` | `CreateAllowlistUserRequest` | `AllowlistUser` | 201, 200 | – |
| `users.changeRole` | `PUT /admin/users/{userSub}/role` | `ChangeRoleRequest` | `AllowlistUser` | 200 | – |
| `users.disable` | `POST /admin/users/{userSub}/disable` | – | `AllowlistUser` | 200 | – |
| `users.enable` | `POST /admin/users/{userSub}/enable` | – | `AllowlistUser` | 200 | – |

Feature_Modules declare their own endpoints with `defineEndpoint` inside their feature directory, so a new feature route needs no shared-file PR.

### Error_Presenter (`shared/errors/`, Requirement 6, 15.14, 17.23)

```ts
export const ERROR_MESSAGE_KEYS: { readonly [C in ErrorCode]: MessageKey };   // exhaustive by type
export interface PresentedError {
  messageKey: MessageKey;                       // 'errors.<CODE>' or 'errors.unknown'
  correlationId: string;                        // rendered as "Reference: <id>"
  retry: boolean;                               // === envelope.retryable
  placedFieldErrors: ReadonlyArray<{ path: string; messageKey: MessageKey }>;
  unplacedFieldErrors: ReadonlyArray<{ path: string; messageKey: MessageKey }>;
}
export function presentError(e: ErrorEnvelope | UnknownEnvelope, knownFieldPaths: ReadonlySet<string>): PresentedError;
export function ErrorMessage(props: { error: ClientError; knownFieldPaths?: ReadonlySet<string>;
  onRetry?: () => void }): JSX.Element;
```

- One table maps every `ErrorCode` to a catalog key in both locales. The `{ [C in ErrorCode]: … }` type makes a missing code a compile error (6.1, 15.14). A code outside the bundle's enum maps to `errors.unknown`, "Something went wrong." (6.5).
- The server `message` is never rendered (15.14). Field errors map `fieldErrors[].code` to `fieldErrors.<CODE>`, falling back to `fieldErrors.generic`. An error goes next to the input whose `path` matches, or into a list when no input matches (6.4).
- `ErrorMessage` renders the message, `t('errors.reference', { correlationId })` → "Reference: <correlationId>" (6.2), and a "Try again" button only when `retry` is true (6.6). The container has `role="alert"`.
- Error messages are copy, so the catalog check enforces "road segment" and "intersection" and forbids `edge` and `junction` (6.3).
- When an action the Permission_Check allowed returns `FORBIDDEN`, the caller shows `ErrorMessage` and renders no success state (17.23). The hook `useAction` makes this structural: success UI renders only from `result.ok === true`.

### Project_Picker (`app/projects/`, Requirement 7)

- On `/projects` it calls `projects.list` and shows the items in server order, with "Load more" while `nextCursor` is non-null (7.1, 7.7). It sends only the access token (7.2). Each loaded page adds its IDs to the Visible_Project set.
- Selecting a project calls `bus.setProjectActive({ projectId })` and `SessionWriter.setActiveProject`, then navigates to `/projects/:projectId` (7.3).
- Empty states: Admin gets "No projects yet. Create the first one." (7.5). Other roles get "You aren't a member of any project yet. Ask your administrator to add you." (7.9).
- "Create project" renders only when `useCan('project.create')` is true. That is Admin only, and `authorize` skips membership for Admin (7.7, 7.8). The form validates `name` with `CreateProjectRequest` before sending (5.8). On 201 it navigates to the new project (7.10). On error it shows `ErrorMessage`, keeps `name` and adds nothing to the list (7.11).
- The list lives in component state built from `ApiResult` data. A new user's session starts from an empty cache and an empty bus, and cache keys are scoped by `userSub`, so no project from the previous user can appear (7.6).

### Project Overview and Delete_Project_Dialog (`app/projects/`, Requirement 21, G6)

```ts
// projects/delete-project.ts — pure
export const DELETION_POLL_MS = 5000;                                   // A-26 starting value
export const RECOVERY_WINDOW_DAYS: Readonly<Record<EnvName, number>> = { dev: 30, demo: 90 };   // WS-18
export function confirmEnabled(typed: string, projectName: string): boolean;   // typed === projectName
export type DeletionPhase =
  | { kind: 'confirming' }
  | { kind: 'deleting'; idempotencyKey: string; nextPollInMs: number }
  | { kind: 'deleted' }
  | { kind: 'failed'; idempotencyKey: string; error: ClientError };
export type DeletionInput =
  | { kind: 'confirm'; idempotencyKey: string }
  | { kind: 'deleteResult'; result: ApiResult<ProjectDeletionRecord> }
  | { kind: 'pollResult'; result: ApiResult<ProjectDeletionRecord> }
  | { kind: 'retry' };
export type DeletionEffect = { kind: 'sendDelete'; idempotencyKey: string } | { kind: 'schedulePoll'; ms: number }
  | { kind: 'finish' } | { kind: 'none' };
export function stepDeletion(p: DeletionPhase, i: DeletionInput): { phase: DeletionPhase; effect: DeletionEffect };
export function failureAsClientError(r: ProjectDeletionRecord, correlationId: string): ClientError;
```

- **Action (21.1, 21.2).** `ProjectOverview` renders "Delete project" only while `useCan('project.delete')` is true (Admin only under D-06). Otherwise no button exists, and `projects.delete` is never called.
- **Dialog (21.3, 21.10).** `DeleteProjectDialog` reuses `ConfirmDialog` (`<dialog>` + `showModal()`, `role="alertdialog"`, `aria-labelledby`, `aria-describedby`). The body is `projects.deleteBody` with `{name}`, then `projects.deleteRecoveryNote` with `{days}` from `RECOVERY_WINDOW_DAYS[config.envName]` (WS-18). It has a text input labelled `projects.deleteConfirmLabel`, and the actions "Delete project" and "Cancel". Initial focus goes to the input.
- **Typed name (21.4, 21.11).** "Delete project" is `disabled` while `confirmEnabled(typed, project.name)` is false: exact, case-sensitive, with no trimming or Unicode normalization. The typed text exists only in the dialog's `useState` and is cleared on close. It is never put in the bus, a cache key, storage or a log entry.
- **Flow (21.5 to 21.8, WS-17).** `confirm` creates one Idempotency_Key per dialog opening with `newIdempotencyKey()`. `stepDeletion` drives the effects:
  - `confirm` → `deleting`, `sendDelete` with that key through `projects.delete` (`SendArgs.idempotencyKey`).
  - `deleteResult` or `pollResult` with `ok` and record `status` `DELETING` → `schedulePoll(5000)`, then `projects.deletion`.
  - `ok` with `DELETED` → `deleted`, `finish`.
  - `ok` with `FAILED` → `failed` with `failureAsClientError(record)` (the `failure.code` and `retryable`, and the record `correlationId`).
  - `ok: false` → `failed` with the error.
  - `retry` from `failed` → `deleting`, `sendDelete` with the **same** key.

  While `deleting`, the dialog shows "Deleting project…", disables both actions and ignores Escape. In `failed`, it shows `ErrorMessage` with the Correlation_Id plus the dialog's own "Try again" (21.8, WS-19), and "Cancel" is enabled again. No announcement is made outside `deleted`.
- **Finish (21.7).** `finish` runs `bus.setProjectActive(null)`, `SessionWriter.setActiveProject(null)`, removes the ID from the Visible_Project set, calls `api.invalidate('/projects')` (which also drops `/projects/{projectId}` entries), navigates to `/projects` and announces "Project deleted.". The Project_Picker refetches. The server already leaves the project out of `GET /projects` while `deleting` is `true` (geo 29.10).
- **Cancel (21.9).** "Cancel" or Escape in `confirming` closes the dialog, sends nothing and returns focus to the "Delete project" button.
- **Unmount.** Leaving the page clears the poll timer. The deletion continues on the server, and the project is already absent from the app.

Delete_Project_Dialog copy (21.3, 21.13, WS-18, WS-19), keys in the `projects` and `errors` namespaces:

| Key | `en-US` | `es-MX` |
|---|---|---|
| `projects.deleteAction` | Delete project | Eliminar proyecto |
| `projects.deleteBody` | Delete {name}? This deletes all of its study areas, scenarios, scenario versions, runs and results. It can't be undone. | ¿Eliminar {name}? Se eliminarán todas sus áreas de estudio, escenarios, versiones de escenario, ejecuciones y resultados. No se puede deshacer. |
| `projects.deleteRecoveryNote` | The project disappears from the app at once. Its stored files stay recoverable by an operator for {days} days. | El proyecto desaparece de la aplicación de inmediato. Un operador puede recuperar sus archivos guardados durante {days} días. |
| `projects.deleteConfirmLabel` | Type the project name to confirm | Escribe el nombre del proyecto para confirmar |
| `common.cancel` | Cancel | Cancelar |
| `projects.deleting` | Deleting project… | Eliminando proyecto… |
| `projects.deleted` | Project deleted. | Proyecto eliminado. |
| `errors.PROJECT_HAS_ACTIVE_RUNS` | This project has simulations that are still running. Wait for them to finish or cancel them, then try again. | Este proyecto tiene simulaciones en curso. Espera a que terminen o cancélalas y vuelve a intentarlo. |
| `errors.PROJECT_DELETION_FAILED` | The project could not be fully deleted. Try again. | No se pudo eliminar el proyecto por completo. Vuelve a intentarlo. |

The `es-MX` texts are drafts for review, like every catalog value. The `en-US` values of 21.3, 21.6, 21.7 and 21.9 are the requirement literals.

### Members_Page (`app/members/`, Requirement 18)

- The route is guarded by `project.members.manage`, so non-Admins get the Not_Found_Page and no `/members` request (18.1, 18.2).
- List: `members.list` with "Load more" on `nextCursor` (18.3, 18.6). Each row shows the `displayName`, `email` and `role` fields of `ProjectMemberView`, the role as `roles.<role>` (17.9). A `null` `displayName` or `email` shows `userSub` in its place, and a `null` `role` shows "Role not available" (18.4, 18.5). `addedAt` is formatted with `formatDateTime` (18.3). An empty first page shows "This project has no members yet." (18.7).
- "Add member" (18.8): a picker of `eligibleMembers(allowlistUsers, memberSubs)`, which keeps enabled users whose `userSub` is not a member, ordered by email. The page loads every page of `users.list` and `members.list` when the form opens, capped at 20 pages each, a hypothesis to measure. It also has an "Email" input. Submitting with a picked user or a typed email validates `{ email }` with `CreateMembershipRequest` and shows field errors next to the input without sending (18.9, 18.10).
- Outcomes:
  - 201 → clear the input, reload the list, announce "Member added." (18.11);
  - 200 → "This person is already a member." with the list unchanged (18.12);
  - `USER_NOT_ALLOWLISTED` or `NOT_FOUND` → "This email is not on the allowlist. Add the person on the Users page first." with a link to `/admin/users` (18.13, WS-13);
  - `VALIDATION_ERROR` with a field code `AMBIGUOUS_EMAIL` → "More than one user has this email. Contact support." next to the input (18.14);
  - any other error → `ErrorMessage`, list unchanged, no announcement (18.21).
- The email exists only in the form component's state and in the request body (18.15).
- "Remove" (18.16 to 18.20): each row's button has the accessible name `t('members.removeNamed', { name })`. It opens `ConfirmDialog` with "Remove <name> from this project? They will lose access to it.", "Remove" and "Cancel". Nothing is sent before confirmation. On 204 the row is removed and "Member removed." is announced. Cancel or Escape closes the dialog and returns focus to the opening button.

Pure helpers shared by the Members_Page and the Users_Page:

```ts
// members/eligible-members.ts
export function eligibleMembers(users: readonly AllowlistUser[], memberSubs: ReadonlySet<string>): AllowlistUser[];
// members/row-views.ts, admin/row-views.ts
export interface MemberRowView { primary: string; secondary: string | null; roleKey: MessageKey; addedAt: string }
export function memberRowView(m: ProjectMemberView): MemberRowView;   // email, displayName, role: value | null
export interface UserRowView { email: string; roleKey: MessageKey; statusKey: 'users.enabled' | 'users.disabled';
  lastSignIn: string | null; action: 'disable' | 'enable' }
export function userRowView(u: AllowlistUser): UserRowView;
// admin/users-reducer.ts (also used by the Members_Page)
export function applyRowResult<T extends { userSub: string }>(rows: readonly T[], target: string,
  result: ApiResult<T | null>, op: 'replace' | 'remove'): readonly T[];   // unchanged unless result.ok
```

### Users_Page (`app/admin/`, Requirement 19)

- The route is guarded by `admin.users.manage` (19.1, 19.2).
- List (19.3 to 19.5): `users.list` with "Load more". Each row shows email, `roles.<role>`, "Enabled" or "Disabled", and `lastSignInAt` through `formatDateTime`, or "Not available".
- "Add user" (19.6 to 19.10, 19.25): an "Email" input, a required "Role" `<select>` over `ROLES` labeled by `roles.*`, and "Add user". The page validates with `CreateAllowlistUserRequest` and sends nothing on failure. On 201 it clears the form, reloads and announces "User added.". A 200 reply or `ROLE_CONFLICT` shows "This email is already on the allowlist." with the list unchanged (WS-13). While `emailSandbox` is `true`, the SES sandbox note sits next to the form.
- Row actions (19.11 to 19.20):
  - "Change role" is a `<select>` whose accessible name includes the email. A different value sends `users.changeRole`. Success updates the row from the response and announces the 19.12 text.
  - "Disable" or "Enable" opens `ConfirmDialog` with the 19.14 or 19.15 text. Confirming sends `users.disable` or `users.enable`, updates the row from the response and announces the 19.16 or 19.17 text.
  - `LAST_ADMIN` leaves the row unchanged and shows the 19.18 text.
  - Cancel or Escape returns focus to the opening control.
- Other errors show `ErrorMessage` with the list unchanged and no announcement (19.21). Row state changes only from a successful `AllowlistUser` response, through `users-reducer.ts`.
- Emails live only in page component state (19.22).

### ConfirmDialog (`shared/a11y/ConfirmDialog.tsx`)

A native `<dialog>` opened with `showModal()`, which makes the rest of the page inert and keeps focus inside. It has `role="alertdialog"`, `aria-labelledby` (title) and `aria-describedby` (body). Initial focus goes to "Cancel". Escape fires `cancel`, and every close path restores focus to the element that opened the dialog (18.19, 18.20, 19.19, 19.20, 21.9). A caller may move initial focus to a field, as the Delete_Project_Dialog does (21.10). Feature_Modules may reuse it.

### Label_Bar (`shared/labels/`, Requirement 9, 15.15, 15.16)

```ts
export type DataModeValue = 'LIVE' | 'REPLAY' | 'NO_RUN';             // shell UI labels (label-ids.ts)
export interface DataModeClaims { playback: DataModeValue | null; realtime: Extract<DataModeValue, 'LIVE'> | null }
export interface LabelInputs { authenticated: boolean; fallbackMode: 'off' | 'precomputed';
  simulatedClaims: readonly string[]; dataMode: DataModeClaims }
export interface ShownLabel { id: typeof SYNTHETIC_DEMAND | typeof SIMULATED | 'PRECOMPUTED' | DataModeValue;
  labelKey: MessageKey | null; textKey: MessageKey }
export function deriveLabels(i: LabelInputs): ShownLabel[];   // pure, fixed order
```

- Order: `SYNTHETIC_DEMAND`, `PRECOMPUTED`, `SIMULATED`, data mode.
- `SYNTHETIC_DEMAND` is shown whenever `authenticated` (9.1).
- `PRECOMPUTED` is shown whenever `authenticated && fallbackMode === 'precomputed'` (9.3).
- `SIMULATED` is shown while `simulatedClaims` is non-empty (9.2). Views that show run results, metrics, trajectories or comparisons call `claimSimulatedLabel` on mount and release it on unmount.
- The data-mode slot (9.4) shows the `playback` value when set, else the `realtime` value, else nothing. So it shows at most one of `LIVE`, `REPLAY` or "No run loaded" (`NO_RUN`, 3d-playback 7.7). Each source clears its own value on unmount.
- `SIMULATED` and `SYNTHETIC_DEMAND` identifiers are imported from `@simtj/contracts` (9.6). `PRECOMPUTED`, `LIVE`, `REPLAY` and `NO_RUN` are UI label IDs in `label-ids.ts` until `data-contracts` adds `PRECOMPUTED` (backlog, gap G-2).
- Labels render as text in `labels.*` catalog keys, with no dismiss control. The token pairs `--label-fg` / `--label-bg` are tested at contrast ≥ 4.5:1 (9.5, 9.7). The `labels` namespace holds the fixed approved values of 15.15.

### Live_Region and `announce` (`shared/a11y/`, Requirement 10.4)

```ts
export type Translated = string & { readonly __brand: 'Translated' };   // only t() returns it
export function announce(message: Translated): void;
```

`announce` writes into the single Live_Region. It clears the text, then sets it on the next animation frame, so the same message twice is read twice. Only `t()` returns a `Translated` value, so every announcement comes from the Message_Catalog (15.4).

### I18n_Module (`shared/i18n/`, Requirement 15)

```ts
export const SUPPORTED_LOCALES = ['es-MX', 'en-US'] as const;
export type Locale = (typeof SUPPORTED_LOCALES)[number];
export const DEFAULT_LOCALE: Locale = 'es-MX';
export const LOCALE_STORAGE_KEY = 'simtj.locale';
export const SHELL_NAMESPACES = ['common', 'auth', 'nav', 'titles', 'labels', 'errors', 'fieldErrors',
  'roles', 'permissions', 'projects', 'members', 'users', 'map', 'a11y', 'config', 'locale'] as const;
export const FEATURE_NAMESPACES = ['editor', 'playback', 'realtime', 'comparison', 'evaluation'] as const;   // 'evaluation' is shell-owned (15.21)
export type MessageKey = /* `${namespace}.${key}` derived from en-US.json */;
export function selectInitialLocale(saved: string | null, languages: readonly string[]): Locale;   // pure
export function translate(catalog: Catalog, key: MessageKey, params?: Record<string, string>): Translated; // pure
export function useT(): (key: MessageKey, params?: Record<string, string>) => Translated;
export function useLocale(): [Locale, (l: Locale) => void];
export function formatNumber(locale: Locale, value: number, opts?: Intl.NumberFormatOptions): string;
export function formatPercent(locale: Locale, ratio: number, digits?: number): string;
export function formatUnit(locale: Locale, value: number, unit: 'second' | 'minute' | 'meter' | 'kilometer' | 'kilometer-per-hour'): string;
export function formatDateTime(locale: Locale, iso: string, opts?: Intl.DateTimeFormatOptions): string;   // timeZone America/Tijuana
export function formatSimClock(locale: Locale, epochMs: number): string;                               // America/Tijuana
export interface CatalogDefect { kind: 'MISSING_KEY' | 'EXTRA_KEY' | 'EMPTY_VALUE' | 'PLACEHOLDER_MISMATCH'
  | 'BANNED_WORDING' | 'NETWORK_TERM' | 'MISSING_NAMESPACE' | 'LABEL_VALUE'; locale: Locale; key: string; detail?: string }
export function checkCatalogs(c: Record<Locale, Catalog>, rules: CatalogRules): CatalogDefect[];      // pure
export function buildLongestCatalog(c: Record<Locale, Catalog>): Catalog;                             // pure, for 15.19
```

- **Files (15.1, 15.2, 15.6, WS-5).** `en-US.json` and `es-MX.json` each hold `{ "<namespace>": { "<key>": "<value>" } }` for every shell and feature namespace. Placeholders use `{name}` syntax. `MessageKey` is generated from `en-US.json` through `resolveJsonModule`, so `t('nope.key')` fails `pnpm typecheck`.
- **Locale start and change (15.7, 15.9, 15.10).** `selectInitialLocale` returns the saved value when it is a Supported_Locale. Otherwise it takes the first `navigator.languages` entry whose primary subtag is `es` (→ `es-MX`) or `en` (→ `en-US`), and otherwise `es-MX`. Changing the Locale sets React context, writes only the Locale string to `simtj.locale`, and sets `document.documentElement.lang`. Context re-renders text in place without remounting routes, so unsaved editor state survives (15.9). The next sign-in passes the matching `lang` (WS-2).
- **Formatting (15.11 to 15.13).** Number, percent and unit values go through `Intl.NumberFormat`. Dates go through `Intl.DateTimeFormat` with `timeZone: 'America/Tijuana'` (WS-11). Formatters are memoized per locale and options. API payloads, IDs, logs and stored values never use these formatters (15.13).
- **Checks run by `pnpm test` (15.3, 15.6, 15.16, 15.18, 6.3, 17.14).** `catalog.test.ts` runs `checkCatalogs` on the real catalogs with these rules:
  - identical key sets;
  - non-empty, non-whitespace values;
  - equal placeholder sets per key;
  - every `FEATURE_NAMESPACES` and `SHELL_NAMESPACES` entry present;
  - no `en-US` value contains an `en-US` Banned_Wording_List phrase, and no `es-MX` value contains an `es-MX` phrase, case-insensitively;
  - no value in either locale matches `/\b(edges?|junctions?)\b/i`;
  - the `labels.*` values equal the 15.15 approved values;
  - the `permissions` namespace has one key per `PERMISSION_KIND === 'WRITE'` permission;
  - the `realtime` namespace holds `openReplay` and `liveNotConnected` with the 20.13 values (X-14);
  - the `evaluation` namespace holds every key of `EVALUATION_KEYS` (`shared/i18n/evaluation-keys.ts`, the Report_Panel key list from `scenario-comparison` design "Message_Catalog `evaluation` namespace"), and `evaluation.requestNotAllowed` has the 15.21 values.

  The test fails on any defect.
- **`evaluation` namespace (15.21, SC-13).** The shell owns the namespace, its key list and its check. `comparison-agent` supplies the values by request and `web-shell-agent` merges them in the serialized catalog PR. Keys: `label`, `inProgress`, `requestNotAllowed`, `requestButton`, `listHeading`, `noGoal`, `localeLabel`, `goalLabel`, `goals.<goal>` for the five goals, `locales.es-MX`, `locales.en-US`, `comparabilityNotesHeading`, `limitationsHeading`, `caveatsHeading`, `recommendationHeading`, `demandKind`. The `es-MX` values of `label` and `inProgress` are pending user review (open assumption, A-27); they ship as proposed and are listed in the PR as unconfirmed.
- **`realtime` keys (20.13, X-14).** `realtime.openReplay` = "Open replay" / "Abrir repetición"; `realtime.liveNotConnected` = "Live updates aren't connected." / "Las actualizaciones en vivo no están conectadas." Other `realtime` values come from the `realtime-agent` request (X-04).
- **Lint (15.5, 15.11).** `apps/web/eslint.config.js` adds, for `src/{app,shared,features}/**/*.tsx?`:
  - `react/jsx-no-literals` with `noStrings: true` and `ignoreProps: false`, restricted to text and the attributes `aria-label`, `aria-description`, `title`, `alt` and `placeholder`;
  - `no-restricted-syntax` selectors for `document.title = <Literal|TemplateLiteral>`;
  - `no-restricted-syntax` selectors for `BinaryExpression[operator='+']` and `TemplateLiteral` that mix a `t(...)` call with a numeric expression.

  Test files are excluded.

### Map_Provider (`shared/map/`, Requirement 8)

```ts
// maplibre.ts — the only file that imports maplibre-gl
import { Map as MlMap, setWorkerUrl } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
setWorkerUrl(workerUrl);                                     // once, before any Map

export function withTileKey(url: string, key: string): string;           // pure: sets ?key= on api.maptiler.com URLs only
export interface AttributionSegment { textKey?: MessageKey; text?: string; href?: string }
export function composeAttribution(tileAttribution: string): AttributionSegment[];   // pure
export const TERRAIN_SOURCE_ID = 'simtj-terrain';
export function registerTerrainSource(map: MlMap, terrainSourceUrl: string | undefined, key: string): string | null;
export interface MapProviderProps { initialView?: { center: [number, number]; zoom: number; bearing?: number; pitch?: number };
  children?: ReactNode }
export function MapProvider(p: MapProviderProps): JSX.Element;
export function useMap(): { map: MlMap | null; status: 'loading' | 'ready' | 'failed'; terrainSourceId: string | null };
```

- `MapProvider` is imported only by Feature_Modules, so `maplibre-gl` lands in a shared lazy chunk and not in the entry chunk.
- It creates one `Map` per mount with `style: withTileKey(tileStyleUrl, tileApiKey)` and `attributionControl: false`. A `transformRequest` adds `key` to any `api.maptiler.com` request that lacks it, and leaves other hosts untouched. On unmount it calls `map.remove()`. Both values are read from `useRuntimeConfig()` at runtime (8.1).
- Coordinates cross the API as `[longitude, latitude]`. `initialView.center` uses that order (8.5), the same order as MapLibre's `LngLatLike` array form.
- `MapAttribution` is a shell overlay that is always visible and cannot collapse (8.4). It renders `composeAttribution(tileAttribution)`: the catalog text "© OpenStreetMap contributors" linked to `https://www.openstreetmap.org/copyright`, then `tileAttribution` with any repeated "© OpenStreetMap contributors" removed so the credit appears once.
- Failure (8.6): an `error` event before the first `load` whose URL is the style URL, or a style fetch status ≥ 400, sets `status: 'failed'`. The provider then shows "Map tiles could not be loaded." with a new Correlation_Id, and logs `MAP_STYLE_FAILED` with the HTTP status. The key and the URL are never logged. A missing WebGL2 context shows `map.webglUnavailable`. Controls outside the map stay usable.
- Terrain (D-13): after `load`, `registerTerrainSource` adds `{ type: 'raster-dem', url: withTileKey(terrainSourceUrl, key), encoding: 'mapbox', tileSize: 512 }` under `simtj-terrain` when `terrainSourceUrl` is present, and exposes the ID. It returns `null` and adds nothing when the field is absent. `3d-playback` owns `setTerrain`, exaggeration and the Terrain_Note.
- No service worker, Cache Storage or IndexedDB is used anywhere in the app (8.3). `check-bundle.mjs` also fails on `serviceWorker.register` or `caches.open` in `dist/`.

### Client_Logger (`shared/logging/`, Requirements 14, 1.16, 12.4)

```ts
export type LogLevel = 'debug' | 'info' | 'warn' | 'error';
export interface LogEntry { level: LogLevel; event: string; correlationId?: string; route?: string;
  projectId?: string; scenarioVersionId?: string; runId?: string; durationMs?: number;
  failureCategory?: string; [extra: string]: unknown }
export const REDACT_KEYS: ReadonlySet<string>;   // authorization, token, idtoken, accesstoken, refreshtoken, code,
                                                 // code_verifier, state, email, prompt, tileapikey,
                                                 // name, username, cognito:username, given_name, family_name
export const JWT_PATTERN = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
export const EMAIL_PATTERN = /[^\s@]+@[^\s@]+\.[^\s@]+/;
export const MAX_TEXT_LENGTH = 256;
export function sanitizeEntry(e: LogEntry): LogEntry;                      // pure, recursive, depth ≤ 4
export function shouldEmit(level: LogLevel, production: boolean): boolean; // pure
export function createClientLogger(o: { production: boolean; sink: (line: string) => void }): ClientLogger;
```

- `sanitizeEntry` replaces the value of any key in `REDACT_KEYS` (matched case-insensitively, at any depth) with `[REDACTED]` (14.2). It does the same for any string matching `JWT_PATTERN` (14.3) or containing an email-shaped substring (1.16). It truncates other strings to 256 characters (14.4), drops functions, and caps depth at 4 and arrays at 20 items.
- `route` is the matched route pattern (`/projects/:projectId/editor`), not the raw URL, so query strings never reach the log.
- In production (`import.meta.env.PROD`), `debug` entries are dropped (14.5). The sink is `console[level](JSON.stringify(entry))` (A-07).
- The logger is the only `console` user. ESLint `no-console` is on for `src/**` except `client-logger.ts`.

### Build checks (`apps/web/scripts/`, Requirements 8.2, 13.4, 13.5, 16.3)

```ts
export interface Finding { file: string; rule: BundleRule; offset: number }
export type BundleRule = 'COGNITO_POOL_ID' | 'COGNITO_CLIENT_ID' | 'COGNITO_DOMAIN' | 'API_URL' | 'IOT_ENDPOINT'
  | 'TILE_KEY' | 'AWS_ACCOUNT_ID' | 'AWS_REGION' | 'AWS_ACCESS_KEY' | 'CLIENT_SECRET' | 'SESSION_HOOK' | 'TEST_BUILD_FLAG'
  | 'SERVICE_WORKER' | 'CACHE_STORAGE' | 'CONFIG_FILE';
export function scanText(file: string, text: string, rules: readonly BundleRule[]): Finding[];   // pure
```

| Rule | Pattern (string literals in output) |
|---|---|
| `COGNITO_POOL_ID` | `[a-z]{2}-[a-z]+-\d_[A-Za-z0-9]{9}` |
| `COGNITO_CLIENT_ID` | quoted `[a-z0-9]{26}` (allowlist file for reviewed false positives) |
| `COGNITO_DOMAIN`, `API_URL`, `IOT_ENDPOINT` | `[a-z0-9-]+\.auth\.[a-z0-9-]+\.amazoncognito\.com`, `[a-z0-9]+\.execute-api\.[a-z0-9-]+\.amazonaws\.com`, `[a-z0-9]+-ats\.iot\.[a-z0-9-]+\.amazonaws\.com` |
| `TILE_KEY` | `api\.maptiler\.com[^"'\s]*[?&]key=[A-Za-z0-9]{16,}` and `tileApiKey["']?\s*[:=]\s*["'][A-Za-z0-9]{16,}` |
| `AWS_ACCOUNT_ID` | quoted `\d{12}` |
| `AWS_REGION` | `\b(us\|eu\|ap\|sa\|ca\|me\|af\|il\|mx)-(east\|west\|north\|south\|central\|northeast\|southeast\|northwest)-\d\b` |
| `AWS_ACCESS_KEY`, `CLIENT_SECRET` | `(AKIA\|ASIA)[A-Z0-9]{16}`, `client_secret` |
| `SESSION_HOOK`, `TEST_BUILD_FLAG` | `__simtjSessionHook`, `installSessionHook`, `SIMTJ_TEST_BUILD`, `__SIMTJ_TEST_BUILD__`, `SIMTJ_E2E_CLIENT_ID` |
| `SERVICE_WORKER`, `CACHE_STORAGE`, `CONFIG_FILE` | `serviceWorker.register`, `caches.open`, the file `dist/config.json` |

- `check-bundle.mjs` runs after `vite build` in the `build` script and scans every file in `dist/` with all rules. Any finding exits 1, so `pnpm build` fails (13.4, 16.3).
- `scan-secrets.mjs` scans `apps/web/**` sources (excluding `node_modules`, `dist*`, and test fixtures named `*.fixture.*` that hold synthetic keys) with `TILE_KEY`, `AWS_ACCESS_KEY` and `CLIENT_SECRET`. It runs in `build` and `lint`, so CI fails on a committed key (8.2). `infra-agent` may also wire it into the repository secret scan.
- `build:test` (WS-15) skips the `SESSION_HOOK` and `TEST_BUILD_FLAG` rules and writes to `dist-test/`.

### `apps/web` configuration

- `vite.config.ts`:
  - `define: { __SIMTJ_TEST_BUILD__: JSON.stringify(process.env.SIMTJ_TEST_BUILD === '1'), __SIMTJ_E2E_CLIENT_ID__: JSON.stringify(process.env.SIMTJ_E2E_CLIENT_ID ?? '') }`;
  - `build: { sourcemap: false, assetsDir: 'assets', manifest: true, target: 'es2022', outDir: testBuild ? 'dist-test' : 'dist' }`;
  - the dev-only `/config.json` plugin;
  - no `server.headers` CSP. The CSP is a CloudFront header, checked in `dev` against the deployed app.

  `assets/` matches the Web_Stack's immutable `assets/*` upload.
- `eslint.config.js` imports the root config and appends the web rules. The root config's feature-boundary globs start with `apps/web/`, so they do not match when ESLint runs from `apps/web`. The web config repeats the rule with `src/features/<a>/**` globs, plus the `src/app` and `src/shared` import restrictions (4.3).
- `package.json` scripts:
  - `build`: `node scripts/scan-secrets.mjs && tsc -p tsconfig.json --noEmit && vite build && node scripts/check-bundle.mjs`;
  - `build:test`;
  - `test`: `vitest run`;
  - `test:browser`: `vitest run --config vitest.browser.config.ts`;
  - `lint`: `node scripts/scan-secrets.mjs && eslint . --max-warnings 0`;
  - `typecheck`.

  New dependencies (pinned at implementation, through the pnpm catalog by `infra-agent`): `react-router`, `zod` (through `@simtj/contracts`), `maplibre-gl` ≥ 6.13.0, `@simtj/contracts` (`workspace:*`); dev: `jsdom`, `@testing-library/react`, `@testing-library/user-event`, `msw`, `axe-core`, `@vitest/browser-playwright`, `eslint-plugin-react`.

## Data Models

The shell defines no API, document or event payload contract that `@simtj/contracts` already has. Its own shapes are UI-local or pending contracts, listed here.

### Runtime_Config (`RuntimeConfigSchema`, strict, WS-1)

| Field | Rule | Req |
|---|---|---|
| `envName` | `'dev' \| 'demo'` (the `infrastructure-security` Environment names) | 13.2, A-19, realtime-mqtt A-02 |
| `apiBaseUrl` | `https:` URL, no query or fragment, no trailing `/` | 13.2 |
| `cognitoRegion` | `^[a-z]{2}(-[a-z]+)+-\d$` | 13.2, 13.6 |
| `cognitoUserPoolId` | `^<cognitoRegion>_[A-Za-z0-9]+$` (refinement: prefix equals `cognitoRegion`) | 13.2 |
| `cognitoClientId` | `^[A-Za-z0-9]{1,128}$` | 13.2, 1.12 |
| `cognitoDomain` | `https:` URL with path `/` only, no query or fragment | 13.2 |
| `iotEndpoint` | host name `^[a-z0-9-]+\.iot\.[a-z0-9-]+\.amazonaws\.com$` (no scheme) | 13.2 |
| `tileStyleUrl` | `https:` URL | 13.2, 8.1 |
| `tileApiKey` | `^[A-Za-z0-9]{8,128}$`, not `UNSET` | 13.2, 8.1 |
| `tileAttribution` | 1..500 characters | 13.2, 8.4 |
| `fallbackMode` | `'off' \| 'precomputed'` | 13.2, 9.3 |
| `emailSandbox` | boolean | 13.2, 19.25 |
| `terrainSourceUrl` | optional `https:` URL | 13.2, D-13 |

No other key is accepted (13.5). The field names equal IS-8, so the Web_Stack writes exactly this object.

### Session and storage

| Item | Where | Content | Lifetime |
|---|---|---|---|
| Token_Store | closure in `token-store.ts` | `{ idToken, accessToken, refreshToken }` | until sign-out, session end or reload |
| `SessionClaims` | session store (memory) | `userSub` (UUID), `name?`, `email?`, `role: Role \| null`, `origin`, `accessExp` | same |
| `simtj.auth.pending` | `sessionStorage` | `{ verifier, state, correlationId, returnTo }` JSON | redirect → callback, deleted first thing on return |
| `simtj.auth.returnTo` | `sessionStorage` | sanitized path | until the next `signIn` |
| `simtj.locale` | `localStorage` | `es-MX` or `en-US` only | persistent |
| Visible_Project set | session store | `ProjectId[]` | cleared at sign-out and role change |
| Api_Client cache | `Map` in `response-cache.ts` | key `userSub␟method␟url` → validated data | cleared at sign-out, session end, role change |

No storage key contains an email, name or username (1.13). `name` and `email` exist only in `SessionClaims` for the Account_Menu (1.14).

### App_Event_Bus shapes (`event-map.ts`)

| Name | Kind | Shape | Writers → readers |
|---|---|---|---|
| `realtime.telemetrySample` | event | `{ runId } & TelemetrySample` (`simTimeSeconds`, `vehicles[] ≤ MAX_TELEMETRY_VEHICLES`) | realtime → playback |
| `realtime.replayReady` | event | `{ runId, projectId, correlationId }` | realtime → playback |
| `project.active` | state | `{ projectId } \| null` | shell → all |
| `map.view` | state | `SharedViewState { center: [lon, lat], zoom 0..24, bearing −180..180, pitch 0..85, scenarioVersionId?, runId?, selectedFeature?: { kind: 'edge' \| 'junction', id: SumoId } }` | editor, playback |
| `editor.runGate` | state | `RunGate { visible, enabled, reason?: 'VALIDATION_ERRORS' \| 'UNSAVED_CHANGES', scenarioVersionId? }` | editor → run control owner |
| `labels.dataMode` | state | `DataModeClaims { playback, realtime }` | playback, realtime → Label_Bar |
| `labels.simulated` | state | owner list (feature names, unique) | features → Label_Bar |
| `realtime.runState` | state | `RunStateSnapshot { runId, displayedState, connection } \| null`, guarded by `RunStateSnapshotSchema` (X-13; `z.null()` until it merges) | Realtime_Controller → `realtime` run status view, `playback` |

Coordinates are WGS84 `[longitude, latitude]`, with the bounds of the contracts `Position` schema.

### Route_Permission_Table and tabs

See the table in "Route_Guard and routes". `TabId` is `'overview' | 'plan' | 'simulate' | 'compare' | 'members'`, with catalog keys `nav.<tabId>` ("Overview", "Plan (2D)", "Simulate (3D)", "Compare", "Members"). A "Scenarios" tab returns only when a requirement defines its view (A-23).

### Message_Catalog shape

```json
{
  "auth":   { "signInButton": "Sign in with email", "callbackFailed": "Sign-in was cancelled or failed. Try again.", "accessDenied": "We couldn't sign you in. If you should have access, ask your administrator to add your email.", "sessionEnded": "Your session ended. Sign in again.", "signedInWithEmailCode": "Signed in with email code" },
  "labels": { "syntheticDemand": "SYNTHETIC DEMAND", "syntheticDemandText": "Traffic demand is synthetic, not observed", "simulated": "SIMULATED", "simulatedText": "Simulation output, not observed congestion", "precomputed": "PRECOMPUTED", "precomputedText": "Showing a precomputed demo run, not a live simulation", "live": "LIVE", "replay": "REPLAY" },
  "roles":  { "simtj-admin": "Admin", "simtj-scenario-admin": "Scenario Admin", "simtj-scenario-runner": "Scenario Runner", "simtj-player": "3D Player" },
  "errors": { "VALIDATION_ERROR": "…", "unknown": "Something went wrong.", "reference": "Reference: {correlationId}" },
  "editor": {}, "playback": {}, "realtime": { "openReplay": "Open replay", "liveNotConnected": "Live updates aren't connected." }, "comparison": {},
  "evaluation": { "requestNotAllowed": "Your role can't request AI evaluations.", "…": "Report_Panel keys of 15.21" }
}
```

The `es-MX` file has the same keys, with the 15.15 label values (`DEMANDA SINTÉTICA`, `SIMULADO`, `EN VIVO`, `REPETICIÓN`, `PRECALCULADO`), the 17.9 role names, "Iniciar sesión con correo electrónico" (1.20), "Abrir repetición", "Las actualizaciones en vivo no están conectadas." (20.13) and "Tu rol no puede solicitar evaluaciones de IA." (15.21). `LIVE` and `REPLAY` explanatory texts belong to the `playback` and `realtime` namespaces their owners fill. `locale.esMX` = "Español" and `locale.enUS` = "English" in both files.

### Consumed contracts

`Project`, `CreateProjectRequest`, `ProjectMembership`, `ProjectMemberView`, `ProjectMemberListResponse`, `ProjectDeletionRecord`, `CreateMembershipRequest`, `AllowlistUser`, `CreateAllowlistUserRequest`, `ChangeRoleRequest`, `ErrorEnvelope`, `FieldError`, `TelemetrySample`, `ERROR_CODES`, `ERROR_CODE_TABLE`, `ROLES`, `PERMISSIONS`, `PERMISSION_KIND`, `PERMISSION_MATRIX`, `authorize`, `SIMULATED`, `SYNTHETIC_DEMAND`, `ID_PATTERNS`, `UuidSchema`, `parseContract`, `toErrorEnvelope`, plus the page contracts `ProjectPage` and `AllowlistUserPage` requested in X-03 (gap G-1). `ProjectMemberListResponse` replaces `ProjectMembershipPage` for `members.list` (G5).

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system-essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

Each property has exactly one fast-check test, named `Property N: <title>` with `Validates: Requirements X.Y`. The run budget is the central 100 from `vitest.setup.ts`. The `FOR ALL` criteria of the requirements are 17.7 and 17.12 (Properties 9 and 10), which enumerate their whole input space exhaustively, as `data-contracts` Property 29 does, and 20.11 (Property 37, added by the 2026-10-31 amendment), a model-based test over generated route sequences. Properties 38 to 40 cover the pure logic of Requirement 21. The other properties cover pure logic that `testing.md` puts under mandatory PBT. UI behavior is tested through the pure derivation functions, not through the DOM.

### Property 1: The authorize request is a well-formed PKCE request

*For any* random byte source, Runtime_Config strings and Supported_Locale, `createPkcePair` returns a verifier of 43 to 128 characters from `[A-Za-z0-9-._~]` and a challenge equal to base64url(SHA-256(verifier)) without padding. `createState` returns a value encoding at least 128 random bits. `buildAuthorizeUrl` returns a URL on `cognitoDomain` + `/oauth2/authorize` whose query holds exactly `response_type=code`, `client_id` equal to `cognitoClientId`, `redirect_uri`, `scope=openid email profile`, `state`, `code_challenge`, `code_challenge_method=S256` and `lang` equal to `MANAGED_LOGIN_LANG[locale]`, and no `client_secret`. The RFC 7636 Appendix B vector is kept as an example test.

Target: `createPkcePair`, `createState`, `buildAuthorizeUrl`. **Validates: Requirements 1.2, 1.12**

### Property 2: Callback classification

*For any* generated callback query (with or without `code`, `state` and `error`, using random and well-known error values) and any pending item (absent, matching or mismatched `state`), `classifyCallback` returns `accessDenied` exactly when `error=access_denied`, `failed` when there is any other `error`, no `code`, no pending item or a `state` that differs from the pending one, and `exchange` with the pending verifier otherwise. Every `failed` and `accessDenied` result carries a UUID Correlation_Id, the pending one when it exists.

Target: `classifyCallback`. **Validates: Requirements 1.5, 1.6, 1.7, 1.8**

### Property 3: Tokens never leave memory, and the pending item never outlives the callback

*For any* generated token set and any sequence of Auth_Module operations (sign-in, callback with a success, error or state-mismatch outcome, refresh, Session_Hook `establish` in the test build, sign-out), run against spy implementations of `localStorage`, `sessionStorage`, `indexedDB`, `document.cookie`, `history` and `location`, no recorded write or URL contains any of the three token strings. After every callback outcome, `simtj.auth.pending` is absent from `sessionStorage`.

Target: `createAuthModule` with injected storage, URL and fetch fakes. **Validates: Requirements 1.9, 1.10, 16.6**

### Property 4: Token validation accepts exactly matching claims

*For any* token pair generated from valid claims and then mutated in zero or more of `iss`, `aud`, `client_id`, `token_use`, `exp` (around `now`, including equality) and `sub` (including a different `sub` on each token), and any malformed JWT string, `validateTokens` returns `ok: true` exactly when no mutation was applied, and otherwise the first failing reason in the fixed check order. When used through the Session_Hook, a rejection leaves the Token_Store empty.

Target: `validateTokens`, `session-hook.establish`. **Validates: Requirements 1.5, 16.4, 16.5**

### Property 5: Return targets stay same-origin and relative

*For any* generated string, mixing relative paths, absolute URLs on the same and other origins, protocol-relative `//host`, `/\host`, `javascript:` and `data:` schemes, encoded slashes, control characters and the public routes, `sanitizeReturnTarget` returns either `/projects` or a string that starts with exactly one `/`, resolves to the app origin and is not a public route. It returns the input unchanged when the input is already a valid same-origin relative path that is not public.

Target: `sanitizeReturnTarget`. **Validates: Requirements 3.2, 3.3**

### Property 6: Refresh is due exactly in the last 300 seconds

*For any* access token `exp` and current time `now` (integer seconds, generated around `exp − 300`), the scheduler requests a refresh exactly when `now ≥ exp − 300`, and `refreshDueAtSeconds(exp) = exp − 300`.

Target: `refreshDueAtSeconds` and the refresh scheduler with an injected clock. **Validates: Requirements 2.1**

### Property 7: Concurrent callers share one refresh

*For any* number of concurrent `getAccessToken()` and `send()` calls (1 to 50) started at generated points before, during and after a refresh that resolves or rejects after a generated delay, the token endpoint receives at most one refresh request per due period. When the refresh succeeds, every request sent after it started carries the new access token. When it fails, no request is sent with the expired token and `endSession` runs once.

Target: `createSingleFlight`, `AuthModule.getAccessToken`, `ApiClient.send` with fake fetch and clock. **Validates: Requirements 2.2**

### Property 8: The Current_Role comes only from a single valid group claim

*For any* generated `cognito:groups` value (absent, `null`, a string, an empty array, arrays of one to five entries mixing Role wire values, near-miss strings and non-strings), `deriveCurrentRole` returns the single element exactly when the value is an array of length 1 whose element is in `ROLES`, and `null` otherwise. *For any* generated Runtime_Config, URL, `localStorage`, `sessionStorage` and API response contents that name a role, the Current_Role after sign-in equals `deriveCurrentRole` of the ID token claim alone.

Target: `deriveCurrentRole`, Auth_Module sign-in path. **Validates: Requirements 17.1, 17.2, 17.3**

### Property 9: The Permission_Check equals the Permission_Matrix (exhaustive)

*For all* combinations of Current_Role (the four Roles and `null`), Permission (all 22), `isProjectMember` (built as an active project in or out of the Visible_Project set, plus no active project) and `isRunCreator`, `checkPermission` returns `true` exactly when a reference oracle written in the test from `docs/ACCESS_CONTROL.md` grants it. The oracle: `null` role → deny; non-Admin and not a member → deny; `PERMISSION_MATRIX` grant `ALLOW` → allow; `ALLOW_IF_RUN_CREATOR` → allow only when `isRunCreator`; otherwise deny. The test enumerates all 5 × 22 × 3 × 2 = 660 cases and also asserts that `checkPermission` returns the `allowed` value of `authorize` for each.

Target: `checkPermission`. **Validates: Requirements 17.5, 17.6, 17.7**

Amendment (17.5, A-20): the same test adds a generated part. *For any* sequence of `GET /projects` pages and `GET /projects/{projectId}` results (200, 404, 403) over generated project IDs, the Visible_Project set equals the union of the page IDs and the IDs whose single-project read returned 200, and `checkPermission` for an active project computes `isProjectMember` from that set. A 404 or 403 adds nothing.

### Property 10: Primary_Navigation shows exactly the tabs the matrix allows (exhaustive)

*For all* Roles and `null`, `visibleTabs(role)` equals the `PRIMARY_TABS` entries, in order, whose `ROUTE_PERMISSION_TABLE` Permission `PERMISSION_MATRIX[role]` grants (`ALLOW`). For `null` it is empty. For `simtj-player` it is exactly Overview, Plan (2D), Simulate (3D) and Compare (17.12 as amended by A-23; no Scenarios tab exists). The "Members" tab appears only for `simtj-admin`.

Target: `visibleTabs`. **Validates: Requirements 17.11, 17.12, 18.1**

### Property 11: Route decisions follow the Route_Permission_Table

*For all* Roles and `null` and every entry of `ROUTE_PERMISSION_TABLE` plus `/admin/users`, `decideRoute` returns `noRole` exactly when the role is `null`, `notFound` exactly when the role is non-null and the matrix grant for the route Permission is `DENY`, and `render` otherwise. Fed the same inputs, the `RouteGuard` model mounts no Feature_Module and calls no `fetch` for `notFound` and `noRole`.

Target: `decideRoute`, `RouteGuard` with a fetch spy. **Validates: Requirements 17.13, 17.15, 17.19, 18.2, 19.2, 20.10**

### Property 12: No API request leaves the browser without a Current_Role

*For any* shell endpoint and any feature endpoint built with `defineEndpoint`, with generated valid arguments, `send` with a `null` Current_Role calls `fetch` zero times and returns a client-side `FORBIDDEN`.

Target: `ApiClient.send`. **Validates: Requirements 17.16**

### Property 13: Every request carries the required headers

*For any* endpoint method, generated valid arguments, optional caller Correlation_Id and access token, the request `fetch` receives has `Authorization: Bearer <token>` and an `X-Correlation-Id` equal to the caller's value, or else a new lowercase UUID v4. It has an `Idempotency-Key` UUID v4 exactly when the method is `POST`, `PUT`, `PATCH` or `DELETE`. Across all retries of that request, the Correlation_Id and the Idempotency_Key stay identical, and two separate `send` calls never share a generated key.

Target: `buildRequestHeaders`, `ApiClient.send` with fake fetch. **Validates: Requirements 5.3, 5.4, 5.5**

### Property 14: Requests carry no user identity except the access token and the two target emails

*For any* generated session claims (with random names, emails and usernames), any Supported_Locale and any shell endpoint with generated valid arguments, the serialized request (URL, headers and body) contains none of the signed-in user's name, email or username. The only email in any body is the target email of `members.add` or `users.add`. The serialized request is byte-identical for both Locales.

Target: `ApiClient.send` with fake fetch. **Validates: Requirements 1.15, 7.2, 15.13**

### Property 15: Retries follow the envelope's `retryable` flag with bounded full jitter

*For any* generated sequence of responses (error envelopes with retryable and non-retryable codes, gateway 429 and 503 bodies, network failures, success) and any `random()` values in [0, 1), the client stops at the first success or non-retryable error. It makes at most 4 attempts. Before retry `i` (0 to 2) it sleeps a delay in `[0, 500 · 2^i)` equal to `random() · 500 · 2^i`, and it never sleeps after a non-retryable error.

Target: `retryDelayMs`, `ApiClient.send` with fake fetch and sleep. **Validates: Requirements 5.5, 5.6, 5.7**

### Property 16: Only contract-valid data crosses the Api_Client

*For any* endpoint and any generated response body (a valid contract instance, a valid instance with one field added, removed or retyped, or arbitrary JSON), `send` returns `ok: true` with data deep-equal to the parsed body exactly when `parseContract(def.response, body)` accepts it, and otherwise `VALIDATION_ERROR`, `retryable: false`, the request's Correlation_Id and no `data` field. *For any* request body that `parseContract(def.request, body)` rejects, `fetch` is not called and the result is `VALIDATION_ERROR` with the contract's field errors.

Target: `ApiClient.send`. **Validates: Requirements 5.1, 5.2, 5.8**

### Property 17: Error bodies map to one envelope

*For any* status from 400 to 599 and any body (a valid `ErrorEnvelope`, an envelope-shaped body with an unknown code, `{"message": <string>}`, empty, non-JSON), `classifyErrorBody` returns the body itself for a valid envelope. It returns `UNKNOWN` with the body's or the request's Correlation_Id for an unknown code. For anything else it returns the WS-9 code for the status (401 → `UNAUTHENTICATED`, 429 → `RATE_LIMITED`), with `retryable` equal to `ERROR_CODE_TABLE[code].retryable` and the request's Correlation_Id.

Target: `classifyErrorBody`. **Validates: Requirements 3.5, 5.6, 5.7, 6.5**

### Property 18: Error presentation never shows server text and always shows the reference

*For any* generated envelope (every `ErrorCode` and generated unknown codes, any `message`, `retryable` and Correlation_Id), `presentError` returns `ERROR_MESSAGE_KEYS[code]` for a known code and `errors.unknown` otherwise, the envelope's Correlation_Id, and `retry === retryable`. The rendered text in each Supported_Locale contains `Reference: <correlationId>` (or its `es-MX` form) and does not contain the envelope `message` when that message is not itself catalog text. Both locales have a non-empty value for every key used.

Target: `presentError`, `ErrorMessage` rendered to a string. **Validates: Requirements 6.1, 6.2, 6.5, 6.6, 15.14**

### Property 19: Field errors are placed or listed, never lost

*For any* list of field errors and any set of known field paths, `presentError` puts each field error in `placedFieldErrors` exactly when its `path` is in the set, and in `unplacedFieldErrors` otherwise. The two lists together hold every input entry once, in input order.

Target: `presentError`. **Validates: Requirements 6.4**

### Property 20: The response cache never crosses users or survives a session change

*For any* sequence of operations over two or more generated `userSub` values (cached GETs, writes, role changes, sign-outs and sign-ins), a cache lookup made under one user never returns an entry written under another user, and no entry exists right after a sign-out, an `endSession` or a role change. Every cache key equals `cacheKey(userSub, method, url)` and contains none of the generated emails or names.

Target: `response-cache.ts`, `cacheKey`. **Validates: Requirements 1.13, 2.5, 7.6, 17.20**

### Property 21: The App_Event_Bus delivers only payloads that pass their guards

*For any* event or state name and any generated payload (valid instances from the guard's schema, instances with a field removed, added or retyped, `[latitude, longitude]`-swapped Tijuana positions in `map.view`, `realtime.runState` snapshots with an added `token`, `url`, `clientId`, `s3Key` or `email` key, and arbitrary values), `emit` or `set` delivers the payload unchanged to every subscriber exactly when the guard accepts it. When the guard rejects it, no subscriber is called, the stored state is unchanged, and the logger receives one entry with the name and `failureCategory: 'EVENT_PAYLOAD_INVALID'`, without payload content.

Target: `createEventBus`, `BUS_GUARDS`. **Validates: Requirements 4.5, 4.7, 8.5**

### Property 22: The Label_Bar always shows the required labels and at most one data mode

*For any* `LabelInputs`, `deriveLabels` contains `SYNTHETIC_DEMAND` exactly when `authenticated`, `PRECOMPUTED` exactly when `authenticated` and `fallbackMode === 'precomputed'`, and `SIMULATED` exactly when `simulatedClaims` is non-empty. It contains at most one of `LIVE`, `REPLAY` and `NO_RUN`, which is the `playback` value when set and the `realtime` value otherwise. The output is in the fixed order and has no duplicates.

Target: `deriveLabels`. **Validates: Requirements 9.1, 9.2, 9.3, 9.4**

### Property 23: Contrast ratio is a well-formed WCAG measure

*For any* two generated colors, `contrastRatio(a, b)` is in [1, 21], equals `contrastRatio(b, a)`, equals 1 when `a = b`, and equals 21 for black and white within 1e-9. Example tests then assert the shipped tokens: `--label-fg` on `--label-bg` ≥ 4.5 and `--focus-ring` on each surface ≥ 3.

Target: `contrastRatio`. **Validates: Requirements 9.5, 10.5**

### Property 24: OpenStreetMap is credited once, with its link, and the tile attribution is kept

*For any* generated `tileAttribution` (with and without one or more "© OpenStreetMap contributors" substrings, in varied spacing and case, and with other credits such as "© MapTiler"), `composeAttribution` returns exactly one segment linked to `https://www.openstreetmap.org/copyright` with the OSM text, followed by the remaining attribution text in its original order with only the OSM credit removed and whitespace normalized.

Target: `composeAttribution`. **Validates: Requirements 8.4**

### Property 25: The Runtime_Config schema accepts exactly the documented shape

*For any* generated object built from a valid config and then given zero or more defects (a missing required field, an extra key, `http:` or non-URL values for `apiBaseUrl`, `cognitoDomain`, `tileStyleUrl` or `terrainSourceUrl`, a `fallbackMode` outside `off`/`precomputed`, a non-boolean `emailSandbox`, an `envName` outside `dev`/`demo`, a pool ID whose region prefix differs from `cognitoRegion`, `tileApiKey` `UNSET`), `parseRuntimeConfig` returns `ok: true` exactly when no defect was applied, and `CONFIG_INVALID` otherwise. Leaving out `terrainSourceUrl` alone is not a defect.

Target: `parseRuntimeConfig`. **Validates: Requirements 13.2, 13.3**

### Property 26: The build scanners find every forbidden literal

*For any* generated text that does not match any rule, built from minified-code-like tokens, plus zero or more injected forbidden literals of each `BundleRule` placed at random offsets, `scanText` reports exactly the injected literals, with their rule and offset, and nothing for clean text.

Target: `scanText` (used by `check-bundle.mjs` and `scan-secrets.mjs`). **Validates: Requirements 8.2, 13.4, 13.5, 16.3**

### Property 27: Log entries carry no secret, token, email or long text

*For any* generated log entry with nested objects and arrays up to depth 4, keys from `REDACT_KEYS` in random case at any depth, JWT-shaped strings, email-shaped substrings, `Error` objects with messages and stacks containing file paths and tokens, and strings up to 2,000 characters, `sanitizeEntry` and `buildFeatureErrorLog` output: every redact-key value is `[REDACTED]`, no JWT-shaped or email-containing string remains, no string is longer than 256 characters, and no error message or stack text appears. Fields not covered by these rules are preserved.

Target: `sanitizeEntry`, `buildFeatureErrorLog`. **Validates: Requirements 1.16, 12.4, 14.2, 14.3, 14.4, 18.15, 19.22**

### Property 28: Production drops debug entries and nothing else

*For any* sequence of log calls at generated levels and either build mode, the sink receives the calls in order, minus exactly the `debug` calls when `production` is true, and all calls when it is false.

Target: `shouldEmit`, `createClientLogger`. **Validates: Requirements 14.5**

### Property 29: The catalog checker reports every injected defect

*For any* pair of generated valid catalogs (equal key sets across all shell and feature namespaces, non-empty values, matching placeholders, approved label values), `checkCatalogs` returns no defect. When one defect is injected (a key removed from one locale, a key added to one locale, an empty or whitespace value, a placeholder renamed, a namespace removed, an `en-US` Banned_Wording_List phrase in an `en-US` value or an `es-MX` phrase in an `es-MX` value in random case, `edge` or `junction` as a whole word in any value, a changed approved label), it returns exactly that defect with its kind, locale and key. An example test runs the checker on the shipped catalogs and expects no defects.

Target: `checkCatalogs`. **Validates: Requirements 6.3, 15.1, 15.2, 15.3, 15.6, 15.18, 15.21**

### Property 30: The initial Locale follows the stated precedence

*For any* saved value (absent, a Supported_Locale, near-miss tags such as `es`, `es-mx`, `en-GB`, arbitrary strings) and any `navigator.languages` list (0 to 6 tags from generated BCP 47 tags), `selectInitialLocale` returns the saved value when it is exactly a Supported_Locale. Otherwise it returns `es-MX` or `en-US` for the first tag whose primary subtag, compared case-insensitively, is `es` or `en`, and otherwise `es-MX`.

Target: `selectInitialLocale`. **Validates: Requirements 15.7**

### Property 31: Locale changes store only the Locale and set `<html lang>`

*For any* sequence of Locale selections, after each selection `localStorage` holds `simtj.locale` equal to the selected Locale, no other key is written by the I18n_Module, and `document.documentElement.lang` equals the selected Locale.

Target: `useLocale` setter with storage and document fakes. **Validates: Requirements 15.10**

### Property 32: The layout-test catalog uses the longer value of each key

*For any* pair of generated catalogs with equal key sets, `buildLongestCatalog` returns the same key set, and each value is the longer of the two locale values by grapheme count (the `en-US` value on a tie).

Target: `buildLongestCatalog`. **Validates: Requirements 15.19**

### Property 33: Layout defects are found exactly

*For any* generated set of measured boxes, `findLayoutDefects` reports `TRUNCATED` exactly for boxes with `scrollWidth > clientWidth` or `scrollHeight > clientHeight`, `CLIPPED` exactly for boxes flagged `clipped`, and `OVERLAP` exactly for unordered pairs whose rectangles intersect with positive area. Touching edges are not an overlap.

Target: `findLayoutDefects`. **Validates: Requirements 15.19**

### Property 34: The "Add member" list holds exactly the enabled non-members

*For any* generated Allowlist users (enabled and disabled, with duplicate pages) and any member `userSub` set, `eligibleMembers` returns each enabled user whose `userSub` is not in the set, once, ordered by email. It returns no disabled user and no member.

Target: `eligibleMembers`. **Validates: Requirements 18.8**

### Property 35: Row views fall back where data is missing and offer the right action

*For any* generated `ProjectMemberView` (each of `displayName`, `email` and `role` independently a value or `null`), `memberRowView` uses `displayName` or else `userSub` as the primary text, `email` or else `userSub` where the email is shown, `roles.<role>` or else `members.roleNotAvailable`. *For any* generated `AllowlistUser`, `userRowView` gives `users.enabled` and action `disable` exactly when `enabled`, otherwise `users.disabled` and `enable`, and a last sign-in of `null` (shown as "Not available") exactly when `lastSignInAt` is absent.

Target: `memberRowView`, `userRowView`. **Validates: Requirements 18.3, 18.4, 18.5, 19.4, 19.13**

### Property 36: Failed requests never change the displayed list

*For any* row list, target `userSub` and `ApiResult` (successes with a generated row, failures with any error code), `applyRowResult` returns the input list unchanged for every failure. For a success it changes only the target row (replaced by the response, or removed for `remove`) and keeps all other rows and their order.

Target: `applyRowResult`. **Validates: Requirements 18.21, 19.21**

### Property 37: The Realtime_Host runs a controller exactly while the route has a run and the Role may watch live (model-based)

*For all* Roles and `null`, and *for any* generated sequence of steps over the routes `/projects`, `/projects/:projectId/runs/:runId/live`, `/projects/:projectId/playback` with and without a `runId` query parameter (valid and malformed IDs), `/projects/:projectId/editor`, a token refresh that changes the Role, sign-out and session end, with a stubbed `load` that may reject and a stubbed controller whose `start` may throw, the host after each step satisfies:

- a controller is started exactly when the session is active, `activeRunFromLocation` yields an Active_Run_Id, `PERMISSION_MATRIX` grants `run.viewLive` to the Role, and no injected fault hit that start;
- at most one controller is started at any time;
- a change to a different `runId` logs `stop` of the old handle before `start` of the new one, and a step that keeps the same `runId` (including live ↔ playback) logs neither;
- `load` is called only for a step whose target is non-null and has no started handle;
- every factory call receives exactly the keys `projectId`, `runId`, `bus`, `api`, `getAccessToken`, `logger` and `config`, and the following `start` call receives the target `{ projectId, runId }` equal to those deps values;
- every injected load or start fault produces exactly one `REALTIME_HOST_START_FAILED` entry with that `runId` and a UUID Correlation_Id, keeps no handle and sets no `LIVE` claim.

`activeRunFromLocation` is checked directly in the same test: it returns a run only for the two route shapes with a `runId` that matches `ID_PATTERNS.runId`.

Target: `activeRunFromLocation`, `decideRealtimeTarget`, `createRealtimeHost` with a stubbed factory. **Validates: Requirements 20.2, 20.3, 20.4, 20.5, 20.6, 20.7, 20.8, 20.9, 20.11, 20.12**

### Property 38: Delete confirmation requires the exact project name

*For any* generated project name (ASCII, accented Spanish letters, emoji, internal spaces) and typed text (the name itself, case changes, added leading or trailing whitespace, one character removed or added, the NFD form of an NFC name, a prefix), `confirmEnabled(typed, name)` is `true` exactly when `typed === name`. When it is `false`, the dialog model sends no request.

Target: `confirmEnabled`. **Validates: Requirements 21.4**

### Property 39: Project deletion succeeds only on `DELETED` and every attempt reuses one key

*For any* generated sequence of `stepDeletion` inputs that starts with `confirm` and continues with `deleteResult` and `pollResult` values (`ProjectDeletionRecord` with `status` `DELETING`, `DELETED` or `FAILED`, and `ok: false` results with any error code including `PROJECT_HAS_ACTIVE_RUNS` and `PROJECT_DELETION_FAILED`) and `retry` inputs:

- every `sendDelete` effect carries the `confirm` Idempotency_Key;
- a `schedulePoll` effect with `ms = 5000` follows exactly the successful results whose record is `DELETING`;
- `finish` happens exactly once, and only right after a successful result whose record is `DELETED`;
- a `FAILED` record or an `ok: false` result moves to `failed` with a Correlation_Id and no `finish`;
- `retry` moves from `failed` to `deleting` with a `sendDelete`, and is ignored in every other phase.

Target: `stepDeletion`, `failureAsClientError`. **Validates: Requirements 21.5, 21.6, 21.7, 21.8**

### Property 40: The typed project name never leaves the dialog

*For any* generated project name and typed text, driving the Delete_Project_Dialog model through typing, confirm, generated deletion results, retry, cancel and close, with spies on `localStorage`, `sessionStorage`, the App_Event_Bus, the Api_Client cache keys and requests, and the Client_Logger sink, no recorded write, key, URL, header, body or log line contains the typed text when it is not also a substring of fixed catalog text or of the generated IDs. The project name reaches the server only as the `projectId` path parameter.

Target: `DeleteProjectDialog` model with injected spies. **Validates: Requirements 21.11**

## Error Handling

### Error categories and user-facing outcomes

| Situation | Detection | User sees | Logged (`failureCategory`) |
|---|---|---|---|
| `/config.json` missing, unreachable, invalid | `loadRuntimeConfig` | "SimTJ City is not configured for this environment.", no route (13.3) | `CONFIG_INVALID` + HTTP status |
| Callback `error=access_denied` | `classifyCallback` | 1.7 text + Correlation_Id on `/sign-in` | `AUTH_ACCESS_DENIED` |
| Other callback error, cancel, missing pending, state mismatch | `classifyCallback` | 1.6 text + Correlation_Id | `AUTH_CALLBACK_FAILED` (reason code only) |
| Token exchange fails (network, 4xx, invalid tokens) | `completeCallback` | 1.6 text + Correlation_Id, signed out | `AUTH_EXCHANGE_FAILED` + status or `TokenRejectReason` |
| Refresh fails | refresh task | announce "Your session ended. Sign in again.", `/sign-in` with return target (2.3) | `TOKEN_REFRESH_FAILED` |
| API `UNAUTHENTICATED` (envelope or gateway 401) | Api_Client | same as refresh failure (3.5) | `SESSION_ENDED_BY_API` |
| Revoke fails at sign-out | `signOut` | nothing; logout redirect still happens (2.6) | `TOKEN_REVOKE_FAILED` |
| Current_Role `null` | `deriveCurrentRole` | No_Role_Page (17.15) | `NO_ROLE` (once per session) |
| Route Permission denied | `decideRoute` | Not_Found_Page (17.13) | none |
| Project `NOT_FOUND` / `FORBIDDEN` | `ProjectContext` | 7.4 text | none |
| Response fails its contract | Api_Client | Error_Presenter for `VALIDATION_ERROR` + reference (5.2) | `RESPONSE_INVALID` + endpoint id |
| Request fails its contract | Api_Client | field errors next to inputs (5.8) | none |
| Retryable error after 3 retries; network failure | Api_Client | Error_Presenter message + "Try again" | `API_RETRY_EXHAUSTED` + code |
| Unknown error code | `classifyErrorBody` | "Something went wrong." + reference (6.5) | `UNKNOWN_ERROR_CODE` |
| `FORBIDDEN` on an allowed action | caller | `FORBIDDEN` message, no success indicator (17.23) | `FORBIDDEN_AFTER_ALLOWED` + endpoint id |
| Feature chunk fails to load | Feature_Boundary | "This view failed to load." + Retry + reference (4.6) | `CHUNK_LOAD_FAILED` |
| Feature throws during render | Feature_Boundary | "This view failed." + "Reload view" + reference (12.2) | `RENDER_ERROR` + `errorName` |
| Bus payload fails its guard | App_Event_Bus | nothing; the event is dropped | `EVENT_PAYLOAD_INVALID` + name (4.5) |
| Map style fails / no WebGL2 | Map_Provider | "Map tiles could not be loaded." + reference (8.6) / `map.webglUnavailable` | `MAP_STYLE_FAILED` + status / `WEBGL_UNAVAILABLE` |
| CSP violation | `securitypolicyviolation` listener | nothing | `CSP_VIOLATION` + directive and blocked origin only |
| Members: 200, `USER_NOT_ALLOWLISTED`/`NOT_FOUND`, `AMBIGUOUS_EMAIL` | Members_Page | 18.12, 18.13, 18.14 texts | none |
| Users: 200 / `ROLE_CONFLICT`, `LAST_ADMIN` | Users_Page | 19.10, 19.18 texts, row unchanged | none |
| Realtime_Controller chunk fails to load or `start` throws | Realtime_Host | nothing new; the route content stays usable and no `LIVE` label appears (20.9) | `REALTIME_HOST_START_FAILED` + `runId` + Correlation_Id |
| `DELETE /projects/{projectId}` returns `409 PROJECT_HAS_ACTIVE_RUNS` | Delete_Project_Dialog | WS-19 text + reference + "Try again" (21.8) | none (server logs it) |
| Deletion record `FAILED`, `PROJECT_DELETION_FAILED`, or any other error while deleting | Delete_Project_Dialog | Error_Presenter text for the code + reference + "Try again" with the same Idempotency_Key, no announcement (21.8) | `PROJECT_DELETE_FAILED` + code + `projectId` |
| Deletion status stays `DELETING` (stale worker, geo 29.25) | Delete_Project_Dialog | "Deleting project…" until the page closes (WS-17) | none |

### Rules

- **Fail closed.** No branch shows partial data after an error. Data reaches components only from `ApiResult.ok === true`. `applyRowResult` and `useAction` make it structural (12.3, 17.23, 18.21, 19.21).
- **One reference per failure.** Each failure has one Correlation_Id: the server envelope's when present, otherwise the request's or the attempt's. The user sees it and the Client_Logger records it.
- **No internal detail.** The UI never renders a server `message`, a stack, a URL with a key or a token (15.14, 12.4). Log entries pass `sanitizeEntry`.
- **Retries are safe.** Only `retryable: true` codes retry, and every write retry carries the same Idempotency_Key, so the server deduplicates (5.5). Callers can cancel with `AbortSignal`.
- **Callback recovery.** Any failure in `/auth/callback` leaves the user on `/sign-in` with the "Sign in with email" button. Nothing is stored that could break the next attempt.

## Testing Strategy

### Layers

| Layer | Runner | Scope |
|---|---|---|
| Property tests (Properties 1 to 40) | Vitest + fast-check, jsdom, `pnpm test` | the pure functions named per property; fakes for fetch, clock, random, storage and history |
| Unit and component tests | Vitest + Testing Library, jsdom, `pnpm test` | per requirement: one happy path, one invalid input asserting the documented code or message, edge cases (missing field, duplicate idempotency key, unauthorized, malformed payload, timeout) |
| Fixture boundary tests | Vitest + MSW (Node interceptors), `pnpm test` | the Api_Client against `packages/contracts/fixtures` valid and invalid documents, the routes of the endpoint table, and recorded gateway bodies (`401 {"message":"Unauthorized"}`, `429 {"message":"Too Many Requests"}`, `503`). The Auth_Module against recorded Cognito token, refresh and revoke responses, including `invalid_grant` |
| Browser tests (WS-8) | Vitest browser mode, Chromium, `pnpm --filter @simtj/web test:browser` | axe-core on `/sign-in`, `/projects`, the Layout_Shell, the Members_Page, the Users_Page (list, form, open dialog) and the open Delete_Project_Dialog in each Supported_Locale (10.6, 15.20, 18.22, 19.23, 21.12). The 15.19 layout test at 1,280 px using `buildLongestCatalog` and `findLayoutDefects`. Focus order, skip link and route focus (10.1 to 10.3). Dialog focus containment and return (18.19, 18.20, 19.19, 19.20, 21.9, 21.10). `MapProvider` with a local style fixture: attribution visible, no service worker, `caches.keys()` empty (8.3, 8.4) |
| Build and lint checks | `pnpm build`, `pnpm lint`, `pnpm typecheck` | `check-bundle.mjs` on the real `dist/` (13.4, 16.2, 16.3). A manifest test that each Feature_Module is its own chunk (4.1). ESLint fixture files under `apps/web/eslint-fixtures/` that must fail: a cross-feature import, a JSX literal, `aria-label="x"`, `document.title = 'x'`, `t('a') + n` (4.3, 15.5, 15.11). A grep test that `src/**` declares no `ROLES`, permission list or grant table (17.8) |

Selected example tests per requirement:

- **1:** one button and no `input` element on `/sign-in` (1.1, 1.4); "Signed in with email code" shown for `managedLogin` and absent for `sessionHook` (1.17, 1.18); `history.replaceState` called without `code`/`state` (1.11); es-MX button text (1.20).
- **2:** a fake clock reaches `exp − 300` and one refresh is sent with no reload (2.1); refresh `invalid_grant` → session-ended path (2.3); revoke rejects → logout URL still navigated (2.6).
- **3, 17:** loading state renders no outlet (3.4); a refresh fixture with a changed `cognito:groups` → role announcement, cache cleared, project list refetched, Not_Found_Page for a now-denied route, No_Role_Page for `null` (17.17 to 17.21).
- **7:** the G2 gate as a fixture test: a Scenario Runner fixture sees only the projects the fixture API returns for that user, and an Admin fixture sees all (7.1, 7.7).
- **9, 15.16:** the Label_Bar renders each 15.15 label in each Locale and the test compares it to the approved literal.
- **13:** missing, 404, non-JSON and invalid configs each render only the config error page (13.3).
- **16:** a `build:test` bundle exposes `window.__simtjSessionHook`, accepts E2E_Client tokens signed by a test issuer fixture and rejects a Public_Client token (16.1, 16.4, 16.5). The production bundle has no hook (16.2).
- **17.10:** `ROUTE_PERMISSION_TABLE` equals the 17.10 mapping literally, with the live route on `run.replay` and no `scenarios` entry.
- **18.13, 19.10:** MSW fixtures for `404 USER_NOT_ALLOWLISTED`, `404 NOT_FOUND`, a 200 reply to `POST /admin/users` and `409 ROLE_CONFLICT` each show the required text.
- **20:** `RealtimeHostMount` is mounted once and survives five route changes (20.1). A `simtj-player` fixture on `/runs/:runId/live` renders the `realtime` route and no controller starts (20.10). A rejecting loader leaves the route content mounted (20.9). An ESLint fixture importing `features/realtime/model/*` from `src/app` fails (20.8). Both catalog files hold `realtime.openReplay` and `realtime.liveNotConnected` with the 20.13 values. `run-state-guard.prerequisite.test.ts` imports `RunStateSnapshotSchema` from `shared/events/run-state-snapshot.ts` and fails naming X-13 while it is missing; once present, the `realtime.runState` guard accepts a valid snapshot and `null` and rejects a snapshot with an extra `token` key (4.7).
- **15.21:** both catalog files hold every `EVALUATION_KEYS` entry, `evaluation.requestNotAllowed` equals "Your role can't request AI evaluations." / "Tu rol no puede solicitar evaluaciones de IA.", and `FEATURE_NAMESPACES` includes `evaluation`.
- **21:** "Delete project" exists for Admin and is absent for the other three Roles, with no `DELETE` request sent (21.1, 21.2). The dialog shows the 21.3 text, the recovery note with 30 days for `envName: dev` and 90 for `demo`, the input and both actions (21.3, WS-18). An MSW flow 202 → `DELETING` → `DELETED` with a fake clock polls at 5 s, navigates to `/projects`, clears the cache and announces "Project deleted." (21.6, 21.7). `409 PROJECT_HAS_ACTIVE_RUNS` shows the WS-19 text and "Try again" re-sends the same `Idempotency-Key` (21.8). Every 21.x key exists in both catalog files (21.13).

### Property test configuration

- Library: `fast-check` from the pnpm catalog. Budget: 100 runs from root `vitest.setup.ts` (`fc.configureGlobal`). No test overrides `numRuns`, except Properties 9, 10 and 11, which enumerate their full input space with `fc.constantFrom` over a precomputed list and additionally assert the full enumeration in one loop.
- Each test is named `Property N: <title>` and carries the tag comment `// Feature: web-shell-auth, Property N: <property text>` and `Validates: Requirements X.Y`.
- Generators stay inside `Contract_Constants` bounds (for example `MAX_EMAIL_LENGTH`, `MAX_NAME_LENGTH`, `MAX_FIELD_ERRORS`, `MAX_TELEMETRY_VEHICLES`), so no generated payload is rejected for size alone.
- Clocks, randomness and `fetch` are injected. No test reads wall-clock time or the network.
- A shrunk counterexample is committed as an example test once fixed.

### Environment-dependent checks (dev, human-run, results recorded in the PR)

| Check | Record |
|---|---|
| Real Managed_Login sign-in with an allowlisted SES-verified address, in `es-MX` (`lang=es`) and `en-US` (`lang=en`) | pass/fail, screenshot as support only |
| Non-allowlisted email: whether Cognito redirects back with `error=access_denied` or stays on the login page (A-02) | observed behavior |
| Browser `POST /oauth2/revoke` succeeds from the web origin (CORS) | status, or the CORS error |
| Zero CSP violations across sign-in, project picker, editor map load and playback map load with terrain | count from the `CSP_VIOLATION` log |
| MapTiler style, glyphs, sprites and terrain TileJSON load under the origin-restricted key; terrain `encoding` matches | pass/fail, TileJSON `encoding` value |
| Measured: entry chunk size (gzip), time from navigation to first route render, and time from callback to `/projects` | numbers with browser, machine and network stated |
| Members_Page full allowlist load (WS-4, 20-page cap) | pages and ms at the dev pool size |

Performance numbers here are hypotheses until recorded. None is asserted as met.

## Cross-spec gaps found

| ID | Owner | Gap | Proposed resolution |
|---|---|---|---|
| G-1 | `data-contracts` | Named page contracts for `GET /projects`, `/members` and `/admin/users` (`ProjectPage`, `AllowlistUserPage`; `/members` now uses `ProjectMemberListResponse`, G5) and `CreateMembershipRequest` are not yet in the registry (geo X-03). `ROLE_CONFLICT` is missing from `ERROR_CODES` (geo X-05). | Add them in one contracts PR. Until then, `shell-endpoints.ts` cannot compile its page responses. |
| G-2 | `data-contracts` | `PRECOMPUTED` is only in the backlog. `LIVE`/`REPLAY` are UI labels with no constant. | Add `PRECOMPUTED` to `constants/labels.ts`. The shell switches to it and deletes the local ID. |
| G-3 | `data-contracts`, `infrastructure-security` | Runtime_Config has no contract (G-06). Infra requirement 21.16 still names `apiUrl` and lists neither `cognitoRegion` nor `terrainSourceUrl`, while the infra design writes both. **`envName` part resolved by A-19.** | Amend 21.16 to the WS-1 field list. Optionally move `RuntimeConfigSchema` to `@simtj/contracts` so the Web_Stack validates what it writes. |
| G-4 | `geospatial-persistence` | **Resolved (G5, A-13, A-21, A-25).** Members carry `email`, `displayName` and `role` as `ProjectMemberView`, and 18.13 and 19.10 name the real codes. | — |
| G-5 | `scenario-comparison` | **Resolved (A-22, A-23).** The Banned_Wording_List lives in `shared/i18n/banned-wording.ts`, and there is no Scenarios tab, so no `scenarios` entry is needed. | `scenario-comparison` imports the list from `shared/` and supplies its phrases through a serialized PR. |
| G-6 | `realtime-mqtt` | A-11 asks for the Caller_Role "from the access token". The shell exposes the Current_Role from the ID token, which carries the same value (A-15), plus `getAccessToken()`. The 13.4 bundle check forbids region literals, so an AWS SDK in the browser would fail `pnpm build`. **Live route guard resolved by A-24:** it is `run.replay`, and the old `realtime.liveUnavailableForRole` text is replaced by the stored run status view. | Use `useCurrentRole()` and `getAccessToken()`. Build the WSS URL from `iotEndpoint` and `envName`, with authorizer name `simtj-<env>-authorizer`, using an MQTT client that bundles no AWS region table. |
| G-7 | `3d-playback`, `2d-editor` | Both use "Session_Role" for the Current_Role. They need the label slot API, the `simtj-terrain` source ID, `map.view` bounds and the `editor.runGate` shape exactly as in the event map. | Adopt the names in "App_Event_Bus shapes". Terminology alignment only. |
| G-8 | `integrated-e2e` | The Session_Hook is `window.__simtjSessionHook.establish(...)` in a `build:test` bundle in `dist-test/`. Refresh and logout use the E2E_Client ID. The suite must serve `dist-test/` with its own `config.json`. | Record in `integrated-e2e` design. |
| G-9 | `infrastructure-security` | CI must run `pnpm --filter @simtj/web test:browser` with Chromium installed (WS-8). The repository secret scan should call `apps/web/scripts/scan-secrets.mjs` or an equivalent rule (8.2). New catalog entries `react-router`, `maplibre-gl`, `msw`, `axe-core`, `@vitest/browser-playwright`, `jsdom`, `@testing-library/*` and `eslint-plugin-react` belong in the root pnpm catalog. | One root-manifest PR and one CI PR by `infra-agent`. |
| G-10 | `ai-planning-agent`, `ai-evaluation-agent` | A-10 (`locale` on product agent requests) is still open. | Add `locale: Locale` to both request contracts. The shell supplies `useLocale()`. |
| G-11 | `realtime-mqtt` | **Resolved (2026-10-31, A-27).** `realtime-mqtt` adopted the host-facing `createRealtimeController: RealtimeControllerFactory` returning `{ start, stop }` (WS-16), the handle type is `start(target?: { projectId; runId })` (X-12), and `realtime-agent` supplies `RunStateSnapshotSchema` in `shared/events/run-state-snapshot.ts` (X-13). | The shell consumes the export and the schema after they merge; the runtime check in `registry.ts` and the null-only guard cover the interval. |
| G-12 | `infrastructure-security`, `data-contracts` | The recovery-window days (30 `dev`, 90 `demo`) in WS-18 copy the Artifact_Bucket lifecycle setting. No contract constant or Runtime_Config field carries them, so the shell keeps `RECOVERY_WINDOW_DAYS` keyed by `envName`. | Keep the constant and add a CDK assertion that the lifecycle values equal it, or add a constant to `@simtj/contracts` that both read. |
| G-13 | `web-shell-auth` requirements | 21.3 says "It can't be undone." while the G6 ruling makes stored files recoverable by an operator. WS-18 adds the recovery note as a second paragraph. | Confirm the WS-18 text, or amend 21.3 to name the note. |
| G-14 | `scenario-comparison` | **Resolved (2026-10-31, A-27; `scenario-comparison` G-12, SC-13).** The Report_Panel needs a shell `evaluation` namespace. It is in `FEATURE_NAMESPACES` with every key of `EVALUATION_KEYS` (15.21). Open: the `es-MX` values of `evaluation.label` and `evaluation.inProgress` await user review. | `comparison-agent` sends the values by request; `web-shell-agent` merges them in the serialized catalog PR. |

## Risks and Mitigations

| ID | Risk | Mitigation |
|---|---|---|
| R-01 | Tokens in memory are lost on reload and in new tabs (requirements R-01). | The Managed_Login session cookie makes the redirect return without a new code. The return path is preserved. Callback-to-`/projects` time is measured in `dev`. |
| R-02 | `COGNITO_CLIENT_ID` and `AWS_ACCOUNT_ID` patterns are generic and may flag minified library strings. | The scanner reports the file and offset. Reviewed false positives go in `scripts/bundle-allowlist.json` with a reason. Property 26 keeps detection exact. |
| R-03 | Shared files (`event-map.ts`, catalog files, `shell-endpoints.ts`) bottleneck four feature agents. | Feature endpoints are declared inside each feature. Event map and slots land early. WS-5 offers per-namespace files if catalog PRs queue up. |
| R-04 | `React.lazy` caches a rejected import, so Retry would rethrow. | `retryableLazy.reset()` builds a new lazy component. A browser test simulates a failed chunk, then a successful retry. |
| R-05 | Native `<dialog>` and `showModal` are only partly supported in jsdom. | Dialog focus tests run in browser mode (WS-8). jsdom tests cover the request logic only. |
| R-06 | MapTiler's terms may require its logo for some plans. | Check the account plan at implementation. If a logo is needed, `MapAttribution` adds it from `api.maptiler.com` (allowed by `img-src`). |
| R-07 | A non-allowlisted user may stay on the Managed_Login with no redirect (A-02), so 1.7 never shows. | Recorded as an environment-dependent check. If confirmed, a requirements change can add guidance text to the Sign_In_Page. |
| R-08 | Cognito revoke may not allow cross-origin calls. | 2.6 already tolerates failure. Sessions still end at refresh-token expiry (`refreshTokenValidityHours`). The `dev` check records the result. |
| R-09 | A role changed by an Admin stays in the token for up to 60 minutes (requirements R-07). | The server re-checks every request. The shell updates at the next refresh (Properties 9 to 11, 17.17 to 17.21). |
| R-10 | Long `es-MX` strings may break the 1,280 px header. | The 15.19 layout test uses the longest value per key and fails on truncation or overlap. |
