# Requirements Document

## Introduction

The web shell is the React 18 + TypeScript (strict) single-page application frame that every SimTJ City feature runs inside. It signs the user in with Amazon Cognito, protects routes, hosts the editor, playback, realtime and comparison feature modules without letting them import each other, and provides the shared API client, map setup, truthfulness labels, accessibility plumbing and runtime configuration those features consume. It does not implement any feature UI.

- **Owner:** `web-shell-agent`
- **Owned paths:** `apps/web/src/app/**`, `apps/web/src/shared/**`, `apps/web/*` config files
- **Consumes read-only:** `packages/contracts` (Zod schemas, `ErrorEnvelope`, error code table, label constants), the Cognito user pool and app client outputs of the Auth_Stack, the CDK context key `webOrigins`, the Fallback_Flag, `design/DESIGN.md`
- **Depends on:** `data-contracts`, `infrastructure-security`
- **AI-DLC wave:** Wave 2. Exit gate G2: a signed-in user sees only their own projects.
- **Merge rule:** `apps/web/src/shared/**`, `apps/web/src/app/**` and `apps/web/*` config are shared files. One open PR at a time, serialized merge; `packages/contracts` changes merge first and this spec rebases on them.
- **Language:** All user-facing text is internationalized in `es-MX` and `en-US` (Requirement 15). Every quoted UI string in this document is the `en-US` Message_Catalog value; the matching `es-MX` value exists in the same catalog key and is not repeated inline.

**Out of scope:**

- The 2D editor UI (`2d-editor`), the 3D playback UI (`3d-playback`), the realtime MQTT subscription UI and topic authorization (`realtime-mqtt`), and the comparison UI (`scenario-comparison`).
- The Cognito user pool, app client, hosted UI domain, callback URL registration and IAM (`infrastructure-security`, Auth_Stack).
- Server-side project ownership enforcement and the project API handlers (`geospatial-persistence`, `services/api`).
- Contract definitions and the error code enum (`data-contracts`).
- Mobile and tablet layouts (out of MVP scope per `product.md`).

## Glossary

- **Web_Shell**: The application frame under `apps/web/src/app/` and `apps/web/src/shared/`: routing, providers, auth, layout and shared services.
- **Auth_Module**: The part of the Web_Shell under `apps/web/src/app/auth/` that runs the Cognito sign-in, token refresh and sign-out flows.
- **Token_Store**: The in-memory holder of the current ID, access and refresh tokens inside the Auth_Module.
- **Route_Guard**: The Web_Shell component that blocks protected routes until the Auth_Module reports an authenticated session.
- **Layout_Shell**: The persistent page frame (header, navigation, label bar, live region, main content outlet) rendered on every authenticated route.
- **Feature_Module**: One of the four lazily loaded modules under `apps/web/src/features/`: `editor`, `playback`, `realtime`, `comparison`.
- **Feature_Boundary**: The React error boundary the Web_Shell wraps around each Feature_Module.
- **App_Event_Bus**: The typed state and event channel defined in `apps/web/src/shared/` through which Feature_Modules exchange information.
- **Api_Client**: The typed HTTP client in `apps/web/src/shared/api/` used by every Feature_Module to call SimTJ City APIs.
- **Error_Presenter**: The Web_Shell function that converts an `ErrorEnvelope` into user-facing copy.
- **Project_Picker**: The Web_Shell view that lists the signed-in user's projects and sets the active project.
- **Map_Provider**: The shared MapLibre GL JS map setup in `apps/web/src/shared/map/` that Feature_Modules mount layers on.
- **Label_Bar**: The persistent Layout_Shell region that displays truthfulness labels.
- **Live_Region**: The single ARIA live region in the Layout_Shell for status announcements.
- **Runtime_Config**: The JSON document `config.json` served next to the deployed bundle, holding `apiBaseUrl`, `cognitoRegion`, `cognitoUserPoolId`, `cognitoClientId`, `cognitoDomain`, `iotEndpoint`, `tileStyleUrl`, `tileApiKey`, `tileAttribution` and `fallbackMode`.
- **Client_Logger**: The Web_Shell logging utility in `apps/web/src/shared/logging/`.
- **Fallback_Flag**: The SSM parameter `/simtj/<env>/demo/fallbackMode` with value `off` or `precomputed`, surfaced to the browser as `fallbackMode` in Runtime_Config.
- **Correlation_Id**: A UUID v4 sent in the `X-Correlation-Id` header and echoed in `ErrorEnvelope.correlationId`.
- **Idempotency_Key**: A UUID v4 sent in the `Idempotency-Key` header on write requests.
- **Project**: The top-level private container of study areas, scenarios, scenario versions and runs, as defined by the `Project` Contract.
- **Edge / junction**: SUMO network terms used in code; UI copy uses "road segment" and "intersection" (glossary exception 1).
- **I18n_Module**: The Web_Shell internationalization module in `apps/web/src/shared/i18n/` that selects the active Locale, resolves Message_Catalog keys and provides locale-aware formatting through `Intl`.
- **Message_Catalog**: The set of message files in `apps/web/src/shared/i18n/`, one per Supported_Locale, sharing a single key set, with keys grouped by namespace (shell namespaces plus one namespace per Feature_Module: `editor`, `playback`, `realtime`, `comparison`).
- **Locale**: A BCP 47 language tag identifying the language and regional formatting of the UI.
- **Supported_Locales**: The two Locales the Web_Shell ships: `es-MX` (default) and `en-US`.
- **Banned_Wording_List**: As defined in `scenario-comparison`: the constant list of causal and predictive phrases forbidden in user-visible copy.

