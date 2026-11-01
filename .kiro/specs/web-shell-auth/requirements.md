# Requirements Document

## Introduction

The web shell is the React 18 + TypeScript (strict) single-page application frame that every SimTJ City feature runs inside. It signs the user in with Amazon Cognito, protects routes, hosts the editor, playback, realtime and comparison feature modules without letting them import each other, and provides the shared API client, map setup, truthfulness labels, accessibility plumbing and runtime configuration those features consume. It does not implement any feature UI.

- **Owner:** `web-shell-agent`
- **Owned paths:** `apps/web/src/app/**`, `apps/web/src/shared/**`, `apps/web/*` config files
- **Consumes read-only:** `packages/contracts` (Zod schemas, `ErrorEnvelope`, error code table, label constants, Role, Permission, Permission_Matrix, Authorizer, Role_Resolver), `docs/ACCESS_CONTROL.md` (decision D-06), the project and membership API of `geospatial-persistence` (Requirements 8 and 22), the Cognito user pool and app client outputs of the Auth_Stack, the CDK context key `webOrigins`, the Fallback_Flag, `design/DESIGN.md`
- **Depends on:** `data-contracts`, `infrastructure-security`
- **AI-DLC wave:** Wave 2. Exit gate G2: a signed-in user sees only their own projects. Under D-06 this reads: an Admin sees every project, and every other role sees only the projects it is a member of.
- **Merge rule:** `apps/web/src/shared/**`, `apps/web/src/app/**` and `apps/web/*` config are shared files. One open PR at a time, serialized merge; `packages/contracts` changes merge first and this spec rebases on them.
- **Language:** All user-facing text is internationalized in `es-MX` and `en-US` (Requirement 15). Every quoted UI string in this document is the `en-US` Message_Catalog value; the matching `es-MX` value exists in the same catalog key and is not repeated inline.

**Out of scope:**

- The 2D editor UI (`2d-editor`), the 3D playback UI (`3d-playback`), the realtime MQTT subscription UI, the Realtime_Controller code and topic authorization (`realtime-mqtt`), and the comparison UI (`scenario-comparison`). The Web_Shell only hosts the Realtime_Controller through the Realtime_Host (Requirement 20).
- The project deletion API, its cascade over S3 and DynamoDB, and its deletion status (`geospatial-persistence`). The Web_Shell provides only the Admin UI of Requirement 21.
- The Cognito user pool, app client, managed login domain, callback URL registration and IAM (`infrastructure-security`, Auth_Stack).
- Server-side role and membership enforcement, the project and membership API handlers, and the Pre_Token_Trigger that writes `cognito:groups` (`geospatial-persistence`, `services/api`). The Web_Shell only hides or disables controls; the server is the enforcement point.
- Role, Permission, Permission_Matrix and Authorizer definitions (`data-contracts`). The Cognito groups, the Managed_Login `EMAIL_OTP` configuration, SES email sending and the trigger wiring (`infrastructure-security`).
- The Allowlist_API handlers that create, change, disable and enable users in Cognito and revoke their sessions (`geospatial-persistence`, `services/api`).
- Rendering or disabling feature-level edit, run and comparison controls inside each Feature_Module (`2d-editor`, `3d-playback`, `realtime-mqtt`, `scenario-comparison`); those modules call the Permission_Check this spec provides.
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
- **Runtime_Config**: The JSON document `config.json` served next to the deployed bundle, holding `apiBaseUrl`, `envName` (the Environment name defined by `infrastructure-security`, used by `realtime-mqtt` to build topics), `cognitoRegion`, `cognitoUserPoolId`, `cognitoClientId`, `cognitoDomain`, `iotEndpoint`, `tileStyleUrl`, `tileApiKey`, `tileAttribution`, `fallbackMode`, `emailSandbox` (boolean, `true` while Amazon SES is in the sandbox) and the optional `terrainSourceUrl` (an `https` URL of the MapTiler terrain RGB TileJSON consumed by `3d-playback`; absent means no terrain, decision D-13).
- **Client_Logger**: The Web_Shell logging utility in `apps/web/src/shared/logging/`.
- **Fallback_Flag**: The SSM parameter `/simtj/<env>/demo/fallbackMode` with value `off` or `precomputed`, surfaced to the browser as `fallbackMode` in Runtime_Config.
- **Correlation_Id**: A UUID v4 sent in the `X-Correlation-Id` header and echoed in `ErrorEnvelope.correlationId`.
- **Idempotency_Key**: A UUID v4 sent in the `Idempotency-Key` header on write requests.
- **Project**: The top-level private container of study areas, scenarios, scenario versions and runs, as defined by the `Project` Contract.
- **Edge / junction**: SUMO network terms used in code; UI copy uses "road segment" and "intersection" (glossary exception 1).
- **I18n_Module**: The Web_Shell internationalization module in `apps/web/src/shared/i18n/` that selects the active Locale, resolves Message_Catalog keys and provides locale-aware formatting through `Intl`.
- **Message_Catalog**: The set of message files in `apps/web/src/shared/i18n/`, one per Supported_Locale, sharing a single key set, with keys grouped by namespace (shell namespaces plus one namespace per Feature_Module: `editor`, `playback`, `realtime`, `comparison`, plus the shell-owned `evaluation` namespace for the Report_Panel).
- **Report_Panel**: As defined in `scenario-comparison` (Requirement 17, SC-13): the evaluation report view beside the displayed comparison, rendered by the `comparison` Feature_Module with strings from the `evaluation` namespace.
- **RunStateSnapshotSchema**: The strict Zod schema of the `realtime.runState` App_Event_Bus state, defined by `realtime-mqtt` and supplied by `realtime-agent` in `apps/web/src/shared/events/run-state-snapshot.ts`: `{ runId, displayedState, connection }` or `null`, carrying no token, URL, client ID, S3 key or email (X-13).
- **Locale**: A BCP 47 language tag identifying the language and regional formatting of the UI.
- **Supported_Locales**: The two Locales the Web_Shell ships: `es-MX` (default) and `en-US`.
- **Banned_Wording_List**: The constant list of causal and predictive phrases forbidden in user-visible copy. It lives in `apps/web/src/shared/i18n/`, owned by this spec; `scenario-comparison` specifies its phrase set and every Feature_Module imports it from there.
- **Realtime_Host**: The Web_Shell shared app service in `apps/web/src/shared/` that lazily loads the `realtime` Feature_Module's Realtime_Controller and starts or stops it for the active route's `runId`.
- **Realtime_Controller**: As defined in `realtime-mqtt`: the headless entry point of the `realtime` Feature_Module that runs the MQTT connection, event validation and ordering, the `LIVE` label and the `realtime.*` App_Event_Bus events without rendering UI. `realtime-agent` owns its code.
- **Active_Run_Id**: The `runId` of the current route, taken from the `:runId` path parameter of `/projects/:projectId/runs/:runId/live` or the `runId` query parameter of `/projects/:projectId/playback`, or none.
- **Delete_Project_Dialog**: The Admin-only confirmation dialog through which an Admin deletes a project (Requirement 21).
- **Sign_In_Page**: The public Web_Shell view at `/sign-in` that offers the single "Sign in with email" button.
- **Managed_Login**: The Cognito managed login pages at `cognitoDomain`, where the user enters their email and the one-time code that Cognito emails (`EMAIL_OTP` in the `USER_AUTH` flow); the only interactive sign-in path for users (decision D-03, updated; `docs/ACCESS_CONTROL.md`).
- **Allowlist**: The set of users an Admin has created in the Cognito user pool, each with exactly one Role; only allowlisted emails receive a one-time code (`docs/ACCESS_CONTROL.md`).
- **Allowlist_API**: The Admin-only user management API of `geospatial-persistence` that lists allowlisted users, adds a user with one Role, changes a Role, and disables (revoking sessions) or enables a user.
- **Users_Page**: The Admin-only Web_Shell view at `/admin/users` that lists and manages the Allowlist through the Allowlist_API (Requirement 19).
- **Public_Client**: As defined in `infrastructure-security`: the Cognito app client used by the web app in every Environment, Managed_Login email one-time code sign-in through the Authorization Code grant only, no client secret.
- **E2E_Client**: As defined in `infrastructure-security`: the Cognito app client `simtj-dev-e2e`, created only in `dev`, through which the `integrated-e2e` test identities sign in as native Cognito users.
- **Session_Hook**: A test-only Auth_Module entry point, requested by `integrated-e2e`, that accepts Cognito tokens obtained through the E2E_Client and establishes the in-memory session (Requirement 16).
- **Test_Build_Flag**: The explicit build-time flag that includes the Session_Hook in a build; production builds are made without the Test_Build_Flag.
- **User_Sub**: As defined in `infrastructure-security`: the Cognito `sub` claim, a provider-independent, immutable identifier per user pool user.
- **Account_Menu**: The Layout_Shell header menu that holds the signed-in user's name, email, role name, sign-in method indicator, the Admin-only "Users" link and the "Sign out" action.
- **Role**, **Permission**, **Permission_Matrix**, **Authorizer**, **Role_Resolver**, **Write_Permission**, **Project_Membership**: As defined in `.kiro/specs/data-contracts/requirements.md` (D-06). The Authorizer is `authorize({ role, permission, isProjectMember, isRunCreator })`; Role wire values are `simtj-admin`, `simtj-scenario-admin`, `simtj-scenario-runner` and `simtj-player`.
- **Current_Role**: The single Role read by the Auth_Module from the `cognito:groups` claim of the current ID token, exposed read-only in shared app state, or `null` when the token carries no valid Role.
- **Permission_Check**: The function `can(permission, context?)` exported from `apps/web/src/shared/` that returns the Authorizer result for the Current_Role; `context` optionally carries `isRunCreator`. It is a UI hint only.
- **Primary_Navigation**: The Layout_Shell tab bar of an open project: "Overview", "Plan (2D)", "Simulate (3D)", "Compare" and "Members". A "Scenarios" tab is added only when a requirement defines its view.
- **Route_Permission_Table**: The constant in `apps/web/src/app/` that maps each project route and Primary_Navigation tab to the one Permission it requires.
- **No_Role_Page**: The Web_Shell view shown to an authenticated user whose Current_Role is `null`.
- **Not_Found_Page**: The Web_Shell view shown for an unknown route or a route the Current_Role cannot use, with the heading "Page not found."
- **Members_Page**: The Admin-only Web_Shell view at `/projects/:projectId/members` that lists, adds and removes project members through the membership API of `geospatial-persistence` Requirement 22, adding only Allowlist users. The `GET /projects/{projectId}/members` response carries `email`, `displayName` and `role` per member, read server-side from Cognito (G5).
- **Visible_Project**: As defined in `geospatial-persistence`: for Admin, any existing project; for every other Role, a project with a Project_Membership item for the user.

