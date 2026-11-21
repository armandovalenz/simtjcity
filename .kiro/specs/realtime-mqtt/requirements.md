# Requirements Document

## Introduction

`realtime-mqtt` delivers authenticated run progress from the simulation workflow to the browser over AWS IoT Core MQTT. It defines the topic scheme, the custom authorizer that limits each browser to runs in projects visible to its user and only for roles that hold `run.viewLive` (D-06), the server-side publishers used by Lambda functions and the SUMO runner, and the browser client that validates, orders and displays events. MQTT carries status and bounded telemetry samples only; DynamoDB stays the authoritative run state and S3 holds full trajectories.

- **Owner:** `realtime-agent` (development agent).
- **Owned paths (per `structure.md`):** `services/realtime/**`, `apps/web/src/features/realtime/**`.
- **Consumes read-only:** `docs/ACCESS_CONTROL.md` (D-06); `packages/contracts` (`RunEvent`, `TelemetrySample`, `Run`, `ErrorEnvelope`, Role, Permission, Permission_Matrix, Authorizer, `ProjectMembership`, `isNewerEvent`, run transition table, run lifecycle values, `MAX_MQTT_PAYLOAD_BYTES`, `MAX_TELEMETRY_VEHICLES`, `MAX_MESSAGE_LENGTH`); `apps/web/src/shared/` (App_Event_Bus, Api_Client, Client_Logger, Live_Region, Label_Bar slot, Auth_Module token access, Runtime_Config `iotEndpoint` and `envName`, Realtime_Host); the Run_Api routes `GET /runs/{runId}` and `GET /runs/{runId}/results` from `simulation-lifecycle`; the IoT resources, authorizer registration and publish permissions in the Realtime_Stack from `infrastructure-security`.
- **Depends on:** `simulation-lifecycle` (run states, event emission points, sequence scheme A-06 there), and transitively `data-contracts`, `infrastructure-security` and `web-shell-auth`.
- **AI-DLC wave:** Wave 4 (`docs/AIDLC_SPEC_MAP.md`). **Exit gate G4:** authorized progress events are displayed for a real run, and stale sequences are ignored.
- **Merge rule:** this spec owns no shared file. New App_Event_Bus event types, Runtime_Config fields, contract helpers and CDK resources are requested from `web-shell-agent`, `contracts-agent` and `infra-agent`, and merge through those owners' serialized PRs before the code that uses them.

**Out of scope:**

- The run state machine, run state transitions, the result manifest checks and the decision of when an event is emitted. These belong to `simulation-lifecycle`.
- IoT Core resources, the authorizer resource registration, IAM roles and publish permissions in CDK. These belong to `infrastructure-security` (Realtime_Stack); this spec states what it needs.
- 3D rendering, trajectory decoding and the `REPLAY` label. These belong to `3d-playback`.
- Contract shapes of `RunEvent` and `TelemetrySample`. These belong to `data-contracts`.
- Sign-in, token refresh and the Live_Region and Label_Bar components. These belong to `web-shell-auth`.
- Project_Membership items, member management and the Pre_Token_Trigger that sets the token role. These belong to `geospatial-persistence` (handler code) and `infrastructure-security` (user pool wiring).
- The Role, Permission and Permission_Matrix shapes and the Authorizer function. These belong to `data-contracts`.

## Glossary