## Requirements

### Requirement 1: Cognito sign-in with Authorization Code and PKCE (REQ-WEB-SHELL-AUTH-01, P0)

**User Story:** As a planner, I want to sign in with my SimTJ City account, so that only I can reach my projects.

#### Acceptance Criteria

1. WHEN an unauthenticated user selects "Sign in", THE Auth_Module SHALL redirect to the Cognito hosted UI at `cognitoDomain` using the OAuth 2.0 Authorization Code grant with PKCE, `code_challenge_method=S256`, a code verifier of 43 to 128 characters, and a `state` value of at least 128 random bits (decision D-03).
2. WHEN Cognito redirects back with `code` and `state`, THE Auth_Module SHALL exchange the code at the Cognito token endpoint with the stored code verifier and place the returned tokens in the Token_Store.
3. IF the returned `state` differs from the stored value, or the redirect carries an `error` parameter, THEN THE Auth_Module SHALL discard the response, keep the user signed out, and show "Sign-in failed. Try again." with the Correlation_Id of the attempt.
4. THE Auth_Module SHALL hold the Token_Store contents in JavaScript memory only, and SHALL write no token to `localStorage`, `sessionStorage`, IndexedDB, cookies or the URL.
5. THE Auth_Module SHALL keep the PKCE code verifier and `state` in `sessionStorage` only between the redirect and the code exchange, and SHALL delete both immediately after the exchange succeeds or fails.
6. WHEN the code exchange completes, THE Auth_Module SHALL remove `code` and `state` from the browser URL with `history.replaceState`.
7. THE Auth_Module SHALL use only the public app client ID from Runtime_Config and SHALL send no client secret.
8. THE Auth_Module SHALL render every quoted string in this requirement from the Message_Catalog, where the quoted text is the `en-US` value and an `es-MX` value exists for the same key (Requirement 15).

### Requirement 2: Session refresh and sign-out (REQ-WEB-SHELL-AUTH-02, P0)

**User Story:** As a planner, I want my session to stay valid while I work and to end cleanly when I sign out, so that I am not interrupted and no one else can reuse my session.

#### Acceptance Criteria