## Requirements

### Requirement 1: Cognito sign-in with an emailed one-time code, Authorization Code and PKCE (REQ-WEB-SHELL-AUTH-01, P0)

**User Story:** As a planner, I want to sign in with my email and a one-time code sent to it, so that only people an Admin has added to the Allowlist can reach my projects and SimTJ City holds no password for me (decision D-03, updated).

#### Acceptance Criteria

1. THE Sign_In_Page SHALL show exactly one sign-in button, "Sign in with email", and no other sign-in control.
2. WHEN an unauthenticated user selects "Sign in with email", THE Auth_Module SHALL redirect to the Managed_Login authorize endpoint at `cognitoDomain` using the OAuth 2.0 Authorization Code grant with PKCE, `code_challenge_method=S256`, a code verifier of 43 to 128 characters, and a `state` value of at least 128 random bits.
3. THE Sign_In_Page SHALL render the sign-in button as a native `button` element that is reachable with the Tab key, activates on Enter and Space, and has an accessible name equal to its visible label.
4. THE Sign_In_Page and THE Auth_Module SHALL contain no sign-in email input, no one-time code input, no password input and no sign-up, password sign-in or password reset flow, so that the user enters the email and the one-time code only on the Managed_Login.
5. WHEN Cognito redirects back to `/auth/callback` with `code` and `state`, THE Auth_Module SHALL exchange the code at the Cognito token endpoint with the stored code verifier and place the returned tokens in the Token_Store.
6. IF the redirect to `/auth/callback` carries an `error` parameter other than the access error of criterion 7, including a user cancellation, THEN THE Auth_Module SHALL discard the response, keep the user signed out, and show "Sign-in was cancelled or failed. Try again." with the Correlation_Id of the attempt on the Sign_In_Page.
7. IF the redirect to `/auth/callback` carries the access error `error=access_denied`, including a sign-in refused because the email is not on the Allowlist or the user is disabled, THEN THE Auth_Module SHALL discard the response, keep the user signed out, and show "We couldn't sign you in. If you should have access, ask your administrator to add your email." with the Correlation_Id of the attempt on the Sign_In_Page.
8. IF the returned `state` differs from the stored value, THEN THE Auth_Module SHALL discard the response, keep the user signed out, and show the message of criterion 6 with the Correlation_Id of the attempt.
9. THE Auth_Module SHALL hold the Token_Store contents in JavaScript memory only, and SHALL write no token to `localStorage`, `sessionStorage`, IndexedDB, cookies or the URL.
10. THE Auth_Module SHALL keep the PKCE code verifier and `state` in `sessionStorage` only between the redirect and the code exchange, and SHALL delete both immediately after the exchange succeeds or fails.
11. WHEN the code exchange completes, THE Auth_Module SHALL remove `code` and `state` from the browser URL with `history.replaceState`.
12. THE Auth_Module SHALL use only the Public_Client ID from Runtime_Config and SHALL send no client secret.
13. THE Web_Shell SHALL use User_Sub as the only user identity key in client state, including App_Event_Bus state, Api_Client cache keys and any `localStorage` or `sessionStorage` key, and SHALL use no email, name or Cognito username as an identity key.
14. THE Account_Menu SHALL be the only Web_Shell location that displays the signed-in user's own name and email, both read from the ID token.
15. THE Api_Client SHALL send no name, email or Cognito username as an identifier of the signed-in user in any request path, query string, header or body; the only emails the Api_Client sends are the target email in the `POST /projects/{projectId}/members` body of Requirement 18 and the target email in the Allowlist_API add-user body of Requirement 19.
16. THE Client_Logger SHALL write no user name, email or Cognito username value in any log entry.
17. WHILE the session was established through the Managed_Login, THE Account_Menu SHALL show "Signed in with email code" (P1).
18. WHILE the session was established through the Session_Hook of Requirement 16, THE Account_Menu SHALL show no sign-in method indicator (P1).
19. THE Auth_Module SHALL leave the entry, expiry and retry of the emailed one-time code to the Managed_Login, so that an expired or wrong code is reported on the Managed_Login and produces no Web_Shell error message.
20. THE Auth_Module SHALL render every quoted string in this requirement from the Message_Catalog, where the quoted text is the `en-US` value and an `es-MX` value exists for the same key, with the `es-MX` button value "Iniciar sesión con correo electrónico" (Requirement 15).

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
7. THE App_Event_Bus SHALL use the RunStateSnapshotSchema as the type guard of the `realtime.runState` state, so that criterion 5 drops any `realtime.runState` payload that is not `null` or a `{ runId, displayedState, connection }` object, including any payload carrying a token, URL, client ID, S3 key or email (X-13, A-27).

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