- **Realtime_Service**: The code under `services/realtime`.
- **Topic_Builder**: The Realtime_Service function `buildRunTopics(env, projectId, runId)` that returns the Events_Topic and Telemetry_Topic for one run (see A-01 for its final home).
- **Events_Topic**: The MQTT topic `simtj/{env}/projects/{projectId}/runs/{runId}/events`, carrying `run.progress`, `run.stage`, `run.warning` and `run.completed` events.
- **Telemetry_Topic**: The MQTT topic `simtj/{env}/projects/{projectId}/runs/{runId}/telemetry`, carrying `run.telemetry` events.
- **Iot_Authorizer**: The Realtime_Service Lambda function registered as the AWS IoT Core custom authorizer for browser connections.
- **Run_Event_Publisher**: The TypeScript publisher exported by the Realtime_Service for Lambda functions. It sends one `RunEvent` to the run's topic.
- **Py_Run_Event_Publisher**: The Python publisher under `services/realtime/python/` used by the SUMO runner, with the same interface and behavior as the Run_Event_Publisher.
- **Telemetry_Coalescer**: The Py_Run_Event_Publisher component that reduces raw per-step vehicle states to bounded `run.telemetry` events.
- **Publish_Result**: The value a publisher returns: `{ ok: true, topic, eventId }` or `{ ok: false, error }` where `error` is an `ErrorEnvelope`.
- **Realtime_Client**: The browser MQTT-over-WSS client in `apps/web/src/features/realtime/`.
- **Realtime_Controller**: The headless entry point exported by the `realtime` Feature_Module in `apps/web/src/features/realtime/`, with `start({ projectId, runId })` and `stop()`. It runs the Realtime_Client, the Run_Status_Reducer, the `LIVE` label and the `realtime.*` App_Event_Bus events without rendering UI (G3).
- **Realtime_Host**: As defined in `web-shell-auth`: the shared app service that loads and starts the Realtime_Controller whenever the active route has a `runId` and the role holds `run.viewLive`.
- **Run_State_Channel**: The App_Event_Bus state `realtime.runState`, keyed by `runId`, holding the current Displayed_State and Connection_Indicator value that the Realtime_Controller publishes.
- **Run_Status_Reducer**: The pure function in `apps/web/src/features/realtime/` that folds a received event or an authoritative `Run` into the Displayed_State.
- **Displayed_State**: The Realtime_Client view state for one run: `status`, `progressPercent`, `warnings`, `lastEventsSequence`, `lastTelemetrySequence`, `latestTelemetry`, `lastEventAt`.
- **Lifecycle_Rank**: The order `CREATED` 0, `VALIDATING` 1, `QUEUED` 2, `PREPARING` 3, `RUNNING` 4, `FINALIZING` 5, and `SUCCEEDED`, `FAILED`, `CANCELLED` 6. Statuses of rank 6 are terminal.
- **Run_Status_Panel**: The `realtime` Feature_Module view that shows the run's status, progress, warnings and connection state.
- **Connection_Indicator**: The text element in the Run_Status_Panel that shows `Connected`, `Reconnecting` or `Offline`.
- **Reconnect_Policy**: The Realtime_Client retry rule: exponential backoff with base 1 second, factor 2, cap 30 seconds, full jitter, at most 10 attempts.
- **Live_Stale_Window**: 30 seconds without a valid event on the Events_Topic.
- **Caller_Subject**: The `sub` claim of a validated Cognito access token (D-03). It identifies the caller and grants nothing by itself.
- **Caller_Role**: The single Role read from the `cognito:groups` claim of the same validated token, as set by the Pre_Token_Trigger (D-06). No connection parameter, request header, body, query or path value supplies or overrides it.
- **Player**: The Role `simtj-player` (3D Player in `docs/ACCESS_CONTROL.md`). It holds `run.replay` and not `run.viewLive`.
- **Project_Membership**: A Projects_Table item with `PK` `PROJECT#<projectId>` and `SK` `MEMBER#<userSub>`, as defined in `geospatial-persistence`.
- **Visible_Project**: For a Caller_Role of Admin, any existing project. For every other Caller_Role, an existing project that has a Project_Membership item for the Caller_Subject.
- **Live_Permission_Check**: The call `authorize({ role: Caller_Role, permission: "run.viewLive", isProjectMember, isRunCreator: false })` to the Authorizer from `packages/contracts`, where `isProjectMember` is `true` only when a Project_Membership item exists for the Caller_Subject and the run's `projectId`.
- **Role**, **Permission**, **Permission_Matrix**, **Authorizer**: As defined in `data-contracts`.
- **Pre_Token_Trigger**, **Projects_Table**: As defined in `geospatial-persistence` and `infrastructure-security`.
- **Run_Api**, **Lifecycle_Handlers**, **Sumo_Runner**: As defined in `simulation-lifecycle`.
- **App_Event_Bus**, **Api_Client**, **Auth_Module**, **Client_Logger**, **Label_Bar**, **Live_Region**, **Message_Catalog**, **Runtime_Config**, **Feature_Module**: As defined in `web-shell-auth`.
- **Realtime_Stack**, **Simulations_Table**: As defined in `infrastructure-security`.
- **correlationId**: The request-scoped ID that links the API request, Step Functions execution, ECS task, MQTT events, logs and result manifest.
- **run**, **result manifest**, **scenario version**, **baseline**, **candidate**: As defined in `.kiro/steering/glossary.md`.

## Requirements

### Requirement 1: Scoped MQTT connection (REQ-REALTIME-MQTT-01, P0)

**User Story:** As a project member whose role can watch live progress, I want my browser's MQTT connection limited to runs in projects I can see, so that non-members and roles without `run.viewLive` cannot watch runs and no browser can inject events.

#### Acceptance Criteria

1. WHEN a browser opens an IoT Core WSS connection with a Cognito access token and a `runId`, THE Iot_Authorizer SHALL verify the token signature against the user pool JWKS and check `token_use` equals `access`, `client_id` equals the configured app client, `iss` equals the user pool issuer and `exp` is in the future.
2. IF any token check in criterion 1 fails, or the token is absent, THEN THE Iot_Authorizer SHALL return `isAuthenticated: false` and no policy document.
3. WHEN the token is valid, THE Iot_Authorizer SHALL read the `Run` item for `runId` from the Simulations_Table and take the run's `projectId` from that item; the Run item's `createdBy` grants nothing by itself.
4. IF the `runId` does not exist, or the run's project is not a Visible_Project for the caller, or the Live_Permission_Check returns `allowed: false`, THEN THE Iot_Authorizer SHALL return `isAuthenticated: false` and no policy document, so that a missing run, a run in a non-visible project and a role without `run.viewLive` are indistinguishable to the caller.
5. WHEN the Iot_Authorizer allows a connection, THE Iot_Authorizer SHALL return a policy that allows `iot:Connect` only on client IDs starting with `{Caller_Subject}-`, `iot:Subscribe` only on the two topic filters from the Topic_Builder for that run, and `iot:Receive` only on those two topics.
6. THE Iot_Authorizer SHALL include an explicit `Deny` on `iot:Publish` and `iot:RetainPublish` for every resource in each policy it returns.
7. WHEN the Iot_Authorizer allows a connection, THE Iot_Authorizer SHALL set `disconnectAfterInSeconds` to the token's remaining lifetime in seconds clamped to the range 300 to 86,400 (`clamp(remaining, 300, 86400)`), and `refreshAfterInSeconds` to 300.
8. THE Iot_Authorizer SHALL take the run ID from the connection parameters only as a lookup key, and SHALL derive the Caller_Role solely from the validated token and project visibility solely from the Run item and the Project_Membership item.
9. FOR ALL generated combinations of token state (valid, expired, wrong audience, malformed), Caller_Role (each of the four Roles, an unknown group value, an absent claim), membership (member, non-member) and run (present, missing), THE Iot_Authorizer SHALL allow exactly the combinations where the token is valid, the run is present, the Permission_Matrix grants `run.viewLive` to the Caller_Role, and the Caller_Role is Admin or the caller is a member (model-based property test against the Permission_Matrix, with a local JWKS and a DynamoDB stub).
10. WHEN a test client connected with an allowed policy publishes to its own Events_Topic, THE IoT Core broker SHALL reject the publish, and WHEN the test client subscribes to another run's topic, THE broker SHALL reject the subscription (integration test against the dev Environment).
11. THE Iot_Authorizer SHALL return its response within 2,000 ms at p95, measured over at least 50 invocations in the dev Environment and recorded in `services/realtime/MEASUREMENTS.md`; AWS IoT Core times out authorizers at 5 seconds.
12. WHEN the Caller_Role is not Admin and the run's `projectId` is known, THE Iot_Authorizer SHALL read the Project_Membership item `PROJECT#<projectId>` / `MEMBER#<Caller_Subject>` from the Projects_Table with a strongly consistent read.
13. WHEN the Caller_Role is Admin, THE Iot_Authorizer SHALL treat every existing run's project as a Visible_Project without reading a Project_Membership item.
14. IF the `cognito:groups` claim is absent, holds more than one value, or holds a value that is not one of the four Role values, THEN THE Iot_Authorizer SHALL return `isAuthenticated: false` and no policy document.
15. WHEN a Player, Scenario Runner, Scenario Admin and Admin, each a member of the run's project, connect to the same running run in the dev Environment, THE Iot_Authorizer SHALL deny the Player and allow the other three (integration test).