1. WHEN the access token is within 300 seconds of its `exp` claim, THE Auth_Module SHALL request new tokens from the Cognito token endpoint with the refresh token, without a page reload.
2. WHILE a token refresh is in flight, THE Api_Client SHALL hold outgoing requests and send them with the new access token once the refresh completes, issuing at most one refresh request at a time.
3. IF a token refresh fails, THEN THE Auth_Module SHALL clear the Token_Store, announce "Your session ended. Sign in again." in the Live_Region, and route to the sign-in page while preserving the requested path as a return target.
4. WHEN the page is reloaded, THE Auth_Module SHALL start with an empty Token_Store and obtain a session only through a new Cognito redirect.
5. WHEN the user selects "Sign out", THE Auth_Module SHALL clear the Token_Store, clear the App_Event_Bus state and the Api_Client response cache, revoke the refresh token at the Cognito revocation endpoint, and redirect to the Cognito logout endpoint.
6. IF the refresh token revocation request fails during sign-out, THEN THE Auth_Module SHALL still clear all local state and complete the logout redirect.

### Requirement 3: Protected routing (REQ-WEB-SHELL-AUTH-03, P0)

**User Story:** As a planner, I want every project page to require sign-in, so that project data is never shown to an unauthenticated visitor.

#### Acceptance Criteria

1. THE Route_Guard SHALL protect every route except `/sign-in`, `/auth/callback` and `/signed-out`.
2. WHEN an unauthenticated user requests a protected route, THE Route_Guard SHALL redirect to `/sign-in` and store the requested path, restricted to same-origin relative paths, as the return target.
3. IF a stored return target is absolute, protocol-relative or points to another origin, THEN THE Route_Guard SHALL discard the target and route to `/projects` after sign-in.
4. WHILE the Auth_Module is resolving the callback or a refresh, THE Route_Guard SHALL render a loading state and SHALL render no protected content.
5. IF the Api_Client receives an `ErrorEnvelope` with code `UNAUTHENTICATED`, THEN THE Route_Guard SHALL apply the session-ended behavior of Requirement 2, criterion 3.

### Requirement 4: Layout shell and lazily loaded feature modules (REQ-WEB-SHELL-AUTH-04, P0)

**User Story:** As a feature developer, I want a shell that hosts my feature module in isolation, so that features can be built in parallel without breaking each other.

#### Acceptance Criteria

1. THE Web_Shell SHALL load each Feature_Module through `React.lazy` and a dynamic `import()` so that each Feature_Module is emitted as its own build chunk.
2. THE Web_Shell SHALL mount Feature_Modules on the routes `/projects/:projectId/editor`, `/projects/:projectId/playback`, `/projects/:projectId/runs/:runId/live` and `/projects/:projectId/comparison`.
3. THE Web_Shell SHALL configure an ESLint `no-restricted-imports` rule that fails `pnpm lint` when a file under `apps/web/src/features/<a>/` imports from `apps/web/src/features/<b>/` for any `<b>` different from `<a>`.
4. THE Web_Shell SHALL define the App_Event_Bus in `apps/web/src/shared/` with a typed event map, and Feature_Modules SHALL exchange information only through that event map and shared app state.
5. WHEN an App_Event_Bus event payload fails its declared type guard at runtime, THE App_Event_Bus SHALL drop the event and log the event name and a `EVENT_PAYLOAD_INVALID` category through the Client_Logger.
6. IF a Feature_Module chunk fails to load, THEN THE Feature_Boundary SHALL show "This view failed to load." with a "Retry" action and the Correlation_Id, and THE Layout_Shell SHALL remain usable.

### Requirement 5: Typed API client with contract validation (REQ-WEB-SHELL-AUTH-05, P0)

**User Story:** As a feature developer, I want one API client that validates every response and attaches the required headers, so that features never act on malformed data or untraceable requests.

#### Acceptance Criteria