**User Story:** As a planner, I want to see and open only the projects my role and memberships allow, so that project work stays private (D-06).

#### Acceptance Criteria

1. WHEN an authenticated user opens `/projects`, THE Project_Picker SHALL request the project list through the Api_Client and display only the projects returned for the signed-in user.
2. THE Project_Picker SHALL send no user identifier or Role other than the access token, relying on server-side authorization in `services/api` for role and membership filtering.
3. WHEN the user selects a project, THE Project_Picker SHALL set the active `projectId` in shared app state and navigate to `/projects/:projectId`.
4. IF a request for `/projects/:projectId` returns `FORBIDDEN` or `NOT_FOUND`, THEN THE Project_Picker SHALL show "Project not found or not available to you." and display no project data.
5. WHILE the Current_Role is `simtj-admin` and the project list is empty, THE Project_Picker SHALL show the empty state "No projects yet. Create the first one."
6. WHEN a user signs out and a different user signs in within the same tab, THE Project_Picker SHALL display no project from the previous user's list.
7. WHILE the Current_Role is `simtj-admin`, THE Project_Picker SHALL display every project returned by `GET /projects` and a "Create project" control.
8. WHILE the Current_Role is `simtj-scenario-admin`, `simtj-scenario-runner` or `simtj-player`, THE Project_Picker SHALL render no "Create project" control.
9. WHILE the Current_Role is not `simtj-admin` and the project list is empty, THE Project_Picker SHALL show the empty state "You aren't a member of any project yet. Ask your administrator to add you."
10. WHEN an Admin submits the "Create project" control with a `name` valid against the project creation request Contract, THE Project_Picker SHALL send `POST /projects` through the Api_Client and, on success, navigate to `/projects/:projectId` of the created project.
11. IF `POST /projects` returns an `ErrorEnvelope`, THEN THE Project_Picker SHALL show the Error_Presenter message, add no project to the list, and keep the entered `name` in the form.
12. THE Project_Picker SHALL render every quoted string in this requirement from the Message_Catalog, where the quoted text is the `en-US` value and an `es-MX` value exists for the same key (Requirement 15).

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
2. THE Web_Shell SHALL validate Runtime_Config against a strict schema that requires every Runtime_Config field except the optional `terrainSourceUrl`, requires `apiBaseUrl`, `cognitoDomain` and `tileStyleUrl` to be `https` URLs, requires `terrainSourceUrl`, when present, to be an `https` URL, restricts `fallbackMode` to `off` or `precomputed`, and requires `emailSandbox` to be a boolean, and requires `envName` to be one of the Environment names defined by `infrastructure-security`.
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
21. THE Message_Catalog SHALL hold a shell-owned `evaluation` namespace, listed with the Feature_Module namespaces of criterion 6 and validated by the catalog check of criterion 3, containing every Report_Panel key supplied by `comparison-agent`, including `evaluation.requestNotAllowed` with the values "Your role can't request AI evaluations." / "Tu rol no puede solicitar evaluaciones de IA." (`en-US` / `es-MX`) (SC-13, A-27).

### Requirement 16: Test-only session hook (REQ-WEB-SHELL-AUTH-16, P0)

**User Story:** As the `integrated-e2e` integration owner, I want a test-only way to give the web app a session from E2E_Client tokens, so that end-to-end tests can run signed in without an interactive Managed_Login email code sign-in, while production builds carry no such entry point.

#### Acceptance Criteria

1. WHERE the build is made with the Test_Build_Flag, THE Auth_Module SHALL expose the Session_Hook, which accepts an ID token, an access token and a refresh token obtained through the E2E_Client and places them in the Token_Store.
2. WHERE the build is made without the Test_Build_Flag, THE Web_Shell SHALL exclude the Session_Hook code from the build output.
3. WHEN `pnpm build` produces the production build, THE Web_Shell build check SHALL fail `pnpm build` if the Session_Hook symbol name or the Test_Build_Flag name appears in any production output file.
4. WHEN the Session_Hook receives tokens, THE Auth_Module SHALL validate the issuer against the user pool of `cognitoRegion` and `cognitoUserPoolId`, the ID token audience or access token `client_id` against the E2E_Client ID, and the `exp` claim of each token, applying the same checks as the `/auth/callback` flow of Requirement 1.
5. IF any token passed to the Session_Hook fails the validation of criterion 4, THEN THE Auth_Module SHALL reject the tokens, leave the Token_Store empty, and keep the user signed out.
6. THE Session_Hook SHALL hold accepted tokens in the Token_Store in JavaScript memory only, and SHALL write no token to `localStorage`, `sessionStorage`, IndexedDB, cookies or the URL.
7. THE Web_Shell SHALL enable the Session_Hook only through the Test_Build_Flag at build time, so that no Runtime_Config field, URL parameter, URL fragment or `localStorage` value enables the Session_Hook.