### Requirement 2: Event validation at the browser boundary (REQ-REALTIME-MQTT-02, P0)

**User Story:** As a project member, I want every progress message checked before it reaches the screen, so that malformed or oversized messages cannot show me false status.

#### Acceptance Criteria

1. IF a received message payload exceeds `MAX_MQTT_PAYLOAD_BYTES` (65,536) bytes, THEN THE Realtime_Client SHALL drop the message without parsing and log category `EVENT_TOO_LARGE`.
2. WHEN the Realtime_Client receives a message within the size limit, THE Realtime_Client SHALL validate the parsed JSON against the `RunEvent` schema from `packages/contracts`, including `schemaVersion`, `eventId`, `runId`, `sequence`, `type`, `occurredAt`, `correlationId` and the member fields of its `type`.
3. IF a message fails JSON parsing or `RunEvent` validation, THEN THE Realtime_Client SHALL drop the message, leave the Displayed_State unchanged and log category `EVENT_INVALID` with the topic and `runId` through the Client_Logger.
4. IF a valid event's `runId` differs from the subscribed run, or a `run.telemetry` event arrives on the Events_Topic, or a non-telemetry event arrives on the Telemetry_Topic, THEN THE Realtime_Client SHALL drop the event and log category `EVENT_MISROUTED`.
5. IF a valid event has a `schemaVersion` major version the Contracts_Package does not support, THEN THE Realtime_Client SHALL drop the event and log category `EVENT_SCHEMA_UNSUPPORTED`.
6. FOR ALL generated byte strings and generated invalid `RunEvent` documents, THE Run_Status_Reducer combined with validation SHALL leave the Displayed_State unchanged (property test).

### Requirement 3: Out-of-order and duplicate events (REQ-REALTIME-MQTT-03, P0)

**User Story:** As a project member, I want the run status to stay correct when MQTT duplicates or reorders messages, so that I never see a run go backward or come back to life.

#### Acceptance Criteria

1. WHEN a valid `run.progress`, `run.stage` or `run.completed` event arrives on the Events_Topic, THE Run_Status_Reducer SHALL apply the event only when `isNewerEvent(lastEventsSequence, event)` returns `true`, and SHALL set `lastEventsSequence` to the applied event's `sequence`.
2. WHEN a valid event arrives on the Telemetry_Topic, THE Run_Status_Reducer SHALL apply the event only when `isNewerEvent(lastTelemetrySequence, event)` returns `true`, tracking the telemetry sequence separately from the events sequence.
3. WHEN an event would set `status` to a value whose Lifecycle_Rank is lower than the displayed status's Lifecycle_Rank, THE Run_Status_Reducer SHALL keep the displayed status.
4. WHILE the displayed status is terminal, THE Run_Status_Reducer SHALL ignore every `run.progress`, `run.stage` and `run.telemetry` event.
5. FOR ALL generated event sets of one run and FOR ALL permutations and duplications of each set, THE Run_Status_Reducer SHALL produce the same final Displayed_State `status` and `progressPercent` as in-order delivery of the deduplicated set (property test, at least 200 generated cases).
6. FOR ALL generated event sequences with arbitrary order and duplication, the Lifecycle_Rank of the displayed status after each applied event SHALL be greater than or equal to the rank before that event (property test).
7. THE Run_Status_Reducer SHALL be a pure function with no I/O, so that criteria 5 and 6 run without a broker.
8. WHEN a valid `run.warning` event arrives on the Events_Topic, THE Run_Status_Reducer SHALL add the warning to the Displayed_State `warnings` only when no warning with the same `sequence` was already applied for the run, and SHALL leave `lastEventsSequence` and `status` unchanged.
9. FOR ALL generated sets of `run.warning` events of one run and FOR ALL permutations and duplications of each set, THE Run_Status_Reducer SHALL produce a `warnings` list that holds exactly one entry per distinct `sequence` (property test).

### Requirement 4: Reconnect recovery (REQ-REALTIME-MQTT-04, P0)

**User Story:** As a project member, I want the progress view to resynchronize after a dropped connection, so that the status I see after reconnecting matches the stored run.

#### Acceptance Criteria