1. THE Api_Client SHALL validate every response body against the Zod schema exported by `packages/contracts` for that endpoint before returning the data to the caller.
2. IF a response body fails schema validation, THEN THE Api_Client SHALL return a client-side error with code `VALIDATION_ERROR`, `retryable: false` and the request's Correlation_Id, and SHALL return none of the unvalidated data.
3. THE Api_Client SHALL send `Authorization: Bearer <access token>` on every request to `apiBaseUrl`.
4. THE Api_Client SHALL send a new Correlation_Id in `X-Correlation-Id` on every request, or reuse the Correlation_Id supplied by the caller.
5. THE Api_Client SHALL send an Idempotency_Key on every `POST`, `PUT`, `PATCH` and `DELETE` request, and SHALL reuse the same Idempotency_Key when retrying that request.
6. WHEN a response carries an `ErrorEnvelope` with `retryable: true`, THE Api_Client SHALL retry at most 3 times with exponential backoff starting at 500 ms with full jitter.
7. IF a response carries an `ErrorEnvelope` with `retryable: false`, THEN THE Api_Client SHALL return the error to the caller without retrying.
8. THE Api_Client SHALL validate request bodies against the matching `packages/contracts` schema and SHALL reject an invalid request body before sending.
9. THE Api_Client SHALL import every request and response type from `packages/contracts` and SHALL declare no shared shape locally.

### Requirement 6: Error presentation (REQ-WEB-SHELL-AUTH-06, P0)

**User Story:** As a planner, I want errors explained in words I understand with a reference I can report, so that I know what went wrong and support can trace it.

#### Acceptance Criteria

1. THE Error_Presenter SHALL map each `ErrorEnvelope.code` in the `packages/contracts` enum to a fixed user-facing message defined in one table in `apps/web/src/shared/`.
2. THE Error_Presenter SHALL display `correlationId` with every error message as "Reference: <correlationId>".
3. THE Error_Presenter SHALL use "road segment" and "intersection" in user-facing copy and SHALL contain no occurrence of "edge" or "junction" in user-facing strings.
4. WHEN an `ErrorEnvelope` carries `fieldErrors`, THE Error_Presenter SHALL show each entry next to the field named by `path`, or in a list when no field matches.
5. IF an `ErrorEnvelope.code` is not in the enum known to the bundle, THEN THE Error_Presenter SHALL show "Something went wrong." with the Correlation_Id.
6. WHERE `retryable` is `true`, THE Error_Presenter SHALL offer a "Try again" action; WHERE `retryable` is `false`, THE Error_Presenter SHALL offer no retry action.
7. THE Error_Presenter SHALL take every message in this requirement from the Message_Catalog, where the quoted text is the `en-US` value and an `es-MX` value exists for the same key (Requirement 15, criterion 14).

### Requirement 7: Project list and picker (REQ-WEB-SHELL-AUTH-07, P0)

**User Story:** As a planner, I want to see and open only my own projects, so that my work stays private.

#### Acceptance Criteria

1. WHEN an authenticated user opens `/projects`, THE Project_Picker SHALL request the project list through the Api_Client and display only the projects returned for the signed-in user.
2. THE Project_Picker SHALL send no user identifier other than the access token, relying on server-side authorization in `services/api` for ownership filtering.
3. WHEN the user selects a project, THE Project_Picker SHALL set the active `projectId` in shared app state and navigate to `/projects/:projectId`.
4. IF a request for `/projects/:projectId` returns `FORBIDDEN` or `NOT_FOUND`, THEN THE Project_Picker SHALL show "Project not found or not available to you." and display no project data.
5. WHEN the project list is empty, THE Project_Picker SHALL show an empty state that states the user has no projects yet.
6. WHEN a user signs out and a different user signs in within the same tab, THE Project_Picker SHALL display no project from the previous user's list.

### Requirement 8: Shared map setup with licensed tiles and attribution (REQ-WEB-SHELL-AUTH-08, P0)

**User Story:** As a planner, I want a map with correct attribution, so that the tool honors OSM and tile provider licenses.

#### Acceptance Criteria

1. THE Map_Provider SHALL read `tileStyleUrl` and `tileApiKey` from Runtime_Config at runtime.
2. THE Web_Shell repository files SHALL contain no tile API key, and the CI secret scan SHALL fail the build when a tile key pattern appears under `apps/web/`.
3. THE Web_Shell SHALL register no service worker or Cache Storage entry that stores vector tiles.
4. THE Map_Provider SHALL display, at all times while the map is visible, the attribution "© OpenStreetMap contributors" with a link to `https://www.openstreetmap.org/copyright` and the `tileAttribution` text from Runtime_Config.
5. THE Map_Provider SHALL render map coordinates in WGS84 with `[longitude, latitude]` ordering.
6. IF the tile style request fails, THEN THE Map_Provider SHALL show "Map tiles could not be loaded." with the Correlation_Id and keep non-map controls usable.