### Requirement 17: Role-aware shell (REQ-WEB-SHELL-AUTH-17, P0)

**User Story:** As a signed-in user, I want the shell to show my role and offer only the views and actions my role allows, so that I am not led into actions the server will refuse (D-06).

#### Acceptance Criteria

1. WHEN the Token_Store receives an ID token, THE Auth_Module SHALL set the Current_Role to the single value of the `cognito:groups` claim when that claim holds exactly one value and that value is a Role wire value.
2. IF the ID token `cognito:groups` claim is absent, empty, holds more than one value, or holds a value that is not a Role wire value, THEN THE Auth_Module SHALL set the Current_Role to `null`.
3. THE Auth_Module SHALL read the Current_Role only from the validated ID token, and SHALL read no Role from Runtime_Config, the URL, `localStorage`, `sessionStorage` or any API response.
4. THE Web_Shell SHALL expose the Current_Role in shared app state as a read-only value with no setter available to Feature_Modules.
5. THE Permission_Check SHALL return the `allowed` value of the Authorizer called with `role` set to the Current_Role, the given `permission`, `isProjectMember` set to `true` only while the active `projectId` was returned by `GET /projects` for the signed-in user or `GET /projects/{projectId}` for the active `projectId` returned HTTP 200, and `isRunCreator` from `context` (default `false`).
6. WHILE the Current_Role is `null`, THE Permission_Check SHALL return `false` for every Permission.
7. FOR ALL Role, Permission, `isProjectMember` and `isRunCreator` combinations, THE Permission_Check SHALL return the same grant as the Permission_Matrix of `packages/contracts` (model-based property test that enumerates every combination).
8. THE Web_Shell SHALL import the Permission_Matrix and the Authorizer from `packages/contracts` and SHALL declare no local copy of any role, permission or grant table.
9. THE Account_Menu SHALL show the role name of the Current_Role from the Message_Catalog `roles` namespace, with these values (`en-US` / `es-MX`): `simtj-admin` Admin / Administrador, `simtj-scenario-admin` Scenario Admin / Administrador de escenarios, `simtj-scenario-runner` Scenario Runner / Ejecutor de escenarios, `simtj-player` 3D Player / Reproductor 3D.
10. THE Route_Permission_Table SHALL map Primary_Navigation tabs and routes as follows: "Overview" to `project.view`, "Plan (2D)" and `/projects/:projectId/editor` to `project.view`, "Simulate (3D)" and `/projects/:projectId/playback` to `run.replay`, `/projects/:projectId/runs/:runId/live` to `run.replay`, "Compare" and `/projects/:projectId/comparison` to `comparison.view`, and "Members" and `/projects/:projectId/members` to `project.members.manage`.
11. THE Primary_Navigation SHALL render only the tabs whose Route_Permission_Table Permission the Permission_Check allows for the Current_Role.
12. FOR ALL Roles, THE Primary_Navigation SHALL render exactly the tab set that the Permission_Matrix allows, so that the `simtj-player` Role sees "Overview", "Plan (2D)", "Simulate (3D)" and "Compare" and no "Members" tab (model-based property test over every Role).
13. IF the user navigates directly to a project route whose Route_Permission_Table Permission the Permission_Check denies, THEN THE Web_Shell SHALL render the Not_Found_Page, mount no Feature_Module for that route, and send no API request for that route's data.
14. THE Message_Catalog SHALL hold a `permissions` namespace with one explanation per Write_Permission for Feature_Modules to show next to a disabled control, including "Your role can't edit scenarios.", "Your role can't run simulations.", "Your role can't create comparisons." and "Your role can't request evaluations."
15. WHILE the Current_Role is `null`, THE Web_Shell SHALL render the No_Role_Page with "Your account has no SimTJ City role. Ask your administrator." on every protected route, with the Account_Menu "Sign out" action and the language switcher available.
16. WHILE the Current_Role is `null`, THE Web_Shell SHALL send no project, study area, scenario, run or membership API request and SHALL display no project data.
17. WHEN a token refresh returns an ID token whose Current_Role differs from the previous Current_Role, THE Auth_Module SHALL update the Current_Role in shared app state without a page reload, and THE Primary_Navigation, Account_Menu and every Permission_Check caller SHALL re-render with the new Current_Role.
18. WHEN the Current_Role changes at token refresh, THE Web_Shell SHALL announce "Your role changed to <role name>." in the Live_Region.
19. WHEN the Current_Role changes at token refresh and the current route's Route_Permission_Table Permission is denied for the new Current_Role, THE Web_Shell SHALL replace the route content with the Not_Found_Page.
20. WHEN the Current_Role changes at token refresh, THE Api_Client SHALL clear its response cache and THE Project_Picker SHALL request the project list again.
21. WHEN the Current_Role changes from a Role to `null` at token refresh, THE Web_Shell SHALL clear project data from the App_Event_Bus state and render the No_Role_Page.
22. WHEN the user signs out, THE Auth_Module SHALL reset the Current_Role to `null` as part of clearing local state under Requirement 2, criterion 5.
23. IF the API returns `FORBIDDEN` for an action that the Permission_Check allowed, THEN THE Error_Presenter SHALL show the `FORBIDDEN` message and THE Web_Shell SHALL show no success indicator for that action.
24. THE Web_Shell SHALL render every quoted string in this requirement from the Message_Catalog, where the quoted text is the `en-US` value and an `es-MX` value exists for the same key (Requirement 15).

### Requirement 18: Project members screen (REQ-WEB-SHELL-AUTH-18, P0)

**User Story:** As an Admin, I want to see, add and remove the members of a project, so that each Scenario Admin, Scenario Runner and 3D Player reaches only the projects I assign (D-06).

#### Acceptance Criteria