1. WHEN the WSS connection drops while the displayed status is not terminal, THE Realtime_Client SHALL retry the connection according to the Reconnect_Policy.
2. FOR ALL generated attempt numbers from 1 to 10, the delay before attempt `n` SHALL be a value from 0 to `min(30, 2^(n-1))` seconds (property test over the Reconnect_Policy delay function with a seeded random source).
3. WHEN a reconnection succeeds, THE Realtime_Client SHALL call `GET /runs/{runId}` through the Api_Client and fold the returned `Run` into the Displayed_State before showing any progress received on the new connection.
4. WHEN the authoritative `Run` status is terminal, THE Run_Status_Reducer SHALL set the displayed status to the authoritative status, even when the displayed status was a different terminal status, and log category `REALTIME_STATE_CONFLICT` if they differed.
5. WHEN the authoritative `Run` status is not terminal, THE Run_Status_Reducer SHALL set the displayed status to whichever of the displayed and authoritative statuses has the higher Lifecycle_Rank.
6. WHEN the Run_Status_Panel first opens for a run, THE Realtime_Client SHALL call `GET /runs/{runId}` and fold the result into the Displayed_State before subscribing, so that a run that finished before the page opened is shown as finished.
7. IF the `GET /runs/{runId}` call fails, THEN THE Run_Status_Panel SHALL show the Error_Presenter copy for the returned `ErrorEnvelope` with its `correlationId`, and SHALL withhold resumed progress until a later call succeeds.
8. IF all 10 attempts of the Reconnect_Policy fail, THEN THE Realtime_Client SHALL stop retrying, set the Connection_Indicator to `Offline`, and show a "Reconnect" button that starts a new Reconnect_Policy cycle.
9. WHILE the Connection_Indicator shows `Reconnecting` or `Offline`, THE Run_Status_Panel SHALL show the last displayed status with the text "Last known status, not live".

### Requirement 5: Bounded telemetry (REQ-REALTIME-MQTT-05, P0)

**User Story:** As a project member, I want live vehicle samples kept small, so that the connection stays responsive and nobody mistakes the samples for the full trajectory record.

#### Acceptance Criteria

1. WHILE a run is `RUNNING`, THE Telemetry_Coalescer SHALL emit at most one `run.telemetry` event per run per 1 second of wall-clock time, keeping only the most recent vehicle states received within each interval.
2. THE Telemetry_Coalescer SHALL include at most `MAX_TELEMETRY_VEHICLES` vehicles per event, selected by ascending SHA-256 of `vehicleId`, so that consecutive samples tend to show the same vehicles.
3. FOR ALL generated raw vehicle state streams, every event the Telemetry_Coalescer emits SHALL contain at most `MAX_TELEMETRY_VEHICLES` vehicles, serialize to at most `MAX_MQTT_PAYLOAD_BYTES` bytes, and pass `RunEvent` validation (Hypothesis property test).
4. THE Realtime_Service SHALL publish no trajectory chunk, result manifest or metrics file over MQTT; full trajectories reach the browser only from S3 through `3d-playback`.
5. WHEN the Realtime_Client applies a `run.telemetry` event, THE Realtime_Client SHALL keep only that sample as `latestTelemetry`, discarding the previous sample, so that browser memory for telemetry stays at one sample per run.
6. WHEN the Realtime_Client applies a `run.telemetry` event, THE Realtime_Client SHALL emit the sample on the App_Event_Bus event `realtime.telemetrySample` with `runId`, `simTimeSeconds` and the vehicle list.
7. WHILE telemetry samples are displayed, THE Run_Status_Panel SHALL show the text "Showing {n} sampled vehicles. Full results are available after the run finishes."

### Requirement 6: End-state consistency and handoff to REPLAY (REQ-REALTIME-MQTT-06, P0)

**User Story:** As a project member, I want the view to switch from live progress to replay of the verified stored results when a run ends, so that what I analyze is the validated output and not the live samples.

#### Acceptance Criteria

1. WHEN the Realtime_Client applies a `run.completed` event, THE Realtime_Client SHALL call `GET /runs/{runId}` and treat the run as finished only according to the returned `Run`.
2. WHEN the returned `Run` has status `SUCCEEDED` and a `resultManifestS3Key`, THE Realtime_Client SHALL emit the App_Event_Bus event `realtime.replayReady` with `runId`, `projectId` and `correlationId`, unsubscribe from both topics and close the connection.
3. WHEN the Realtime_Client emits `realtime.replayReady`, THE Run_Status_Panel SHALL show the text "Live progress ended. Replay uses the verified stored results, which can differ from the live samples." and a link "Open replay" to `/projects/{projectId}/playback?runId={runId}`.
4. IF the returned `Run` has status `FAILED`, THEN THE Run_Status_Panel SHALL show "Run failed" with the user-facing copy for the `failureCategory` and the `correlationId`, and SHALL emit no `realtime.replayReady` event.
5. IF the returned `Run` has status `CANCELLED`, THEN THE Run_Status_Panel SHALL show "Run cancelled" and SHALL emit no `realtime.replayReady` event.
6. IF a `run.completed` event reports `SUCCEEDED` but the returned `Run` is not `SUCCEEDED`, THEN THE Realtime_Client SHALL display the returned status and log category `REALTIME_STATE_CONFLICT`.
7. THE Run_Status_Panel SHALL describe progress, warnings and telemetry samples as simulation output in its copy, alongside the "SIMULATED" label that the Label_Bar shows for run views.

### Requirement 7: Topic scheme (REQ-REALTIME-MQTT-07, P0)

**User Story:** As a developer, I want one topic scheme built by one function, so that publishers, the authorizer and the browser always agree on where a run's events go.

#### Acceptance Criteria

1. THE Topic_Builder SHALL return `{ events: "simtj/{env}/projects/{projectId}/runs/{runId}/events", telemetry: "simtj/{env}/projects/{projectId}/runs/{runId}/telemetry" }`.
2. IF `env` is not one of the Environment names defined by `infrastructure-security`, or `projectId` does not match `^prj-[a-z0-9-]{1,64}$`, or `runId` does not match `^run-[a-z0-9-]{1,64}$`, THEN THE Topic_Builder SHALL throw an error with code `TOPIC_ID_INVALID`, so that no topic can contain `/`, `+`, `#` or other characters outside the pattern.
3. THE Topic_Builder SHALL produce topics of at most 256 UTF-8 bytes and at most 7 slash-separated levels, within the AWS IoT Core topic limits.
4. THE Realtime_Service SHALL commit a fixture file `services/realtime/fixtures/topics.json` with input triples and expected topics, and the TypeScript and Python topic builders SHALL each pass every fixture.
5. FOR ALL generated `(projectId, runId)` pairs that pass criterion 2, the topics for two different pairs SHALL differ (property test).
6. THE Realtime_Service SHALL document the topic scheme and the allowed authorizer policy shape in `services/realtime/README.md` so that `infra-agent` can scope publish permissions to `simtj/{env}/projects/*/runs/*/events` and `.../telemetry`.