### Requirement 9: Persistent truthfulness labels (REQ-WEB-SHELL-AUTH-09, P0)

**User Story:** As a planner, I want the tool to always show what kind of data I am looking at, so that I never mistake simulated output for observed city conditions.

#### Acceptance Criteria

1. THE Label_Bar SHALL display the label "SYNTHETIC DEMAND" with the text "Traffic demand is synthetic, not observed" on every authenticated route.
2. WHILE a view displays run results, metrics, trajectories or comparisons, THE Label_Bar SHALL display the label "SIMULATED" with the text "Simulation output, not observed congestion".
3. WHERE `fallbackMode` in Runtime_Config equals `precomputed`, THE Label_Bar SHALL display the label "PRECOMPUTED" with the text "Showing a precomputed demo run, not a live simulation" on every authenticated route.
4. THE Label_Bar SHALL expose a slot through the App_Event_Bus in which the `playback` and `realtime` Feature_Modules set the `LIVE` or `REPLAY` label.
5. THE Label_Bar SHALL render labels as text with a text-to-background contrast ratio of at least 4.5:1, and SHALL keep labels visible with no dismiss control.
6. THE Label_Bar SHALL take the label identifiers `SIMULATED` and `SYNTHETIC_DEMAND` from the `packages/contracts` label constants.
7. THE Label_Bar SHALL render each quoted label and explanatory text in this requirement from the Message_Catalog, where the quoted text is the `en-US` value and the approved `es-MX` value of Requirement 15, criterion 15 exists for the same key.

### Requirement 10: Accessibility of essential paths (REQ-WEB-SHELL-AUTH-10, P0)

**User Story:** As a keyboard or screen-reader user, I want to sign in, pick a project and move between views, so that I can use the tool without a mouse.

#### Acceptance Criteria

1. THE Layout_Shell SHALL make sign-in, sign-out, the Project_Picker, primary navigation and every Error_Presenter action operable with the keyboard alone, in a focus order matching visual order.
2. THE Layout_Shell SHALL provide a "Skip to main content" link as the first focusable element.
3. WHEN the route changes, THE Layout_Shell SHALL move focus to the main heading of the new view and update `document.title` to the view name.
4. THE Layout_Shell SHALL contain exactly one Live_Region with `aria-live="polite"`, and THE Web_Shell SHALL expose an `announce(message)` function in `apps/web/src/shared/` that Feature_Modules use for status announcements.
5. THE Layout_Shell SHALL show a visible focus indicator with a contrast ratio of at least 3:1 against adjacent colors (WCAG 2.2 SC 2.4.11 and 1.4.11).
6. WHEN the automated accessibility check (axe-core) runs on `/sign-in`, `/projects` and the Layout_Shell, THE Web_Shell SHALL report zero WCAG 2.2 AA violations.

### Requirement 11: Desktop-only layout notice (REQ-WEB-SHELL-AUTH-11, P1)

**User Story:** As a planner on a small screen, I want to be told the tool needs a wider window, so that I am not shown a broken layout.

#### Acceptance Criteria

1. WHILE the viewport width is below 1,280 CSS pixels, THE Layout_Shell SHALL show the notice "SimTJ City needs a window at least 1,280 pixels wide." above the main content.
2. WHILE the viewport width is below 1,280 CSS pixels, THE Layout_Shell SHALL keep sign-out reachable.
3. WHEN the viewport width reaches 1,280 CSS pixels or more, THE Layout_Shell SHALL remove the notice.
4. THE Layout_Shell SHALL render the notice of criterion 1 from the Message_Catalog, where the quoted text is the `en-US` value and an `es-MX` value exists for the same key, with the number formatted per Requirement 15, criterion 11.