1. WHILE the Current_Role is `simtj-admin`, THE Web_Shell SHALL serve the Members_Page at `/projects/:projectId/members` and show the "Members" tab in the Primary_Navigation.
2. IF a user whose Current_Role is not `simtj-admin` requests `/projects/:projectId/members`, THEN THE Web_Shell SHALL render the Not_Found_Page and send no request to any `/projects/{projectId}/members` endpoint.
3. WHEN an Admin opens the Members_Page, THE Members_Page SHALL request `GET /projects/{projectId}/members` through the Api_Client and list each returned member with the `displayName`, `email` and `role` fields of the response, the role shown by its `roles` namespace name of Requirement 17, criterion 9, and `addedAt` formatted under Requirement 15, criterion 12.
4. IF a member entry returned by the API carries no display name or email, THEN THE Members_Page SHALL show the member's `userSub` in place of the missing value.
5. IF a member entry returned by the API carries no role, THEN THE Members_Page SHALL show "Role not available" for that member.
6. WHEN the `GET /projects/{projectId}/members` response carries a `nextCursor`, THE Members_Page SHALL show a "Load more" action that requests the next page with that cursor.
7. WHEN the project has no members, THE Members_Page SHALL show "This project has no members yet."
8. THE Members_Page SHALL provide an "Add member" form with a list of enabled Allowlist users who are not yet members, loaded from the Allowlist_API, and one email input with the visible label "Email", and a submit button "Add member".
9. WHEN the Admin submits the "Add member" form with a user picked from the list, or with a typed email valid against the membership creation request Contract, THE Members_Page SHALL send `POST /projects/{projectId}/members` with body `{ "email" }` set to that user's email through the Api_Client.
10. IF the entered email fails the membership creation request Contract, THEN THE Members_Page SHALL show the field error next to the email input and send no request.
11. WHEN `POST /projects/{projectId}/members` returns HTTP 201, THE Members_Page SHALL clear the email input, reload the member list, and announce "Member added." in the Live_Region.
12. WHEN `POST /projects/{projectId}/members` returns HTTP 200, THE Members_Page SHALL show "This person is already a member." and leave the member list unchanged.
13. IF `POST /projects/{projectId}/members` returns an `ErrorEnvelope` with code `USER_NOT_ALLOWLISTED` or `NOT_FOUND`, THEN THE Members_Page SHALL show "This email is not on the allowlist. Add the person on the Users page first." with a link to the Users_Page.
14. IF `POST /projects/{projectId}/members` returns `VALIDATION_ERROR` with a `fieldErrors` entry of code `AMBIGUOUS_EMAIL`, THEN THE Members_Page SHALL show "More than one user has this email. Contact support." next to the email input.
15. THE Members_Page SHALL keep the entered email only in the form state until the request completes, and SHALL write the email to no App_Event_Bus state, Api_Client cache key, browser storage or Client_Logger entry.
16. THE Members_Page SHALL show a "Remove" action on each member row with an accessible name that includes the member's display name or `userSub`.
17. WHEN the Admin selects "Remove", THE Members_Page SHALL open a confirmation dialog "Remove <name> from this project? They will lose access to it." with the actions "Remove" and "Cancel", and send no request before confirmation.
18. WHEN the Admin confirms removal, THE Members_Page SHALL send `DELETE /projects/{projectId}/members/{userSub}` through the Api_Client and, on HTTP 204, remove the row and announce "Member removed." in the Live_Region.
19. WHEN the Admin selects "Cancel" or presses Escape in the confirmation dialog, THE Members_Page SHALL close the dialog, send no request, and return focus to the "Remove" action that opened the dialog.
20. WHILE the confirmation dialog is open, THE Members_Page SHALL keep keyboard focus inside the dialog and expose the dialog with `role="alertdialog"` and an accessible name.
21. IF any membership request returns an `ErrorEnvelope`, THEN THE Members_Page SHALL show the Error_Presenter message, leave the displayed member list unchanged, and show no success announcement.
22. WHEN the automated accessibility check (axe-core) runs on the Members_Page with its list, form and open confirmation dialog, THE Web_Shell SHALL report zero WCAG 2.2 AA violations in each Supported_Locale.
23. THE Members_Page SHALL render every quoted string in this requirement from the Message_Catalog, where the quoted text is the `en-US` value and an `es-MX` value exists for the same key (Requirement 15).

### Requirement 19: Users and allowlist screen (REQ-WEB-SHELL-AUTH-19, P0)

**User Story:** As an Admin, I want to add people to the Allowlist with one role, change their role, and disable or enable them, so that only the people I choose can sign in and each person has the access I intend (D-03, D-06).

#### Acceptance Criteria

1. WHILE the Current_Role is `simtj-admin`, THE Web_Shell SHALL serve the Users_Page at `/admin/users` and show a "Users" link in the Account_Menu.
2. IF a user whose Current_Role is not `simtj-admin` requests `/admin/users`, THEN THE Web_Shell SHALL render the Not_Found_Page, show no "Users" link, and send no request to the Allowlist_API.
3. WHEN an Admin opens the Users_Page, THE Users_Page SHALL request the user list from the Allowlist_API through the Api_Client and list each user with email, role name from the `roles` namespace of Requirement 17, criterion 9, status "Enabled" or "Disabled", and last sign-in formatted under Requirement 15, criterion 12.
4. IF a user entry returned by the Allowlist_API carries no last sign-in value, THEN THE Users_Page SHALL show "Not available" in the last sign-in column for that user.
5. WHEN the Allowlist_API user list response carries a next-page cursor, THE Users_Page SHALL show a "Load more" action that requests the next page with that cursor.
6. THE Users_Page SHALL provide an "Add user" form with one email input with the visible label "Email", one required role selector labelled "Role" offering exactly the four Roles by their `roles` namespace names (Admin, Scenario Admin, Scenario Runner, 3D Player), and a submit button "Add user".
7. IF the entered email is not a syntactically valid email address under the add-user request Contract, or no Role is selected, THEN THE Users_Page SHALL show the field error next to the failing input and send no request.
8. WHEN the Admin submits a valid "Add user" form, THE Users_Page SHALL send the add-user request with the email and exactly one Role wire value to the Allowlist_API through the Api_Client.
9. WHEN the add-user request succeeds, THE Users_Page SHALL clear the form, reload the user list, and announce "User added." in the Live_Region.
10. IF the add-user request returns HTTP 200, meaning the email is already on the Allowlist, or returns an `ErrorEnvelope` with code `ROLE_CONFLICT`, THEN THE Users_Page SHALL show "This email is already on the allowlist." and leave the user list unchanged.
11. THE Users_Page SHALL show a "Change role" control on each user row that offers exactly the four Roles, with an accessible name that includes the user's email.
12. WHEN the Admin selects a different Role in "Change role", THE Users_Page SHALL send the change-role request for that user's User_Sub to the Allowlist_API and, on success, update the row and announce "Role changed. It takes effect at the user's next sign-in or within 1 hour." in the Live_Region.
13. THE Users_Page SHALL show a "Disable" action on each enabled user row and an "Enable" action on each disabled user row, each with an accessible name that includes the user's email.
14. WHEN the Admin selects "Disable", THE Users_Page SHALL open a confirmation dialog "Disable <email>? They will be signed out everywhere and can't sign in until enabled again." with the actions "Disable" and "Cancel", and send no request before confirmation.
15. WHEN the Admin selects "Enable", THE Users_Page SHALL open a confirmation dialog "Enable <email>? They will be able to sign in again." with the actions "Enable" and "Cancel", and send no request before confirmation.
16. WHEN the Admin confirms "Disable", THE Users_Page SHALL send the disable request for that user's User_Sub to the Allowlist_API, which disables the user and revokes the user's sessions, and on success show the row status "Disabled" and announce "User disabled and signed out." in the Live_Region.
17. WHEN the Admin confirms "Enable", THE Users_Page SHALL send the enable request for that user's User_Sub to the Allowlist_API and, on success, show the row status "Enabled" and announce "User enabled." in the Live_Region.
18. IF the Allowlist_API refuses a disable or change-role request because the target is the last enabled Admin, THEN THE Users_Page SHALL leave the row unchanged and show "You can't remove the last enabled Admin. Add or enable another Admin first."
19. WHEN the Admin selects "Cancel" or presses Escape in a confirmation dialog, THE Users_Page SHALL close the dialog, send no request, and return focus to the action that opened the dialog.
20. WHILE a confirmation dialog is open, THE Users_Page SHALL keep keyboard focus inside the dialog and expose the dialog with `role="alertdialog"` and an accessible name.
21. IF any Allowlist_API request returns an `ErrorEnvelope` not covered by criteria 10 and 18, THEN THE Users_Page SHALL show the Error_Presenter message, leave the displayed user list unchanged, and show no success announcement.
22. THE Users_Page SHALL keep entered and listed emails only in component state for the open page, and SHALL write no email to App_Event_Bus state, an Api_Client cache key, browser storage or a Client_Logger entry.
23. WHEN the automated accessibility check (axe-core) runs on the Users_Page with its list, "Add user" form and open confirmation dialog, THE Web_Shell SHALL report zero WCAG 2.2 AA violations in each Supported_Locale.
24. THE Users_Page SHALL render every quoted string in this requirement from the Message_Catalog, where the quoted text is the `en-US` value and an `es-MX` value exists for the same key, with the role names of criterion 6 in `es-MX` as Administrador, Administrador de escenarios, Ejecutor de escenarios and Reproductor 3D (Requirement 15).
25. WHILE `emailSandbox` in Runtime_Config is `true`, THE Users_Page SHALL show next to the "Add user" form the note "Test mode: a new user also needs their email verified in Amazon SES before they receive sign-in codes. Ask the operator." (P0).