### Requirement 8: Server-side publishers (REQ-REALTIME-MQTT-08, P0)

**User Story:** As the simulation development agent, I want a TypeScript and a Python publisher with the same behavior, so that Lambda functions and the SUMO runner emit identical, validated events.

#### Acceptance Criteria

1. THE Run_Event_Publisher and THE Py_Run_Event_Publisher SHALL each expose `publish(event, { env, projectId })` returning a Publish_Result, and SHALL choose the Telemetry_Topic for `run.telemetry` events and the Events_Topic for every other type.
2. WHEN `publish` is called, THE publisher SHALL validate the event against the `RunEvent` schema (Zod in TypeScript, the generated Pydantic model in Python) before any network call.
3. IF validation fails, THEN THE publisher SHALL send nothing and return `ok: false` with code `EVENT_INVALID`, `retryable: false` and the event's `correlationId` when present.
4. IF the serialized UTF-8 JSON exceeds `MAX_MQTT_PAYLOAD_BYTES`, THEN THE publisher SHALL send nothing and return `ok: false` with code `PAYLOAD_TOO_LARGE` and `retryable: false`.
5. THE publishers SHALL publish with MQTT QoS 1 and the retain flag off.
6. IF the IoT data-plane publish call fails with a throttling or 5xx error, THEN THE publisher SHALL retry at most 2 times with full-jitter backoff starting at 200 ms, and after the last failure return `ok: false` with code `PUBLISH_FAILED` and `retryable: true`.
7. THE publishers SHALL return a Publish_Result for every failure without throwing, so that a publish failure never changes the run status; the authoritative status stays in the Simulations_Table.
8. IF a publisher instance is asked to publish an event whose `sequence` is less than or equal to the last `sequence` it published for the same `runId` and topic, THEN THE publisher SHALL send nothing and return `ok: false` with code `EVENT_SEQUENCE_STALE` and `retryable: false`.
9. FOR ALL fixtures in `packages/contracts/fixtures` for `RunEvent`, the TypeScript and Python publishers SHALL make the same accept or reject decision, choose the same topic and produce byte-identical payloads (cross-language test with a stubbed transport).
10. THE publishers SHALL leave `sequence` assignment to the caller and SHALL publish the caller's `correlationId` unchanged.

### Requirement 9: LIVE label and connection state (REQ-REALTIME-MQTT-09, P0)

**User Story:** As a project member, I want to see clearly when I am watching live progress and whether the connection is working, so that I never mistake stale or stored data for live data.

#### Acceptance Criteria

1. WHILE the connection is open, the displayed status is not terminal, and a valid Events_Topic event was applied within the Live_Stale_Window, THE Realtime_Client SHALL set the `LIVE` label in the Label_Bar slot through the App_Event_Bus.
2. WHEN any condition in criterion 1 stops holding, THE Realtime_Client SHALL clear the `LIVE` label within 1 second.
3. WHILE the connection is open and no valid Events_Topic event was applied within the Live_Stale_Window for a non-terminal run, THE Run_Status_Panel SHALL show "No live updates for 30 seconds".
4. THE Connection_Indicator SHALL show the text `Connected`, `Reconnecting (attempt {n} of 10)` or `Offline`, and SHALL convey state by text, with any color or icon only as a supplement.
5. THE Realtime_Client SHALL never set the `REPLAY` label; `3d-playback` sets the `REPLAY` label after `realtime.replayReady`.
6. FOR ALL generated timelines of connection changes, event arrivals and terminal transitions, the `LIVE` label SHALL be set only at instants where criterion 1 holds (property test over a fake clock).

### Requirement 10: Accessible status announcements (REQ-REALTIME-MQTT-10, P1)

**User Story:** As a screen-reader user, I want run stage changes announced without a flood of messages, so that I can follow a run without watching the screen.

#### Acceptance Criteria

1. WHEN the displayed status changes, THE Run_Status_Panel SHALL announce "Run status: {status in plain words}" through the Live_Region with polite priority.
2. THE Run_Status_Panel SHALL announce at most one non-terminal message per 5 seconds, and WHEN several changes occur inside one 5-second window, SHALL announce only the latest one at the end of the window.
3. WHEN the displayed status becomes terminal, THE Run_Status_Panel SHALL announce the terminal status immediately, bypassing the rate limit in criterion 2.
4. THE Run_Status_Panel SHALL announce progress percentage only when `progressPercent` first reaches 25, 50 and 75.
5. WHEN the Connection_Indicator changes to `Reconnecting` or `Offline`, THE Run_Status_Panel SHALL announce the new connection state, subject to the rate limit in criterion 2.
6. THE Run_Status_Panel SHALL expose status, progress and connection state as text reachable by keyboard focus order, and SHALL pass `axe-core` with zero violations of impact `serious` or `critical` in a component test.
7. FOR ALL generated bursts of status changes over a fake clock, the number of non-terminal announcements in any 5-second window SHALL be at most 1 (property test).

### Requirement 11: Token expiry during a connection (REQ-REALTIME-MQTT-11, P0)

**User Story:** As a project member, I want long runs to keep streaming after my access token is refreshed, so that I do not lose progress mid-run.

#### Acceptance Criteria

1. WHEN IoT Core disconnects the client at `disconnectAfterInSeconds`, THE Realtime_Client SHALL reconnect using the current access token from the Auth_Module, following Requirement 4.
2. WHEN the Auth_Module completes a token refresh while the connection is open, THE Realtime_Client SHALL reconnect with the new token before the old token's `exp`, and SHALL resynchronize through `GET /runs/{runId}` per Requirement 4 criterion 3.
3. IF the Auth_Module reports that the session ended, THEN THE Realtime_Client SHALL close the connection, stop the Reconnect_Policy, clear the `LIVE` label and set the Connection_Indicator to `Offline`.
4. THE Realtime_Client SHALL pass the access token only as a WSS connection parameter and SHALL keep the token out of URLs written to logs, the App_Event_Bus and browser storage.
5. WHEN the client ID is generated, THE Realtime_Client SHALL use `{Caller_Subject}-{random 16 hex characters}`, so that it matches the Iot_Authorizer connect rule and two tabs do not disconnect each other.