### Requirement 12: Feature error boundaries and no fabricated success (REQ-WEB-SHELL-AUTH-12, P0)

**User Story:** As a planner, I want a failing view to say it failed, so that I never act on a result that does not exist.

#### Acceptance Criteria

1. THE Web_Shell SHALL wrap each Feature_Module in its own Feature_Boundary.
2. IF a Feature_Module throws during render, THEN THE Feature_Boundary SHALL replace only that Feature_Module with "This view failed." plus a Correlation_Id and a "Reload view" action.
3. IF a Feature_Module throws during render, THEN THE Feature_Boundary SHALL show no success indicator, no cached result and no placeholder metric for that view.
4. WHEN a Feature_Boundary catches an error, THE Client_Logger SHALL record the Feature_Module name, Correlation_Id and error category, without the stack trace's local file paths or any token.

### Requirement 13: Runtime configuration (REQ-WEB-SHELL-AUTH-13, P0)

**User Story:** As an operator, I want one bundle to run in any environment from a deployed config file, so that no environment value or secret is baked into the build.

#### Acceptance Criteria

1. WHEN the Web_Shell starts, THE Web_Shell SHALL fetch `/config.json` from its own origin before rendering any route.
2. THE Web_Shell SHALL validate Runtime_Config against a strict schema that requires every Runtime_Config field, requires `apiBaseUrl`, `cognitoDomain` and `tileStyleUrl` to be `https` URLs, and restricts `fallbackMode` to `off` or `precomputed`.
3. IF `/config.json` is missing, unreachable or fails validation, THEN THE Web_Shell SHALL render "SimTJ City is not configured for this environment." with error category `CONFIG_INVALID` and render no route.
4. THE production bundle SHALL contain no Cognito IDs, API URLs, IoT endpoints, tile keys, AWS account IDs or region literals, verified by a build-time check that fails `pnpm build` on a match.
5. THE Web_Shell SHALL contain no client secret, AWS access key or other credential in the bundle or in Runtime_Config.
6. THE Web_Shell SHALL read the AWS region only from `cognitoRegion` in Runtime_Config.

### Requirement 14: Sanitized client logging (REQ-WEB-SHELL-AUTH-14, P1)

**User Story:** As an operator, I want client logs that help diagnose failures without leaking user data, so that troubleshooting stays safe.

#### Acceptance Criteria

1. THE Client_Logger SHALL emit structured entries containing `level`, `event`, `correlationId`, `route`, `projectId`, `scenarioVersionId`, `runId`, `durationMs` and `failureCategory` where known.
2. THE Client_Logger SHALL redact values of fields named `authorization`, `token`, `idToken`, `accessToken`, `refreshToken`, `code`, `code_verifier`, `state`, `email`, `prompt` and `tileApiKey` to the string `[REDACTED]`.
3. THE Client_Logger SHALL redact any string matching the JWT pattern `^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$` in any field.
4. THE Client_Logger SHALL truncate free-text values to 256 characters.
5. WHERE the build mode is production, THE Client_Logger SHALL drop `debug` level entries.

### Requirement 15: Internationalization, English and Spanish (REQ-WEB-SHELL-AUTH-15, P0)

**User Story:** As a planner in Tijuana, I want every screen, dialog and message in Spanish or English, so that I can use the tool in the language I work in without losing any meaning.

#### Acceptance Criteria