### Requirement 20: Shell-hosted realtime service (REQ-WEB-SHELL-AUTH-20, P0)

**User Story:** As a project member whose role can watch live progress, I want live run updates to reach both the run status view and the 3D view, so that I see `LIVE` progress wherever I watch the run (G3).

#### Acceptance Criteria

1. THE Web_Shell SHALL provide the Realtime_Host as a shared app service in `apps/web/src/shared/`, mounted once inside the Layout_Shell for the whole authenticated session.
2. WHILE the route has an Active_Run_Id and the Permission_Check allows `run.viewLive` for the active project, THE Realtime_Host SHALL load the Realtime_Controller through a dynamic `import()` of the `realtime` Feature_Module entry point and start the Realtime_Controller for the active `projectId` and Active_Run_Id.
3. WHILE the route has no Active_Run_Id, or the Permission_Check denies `run.viewLive`, THE Realtime_Host SHALL keep the Realtime_Controller stopped and SHALL load no `realtime` Feature_Module chunk for that purpose.
4. WHEN the Active_Run_Id changes to a different `runId`, THE Realtime_Host SHALL stop the Realtime_Controller for the previous `runId` before starting the Realtime_Controller for the new `runId`.
5. WHEN the route changes between `/projects/:projectId/runs/:runId/live` and `/projects/:projectId/playback?runId=<runId>` with the same `runId`, THE Realtime_Host SHALL keep the running Realtime_Controller and its connection unchanged.
6. THE Realtime_Host SHALL run at most one Realtime_Controller at a time.
7. WHEN the user signs out, the session ends, or the Current_Role changes at token refresh so that the Permission_Check denies `run.viewLive`, THE Realtime_Host SHALL stop the Realtime_Controller.
8. THE Realtime_Host SHALL import the `realtime` Feature_Module only through its public entry point and SHALL pass the Realtime_Controller only `projectId`, `runId` and the shared services the Realtime_Controller consumes (App_Event_Bus, Api_Client, Auth_Module token access, Client_Logger, Runtime_Config), so that no Feature_Module imports another.
9. IF the Realtime_Controller chunk fails to load or the Realtime_Controller throws on start, THEN THE Realtime_Host SHALL log category `REALTIME_HOST_START_FAILED` with `runId` and Correlation_Id through the Client_Logger, set no `LIVE` label, and leave the current route content usable.
10. THE Web_Shell SHALL mount the `realtime` Feature_Module's run status view on `/projects/:projectId/runs/:runId/live` for every Role that the Permission_Check allows `run.replay`, so that a Role without `run.viewLive` sees the stored run status view of `realtime-mqtt` there.
11. FOR ALL Roles and route sequences over `/projects`, `/projects/:projectId/runs/:runId/live`, `/projects/:projectId/playback` with and without a `runId` query parameter and `/projects/:projectId/editor`, THE Realtime_Host SHALL have a started Realtime_Controller exactly while the route has an Active_Run_Id and the Permission_Matrix grants `run.viewLive` to the Role (model-based property test with a stubbed Realtime_Controller).
12. WHEN the Realtime_Host starts the Realtime_Controller, THE Realtime_Host SHALL call the Realtime_Controller `start` with the target `{ projectId, runId }` equal to the `projectId` and `runId` passed in the Realtime_Controller dependencies (X-12).
13. THE Message_Catalog SHALL hold in the `realtime` namespace the keys `realtime.openReplay` with the values "Open replay" / "Abrir repetición" and `realtime.liveNotConnected` with the values "Live updates aren't connected." / "Las actualizaciones en vivo no están conectadas." (`en-US` / `es-MX`) (X-14).

### Requirement 21: Delete project (REQ-WEB-SHELL-AUTH-21, P0)

**User Story:** As an Admin, I want to delete a project after typing its name, so that test and obsolete projects can be removed without deleting the wrong one by accident (G6).

#### Acceptance Criteria