### Requirement 12: Sanitized logging and correlation (REQ-REALTIME-MQTT-12, P0)

**User Story:** As an operator, I want realtime logs that let me trace a run without exposing tokens or personal data, so that I can debug delivery safely.

#### Acceptance Criteria

1. THE Iot_Authorizer SHALL log one structured line per invocation with `runId`, `projectId` when known, the Caller_Role when the token is valid, decision `ALLOW` or `DENY`, a reason code (`TOKEN_INVALID`, `TOKEN_EXPIRED`, `ROLE_DENIED`, `NOT_A_MEMBER`, `RUN_NOT_FOUND`, `AUTHORIZER_ERROR`, `ALLOWED`) and `durationMs`.
2. THE Iot_Authorizer SHALL log no token, token fragment, email address or raw Caller_Subject, and SHALL log the first 12 hex characters of the SHA-256 of the Caller_Subject when a user reference is needed.
3. THE publishers SHALL log, for each failed publish, `runId`, `eventId`, `type`, `sequence`, `correlationId`, the error code and `durationMs`, and SHALL log no event payload body.
4. THE Realtime_Client SHALL log through the Client_Logger only category, `runId`, `eventId`, `sequence` and `correlationId`, and no token or message body.
5. FOR ALL generated log calls carrying a JWT-shaped string, an email address or a full Caller_Subject in their input, the emitted log lines SHALL contain none of those values (property test over the log sanitizer).
6. THE Realtime_Service SHALL return the caller's `correlationId` in every Publish_Result error, so that publish failures can be traced from API to Step Functions to ECS to S3.
7. THE Iot_Authorizer SHALL write the reason codes of criterion 1 only to its log line, and SHALL return the same deny response for every reason, so that `ROLE_DENIED`, `NOT_A_MEMBER` and `RUN_NOT_FOUND` are not exposed to the caller.
8. IF the Caller_Role fails Requirement 1 criterion 14, or the Permission_Matrix does not grant `run.viewLive` to the Caller_Role, THEN THE Iot_Authorizer SHALL log reason code `ROLE_DENIED`.
9. IF the Permission_Matrix grants `run.viewLive` to the Caller_Role, the Caller_Role is not Admin and no Project_Membership item exists for the Caller_Subject and the run's `projectId`, THEN THE Iot_Authorizer SHALL log reason code `NOT_A_MEMBER`.
10. IF the JWKS fetch, the Simulations_Table read or the Projects_Table read fails or times out, THEN THE Iot_Authorizer SHALL return `isAuthenticated: false` and no policy document, and SHALL log reason code `AUTHORIZER_ERROR`.

### Requirement 13: Run view for roles without live progress (REQ-REALTIME-MQTT-13, P0)

**User Story:** As a Player, I want a running run to show its stored status and tell me why live progress is missing, so that I know replay opens when the run finishes and I am not shown a broken live view.

#### Acceptance Criteria

1. WHEN the Run_Status_Panel opens for a run, THE Realtime_Client SHALL evaluate the Live_Permission_Check with the Caller_Role that the Auth_Module reads from the validated token's `cognito:groups` claim (the ID token or the access token, which carry the same value) and `isProjectMember: true`, before any MQTT connection attempt.
2. IF the Live_Permission_Check returns `allowed: false`, THEN THE Realtime_Client SHALL make no IoT Core WSS connection attempt and SHALL start no Reconnect_Policy for that run.
3. WHILE the Live_Permission_Check returns `allowed: false` for the open run, THE Run_Status_Panel SHALL show the status from the `GET /runs/{runId}` call of Requirement 4 criterion 6 as the stored status.
4. WHILE the Live_Permission_Check returns `allowed: false` for the open run, THE Realtime_Client SHALL leave the `LIVE` label unset.
5. WHILE the Live_Permission_Check returns `allowed: false` and the stored status is not terminal, THE Run_Status_Panel SHALL show the Message_Catalog key `realtime.liveUnavailableForRole` with the `en-US` value "Live progress isn't available for your role. Replay opens when the run finishes." and an `es-MX` value in the same key.
6. WHILE the Live_Permission_Check returns `allowed: false`, THE Run_Status_Panel SHALL render no Connection_Indicator, no "Reconnect" button and no telemetry sample text.
7. WHEN the Live_Permission_Check returns `allowed: false` and the `GET /runs/{runId}` result has status `SUCCEEDED` and a `resultManifestS3Key`, THE Realtime_Client SHALL emit the App_Event_Bus event `realtime.replayReady` with `runId`, `projectId` and `correlationId`, and THE Run_Status_Panel SHALL show the link "Open replay" to `/projects/{projectId}/playback?runId={runId}`.
8. WHEN the Live_Permission_Check returns `allowed: false` and the `GET /runs/{runId}` result has status `FAILED` or `CANCELLED`, THE Run_Status_Panel SHALL show the copy of Requirement 6 criterion 4 or 5 respectively.
9. THE Realtime_Client SHALL treat the Live_Permission_Check as a display decision only; the Iot_Authorizer of Requirement 1 remains the enforcement point.
10. FOR ALL four Roles, a component test with a stubbed Auth_Module, Api_Client and MQTT transport SHALL show that the Realtime_Client attempts a connection exactly when the Permission_Matrix grants `run.viewLive` to that Role, and that the Player view shows the criterion 5 message and no `LIVE` label.

### Requirement 14: Headless controller hosted by the shell (REQ-REALTIME-MQTT-14, P0)