1. THE I18n_Module SHALL load the Message_Catalog from `apps/web/src/shared/i18n/`, with one file per Supported_Locale and one identical key set across both files.
2. THE Message_Catalog SHALL hold a non-empty `es-MX` value and a non-empty `en-US` value for every key.
3. WHEN `pnpm test` runs, THE I18n_Module catalog check SHALL fail the test run if any key is missing from one Supported_Locale, present in only one Supported_Locale, or has an empty or whitespace-only value in either Supported_Locale.
4. THE Web_Shell SHALL take every user-visible string under `apps/web/src/app/**`, `apps/web/src/shared/**` and `apps/web/src/features/**` from the Message_Catalog, including labels, buttons, dialogs, confirmations, toasts, empty states, error messages, Live_Region announcements, `document.title`, `aria-label` and `aria-description` values.
5. WHEN `pnpm lint` runs, THE Web_Shell lint configuration SHALL fail the lint run on any hard-coded JSX text node, or any string literal in `aria-label`, `aria-description`, `title`, `alt` or `placeholder` attributes or in a `document.title` assignment, in files under `apps/web/src/app/**`, `apps/web/src/shared/**` and `apps/web/src/features/**`.
6. THE Message_Catalog SHALL reserve one namespace per Feature_Module (`editor`, `playback`, `realtime`, `comparison`), each owned and populated by that Feature_Module's development agent, and THE catalog check of criterion 3 SHALL validate every namespace.
7. WHEN the Web_Shell starts, THE I18n_Module SHALL select the active Locale as the saved preference in `localStorage` key `simtj.locale` if that value is a Supported_Locale; otherwise the first entry of `navigator.languages` whose primary language subtag is `es` (mapped to `es-MX`) or `en` (mapped to `en-US`); otherwise `es-MX`.
8. THE Layout_Shell SHALL show a visible language switcher in its header listing both Supported_Locales by their native names ("Español", "English"), operable with the keyboard alone and exposing the active Locale to assistive technology.
9. WHEN the user selects a Locale in the language switcher, THE I18n_Module SHALL re-render all Web_Shell and Feature_Module text in the selected Locale without a page reload and without discarding unsaved editor state.
10. WHEN the active Locale changes, THE I18n_Module SHALL store the Locale in `localStorage` key `simtj.locale`, storing no other value under that key, and SHALL set the `lang` attribute of the `<html>` element to the active Locale.
11. THE I18n_Module SHALL format every displayed number, decimal, percentage and unit value through `Intl.NumberFormat` for the active Locale, and THE lint configuration of criterion 5 SHALL fail on concatenation of a number with a catalog string.
12. THE I18n_Module SHALL format every displayed date and time through `Intl.DateTimeFormat` for the active Locale, using the explicit time zone `America/Tijuana` wherever a simulated clock label shows wall-clock time.
13. THE Web_Shell SHALL keep API request and response payloads, identifiers, Client_Logger entries and stored artifacts locale-independent, with no translated value and no locale-formatted number or date in any of them.
14. THE Error_Presenter SHALL map each `ErrorEnvelope.code` to a Message_Catalog key with values in both Supported_Locales, and SHALL show the server-supplied `message` text in no primary user-facing copy.
15. THE Message_Catalog SHALL hold these fixed approved truthfulness label values in the shell `labels` namespace: `SYNTHETIC DEMAND` / `DEMANDA SINTÉTICA`, `SIMULATED` / `SIMULADO`, `LIVE` / `EN VIVO`, `REPLAY` / `REPETICIÓN`, `PRECOMPUTED` / `PRECALCULADO` (`en-US` / `es-MX`), each with explanatory text in both Supported_Locales that states the same limitation as the `en-US` text of Requirement 9.
16. WHEN `pnpm test` runs, THE Label_Bar test SHALL render each truthfulness label of criterion 15 in each Supported_Locale and fail if the rendered label differs from the approved value.
17. THE Message_Catalog SHALL use this terminology table in user-facing copy (`en-US` / `es-MX`): road segment / tramo vial, intersection / intersección, scenario version / versión de escenario, patch set / conjunto de cambios, run / corrida, baseline / línea base, candidate / candidato; code, types and Client_Logger entries SHALL keep `edge` and `junction`.
18. WHEN `pnpm test` runs, THE I18n_Module copy check SHALL fail the test run if any `en-US` value contains a Banned_Wording_List phrase or any `es-MX` value contains one of the Spanish equivalents "reducirá", "mejorará", "aumentará", "causa", "provocado por", "predice", "garantiza" or "demuestra", matched case-insensitively.
19. WHEN the layout test renders `/sign-in`, `/projects` and the Layout_Shell at a viewport width of 1,280 CSS pixels using, for each key, the longer of the two Supported_Locale values, THE Layout_Shell SHALL show sign-in, sign-out, the language switcher, primary navigation, Project_Picker entries, Error_Presenter actions and Label_Bar labels without truncation, clipping or overlap.
20. WHEN the automated accessibility check (axe-core) of Requirement 10, criterion 6 runs, THE Web_Shell SHALL run the check once per Supported_Locale and report zero WCAG 2.2 AA violations in each.