1. WHILE the Permission_Check allows `project.delete`, THE Web_Shell SHALL show a "Delete project" action on the "Overview" view of an open project.
2. WHILE the Permission_Check denies `project.delete`, THE Web_Shell SHALL render no "Delete project" action and SHALL send no `DELETE /projects/{projectId}` request.
3. WHEN the Admin selects "Delete project", THE Web_Shell SHALL open the Delete_Project_Dialog with the text "Delete <project name>? This deletes all of its study areas, scenarios, scenario versions, runs and results. It can't be undone.", a text input labelled "Type the project name to confirm", and the actions "Delete project" and "Cancel".
4. WHILE the text in the Delete_Project_Dialog input differs from the project `name` by exact, case-sensitive match, THE Delete_Project_Dialog SHALL keep its "Delete project" action disabled and SHALL send no request.
5. WHEN the Admin confirms with a matching project name, THE Delete_Project_Dialog SHALL send `DELETE /projects/{projectId}` through the Api_Client with an Idempotency_Key, and SHALL reuse that Idempotency_Key on every retry of the same deletion.
6. WHILE the project deletion is in progress, THE Delete_Project_Dialog SHALL show "Deleting project…", keep its actions disabled, and request the deletion status from the project deletion API of `geospatial-persistence` every 5 seconds.
7. WHEN the deletion status reports the deletion completed, THE Web_Shell SHALL clear the project from the App_Event_Bus state and the Api_Client response cache, navigate to `/projects`, and announce "Project deleted." in the Live_Region.
8. IF the `DELETE /projects/{projectId}` request or the deletion status returns an `ErrorEnvelope` or reports the deletion failed, THEN THE Delete_Project_Dialog SHALL show the Error_Presenter message with the Correlation_Id, show no success announcement, and offer "Try again", which sends the same request with the same Idempotency_Key.
9. WHEN the Admin selects "Cancel" or presses Escape before confirming, THE Delete_Project_Dialog SHALL close, send no request, and return focus to the "Delete project" action.
10. WHILE the Delete_Project_Dialog is open, THE Delete_Project_Dialog SHALL keep keyboard focus inside the dialog and expose the dialog with `role="alertdialog"` and an accessible name.
11. THE Delete_Project_Dialog SHALL write the typed project name to no App_Event_Bus state, Api_Client cache key, browser storage or Client_Logger entry.
12. WHEN the automated accessibility check (axe-core) runs on the open Delete_Project_Dialog, THE Web_Shell SHALL report zero WCAG 2.2 AA violations in each Supported_Locale.
13. THE Delete_Project_Dialog SHALL render every quoted string in this requirement from the Message_Catalog, where the quoted text is the `en-US` value and an `es-MX` value exists for the same key (Requirement 15).

## Assumptions and open decisions