**User Story:** As a project member whose role can watch live progress, I want one live connection per run that both the run status view and the 3D view use, so that `LIVE` telemetry dots appear on `/playback` and the two views never disagree (G3).

#### Acceptance Criteria

1. THE `realtime` Feature_Module SHALL export the Realtime_Controller from its public entry point, and THE Realtime_Controller SHALL render no DOM element.
2. WHEN the Realtime_Host calls `start({ projectId, runId })`, THE Realtime_Controller SHALL evaluate the Live_Permission_Check of Requirement 13, criterion 1, and, when it returns `allowed: true`, apply the initial `GET /runs/{runId}` read of Requirement 4, criterion 6 before subscribing to the run's topics.
3. WHILE the Realtime_Controller is started, THE Realtime_Controller SHALL apply Requirements 2 to 6, 9, 11 and 12 to its connection whether or not the Run_Status_Panel is mounted.
4. WHILE the Realtime_Controller is started, THE Realtime_Controller SHALL publish the current Displayed_State and Connection_Indicator value on the Run_State_Channel for its `runId` after each applied event, authoritative read or connection change.
5. WHILE the Realtime_Controller is started for the Run_Status_Panel's `runId`, THE Run_Status_Panel SHALL render status, progress, warnings, telemetry text and the Connection_Indicator only from the Run_State_Channel, and SHALL open no MQTT connection of its own.
6. WHILE the Realtime_Controller is started, THE Realtime_Controller SHALL hold at most one IoT Core WSS connection, for its `runId` only.
7. WHEN the Realtime_Host calls `stop()`, THE Realtime_Controller SHALL unsubscribe from both topics, close the connection, stop the Reconnect_Policy, clear the `LIVE` label within 1 second and stop publishing on the Run_State_Channel.
8. WHEN `start` is called while the Realtime_Controller is already started for the same `runId`, THE Realtime_Controller SHALL keep the existing connection and Displayed_State unchanged.
9. THE Realtime_Controller SHALL emit `realtime.telemetrySample` and `realtime.replayReady` on the App_Event_Bus as defined in Requirement 5, criterion 6 and Requirement 6, criterion 2, so that the `playback` Feature_Module receives telemetry on `/projects/{projectId}/playback?runId={runId}` without importing the `realtime` Feature_Module.
10. WHEN the Run_Status_Panel opens for a run while the Live_Permission_Check returns `allowed: true` and the Realtime_Controller is not started for that `runId`, THE Run_Status_Panel SHALL show the stored status from `GET /runs/{runId}` and the text "Live progress is not connected." and SHALL open no MQTT connection.
11. FOR ALL generated sequences of `start` and `stop` calls with generated `runId` values, THE Realtime_Controller SHALL hold an open connection exactly while the last call was `start` with a `runId` for which the Live_Permission_Check allows `run.viewLive`, and never more than one connection (property test with a stubbed MQTT transport).

### Requirement 21: Terminal state without reload (REQ-REALTIME-MQTT-21, P0)
**User Story:** As a project member watching `/live`, I want the status to reach Succeeded, Failed or Cancelled, and the "Open replay" link to appear, without reloading the page, even when a terminal event is lost or arrives in the producers' real order.
#### Acceptance Criteria
1. WHEN an Events_Topic event is applied that moves the Displayed_State status to a terminal status, whether it is `run.completed` or the terminal `run.stage` that the producers publish before it (simulation-lifecycle A-06: stage counter 0, then `run.completed` counter 1), THE Realtime_Controller SHALL verify the status with `GET /runs/{runId}` as in Requirement 6, criterion 1.
2. WHEN the Live_Stale_Window elapses, WHEN a `run.progress` event with `progressPercent` 100 is applied while the status is not terminal, WHEN the Reconnect_Policy ends in `offline`, or WHEN the verification re-reads end without a terminal status, THE Realtime_Controller SHALL poll `GET /runs/{runId}` after 5 seconds, doubling the delay up to 30 seconds, until the stored status is terminal.
3. WHEN a poll returns a terminal status, THE Realtime_Controller SHALL apply it as an authoritative read, reach the `final` phase and emit `realtime.replayReady` for a SUCCEEDED run with a result manifest. A poll that returns a lower Lifecycle_Rank than the displayed status SHALL NOT lower it.
4. WHEN the Realtime_Controller stops, or the run is final, THE Realtime_Controller SHALL stop polling. A failed poll SHALL log `REALTIME_POLL_FAILED` with the correlation ID and continue with the next delay.
5. WHEN the reducer drops an Events_Topic event as stale or because the status is already terminal, THE Realtime_Controller SHALL log the category `EVENT_STALE` or `EVENT_TERMINAL_IGNORED` at `info` level with the run ID and sequence.
6. A test with the producers' real event sequence (runner progress 4,000,00n, finalizer `run.stage` FINALIZING 5,000,000, terminal `run.stage` 6,000,000, `run.completed` 6,000,001) SHALL reach `final` with the replay outcome, and a component test SHALL show the "Open replay" link in one mounted panel without a reload.
## Assumptions and open decisions