## Assumptions and open decisions

- A-01: Identity provider is Amazon Cognito user pools per default decision D-03; the Auth_Stack exposes the user pool ID, app client ID and hosted UI domain as outputs written into `config.json` at deploy time.
- A-02: Tokens in memory mean every page reload requires a Cognito redirect. If the Cognito hosted UI session cookie is still valid, the redirect returns without a password prompt. Confirm this reload behavior is acceptable.
- A-03: The Cognito app client is a public client with refresh token revocation enabled and a callback URL of `<webOrigin>/auth/callback`; this must be configured by `infrastructure-security` (request via `infrastructure/cdk/REQUESTS.md`).
- A-04: `fallbackMode` reaches the browser through `config.json` written at deploy time from the Fallback_Flag; changing the flag requires redeploying `config.json`, not the bundle.
- A-05: The minimum supported desktop width is 1,280 CSS pixels; confirm against `design/DESIGN.md`.
- A-06: The project list endpoint path and response contract are defined by `geospatial-persistence` and `data-contracts`; this spec consumes them unchanged.
- A-07: Client logs go to the browser console in MVP; shipping them to a backend collector needs a new ADR.
- A-08: The tile provider is not yet chosen. `tileApiKey` is a public, domain-restricted browser key; a key that must stay secret would need a proxy, which is out of scope.
- A-09: A fluent `es-MX` speaker reviews every `es-MX` Message_Catalog value, including the truthfulness labels and the terminology table, before release.
- A-10: Product agent narrative text (planning agent rationale, evaluation agent report) follows the request Locale. This needs a `locale` field restricted to Supported_Locales in the planning and evaluation request contracts; request to `contracts-agent` (`data-contracts`) and to the `ai-planning-agent` and `ai-evaluation-agent` specs.
- A-11: Requirements are authoritative over the mockups. The mockups in `design/screens/` show look, feel and layout only; their Spanish UI copy is placeholder and is not the approved Message_Catalog. Where a mockup and a requirement disagree on text, terminology, labels or behavior, the requirement wins.
- A-12: The Spanish equivalents in Requirement 15, criterion 18 must also be added to the Banned_Wording_List (`scenario-comparison`) and the Prediction_Wording_List (`ai-evaluation-agent`) so that every banned-wording check covers both Locales; request to `comparison-agent` and `evaluation-agent`.

## Risks

- R-01: In-memory tokens are lost on reload and across tabs, which can feel like frequent sign-outs. Mitigation: rely on the Cognito hosted UI session (A-02) and preserve the return path.
- R-02: A domain-restricted tile key is still visible in the browser and can be scraped. Mitigation: provider-side referrer restriction and usage alerts.
- R-03: Shared files under `apps/web/src/shared/` and `apps/web/src/app/` are a merge bottleneck for four feature agents. Mitigation: land the App_Event_Bus, Api_Client and Label_Bar slot early and change them through serialized PRs.
- R-04: Contract changes in `packages/contracts` can break response validation at runtime. Mitigation: the Api_Client fails closed with `VALIDATION_ERROR` and the shell rebases after each contracts merge.
- R-05: Silent refresh racing parallel requests can send expired tokens. Mitigation: single-flight refresh in Requirement 2, criterion 2.
- R-06: Translation drift can weaken a truthfulness label, for example an `es-MX` edit that drops "no observada" or turns SIMULADO into wording that implies observed data. Mitigation: fixed approved values in Requirement 15, criterion 15, the exact-match label test of criterion 16, and es-MX review under A-09 for any change to the `labels` namespace.