- A-01: Identity provider is one Amazon Cognito user pool per Environment with passwordless sign-in on the Managed_Login: the user enters an email and Cognito emails a one-time code through Amazon SES (`EMAIL_OTP`, `USER_AUTH` flow, Essentials feature plan), with self sign-up disabled, no social or federated providers and no password sign-in for users (decision D-03, updated; `docs/ACCESS_CONTROL.md`; `infrastructure-security` Requirement 14). Access is limited to users on the Allowlist that an Admin manages on the Users_Page; the first Admin of each Environment is created by a documented script. The Auth_Stack exposes the user pool ID, Public_Client ID and managed login domain as outputs written into `config.json` at deploy time. The native `integrated-e2e` test identities sign in only through the `dev` E2E_Client and reach the web app only through the Session_Hook of Requirement 16; the E2E_Client ID that the Session_Hook validates against is supplied to the test build, not to Runtime_Config.
- A-02: Tokens in memory mean every page reload re-runs the Cognito redirect. While the Managed_Login session cookie is still valid, the redirect returns without a new email code. Confirm this reload behavior is acceptable. For an email not on the Allowlist, Cognito sends no code and the user may stay on the Managed_Login without being redirected back; Requirement 1, criterion 7 covers only the case where the redirect returns with `error=access_denied`. Email one-time code is a single factor and MFA cannot be required with it.
- A-03: The Cognito app client is a public client with refresh token revocation enabled and a callback URL of `<webOrigin>/auth/callback`; this must be configured by `infrastructure-security` (request via `infrastructure/cdk/REQUESTS.md`).
- A-04: `fallbackMode` reaches the browser through `config.json` written at deploy time from the Fallback_Flag; changing the flag requires redeploying `config.json`, not the bundle.
- A-05: The minimum supported desktop width is 1,280 CSS pixels; confirm against `design/DESIGN.md`.
- A-06: The project list endpoint path and response contract are defined by `geospatial-persistence` and `data-contracts`; this spec consumes them unchanged.
- A-07: Client logs go to the browser console in MVP; shipping them to a backend collector needs a new ADR.
- A-08: The licensed tile provider is MapTiler (OSM-based vector tiles for MapLibre). `tileStyleUrl` points to a MapTiler style. `tileApiKey` is a public MapTiler browser key, restricted in the MapTiler account to the Web_Shell origins (allowed HTTP origins); a key that must stay secret would need a proxy, which is out of scope. `tileAttribution` includes "© MapTiler © OpenStreetMap contributors", as MapTiler's terms require. Tiles are never cached or committed (Requirement 8, criterion 3). Terrain RGB tiles for `terrainSourceUrl` come from MapTiler under the same origin-restricted `tileApiKey` and follow the same no-cache, no-commit rule (D-13). `emailSandbox` stays `true` while Amazon SES is in the sandbox (A-18).
- A-09: A fluent `es-MX` speaker reviews every `es-MX` Message_Catalog value, including the truthfulness labels and the terminology table, before release.
- A-10: Product agent narrative text (planning agent rationale, evaluation agent report) follows the request Locale. This needs a `locale` field restricted to Supported_Locales in the planning and evaluation request contracts; request to `contracts-agent` (`data-contracts`) and to the `ai-planning-agent` and `ai-evaluation-agent` specs.
- A-11: Requirements are authoritative over the mockups. The mockups in `design/screens/` show look, feel and layout only; their Spanish UI copy is placeholder and is not the approved Message_Catalog. Where a mockup and a requirement disagree on text, terminology, labels or behavior, the requirement wins.
- A-12: The Spanish equivalents in Requirement 15, criterion 18 must also be added to the Banned_Wording_List (`scenario-comparison`) and the Prediction_Wording_List (`ai-evaluation-agent`) so that every banned-wording check covers both Locales; request to `comparison-agent` and `evaluation-agent`.
- A-13: Resolved by G5. The `GET /projects/{projectId}/members` response carries `email`, `displayName` and `role` per member, read server-side from Cognito at request time and not stored (`geospatial-persistence` Requirement 22). Requirement 18, criteria 4 and 5 remain as fallbacks for a member whose Cognito user has no value.
- A-14: Under the D-06 matrix every Role holds `project.view`, `run.replay` and `comparison.view`, so the only tab hidden for non-Admins is "Members". The live run route is guarded by `run.replay`, so `simtj-player` reaches it and sees the stored run status view (Requirement 20, criterion 10). Read-only behavior inside "Plan (2D)" and "Compare" is enforced by each Feature_Module through the Permission_Check. Tab labels follow `design/screens/REVIEW.md`; final copy is in the Message_Catalog.
- A-15: The Current_Role is read from the ID token for display. The server reads `cognito:groups` from the access token. Both are set by the same Pre_Token_Trigger call, so they hold the same value.
- A-16: Requirement 19 needs an Allowlist_API in `geospatial-persistence` (list users with email, Role, enabled status and last sign-in when available; add user with email and one Role; change Role; disable with session revocation; enable) and a server-side refusal with a stable error for removing or demoting the last enabled Admin, plus the matching request and response Contracts and a Permission for user management in `data-contracts`. `geospatial-persistence` defines no such API yet. Request to `geo-agent` and `contracts-agent`; endpoint paths and error codes are taken from their specs when published.
- A-17: The membership API of `geospatial-persistence` Requirement 22 must return `NOT_FOUND` for an email not on the Allowlist, so that Requirement 18, criterion 13 holds. Request to `geo-agent`.
- A-18: `emailSandbox` is written into `config.json` at deploy time from `infrastructure-security`, set to `true` while Amazon SES is in the sandbox and `false` after production access is granted.
- A-19: Amended after design (2026-10-31): Runtime_Config requires `envName` (WS-1, glossary and Requirement 13, criterion 2), matching the `infrastructure-security` Runtime_Config names `apiBaseUrl`, `envName`, `cognitoRegion` and the optional `terrainSourceUrl`.
- A-20: Amended after design (2026-10-31): Requirement 17, criterion 5 also treats the active project as a membership when `GET /projects/{projectId}` returns HTTP 200 (WS-3), so a deep link into a project works before the project list loads.
- A-21: Amended after design (2026-10-31): Requirement 18, criterion 13 is shown for both `USER_NOT_ALLOWLISTED` and `NOT_FOUND`, and Requirement 19, criterion 10 for an HTTP 200 reply and for `ROLE_CONFLICT` (WS-13). Both codes come from the `data-contracts` error enum.
- A-22: Amended after design (2026-10-31): the Banned_Wording_List lives in `apps/web/src/shared/i18n/` (WS-6); `scenario-comparison` specifies its phrases and imports it from there. This supersedes the "as defined in `scenario-comparison`" glossary entry; A-12 still applies to the phrase set.
- A-23: Amended after design (2026-10-31): the "Scenarios" tab is removed from the Primary_Navigation and the Route_Permission_Table until a requirement defines its view (SC-7). Requirement 17, criteria 10 and 12 and the Primary_Navigation glossary entry changed.
- A-24: Amended after design (2026-10-31): G3. The Web_Shell hosts the realtime connection as the Realtime_Host (Requirement 20), which lazily loads the `realtime` Feature_Module's headless Realtime_Controller whenever the route has an Active_Run_Id and the Current_Role holds `run.viewLive`, so `LIVE` telemetry reaches both the run status view and `/projects/:projectId/playback`. The live route `/projects/:projectId/runs/:runId/live` is now guarded by `run.replay` (Requirement 17, criterion 10); Roles without `run.viewLive` see the stored view there. `realtime-agent` keeps owning the Realtime_Controller code in `apps/web/src/features/realtime/`; its public entry point and the `realtime.*` App_Event_Bus event types are added to the shared event map through this spec's serialized PR.
- A-25: Amended after design (2026-10-31): G5. Requirement 18, criterion 3 lists the `displayName`, `email` and `role` fields of the members response; A-13 is resolved.
- A-26: Amended after design (2026-10-31): G6 UI. Requirement 21 adds the Admin-only "Delete project" action with typed-name confirmation. The deletion API (`DELETE /projects/{projectId}`, `project.delete`, idempotent, asynchronous with a status) and its cascade over `projects/{projectId}/` in S3 and every DynamoDB item of the project belong to `geospatial-persistence`. The path and response of the deletion status, and the HTTP status of the accepted delete, are taken from that spec when published; the 5-second status interval is a starting value.
- A-27: Amended after design (2026-10-31): cross-spec follow-ups. `realtime-mqtt` X-12 widens `RealtimeControllerHandle.start` to `start(target?: { projectId: string; runId: string }): void` (Requirement 20, criterion 12). X-13 replaces the null-only `realtime.runState` guard with the RunStateSnapshotSchema exported by `realtime-agent` (Requirement 4, criterion 7); until that schema merges, the guard accepts only `null` and a prerequisite test names the gap. X-14 adds `realtime.openReplay` and `realtime.liveNotConnected` (Requirement 20, criterion 13). `scenario-comparison` G-12 and SC-13 add the shell-owned `evaluation` namespace (Requirement 15, criterion 21); `comparison-agent` supplies its key list and values by request, and the Web_Shell owns the namespace and its catalog check. Open: the `es-MX` values of `evaluation.label` and `evaluation.inProgress` await user review before release (A-09). Web_Shell design gap G-11 is resolved by these rulings.

## Risks

- R-01: In-memory tokens are lost on reload and across tabs, which can feel like frequent sign-outs. Mitigation: rely on the Managed_Login session (A-02) and preserve the return path.
- R-02: A domain-restricted tile key is still visible in the browser and can be scraped. Mitigation: provider-side referrer restriction and usage alerts.
- R-03: Shared files under `apps/web/src/shared/` and `apps/web/src/app/` are a merge bottleneck for four feature agents. Mitigation: land the App_Event_Bus, Api_Client and Label_Bar slot early and change them through serialized PRs.
- R-04: Contract changes in `packages/contracts` can break response validation at runtime. Mitigation: the Api_Client fails closed with `VALIDATION_ERROR` and the shell rebases after each contracts merge.
- R-05: Silent refresh racing parallel requests can send expired tokens. Mitigation: single-flight refresh in Requirement 2, criterion 2.
- R-06: Translation drift can weaken a truthfulness label, for example an `es-MX` edit that drops "no observada" or turns SIMULADO into wording that implies observed data. Mitigation: fixed approved values in Requirement 15, criterion 15, the exact-match label test of criterion 16, and es-MX review under A-09 for any change to the `labels` namespace.
- R-07: A role changed on the Users_Page stays in the token for up to one access token lifetime (1 hour), so the shell can show stale permissions. Mitigation: the server re-checks every request, and Requirement 17, criteria 17 to 21 update the shell at the next refresh.
- R-08: Feature_Modules may forget to call the Permission_Check and show controls the server refuses. Mitigation: server enforcement, and Requirement 17, criterion 23 shows the `FORBIDDEN` error with no success indicator.