- **A-01 Topic_Builder home.** The browser cannot import from `services/realtime`. This spec defines the scheme and fixtures; it requests `contracts-agent` to host `buildRunTopics` in `packages/contracts` (TypeScript and Python) so all three callers share one implementation. Until merged, the Realtime_Service and the Realtime_Client each implement it against `services/realtime/fixtures/topics.json`.
- **A-02 Environment name in the browser (resolved; amended after design, 2026-10-31).** Runtime_Config requires `envName` (`web-shell-auth` WS-1), which the Topic_Builder needs in the browser.
- **A-03 New codes.** `EVENT_INVALID`, `PAYLOAD_TOO_LARGE`, `PUBLISH_FAILED`, `EVENT_SEQUENCE_STALE` and `TOPIC_ID_INVALID` must be added to the contracts error code enum, and the App_Event_Bus event types `realtime.telemetrySample` and `realtime.replayReady` and the Label_Bar slot value `LIVE` must exist in the shared event map.
- **A-04 One connection per watched run.** The Iot_Authorizer scopes a connection to one `runId`, keeping each policy small and exact. Watching a second run opens a second connection. Confirm this suits the comparison flow, which shows completed runs only.
- **A-05 Python publisher packaging.** Answers `simulation-lifecycle` A-05: the Py_Run_Event_Publisher ships from `services/realtime/python/` as a uv workspace package that the Sumo_Runner image installs, and publishes through the IoT data-plane HTTPS API with the SUMO task role. No relay Lambda is used.
- **A-06 Sequence scheme.** This spec relies on the `simulation-lifecycle` A-06 scheme (stage ordinal × 1,000,000 plus a per-stage counter), so terminal events always carry the highest `sequence`. Requirement 3 criterion 5 depends on that property.
- **A-07 Event cadence.** The Live_Stale_Window of 30 seconds assumes `simulation-lifecycle` publishes `run.progress` at least every 10 seconds while `RUNNING`. If not, the `LIVE` label will flicker during quiet periods.
- **A-08 Authorizer token transport.** The access token travels as a WSS query parameter because browsers cannot set WebSocket headers. `infra-agent` registers the authorizer with signing disabled; the token's own signature is the proof.
- **A-09 Telemetry subset rule.** Selecting vehicles by hash of `vehicleId` is a proposal. It is deterministic but not spatially representative.
- **A-10 Run carries `projectId`, not an owner (resolved).** The earlier open item about the run's owner field is closed by D-06: the Iot_Authorizer reads the `Run` item for `projectId`, then the Project_Membership item for the Caller_Subject (Requirement 1 criteria 3 and 12). It needs `dynamodb:GetItem` on the Simulations_Table and on the Projects_Table `MEMBER#` items, requested from `infra-agent`.
- **A-11 Role in the browser.** Requirement 13 needs the Caller_Role from the access token. This spec requests `web-shell-agent` to expose it from the Auth_Module, plus the Message_Catalog key `realtime.liveUnavailableForRole` in `es-MX` and `en-US`.
- **A-12 Player status refresh.** A Player sees the stored status from the panel-open read only. The panel does not poll; the Player sees the finished state, and replay opens, on the next panel open or page reload. Confirm, or ask for a polling interval.
- **A-13 Uniform deny response.** IoT Core custom authorizers return only allow or deny, so the 404-versus-403 distinction of the API does not apply here. Every deny looks the same to the caller and the reason exists only in the log (Requirement 12 criterion 7).
- **A-14 Amended after design (2026-10-31): ordering guard by event type (RT-6).** Requirement 3, criterion 1 applies the `isNewerEvent` guard only to `run.progress`, `run.stage` and `run.completed`. `run.warning` events are deduplicated by `sequence` and do not advance `lastEventsSequence` (new criteria 8 and 9), so a late warning is still shown and never blocks a newer status event. `warnings` is added to the Displayed_State.
- **A-15 Amended after design (2026-10-31): disconnect clamp (RT-3).** Requirement 1, criterion 7 sets `disconnectAfterInSeconds` to `clamp(remaining, 300, 86400)`. A token with less than 300 seconds left can keep a connection open for up to 300 seconds past `exp`; Requirement 11, criterion 2 reconnects on refresh before then.
- **A-16 Amended after design (2026-10-31): `AUTHORIZER_ERROR` (RT-11).** Requirement 12, criterion 1 adds the reason code, and new criterion 10 denies with that code when a JWKS or DynamoDB dependency fails.
- **A-17 Amended after design (2026-10-31): role claim source.** Requirement 13, criterion 1 reads the Caller_Role from the validated token's `cognito:groups` claim; the ID token and the access token both carry it from the same Pre_Token_Trigger call. The Iot_Authorizer still validates only the access token (Requirement 1).
- **A-18 Amended after design (2026-10-31): G3, headless controller hosted by the shell.** The Realtime_Controller (new Requirement 14) runs as a headless service that the `web-shell-auth` Realtime_Host loads whenever the active route has a `runId` and the role holds `run.viewLive`, so `LIVE` telemetry reaches both the Run_Status_Panel and the 3D view on `/projects/{projectId}/playback?runId={runId}`. The live route `/projects/:projectId/runs/:runId/live` is guarded by `run.replay` in the shell; Roles without `run.viewLive` see the stored view there (Requirement 13). The replay link goes to `/projects/{projectId}/playback?runId={runId}` (Requirement 6, criterion 3 and Requirement 13, criterion 7). `realtime-agent` keeps owning the Realtime_Controller code in `apps/web/src/features/realtime/`; the Run_State_Channel state type is requested from `web-shell-agent` for the shared event map. Where Requirements 4 and 13 say "WHEN the Run_Status_Panel opens", the connection itself is opened by the Realtime_Controller start (Requirement 14, criterion 2).

## Risks

- **R-01 Authorizer latency and cold starts.** The authorizer reads DynamoDB and the JWKS on each connect. Cache the JWKS in memory; if p95 exceeds 2,000 ms, connections fail. Measure before G4.
- **R-02 IoT policy refresh.** Role and membership are checked at connect and every `refreshAfterInSeconds`. A member removed mid-connection, or a run deleted mid-connection, stays readable for up to 300 seconds; a role change takes effect at the next token refresh, within 1 hour.
- **R-03 Clock skew.** `occurredAt` from Lambda and Fargate can disagree; ordering uses `sequence` only, never timestamps.
- **R-04 MQTT instability during the demo.** The roadmap's Week 3 kill criterion keeps authenticated progress and S3 replay. Telemetry is the first feature to disable if instability appears.
- **R-05 Cost of telemetry.** One message per second per run is cheap at MVP scale, but the cost per run must be measured and recorded, not assumed.
- **R-06 Authorizer read count.** The membership lookup adds a second DynamoDB read for non-Admin callers, which counts against the 2,000 ms p95 budget in Requirement 1 criterion 11.
