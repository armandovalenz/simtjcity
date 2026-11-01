# Design Document: realtime-mqtt

## Overview

`realtime-mqtt` carries run status from the simulation workflow to the browser over AWS IoT Core MQTT, and nothing else. It has two halves that share one topic scheme:

- **`services/realtime`** (`@simtj/realtime`, TypeScript, plus the Python distribution `simtj-realtime` under `services/realtime/python/`): the Topic_Builder, the Iot_Authorizer Lambda, the Run_Event_Publisher (TS) and Py_Run_Event_Publisher (Python), the Telemetry_Coalescer (Python), the realtime log builders, the topic fixture and the README that documents the topic scheme and policy shape for `infra-agent`.
- **`apps/web/src/features/realtime`** (the `realtime` Feature_Module): the headless Realtime_Controller that the `web-shell-auth` Realtime_Host starts and stops (it wraps the Realtime_Client connection logic over an MQTT transport), the message gate, the Run_Status_Reducer, the Reconnect_Policy, the live-label tracker, the announcement scheduler, the role-based live access decision, the Run_State_Channel snapshot, and the Run_Status_Panel UI, which renders only from the Run_State_Channel.

**Post-design amendment (2026-10-31, commit d40750b).** The requirements changed after this design was first written: 1.7 now names the 300 s floor (A-15), 3.1 limits the sequence guard to `run.progress`, `run.stage` and `run.completed` and new 3.8 and 3.9 deduplicate warnings by `sequence` (A-14), 6.3 and 13.7 add the "Open replay" link to `/projects/{projectId}/playback?runId={runId}`, 12.1 and new 12.10 add `AUTHORIZER_ERROR` (A-16), 13.1 reads the role from either token's `cognito:groups` (A-17), A-02 is resolved by Runtime_Config `envName`, and new Requirement 14 makes the Realtime_Controller a headless service hosted by the shell (A-18, G3). Cross-spec rulings applied in place: the IoT authorizer is named `simtj-<env>-authorizer` (`infrastructure-security` 8.5, G-16); the `features/realtime` entry exports the named `createRealtimeController: RealtimeControllerFactory` (`web-shell-auth` WS-16, G-11); this spec defines the `RunStateSnapshot` schema of the `realtime.runState` slot; a project with `deleting = true` is treated as not found by the Iot_Authorizer (geo X-18/X-19). Decisions RT-3, RT-6 and RT-11 are resolved by those amendments; RT-15 to RT-20 are new.

DynamoDB (`Simulations_Table`) stays the authoritative run state. MQTT carries `RunEvent` documents only: progress, stage changes, warnings, completion and bounded telemetry samples. Full trajectories, manifests and metrics never travel over MQTT (5.4).

Design principles:

1. **One topic scheme, one fixture.** `buildRunTopics(env, projectId, runId)` exists once in TypeScript and once in Python. Both pass `services/realtime/fixtures/topics.json`. The browser imports the TypeScript builder through the pure subpath `@simtj/realtime/topics` instead of keeping a third copy (RT-1).
2. **The authorizer is the enforcement point; the browser only decides what to show.** The Iot_Authorizer verifies the Cognito access token, reads the run and the membership, and returns a policy scoped to one run's two topics with an explicit publish deny. The browser's Live_Permission_Check only decides whether to try (13.9).
3. **Pure cores, thin I/O shells.** Every decision that a property covers is a pure function: `decideConnection`, `buildConnectionPolicy`, `preparePublish`, `gateMessage`, `reduceRunStatus`, `reconnectDelayMs`, `deriveLive`, the announcement scheduler, `select_vehicles` and the coalescer step. The handler, the publishers and the browser controller wire those functions to AWS SDK clients, mqtt.js, the Api_Client and timers through injected ports and an injected clock.
4. **Order comes from `sequence`, never from timestamps** (R-03). Liveness uses the browser's own monotonic receipt time, never `occurredAt`.
5. **Every deny looks the same.** The authorizer returns one constant deny response. The reason exists only in the log line (12.7, A-13).

### Research findings that shape the design

| Finding | Source | Design consequence |
|---|---|---|
| For MQTT over WebSockets, a custom authorizer receives credentials either from headers or query parameters of the HTTP upgrade request, or from the MQTT CONNECT username and password. The CONNECT path needs the ALPN `mqtt` TLS extension. | [AWS IoT: Connecting by using custom authentication](https://docs.aws.amazon.com/iot/latest/developerguide/custom-auth.html) | A browser can set neither WebSocket headers nor ALPN, so the token, the run ID and the authorizer name travel as query parameters of the `wss://…/mqtt` URL (A-08, RT-2). |
| The authorizer event carries `protocolData.http.queryString` (a raw `?name=value` string), `protocolData.mqtt.clientId` when sent, and `connectionMetadata.id`. The response holds `isAuthenticated`, `principalId` (`[a-zA-Z0-9]{1,128}`), at most 10 `policyDocuments` of at most 2,048 characters each, `disconnectAfterInSeconds` and `refreshAfterInSeconds`, both from 300 to 86,400. `disconnectAfterInSeconds` is fixed at connect and is not changed by refresh invocations. | [AWS IoT: Defining your Lambda function](https://docs.aws.amazon.com/iot/latest/developerguide/custom-auth-lambda.html) | `principalId` is 32 hex characters of SHA-256 of the Caller_Subject. The policy is split into an allow document and a deny document, and a property checks that each stays under 2,048 characters at maximum ID length. 1.7 needs a floor of 300 seconds (RT-3). |
| The authorizer Lambda timeout limit is 5 seconds. Signing can be disabled, at the cost of invocations from unrecognized clients. | [AWS IoT: Creating and managing custom authorizers](https://docs.aws.amazon.com/iot/latest/developerguide/config-custom-auth.html) | `infrastructure-security` sets a 5 s timeout and `SigningDisabled: true`. The 2,000 ms p95 target (1.11) leaves room for one cold start. The JWKS is fetched once per container and cached (R-01). |
| `infrastructure-security` names the authorizer `simtj-<env>-authorizer` (hyphens; its 8.5 allows underscores only for AgentCore runtimes, gap G-16), passes the user pool ID, the accepted client IDs, both table names and the topic prefix `simtj/<env>/` to the function, grants `GetItem` on both tables (IR-013), and grants `iot:Publish` on `topic/simtj/<env>/projects/*/runs/*` to the run Lambdas and the SUMO task (IS-9). | `infrastructure-security` design, Realtime_Stack and permission table | The authorizer parses its Environment name from the topic prefix. The browser derives the authorizer name from `envName`. The publishers need one more environment variable, the IoT data endpoint (X-03). |
| mqtt.js runs in browsers over WebSockets, accepts any `wss://` URL including query parameters, supports MQTT 5, and disables its own reconnect with `reconnectPeriod: 0`. Chrome's intensive timer throttling in background tabs breaks keepalive intervals under 60 s. | [MQTT.js](https://github.com/mqttjs/MQTT.js), [MQTT.js issue #1083](https://github.com/mqttjs/MQTT.js/issues/1083), [MQTT.js issue #1257](https://github.com/mqttjs/MQTT.js/issues/1257) | mqtt.js is the browser transport, with its reconnect off so the Reconnect_Policy is the only retry loop, and keepalive 120 s (RT-7). |
| `web-shell-auth` exposes `useCurrentRole()`, `useSessionClaims()` (with `accessExp`), `getAccessToken()` (waits on an in-flight refresh, refresh due at `exp − 300`), `setDataModeLabel('realtime', 'LIVE' \| null)`, `claimSimulatedLabel`, `announce(t(...))`, the bus events `realtime.telemetrySample` and `realtime.replayReady`, Runtime_Config `envName` and `iotEndpoint`, `defineEndpoint` for feature endpoints, `ErrorMessage`, and the Client_Logger with `sanitizeEntry`. Its bundle scan rejects AWS region literals. | `web-shell-auth` design, sections Session readers, Label_Bar, App_Event_Bus, Api_Client, Client_Logger, gap G-6 | No AWS SDK in the browser. The WSS URL is built from `iotEndpoint` and `envName` only. |
| The `web-shell-auth` Realtime_Host (its Requirement 20, WS-16) loads the controller with `import('../../features/realtime').then(m => m.createRealtimeController)`, calls the factory with `RealtimeControllerDeps = { projectId, runId, bus, api, getAccessToken, logger, config }` and nothing else, and drives the returned `RealtimeControllerHandle { start(), stop() }`. It starts only when the route has an Active_Run_Id (`/projects/:projectId/runs/:runId/live` or `/projects/:projectId/playback?runId=`) and `can('run.viewLive')`, keeps the handle when only the route changes for the same `runId`, stops before starting a different run, and calls `sync(null)` before sign-out, session end or a role change. A rejected load or a throwing factory or `start` is logged `REALTIME_HOST_START_FAILED` and no handle is kept. The bus slot `realtime.runState: RunStateSnapshot \| null` exists, but its guard accepts only `null` until this spec's schema merges (G-11). The live route is guarded by `run.replay`. | `web-shell-auth` design, Realtime_Host, App_Event_Bus, WS-16, G-11; requirements 17.10 and 20 | The controller is a factory over shell-supplied services (RT-15). Role, subject and token expiry come from the access token returned by `getAccessToken()` (RT-16). The panel reads only `realtime.runState` (RT-17). |
| Every service's project access check treats a Project item with `deleting = true` as not found, and `GET /projects` omits it. `deleting` is an optional boolean on the `Project` META item, absent meaning `false`. | Cross-spec notes (geo X-18/X-19); `data-contracts` 26.12 | The Iot_Authorizer reads `PROJECT#<projectId>` / `META` for every Role and denies with `RUN_NOT_FOUND` when it is missing or `deleting` (RT-19). |
| `simulation-lifecycle` uses `sequence = Lifecycle_Rank × 1,000,000 + stage-local counter` (SL-2), with `run.stage` at counter 0, `run.completed` at rank 6 counter 1, one RUNNING counter shared by progress, warnings and telemetry, and `run.progress` at most once per 5 s of wall time plus one at 100. The runner hands telemetry to the Telemetry_Coalescer at most once per 2 s. It calls `publish(event, { env, projectId })` and logs `{ ok: false }` without changing status. | `simulation-lifecycle` design, SL-2, Event sequence, SumoEngine, X-09, X-10 | The reducer can rely on "a higher sequence never carries a lower Lifecycle_Rank". The 30 s Live_Stale_Window is six progress intervals (A-07 holds). |

## Decisions needing confirmation

| ID | Topic | Decision | Alternative and cost |
|---|---|---|---|
| RT-1 | Topic_Builder home (A-01) | TypeScript `buildRunTopics` lives in `services/realtime/src/topics.ts` and is exported through the pure subpath `@simtj/realtime/topics`, which imports only `@simtj/contracts`. The browser imports that subpath. Python `build_run_topics` lives in `simtj_realtime.topics`. When `contracts-agent` adopts the builder (data-contracts cross-spec gap), both re-export it and the fixture moves with it. | A browser-local copy, as A-01 literally allows. That is a third implementation of one rule, held together only by a fixture. The subpath needs `apps/web/package.json` to depend on `@simtj/realtime` (X-05). |
| RT-2 | Token transport (A-08, 11.4) | `wss://{iotEndpoint}/mqtt?x-amz-customauthorizer-name=simtj-{envName}-authorizer&runId={runId}&token={accessToken}`, each value URL-encoded. The URL exists only inside the transport call and is never logged, stored or emitted. | The MQTT CONNECT password field. Browsers cannot set ALPN, so IoT Core would not run the authorizer for it. |
| RT-3 | `disconnectAfterInSeconds` floor (1.7) | `clamp(remainingTokenSeconds, 300, 86,400)`. A token with less than 300 s left is still allowed, and the connection can outlive the token by less than 300 s. In practice `getAccessToken()` refreshes at `exp − 300`, so a token from it has at least 300 s left. **Resolved: 1.7 was amended to `clamp(remaining, 300, 86400)` (A-15).** | Deny tokens with less than 300 s left. That breaks the 1.9 model, which allows every valid token. |
| RT-4 | Reason codes versus `authorize()` order | `authorize()` checks membership before the grant, so a non-member Player gets `NOT_A_MEMBER`. 12.8 and 12.9 require `ROLE_DENIED` whenever the grant is missing. `decideConnection` therefore computes the log reason with its own precedence (token, role, run, membership) and calls `authorize()` for the allow decision. A test asserts both agree on `allowed` for every input. | Log the `authorize()` reason. That violates 12.8 for Players who are not members. |
| RT-5 | Role from `cognito:groups` (1.14) | The claim must be an array of exactly one string, and that string must be in `ROLES`. Anything else is `ROLE_DENIED`. `resolveRole` is not used, because it picks the highest of several groups. This is the same rule as `web-shell-auth`'s `deriveCurrentRole`. | — |
| RT-6 | `run.warning` and the sequence guard (3.1 versus 3.5) | **3.1 and 3.5 cannot both hold as written.** With one `lastEventsSequence` across all Events_Topic types, a warning at `4,000,006` that arrives before the progress event at `4,000,005` blocks that progress event, so the final `progressPercent` differs from in-order delivery. The design applies the `isNewerEvent` guard to the state-bearing types `run.progress`, `run.stage` and `run.completed`. `run.warning` events are deduplicated by `sequence`, kept as the 5 highest-sequence warnings, and do not move `lastEventsSequence`. **Resolved: 3.1 was amended to name the three state-bearing types, and new 3.8 and 3.9 state the warning rule (A-14).** | Keep 3.1 literal and weaken 3.5 to status only. Status also fails the same counterexample when the warning is the highest event and no status was known before. |
| RT-7 | `progressPercent` normalization | `progressPercent` follows the status: `null` below `RUNNING`, `null` on entering `RUNNING` until a `run.progress` event sets it, `100` for `FINALIZING` and `SUCCEEDED`, `null` for `FAILED` and `CANCELLED`. Only a `run.progress` event whose status is `RUNNING` sets a number. This makes the final percentage a function of the final status and the highest progress event, which is what 3.5 needs. | Keep the last received percentage after a failure. The final value then depends on arrival order. |
| RT-8 | Authoritative read after `run.completed` (6.6 versus 4.5) | After `run.completed`, the returned `Run` status replaces the displayed status even when its rank is lower (6.6). 4.5's rank maximum applies only to the reconnect and panel-open reads. If the returned status is not terminal, the client reads again after 2, 4 and 8 seconds and then stops, leaving the connection open. | Apply the rank maximum. The panel would then show `SUCCEEDED` from MQTT while DynamoDB says `FINALIZING`, which is the case 6.6 forbids. |
| RT-9 | Token refresh reconnect (11.2) | Make before break: open a second connection with the new token and a new client ID, subscribe, resync through `GET /runs/{runId}`, then close the old connection. Both feed the same reducer, so duplicates are dropped by `sequence`. The Connection_Indicator stays `Connected`, and the `LIVE` label does not flicker. | Break then make. The label and indicator would change every hour, and an announcement would fire for a planned reconnect. |
| RT-10 | Non-retryable publish failures | `ERROR_CODE_TABLE` fixes `retryable` per code (RF-15), so `PUBLISH_FAILED` is always retryable. A non-throttling 4xx from IoT Core (for example 403 from a missing `iot:Publish` grant) returns `INTERNAL_ERROR` (`retryable: false`) after one attempt. | A new code `PUBLISH_REJECTED`. One more contract change for a case that signals a deployment bug. |
| RT-11 | Authorizer dependency failure | A DynamoDB or JWKS fetch failure returns the uniform deny and logs reason `AUTHORIZER_ERROR`. **Resolved: 12.1 now lists `AUTHORIZER_ERROR`, and new 12.10 requires this behaviour (A-16).** | Throw. IoT Core then fails the connection with no log line from the function, which hides the failure category. |
| RT-12 | Python publisher packaging (A-05, `simulation-lifecycle` X-09) | Distribution `simtj-realtime`, import package `simtj_realtime`, `src/` layout, a new uv workspace member. `publish(event, target)` where `target` is `PublishTarget(env, project_id)`. Telemetry_Coalescer in `simtj_realtime.telemetry`. | — |
| RT-13 | Telemetry snapshot rule (5.1) | Within one 1 s interval the coalescer keeps the latest offered snapshot as a whole, not a merge of vehicles across snapshots, so one event has one `simTimeSeconds`. Positions are rounded to 6 decimals, speed to 2 and heading to 1, and a heading that rounds to 360.0 becomes 0.0. | A per-vehicle merge. It mixes vehicle states from different simulated times in one sample. |
| RT-14 | Player status refresh (A-12) | No polling. The Player sees the stored status from the panel-open read. | Poll `GET /runs/{runId}` every 30 s for Players. |
| RT-15 | Host-facing controller (14.1, 14.2, 14.8, G-11, WS-16) | `features/realtime/index.tsx` keeps its default `RealtimeFeature` component and adds the named export `createRealtimeController: RealtimeControllerFactory` (types from `apps/web/src/shared`). The factory takes the shell's `RealtimeControllerDeps` and returns `{ start(target?), stop() }`. `start({ projectId, runId })` is the 14.2 call; with no argument it starts for the `projectId` and `runId` in the deps, so the handle also satisfies the shell's `start(): void` type. `reconnect`, `retryLoad`, the Reconnect_Policy and timers stay private to the module. The factory builds the internal controller (`createControllerCore`) with production platform ports (mqtt.js transport, `performance.now`, `setTimeout`, `Math.random`, `crypto.getRandomValues`). | Export the internal controller. The shell would then depend on reconnect and retry methods it must not drive. |
| RT-16 | Session facts inside the controller (13.1, 11.2, 11.5) | `RealtimeControllerDeps` carries `getAccessToken()` but no role, subject or expiry readers (shell 20.8). The controller decodes the payload of the token it gets from `getAccessToken()` without verifying it (the Auth_Module already validated it, and the Iot_Authorizer verifies it again) and reads `cognito:groups` (exactly one value in `ROLES`, RT-5), `sub` and `exp`. This is the 13.1 Caller_Role, from the access token, which carries the same groups value as the ID token (A-17). The refresh signal is a timer at `exp − 240` s that calls `getAccessToken()` and starts make-before-break when the returned token's `exp` is later (RT-9). Unverified claims are used for display decisions and client IDs only (13.9). | Ask `web-shell-agent` to add `role()`, `userSub()` and `accessExp()` to the deps. 20.8 forbids extra deps, and the token already carries them. X-07 is withdrawn. |
| RT-17 | Run_State_Channel publication (14.4, 14.5, 14.7) | After every applied event, authoritative fold, phase change, connection change or stale-window change, the controller calls `bus.set('realtime.runState', toRunStateSnapshot(core))`. The snapshot holds only display data (see Data Models): no token, URL, client ID, S3 key or email. `stop()` writes `null` once when the slot still holds its `runId`, then writes nothing more, so a panel never shows a frozen live view. A rejected `set` (guard failure) is logged by the bus and the controller keeps running. | Publish the full `RealtimeView`. That puts `authoritativeRun` (with `resultManifestS3Key`) on a shared bus that `playback` also reads. |
| RT-18 | Panel commands to the controller (4.7, 4.8) | The "Reconnect" and "Try again" buttons need the running controller, which the shell owns. The controller and the panel live in the same `realtime` module chunk, which the shell loads once (WS-16). The module keeps a private registry `activeControllers: Map<runId, ControllerCommands>`, filled by `start` and cleared by `stop`. The panel calls `commandsFor(runId)?.reconnect()` or `.retryLoad()`. Rendering still comes only from the Run_State_Channel (14.5). | A new bus event `realtime.reconnectRequested`. It needs a shell PR for a call that never leaves the module. |
| RT-19 | Project being deleted (ruling geo X-18/X-19) | The Iot_Authorizer reads `PROJECT#<projectId>` / `META` (`ConsistentRead`, `ProjectionExpression: PK, deleting`) for every Role, in parallel with the membership read. A missing item or `deleting = true` makes the project not a Visible_Project, so the decision is `RUN_NOT_FOUND` with the uniform deny (1.4, 12.7). The refresh every 300 s therefore drops live connections within 300 s of a deletion start. | Leave it to the cascade. The connection would stay allowed until the run item is deleted. |
| RT-20 | Panel when the controller is not running (14.10) and the replay link (6.3, 13.7) | With `run.viewLive` allowed but no snapshot for the route's `runId` (host still loading, or `REALTIME_HOST_START_FAILED`), the panel runs its own `GET /runs/{runId}` through `useStoredRun`, shows the stored status and `realtime.liveNotConnected`, and opens no connection. With `run.viewLive` denied, `useStoredRun` drives the Stored_Run_View (Requirement 13) and emits the 13.7 `realtime.replayReady`. "Open replay" is a router link to `/projects/{projectId}/playback?runId={runId}` with the catalog key `realtime.openReplay` in `en-US` and `es-MX`. | Let the panel start a controller itself. That creates a second connection, which 14.5 and 14.6 forbid. |

## Architecture

```mermaid
flowchart LR
  subgraph aws["AWS (per Environment)"]
    lam["run-* Lambdas<br/>(simulation-lifecycle)"]
    task["SUMO task<br/>(simulation-lifecycle)"]
    iotd["IoT Core data plane<br/>HTTPS Publish"]
    broker["IoT Core broker<br/>MQTT over WSS"]
    authz["iot-authorizer Lambda<br/>(services/realtime)"]
    sim[("Simulations_Table<br/>RUN#id / META")]
    prj[("Projects_Table<br/>PROJECT#p / MEMBER#sub")]
    cog["Cognito JWKS"]
    api["Run_Api GET /runs/{runId}"]
  end
  subgraph web["Browser"]
    host["Realtime_Host<br/>(web-shell-auth)"]
    subgraph rt["realtime Feature_Module"]
      ctrl["Realtime_Controller<br/>(headless)"]
      gate["gateMessage"]
      red["reduceRunStatus"]
      panel["Run_Status_Panel"]
    end
    pb["playback Feature_Module<br/>(3d-playback)"]
  end
  lam -->|"Run_Event_Publisher (TS)"| iotd
  task -->|"Py_Run_Event_Publisher + Telemetry_Coalescer"| iotd
  iotd --> broker
  host -->|"createRealtimeController, start / stop"| ctrl
  ctrl -->|"wss + token + runId"| broker
  broker -->|"connect, refresh every 300 s"| authz
  authz --> cog
  authz -->|"GetItem projectId"| sim
  authz -->|"GetItem META (deleting), MEMBER#sub (non-Admin)"| prj
  broker -->|"events, telemetry"| ctrl
  ctrl --> gate --> red
  ctrl -->|"Api_Client"| api
  api --> sim
  ctrl -->|"realtime.runState (Run_State_Channel)"| bus["App_Event_Bus"]
  ctrl -->|"realtime.telemetrySample, realtime.replayReady"| bus
  bus -->|"realtime.runState"| panel
  bus -->|"realtime.runState, telemetrySample, replayReady"| pb
  ctrl -->|"setDataModeLabel LIVE"| lbl["Label_Bar"]
```

### Connection sequence

```mermaid
sequenceDiagram
  participant H as Realtime_Host
  participant C as Realtime_Controller
  participant A as Api_Client
  participant B as IoT broker
  participant Z as Iot_Authorizer
  H->>C: createRealtimeController(deps), start({ projectId, runId }) (14.2)
  C->>C: token = await getAccessToken(), claims = decode(token) (RT-16)
  C->>C: decideLiveAccess(claims role) (13.1)
  alt live access denied (13.2)
    C-->>H: no read, no connection, no snapshot (the panel shows the Stored_Run_View)
  else live access allowed
    C->>A: GET /runs/{runId} (4.6, 14.2)
    A-->>C: Run
    C->>C: reduceRunStatus(authoritative, resync), bus.set realtime.runState (14.4)
  end
  alt status terminal
    C-->>H: final view (6.2 to 6.5), no connection
  else status not terminal
    C->>C: clientId = sub-16hex
    C->>B: WSS connect (query: authorizer name, runId, token)
    B->>Z: event with queryString
    Z->>Z: verify JWT, read Run, read project META and membership, decideConnection
    Z-->>B: allow + policy, or uniform deny
    B-->>C: CONNACK
    C->>B: SUBSCRIBE events, telemetry (QoS 1)
    B-->>C: messages
    C->>C: gateMessage, reduceRunStatus, deriveLive, bus.set realtime.runState
  end
```

The Run_Status_Panel and the `playback` Feature_Module subscribe to `realtime.runState` and the bus events. Neither opens a connection (14.5, 14.9).

### Realtime_Controller phases

```mermaid
stateDiagram-v2
  [*] --> Loading: start (live access allowed)
  [*] --> Denied: start (live access denied)
  Loading --> Final: stored status terminal
  Loading --> Connecting: stored status not terminal
  Loading --> LoadFailed: GET failed
  LoadFailed --> Loading: Try again
  Connecting --> Resyncing: connected and subscribed
  Resyncing --> Live: GET ok, buffered messages applied
  Resyncing --> Reconnecting: GET failed (retry with policy)
  Live --> Reconnecting: connection dropped, status not terminal
  Reconnecting --> Connecting: delay elapsed (attempt n of 10)
  Reconnecting --> Offline: attempt 10 failed
  Offline --> Reconnecting: Reconnect button
  Live --> Verifying: run.completed applied
  Verifying --> Final: Run terminal
  Live --> Live: token refreshed (make before break)
  Final --> Stopped: stop()
  Denied --> Stopped: stop()
  Live --> Stopped: stop()
  Reconnecting --> Stopped: stop()
  Offline --> Stopped: stop()
  Stopped --> Loading: start (live access allowed)
  Stopped --> [*]
```

`Final` covers the `realtime.replayReady` handoff (`SUCCEEDED` with `resultManifestS3Key`), "Run failed" and "Run cancelled". In `Final`, `Denied` and `Stopped` the controller holds no connection and runs no timer. Every phase can go to `Stopped`; the diagram shows the common ones. The Stored_Run_View for roles without `run.viewLive` is a panel state, not a controller phase (RT-20).

## Components and Interfaces

### Package layout

```
services/realtime/                            @simtj/realtime (private)
├── package.json                              exports ".", "./topics"; deps @simtj/contracts, aws-jwt-verify,
│                                             @aws-sdk/client-dynamodb, @aws-sdk/client-iot-data-plane
├── README.md                                 topic scheme, policy shape, publish ARN pattern (7.6)
├── MEASUREMENTS.md                           authorizer p95, publish latency, telemetry cost (measured only)
├── fixtures/
│   ├── topics.json                           shared TS/Python topic cases (7.4)
│   └── publish-parity.json                   TS-generated publish decisions for 8.9 (drift-checked)
├── scripts/gen-publish-parity.ts             writes publish-parity.json from contract fixtures + seeded corpus
├── src/
│   ├── index.ts                              server barrel
│   ├── topics.ts                             buildRunTopics, TopicIdError, ENV_NAMES, ID patterns (browser-safe)
│   ├── authorizer/
│   │   ├── handler.ts                        Lambda entry: parse, verify, read, decide, respond, log
│   │   ├── parse-event.ts                    parseConnectionParams (pure)
│   │   ├── token.ts                          createTokenVerifier (aws-jwt-verify), classifyTokenError (pure)
│   │   ├── decide.ts                         decideConnection, readRole (pure)
│   │   ├── policy.ts                         buildConnectionPolicy, connectionTtls, DENY_RESPONSE (pure)
│   │   ├── config.ts                         loadAuthorizerConfig (fails closed at init)
│   │   └── ports.ts                          RunLookup, MembershipLookup (+ DynamoDB and memory adapters)
│   ├── publisher/
│   │   ├── prepare.ts                        preparePublish (pure)
│   │   ├── publisher.ts                      createRunEventPublisher (retry, stale guard, logging)
│   │   ├── retry.ts                          classifyTransportError, publishRetryDelayMs (pure)
│   │   └── iot-data-transport.ts             createIotDataTransport (AWS SDK v3)
│   └── log.ts                                buildAuthorizerLogLine, buildPublishFailureLogLine, sanitizeLogValue
└── python/                                   distribution simtj-realtime (uv workspace member)
    ├── pyproject.toml                        deps simtj-contracts, boto3
    ├── src/simtj_realtime/
    │   ├── __init__.py                       publish API re-exports
    │   ├── topics.py                         build_run_topics, TopicIdError, ENV_NAMES
    │   ├── publisher.py                      prepare_publish, RunEventPublisher, PublishTarget, PublishResult
    │   ├── retry.py                          classify_transport_error, publish_retry_delay_seconds
    │   ├── transport.py                      IotDataTransport (boto3 iot-data), MemoryTransport
    │   ├── telemetry.py                      RawVehicleState, select_vehicles, TelemetryCoalescer
    │   └── log.py                            build_publish_failure_log_line, sanitize_log_value
    └── tests/                                test_topics.py, test_publisher.py, test_telemetry.py,
                                              test_publish_parity.py, test_log.py

apps/web/src/features/realtime/               realtime Feature_Module (lazy chunk)
├── index.tsx                                 default export RealtimeFeature(FeatureEntryProps);
│                                             named export createRealtimeController: RealtimeControllerFactory (RT-15)
├── endpoints.ts                              runs.get = defineEndpoint(GET /runs/{runId} → Run)
├── model/
│   ├── displayed-state.ts                    DisplayedState, initialDisplayedState, LIFECYCLE_RANK use
│   ├── gate.ts                               gateMessage (pure)
│   ├── reducer.ts                            reduceRunStatus, processMessage, addWarning (pure)
│   ├── reconnect-policy.ts                   RECONNECT_POLICY, reconnectDelayMs (pure)
│   ├── live.ts                               deriveLive, LIVE_STALE_WINDOW_MS, LiveLabelTracker
│   ├── announcer.ts                          announcerStep (pure scheduler)
│   ├── live-access.ts                        decideLiveAccess (pure)
│   ├── access-claims.ts                      readAccessClaims (pure, unverified payload decode, RT-16)
│   ├── run-state.ts                          toRunStateSnapshot (pure); schema source for the shell slot (RT-17)
│   ├── client-id.ts                          buildClientId (pure)
│   └── ws-url.ts                             buildWsUrl, authorizerNameFor (pure)
├── client/
│   ├── controller-core.ts                    createControllerCore (phases, timers, effects; private API)
│   ├── controller.ts                         createRealtimeController factory over the shell deps (RT-15)
│   ├── registry.ts                           activeControllers, commandsFor (module-private, RT-18)
│   ├── transport.ts                          MqttTransport port, createMqttJsTransport (mqtt.js)
│   └── log.ts                                toRealtimeLogEntry (field allowlist before Client_Logger)
└── ui/
    ├── RunStatusPanel.tsx                    live and final views from realtime.runState; 14.10 view
    ├── StoredRunView.tsx                     role without run.viewLive (Requirement 13)
    ├── ConnectionIndicator.tsx               text state, Reconnect button
    ├── ReplayLink.tsx                        "Open replay" → /projects/{projectId}/playback?runId={runId}
    ├── useRunState.ts                        useBusState('realtime.runState') filtered by runId
    └── useStoredRun.ts                       panel-owned GET /runs/{runId} when no snapshot or role denied
```

Test files sit beside their units as `*.test.ts` and `*.property.test.ts` (TS) and in `python/tests/` (Python).

### Topic_Builder (`src/topics.ts`, `simtj_realtime/topics.py`, Requirement 7)

```ts
export const ENV_NAMES = ['dev', 'demo'] as const;                    // infrastructure-security EnvName
export type EnvName = (typeof ENV_NAMES)[number];
export const TOPIC_PROJECT_ID_PATTERN = /^prj-[a-z0-9-]{1,64}$/;
export const TOPIC_RUN_ID_PATTERN = /^run-[a-z0-9-]{1,64}$/;
export const MAX_TOPIC_BYTES = 256;
export const MAX_TOPIC_LEVELS = 7;
export type TopicKind = 'events' | 'telemetry';
export interface RunTopics { events: string; telemetry: string }
export class TopicIdError extends Error { readonly code = 'TOPIC_ID_INVALID'; readonly argument: 'env' | 'projectId' | 'runId' }
export function buildRunTopics(env: string, projectId: string, runId: string): RunTopics;  // throws TopicIdError
export function topicKindFor(eventType: RunEvent['type']): TopicKind;                     // telemetry iff 'run.telemetry'
```

```python
ENV_NAMES: tuple[str, ...] = ("dev", "demo")
class TopicIdError(ValueError):
    code = "TOPIC_ID_INVALID"
    def __init__(self, argument: Literal["env", "projectId", "runId"]) -> None: ...
@dataclass(frozen=True)
class RunTopics:
    events: str
    telemetry: str
def build_run_topics(env: str, project_id: str, run_id: str) -> RunTopics: ...
def topic_kind_for(event_type: str) -> Literal["events", "telemetry"]: ...
```

- Checks run in argument order: `env` in `ENV_NAMES`, then `projectId`, then `runId` against the 7.2 patterns. The patterns admit only `[a-z0-9-]` after the prefix, so `/`, `+`, `#`, whitespace and non-ASCII cannot reach a topic (7.2). Python uses `re.fullmatch`, so a trailing newline does not slip past `$`.
- Every contract ID (`ID_PATTERNS.prj`, `ID_PATTERNS.run`: `^<prefix>-[a-z0-9][a-z0-9-]{0,47}$`) also passes the topic pattern, so the builder never rejects an ID the contracts accept. The topic pattern is wider (up to 64 characters), which the requirement fixes.
- The longest topic is `simtj/demo/projects/<68>/runs/<68>/telemetry`, 172 bytes, with 7 levels (7.3).
- `topics.json` holds `{ "valid": [{ "env", "projectId", "runId", "expected": { "events", "telemetry" } }], "invalid": [{ "env", "projectId", "runId", "argument" }] }`. Invalid cases include `+`, `#`, `/`, uppercase, an empty suffix, 65-character suffixes, an unknown Environment, and a trailing newline. Both languages iterate every case (7.4).
- `ENV_NAMES` mirrors `infrastructure-security`'s `EnvName`. A test in `services/realtime` fails if the authorizer's topic prefix parser accepts a name outside `ENV_NAMES`. `contracts-agent` hosts both later (RT-1).

### Iot_Authorizer (`src/authorizer/`, Requirements 1, 12)

#### Configuration (read once at container init)

| Variable | Source (Realtime_Stack) | Check |
|---|---|---|
| `USER_POOL_ID` | Auth_Stack user pool | `^[a-z]{2}-[a-z]+-\d_[A-Za-z0-9]+$` |
| `ACCEPTED_CLIENT_IDS` | Auth_Stack app clients (14.42), comma-separated | 1 to 5 non-empty IDs |
| `SIMULATIONS_TABLE`, `PROJECTS_TABLE` | Data tables | non-empty |
| `TOPIC_PREFIX` | `simtj/<env>/` | `^simtj/(dev\|demo)/$`; the Environment name is captured from it |
| `AWS_REGION` | Lambda runtime | non-empty; never hardcoded |

`loadAuthorizerConfig(env)` throws at init on any failure, so a misconfigured function fails every invocation and its `Errors` alarm fires (fail closed). The account ID comes from `context.invokedFunctionArn`.

#### Interfaces

```ts
export interface ConnectionParams { token: string | null; runId: string | null }
export function parseConnectionParams(event: unknown): ConnectionParams;      // pure; reads protocolData.http.queryString

export type TokenCheck =
  | { ok: true; sub: string; groups: unknown; exp: number }
  | { ok: false; reason: 'TOKEN_INVALID' | 'TOKEN_EXPIRED' };
export interface TokenVerifier { verify(token: string | null): Promise<TokenCheck> }
export function createTokenVerifier(c: { userPoolId: string; clientIds: readonly string[] }): TokenVerifier;
export function classifyTokenError(e: unknown): 'TOKEN_INVALID' | 'TOKEN_EXPIRED';   // pure

export interface RunLookup { getRunProjectId(runId: string): Promise<string | null> }            // consistent read
export interface MembershipLookup { isMember(projectId: string, userSub: string): Promise<boolean> } // consistent read
export type ProjectState = 'active' | 'deleting' | 'missing';
export interface ProjectLookup { getProjectState(projectId: string): Promise<ProjectState> }       // consistent read (RT-19)

export type ReasonCode = 'TOKEN_INVALID' | 'TOKEN_EXPIRED' | 'ROLE_DENIED' | 'NOT_A_MEMBER'
  | 'RUN_NOT_FOUND' | 'AUTHORIZER_ERROR' | 'ALLOWED';
export function readRole(groups: unknown): Role | null;                       // exactly one value in ROLES (RT-5)

export interface DecisionInput {
  token: TokenCheck;
  role: Role | null;                       // readRole(groups) when token ok
  run: { found: false } | { found: true; projectId: string };
  project: ProjectState | null;            // null when not read (earlier deny)
  isMember: boolean | null;                // null when not read (Admin, earlier deny)
}
export type Decision =
  | { allowed: true; reason: 'ALLOWED'; role: Role; projectId: string }
  | { allowed: false; reason: Exclude<ReasonCode, 'ALLOWED'> };
export function decideConnection(i: DecisionInput): Decision;                  // pure

export interface PolicyInput { region: string; accountId: string; callerSub: string; topics: RunTopics }
export function buildConnectionPolicy(i: PolicyInput): IotPolicyDocument[];    // pure, two documents
export function connectionTtls(exp: number, nowSeconds: number):
  { disconnectAfterInSeconds: number; refreshAfterInSeconds: 300 };            // pure (RT-3)
export const DENY_RESPONSE: Readonly<{ isAuthenticated: false }>;              // frozen, identical for every reason

export interface AuthorizerDeps { config: AuthorizerConfig; verifier: TokenVerifier; runs: RunLookup;
  projects: ProjectLookup; members: MembershipLookup; clock: { nowMs(): number }; log: (line: string) => void }
export function createAuthorizerHandler(deps: AuthorizerDeps):
  (event: unknown, context: { invokedFunctionArn: string }) => Promise<AuthorizerResponse>;
```

#### Flow

1. `parseConnectionParams` parses `protocolData.http.queryString` with `URLSearchParams`. It takes exactly one `token` and one `runId` value. A repeated parameter, a missing query string or a value longer than 8,192 characters gives `null` for that parameter. Headers, the MQTT username and password, and the client ID are ignored (1.8).
2. `verifier.verify(token)` uses `aws-jwt-verify`'s `CognitoJwtVerifier` with `tokenUse: 'access'`, `clientId: ACCEPTED_CLIENT_IDS` and the user pool issuer. That checks the signature against the user pool JWKS, `token_use`, `client_id`, `iss` and `exp` (1.1). The JWKS is fetched once per container through `hydrate()` at init and cached in memory. An unknown `kid` triggers one refetch, rate limited by the library. A null token is `TOKEN_INVALID` without a verify call. `JwtExpiredError` maps to `TOKEN_EXPIRED`; every other verification error maps to `TOKEN_INVALID` (1.2).
3. With a valid token, `runs.getRunProjectId(runId)` reads `RUN#<runId>` / `META` from the Simulations_Table with `ConsistentRead: true` and `ProjectionExpression: projectId` (1.3). It reads only `projectId`, so `createdBy` is never read and grants nothing. A `runId` that fails `TOPIC_RUN_ID_PATTERN` is treated as not found without a read. A stored `projectId` that fails `TOPIC_PROJECT_ID_PATTERN` is also treated as not found.
4. `readRole(groups)` returns the Caller_Role (1.14, RT-5). It reads only the validated token (1.8).
5. When the role is not Admin, the grant `PERMISSION_MATRIX[role]['run.viewLive']` is `ALLOW`, and the run was found, `members.isMember(projectId, sub)` reads `PROJECT#<projectId>` / `MEMBER#<sub>` from the Projects_Table with `ConsistentRead: true` and `ProjectionExpression: PK` (1.12). Admin skips the read (1.13). In the same step, for every granted Role including Admin, `projects.getProjectState(projectId)` reads `PROJECT#<projectId>` / `META` with `ConsistentRead: true` and `ProjectionExpression: PK, deleting`: no item is `missing`, `deleting = true` is `deleting`, anything else is `active` (RT-19). The two reads run in parallel, so the extra read adds no sequential round trip. Both use `GetItem`, which IR-013 already grants.
6. `decideConnection` applies this precedence for the reason, and the decision is allowed only for `ALLOWED`:

   | Order | Condition | Reason |
   |---|---|---|
   | 1 | token check failed | `TOKEN_INVALID` or `TOKEN_EXPIRED` |
   | 2 | `role` is null, or `PERMISSION_MATRIX[role]['run.viewLive'] !== 'ALLOW'` | `ROLE_DENIED` (12.8) |
   | 3 | run not found, or `project` is `missing` or `deleting` | `RUN_NOT_FOUND` (1.4, RT-19) |
   | 4 | role is not Admin and `isMember` is false | `NOT_A_MEMBER` (12.9) |
   | 5 | otherwise | `ALLOWED` |

   When the decision is allowed, it also calls `authorize({ role, permission: 'run.viewLive', isProjectMember: role === 'simtj-admin' || isMember === true, isRunCreator: false })` (the Live_Permission_Check). If `authorize` disagrees, the handler denies with `AUTHORIZER_ERROR`. That cannot happen with the current matrix, and Property 1 proves they agree (RT-4).
7. Allowed: the response is `{ isAuthenticated: true, principalId, policyDocuments: buildConnectionPolicy(…), ...connectionTtls(exp, now) }`, with `principalId` = the first 32 hex characters of SHA-256(`sub`). Denied: `DENY_RESPONSE` and nothing else (1.2, 1.4, 12.7).
8. Any thrown error or timeout from a lookup or the verifier's JWKS fetch is caught, and the handler returns `DENY_RESPONSE` with reason `AUTHORIZER_ERROR` (12.10, RT-11). Each DynamoDB call has a 1,000 ms request timeout and the SDK's own retries are limited to 1, so a stalled dependency ends in a logged deny well inside the 5 s IoT Core limit. A JWKS fetch failure during `hydrate()` at init does not fail init; the first verification retries the fetch and maps its failure to `AUTHORIZER_ERROR`, not `TOKEN_INVALID`.
9. One log line per invocation (12.1, 12.2): `buildAuthorizerLogLine({ runId, projectId?, role?, decision, reason, durationMs, userRef?, connectionId })`, where `runId` is logged only when it passes the topic pattern (otherwise `"invalid"`), `role` only when the token is valid, and `userRef` is the first 12 hex characters of SHA-256(`sub`).

Refresh invocations every 300 s (`refreshAfterInSeconds`) re-run the same flow on the same connection data. A removed member, a deleted run, a project whose deletion started, or an expired token therefore loses the connection at the next refresh (R-02).

#### Policy shape (`buildConnectionPolicy`, 1.5, 1.6)

With `arn = arn:aws:iot:<region>:<account>` and `T = buildRunTopics(env, projectId, runId)`:

```json
[
  { "Version": "2012-10-17", "Statement": [
    { "Effect": "Allow", "Action": "iot:Connect",   "Resource": "<arn>:client/<sub>-*" },
    { "Effect": "Allow", "Action": "iot:Subscribe", "Resource": ["<arn>:topicfilter/<T.events>", "<arn>:topicfilter/<T.telemetry>"] },
    { "Effect": "Allow", "Action": "iot:Receive",   "Resource": ["<arn>:topic/<T.events>", "<arn>:topic/<T.telemetry>"] } ] },
  { "Version": "2012-10-17", "Statement": [
    { "Effect": "Deny",  "Action": ["iot:Publish", "iot:RetainPublish"], "Resource": "*" } ] }
]
```

- The Caller_Subject is a UUID, so the connect resource has no wildcard other than the trailing `*`, and `{sub}-{16 hex}` (53 characters) matches it.
- The topic filters are exact topics, with no `+` or `#`, so one connection can subscribe to exactly two topics.
- At maximum ID length (68-character IDs, `demo`, a 14-character region, a 12-digit account), the allow document is about 1,000 characters, under the 2,048-character limit. Property 2 checks this bound on generated inputs, not on this estimate.

`connectionTtls(exp, now)` returns `disconnectAfterInSeconds = min(86,400, max(300, exp − now))` and `refreshAfterInSeconds = 300` (1.7, RT-3).

### Publishers (`src/publisher/`, `simtj_realtime/publisher.py`, Requirement 8)

```ts
export interface PublishTarget { env: EnvName; projectId: string }
export type PublishResult =
  | { ok: true; topic: string; eventId: string }
  | { ok: false; error: ErrorEnvelope };
export type Prepared =
  | { ok: true; topic: string; kind: TopicKind; runId: string; eventId: string; sequence: number;
      correlationId: string; type: RunEvent['type']; payload: Uint8Array }
  | { ok: false; error: ErrorEnvelope };
export function preparePublish(event: unknown, target: PublishTarget, newCorrelationId: () => string): Prepared; // pure

export interface IotDataPort { publish(m: { topic: string; payload: Uint8Array; qos: 1; retain: false }): Promise<void> }
export type TransportFailure = 'RETRYABLE' | 'NON_RETRYABLE';
export function classifyTransportError(e: unknown): TransportFailure;                    // pure
export function publishRetryDelayMs(retryIndex: 0 | 1, random: () => number): number;   // random() × 200 × 2^i
export const MAX_PUBLISH_RETRIES = 2;

export interface RunEventPublisher { publish(event: unknown, target: PublishTarget): Promise<PublishResult> }
export function createRunEventPublisher(deps: { transport: IotDataPort; sleep: (ms: number) => Promise<void>;
  random: () => number; clock: { nowMs(): number }; log: (line: string) => void;
  newCorrelationId?: () => string; maxTrackedRuns?: number }): RunEventPublisher;
export function createIotDataTransport(o: { endpoint: string; requestTimeoutMs?: number }): IotDataPort;
```

```python
@dataclass(frozen=True)
class PublishTarget:
    env: str
    project_id: str
@dataclass(frozen=True)
class PublishResult:
    ok: bool
    topic: str | None = None
    event_id: str | None = None
    error: dict[str, Any] | None = None          # ErrorEnvelope wire dict
def prepare_publish(event: Mapping[str, Any], target: PublishTarget, new_correlation_id: Callable[[], str]) -> Prepared: ...
def classify_transport_error(e: BaseException) -> Literal["RETRYABLE", "NON_RETRYABLE"]: ...
def publish_retry_delay_seconds(retry_index: Literal[0, 1], random: Callable[[], float]) -> float: ...
class RunEventPublisher:
    def __init__(self, transport: IotDataPortProtocol, *, sleep, random, clock, log, max_tracked_runs: int = 1000) -> None: ...
    def publish(self, event: Mapping[str, Any], target: PublishTarget) -> PublishResult: ...   # never raises
```

`preparePublish` (pure, identical in both languages) runs in this order:

1. `parseContract('RunEvent', event)` (Zod) or `parse_contract('RunEvent', event)` (Pydantic). Failure returns `EVENT_INVALID` with the adapter's `fieldErrors`, `retryable: false`, and the event's `correlationId` when it is a UUID string, otherwise a new UUID (8.2, 8.3).
2. `buildRunTopics(target.env, target.projectId, event.runId)`, then the topic for `topicKindFor(event.type)` (8.1). A `TopicIdError` returns `TOPIC_ID_INVALID`.
3. The payload is `canonicalJson(event)` (JCS, from `@simtj/contracts`; `canonical_json(to_wire(model))` in Python) encoded as UTF-8. More than `MAX_MQTT_PAYLOAD_BYTES` returns `PAYLOAD_TOO_LARGE`, `retryable: false` (8.4). JCS gives the same bytes in both languages for the same document (8.9).
4. `sequence` and `correlationId` are copied from the event, never assigned or rewritten (8.10).

`publish` then:

5. **Stale guard (8.8).** The instance keeps `lastSent: Map<runId:kind, sequence>`, updated only after a successful send, bounded to `maxTrackedRuns` entries with least-recently-used eviction. If `sequence ≤ lastSent`, it returns `EVENT_SEQUENCE_STALE` and sends nothing. A caller retrying a failed publish with the same event therefore succeeds, and a repeat of a successful publish is suppressed.
6. **Send (8.5, 8.6).** `transport.publish({ topic, payload, qos: 1, retain: false })`. The AWS SDK's own retries are off (`maxAttempts: 1` in TS, `Config(retries={"max_attempts": 1})` in Python) and each attempt has a 2 s timeout, so the policy below is the only retry loop. `classifyTransportError` returns `RETRYABLE` for `ThrottlingException`, HTTP 429, any HTTP 5xx, connection errors and timeouts, and `NON_RETRYABLE` otherwise. A retryable failure is retried at most 2 times after `publishRetryDelayMs(i)` (full jitter, 0–200 ms then 0–400 ms). After the last retryable failure the result is `PUBLISH_FAILED` (`retryable: true`). A non-retryable failure returns `INTERNAL_ERROR` at once (RT-10).
7. **Never throw (8.7).** The whole body is wrapped. Any unexpected exception becomes `INTERNAL_ERROR`. The publisher never reads or writes run status.
8. **Logging (12.3, 12.6).** Each failed publish logs one line from `buildPublishFailureLogLine({ runId, eventId, type, sequence, correlationId, code, durationMs })`. Fields missing from an invalid event are omitted. The payload body is never logged. Every error envelope carries the event's `correlationId` when it has one.

Transports: `createIotDataTransport` wraps `IoTDataPlaneClient` + `PublishCommand` from AWS SDK v3, with `endpoint: https://<IOT_DATA_ENDPOINT>`. Python `IotDataTransport` wraps `boto3.client("iot-data", endpoint_url=…)`. Both read the endpoint from the environment variable `IOT_DATA_ENDPOINT`, which `infra-agent` sets from the `IotEndpoint` custom resource (X-03). `MemoryTransport` / `createMemoryTransport` record calls for tests and for `simulation-lifecycle`'s Local_Runner_Mode, and are labelled fakes.

### Telemetry_Coalescer (`simtj_realtime/telemetry.py`, Requirement 5)

```python
@dataclass(frozen=True)
class RawVehicleState:
    vehicle_id: str
    lon: float
    lat: float
    speed_mps: float
    heading_deg: float

def vehicle_rank_key(vehicle_id: str) -> bytes: ...          # SHA-256(UTF-8 vehicleId) digest
def select_vehicles(states: Sequence[RawVehicleState], limit: int = MAX_TELEMETRY_VEHICLES) -> list[RawVehicleState]: ...
def build_telemetry_event(*, run_id: str, correlation_id: str, sequence: int, event_id: str, occurred_at: str,
                          sim_time_seconds: float, vehicles: Sequence[RawVehicleState]) -> dict[str, Any]: ...

class TelemetryCoalescer:
    def __init__(self, *, run_id: str, correlation_id: str,
                 next_sequence: Callable[[], int], event_id_for: Callable[[int], str],
                 monotonic: Callable[[], float], utc_now_iso: Callable[[], str],
                 interval_seconds: float = 1.0, limit: int = MAX_TELEMETRY_VEHICLES) -> None: ...
    def offer(self, sim_time_seconds: float, states: Sequence[RawVehicleState]) -> dict[str, Any] | None: ...
    def poll(self) -> dict[str, Any] | None: ...
    def close(self) -> None: ...
```

- **Cadence (5.1).** `offer` stores the snapshot as `pending`, replacing any earlier pending snapshot (RT-13), then calls `poll`. `poll` emits only when `pending` exists and `monotonic() − last_emit ≥ interval_seconds` (or nothing was emitted yet). It then clears `pending` and sets `last_emit`. The runner calls `poll` between TraCI batches, so a pending snapshot leaves within one interval after it becomes due. The runner creates the coalescer on entering `RUNNING` and calls `close()` before `FINALIZING`. After `close()`, `offer` and `poll` return `None`.
- **Selection (5.2).** `select_vehicles` drops duplicate `vehicle_id`s (last wins), sorts by `vehicle_rank_key` ascending, ties broken by `vehicle_id`, and keeps the first `limit`.
- **Sequence and ID.** `next_sequence()` is called only when an event is emitted, so no counter value is burned. It is the runner's RUNNING `StageCounter` (SL-2). `event_id_for(sequence)` is the runner's `ev-` rule. Sequence assignment stays with the caller (8.10).
- **Shape (5.3).** `build_telemetry_event` rounds and normalizes (RT-13), validates with `parse_contract('RunEvent', …)` and measures `canonical_json` bytes. If the document is over `MAX_MQTT_PAYLOAD_BYTES`, which DC-3 makes impossible at 200 vehicles, it drops vehicles from the end of the selection until it fits, and logs `TELEMETRY_TRIMMED` with the count. A sample that still fails validation is dropped and logged `TELEMETRY_INVALID`. The coalescer only builds events. The runner passes them to `RunEventPublisher.publish`.
- MQTT carries only these samples. No code path in `services/realtime` publishes a trajectory chunk, result manifest or metrics document (5.4). A test scans the package for `TrajectoryChunk`, `ResultManifest` and `RunMetrics` imports in the publisher modules, and `preparePublish` accepts only `RunEvent`.

### Browser: transport and URL (`client/transport.ts`, `model/ws-url.ts`, `model/client-id.ts`)

```ts
export interface MqttConnectOptions { url: string; clientId: string; connectTimeoutMs: number }
export interface MqttConnection {
  subscribe(topics: readonly string[]): Promise<{ granted: readonly string[]; failed: readonly string[] }>;
  onMessage(fn: (topic: string, payload: Uint8Array) => void): () => void;
  onClose(fn: (reason: 'closed' | 'error' | 'offline') => void): () => void;
  end(): Promise<void>;
}
export interface MqttTransport { connect(o: MqttConnectOptions): Promise<MqttConnection> }  // rejects on failure
export function createMqttJsTransport(): MqttTransport;                                     // mqtt.js adapter

export function buildWsUrl(i: { iotEndpoint: string; envName: EnvName; runId: string; token: string }): string; // pure
export function authorizerNameFor(envName: EnvName): `simtj-${EnvName}-authorizer`;   // infra 8.5, G-16
export function buildClientId(userSub: string, randomBytes: (n: number) => Uint8Array): string;  // `${sub}-${16 hex}`
```

**Library choice: mqtt.js (version pinned at implementation).**

| Option | Works with an IoT custom authorizer from a browser | Assessment |
|---|---|---|
| **mqtt.js 5.x** | Yes. It takes the full `wss://host/mqtt?…` URL, so the authorizer name, run ID and token ride in the query string. | No AWS SDK, no region table, no SigV4. MQTT 5 support, `Uint8Array` payloads, `reconnectPeriod: 0` turns its own retries off. Widely used and maintained. **Chosen.** |
| `aws-iot-device-sdk-v2` (browser build) | Yes | Pulls in the AWS CRT browser layer and credential providers. Larger bundle, and its region and endpoint helpers risk the `AWS_REGION` literal check of the shell's bundle scan (G-6). |
| Eclipse Paho JS | Yes | No ESM build or TypeScript types, and little maintenance. |

mqtt.js settings: `protocolVersion: 5`, `clean: true`, `reconnectPeriod: 0`, `keepalive: 120` (Chrome background throttling breaks intervals under 60 s), `connectTimeout: 10_000`, `resubscribe: false`. Subscriptions use QoS 1. mqtt.js is imported only from `client/transport.ts`, so it lands in the lazily loaded `realtime` chunk. `apps/web/package.json` gains `mqtt` through `web-shell-agent` (X-05). The build test confirms that the realtime chunk passes the shell's bundle scan, and its gzip size is recorded in `apps/web` build output, not assumed.

- `buildWsUrl` returns `wss://{iotEndpoint}/mqtt?x-amz-customauthorizer-name={authorizerNameFor(env)}&runId={runId}&token={token}` with every value passed through `encodeURIComponent` (RT-2). The token appears in no other string the module builds.
- The controller passes the URL straight to `transport.connect` and drops it. It never puts the URL, the token or the client ID into the logger, the App_Event_Bus, React state or any storage API (11.4). An ESLint rule in the feature forbids `localStorage`, `sessionStorage` and `indexedDB` references in `features/realtime/**`.
- `buildClientId` uses `crypto.getRandomValues` for 8 bytes, rendered as 16 lowercase hex characters, after the Caller_Subject from `readAccessClaims(token).sub` (11.5, RT-16).

### Browser: message gate (`model/gate.ts`, Requirement 2)

```ts
export type GateCategory = 'EVENT_TOO_LARGE' | 'EVENT_INVALID' | 'EVENT_MISROUTED' | 'EVENT_SCHEMA_UNSUPPORTED';
export type GateResult =
  | { ok: true; event: RunEvent }
  | { ok: false; category: GateCategory; ids: { eventId?: string; sequence?: number; correlationId?: string } };
export function gateMessage(i: { kind: TopicKind; payload: Uint8Array; runId: string }): GateResult;  // pure
```

1. `payload.byteLength > MAX_MQTT_PAYLOAD_BYTES` → `EVENT_TOO_LARGE`, without decoding (2.1).
2. `new TextDecoder('utf-8', { fatal: true })` then `JSON.parse`. Any exception → `EVENT_INVALID` (2.3).
3. `parseContract('RunEvent', json)`. Code `UNSUPPORTED_SCHEMA_VERSION` → `EVENT_SCHEMA_UNSUPPORTED` (2.5). Any other failure → `EVENT_INVALID` (2.2, 2.3). The contracts reader also rejects a newer minor version (`isReadable`), which this spec accepts, because readers deploy before writers (data-contracts R-05).
4. `event.runId !== runId`, or `topicKindFor(event.type) !== kind` → `EVENT_MISROUTED` (2.4).

`ids` holds only values that passed their own ID or integer schema, so the log never carries text from a malformed message.

### Browser: Run_Status_Reducer (`model/reducer.ts`, Requirements 3, 4, 5.5, 6.6)

```ts
export type ReducerInput =
  | { kind: 'event'; topic: TopicKind; event: RunEvent; receivedAtMs: number }
  | { kind: 'authoritative'; run: Run; mode: 'resync' | 'afterCompleted' };
export type ReduceOutcome = 'APPLIED' | 'STALE' | 'TERMINAL_IGNORED' | 'DUPLICATE' | 'FOLDED';
export interface ReduceResult {
  state: DisplayedState; outcome: ReduceOutcome;
  conflict: { displayed: RunStatus; authoritative: RunStatus } | null;   // → REALTIME_STATE_CONFLICT
  telemetry: TelemetrySample | null;                                    // sample to emit on the bus (5.6)
  completed: boolean;                                                   // run.completed applied → verify (6.1)
}
export function reduceRunStatus(s: DisplayedState, i: ReducerInput): ReduceResult;                 // pure (3.7)
export function processMessage(s: DisplayedState, m: { kind: TopicKind; payload: Uint8Array;
  receivedAtMs: number }): ReduceResult & { rejected: GateResult | null };                        // gate ∘ reducer
export function percentFor(status: RunStatus | null, progress: number | null): number | null;      // RT-7
```

Rules, with `rank` = `LIFECYCLE_RANK` from `simulation-lifecycle` (A-06), terminal = rank 6:

| Input | Rule |
|---|---|
| Events_Topic `run.progress`, `run.stage`, `run.completed` | Applied only if `isNewerEvent(lastEventsSequence, event)` (3.1), else `STALE`. While the displayed status is terminal, `run.progress` and `run.stage` are `TERMINAL_IGNORED` (3.4). When applied, `lastEventsSequence := event.sequence`, `lastEventAt := receivedAtMs`, and the new status is the event status (`status`, `toStatus`) when its rank is ≥ the displayed rank, else the displayed status (3.3). `progressPercent := percentFor(newStatus, event is run.progress with status RUNNING ? event.progressPercent : previous)` (RT-7). `run.completed` sets `completed: true`. |
| Events_Topic `run.warning` | Not subject to the `isNewerEvent` guard (3.1 as amended). Added only when no warning with the same `sequence` was applied for the run (3.8), else `DUPLICATE`. While the displayed status is terminal a new warning is still added, because 3.4 names only progress, stage and telemetry. The list is kept sorted by `sequence` ascending and holds every distinct warning up to `MAX_DISPLAYED_WARNINGS` (100), so 3.9's "exactly one entry per distinct `sequence`" holds for every run with at most 100 warnings. Past 100 the lowest sequence is dropped and `REALTIME_WARNINGS_TRUNCATED` is logged once per run, which keeps the Run_State_Channel payload bounded. `lastEventAt := receivedAtMs` when added. It does not move `lastEventsSequence` or `status` (3.8, RT-6). |
| Telemetry_Topic `run.telemetry` | `TERMINAL_IGNORED` while terminal (3.4). Applied only if `isNewerEvent(lastTelemetrySequence, event)` (3.2). When applied, `lastTelemetrySequence := sequence` and `latestTelemetry := event.sample`, replacing the previous sample (5.5), and `telemetry` is set for the bus (5.6). It does not change `lastEventAt`. |
| `authoritative`, `resync` | If `run.status` is terminal: `status := run.status`; `conflict` set when the displayed status was a different terminal status (4.4). Otherwise `status :=` the higher-ranked of displayed and `run.status` (4.5). `progressPercent := percentFor(status, previous)`. `authoritativeRun := run`. |
| `authoritative`, `afterCompleted` | `status := run.status` (6.1, 6.6); `conflict` set when the last applied `run.completed` status differs from `run.status`. `authoritativeRun := run`. |

`percentFor` returns `null` for ranks below `RUNNING`, the given progress (or `null`) for `RUNNING`, `100` for `FINALIZING` and `SUCCEEDED`, and `null` for `FAILED` and `CANCELLED`. The reducer imports nothing that does I/O (3.7).

### Browser: Reconnect_Policy and liveness (`model/reconnect-policy.ts`, `model/live.ts`)

```ts
export const RECONNECT_POLICY = { baseMs: 1000, factor: 2, capMs: 30_000, maxAttempts: 10 } as const;
export function reconnectDelayMs(attempt: number, random: () => number): number;  // random() × min(cap, base × 2^(n−1))
export const LIVE_STALE_WINDOW_MS = 30_000;
export interface LiveInputs { connection: ConnectionState; status: RunStatus | null; lastEventAt: number | null }
export function deriveLive(i: LiveInputs, nowMs: number): { live: boolean; stale: boolean; nextChangeAtMs: number | null };
export class LiveLabelTracker {        // owns the LIVE label value and one timer
  constructor(d: { clock: { nowMs(): number }; setTimer: (atMs: number, fn: () => void) => () => void;
                   setLabel: (v: 'LIVE' | null) => void });
  update(i: LiveInputs): void;          // called after every connection, reducer or session change
  dispose(): void;                      // clears the label and the timer
}
export type ConnectionState = { kind: 'connected' } | { kind: 'reconnecting'; attempt: number } | { kind: 'offline' };
```

- `reconnectDelayMs` throws a `RangeError` for an attempt outside 1..10. `random` is `Math.random` in production and a seeded source in tests (4.2).
- `deriveLive`: `live` holds exactly when `connection.kind === 'connected'`, the status is non-null and not terminal, and `nowMs − lastEventAt < LIVE_STALE_WINDOW_MS` (9.1). `stale` holds when the connection is open, the status is non-terminal, and no event was applied inside the window, or none since connecting (9.3). `nextChangeAtMs = lastEventAt + 30,000` while live.
- `LiveLabelTracker.update` calls `setLabel` only when the derived value changes, and arms one timer at `nextChangeAtMs`, so expiry clears the label at the instant the window closes rather than on a polling tick (9.2). Connection loss, a terminal status, the session ending and unmount clear the label synchronously in the same handler. `setLabel` is `setDataModeLabel('realtime', v)`. The client never passes `'REPLAY'` (9.5), which the type `Extract<DataModeValue, 'LIVE'>` also enforces.

### Browser: announcement scheduler (`model/announcer.ts`, Requirement 10)

```ts
export type Announcement =
  | { kind: 'status'; status: RunStatus; terminal: boolean }
  | { kind: 'progress'; milestone: 25 | 50 | 75 }
  | { kind: 'connection'; state: 'reconnecting' | 'offline' };
export interface AnnouncerState { windowEndsAtMs: number | null; pending: Announcement | null;
  milestonesSpoken: ReadonlySet<25 | 50 | 75>; lastStatus: RunStatus | null; lastPercent: number | null }
export type AnnouncerInput =
  | { kind: 'state'; status: RunStatus | null; progressPercent: number | null; connection: ConnectionState }
  | { kind: 'tick' };
export function announcerStep(s: AnnouncerState, i: AnnouncerInput, nowMs: number):
  { state: AnnouncerState; speak: readonly Announcement[]; wakeAtMs: number | null };    // pure
export const ANNOUNCE_WINDOW_MS = 5_000;
```

- A status change produces `status` (10.1). A terminal status is spoken at once, drops any pending message and does not open a window (10.3).
- `progressPercent` crossing 25, 50 or 75 for the first time produces one `progress` milestone each (10.4). A jump from 10 to 80 produces only 75, the highest crossed, because all three are marked spoken.
- A connection change to `reconnecting` (first attempt of a cycle only, not every attempt) or `offline` produces `connection` (10.5).
- Non-terminal messages: when no window is open, the message is spoken at once and a 5 s window opens. Inside a window, the message replaces `pending`. At `windowEndsAtMs` (the `tick` the controller schedules from `wakeAtMs`), a pending message is spoken and a new window opens (10.2). So two non-terminal messages are never less than 5 s apart.
- The panel maps each `Announcement` to `t('realtime.announce.status', { status: t('realtime.status.<S>') })`, `t('realtime.announce.progress', { percent: formatNumber(locale, n) })` or `t('realtime.announce.connection.<state>')`, and calls `announce()` with polite priority.

### Browser: live access decision (`model/live-access.ts`, Requirement 13)

```ts
export function decideLiveAccess(role: Role | null): boolean;
// = authorize({ role, permission: 'run.viewLive', isProjectMember: true, isRunCreator: false }).allowed
```

The controller evaluates it with the role from `readAccessClaims(await getAccessToken())` before any connection attempt (13.1, RT-16). The panel evaluates it with `useCurrentRole()`, which the Auth_Module reads from the ID token's `cognito:groups`, the same value (A-17). Membership is presumed `true`, because the project already loaded through `ProjectContext` (`web-shell-auth` WS-3). When it returns `false`, the controller makes no read and no connection attempt, starts no Reconnect_Policy and never touches the `LIVE` label (13.2, 13.4). A role change makes the Realtime_Host call `stop()` (shell 20.7) and, if `run.viewLive` is granted, `start` again, so the controller needs no role subscription. The decision is a display decision only (13.9).

### Browser: Realtime_Controller (`client/controller.ts`, `client/controller-core.ts`, Requirement 14)

The host-facing factory and the internal core are separate. The shell sees only the factory and its `{ start, stop }` handle (RT-15). Reconnect, retry and timers live in the core.

```ts
// client/controller.ts — the public surface, re-exported by index.tsx
import type { RealtimeControllerDeps, RealtimeControllerFactory } from '../../../shared';
export interface RealtimeTargetIds { projectId: ProjectId; runId: RunId }
export interface RealtimeControllerHandleImpl {
  start(target?: RealtimeTargetIds): Promise<void>;   // no argument → deps.projectId / deps.runId
  stop(): void;
}
export const createRealtimeController: RealtimeControllerFactory;           // = makeRealtimeControllerFactory(PRODUCTION_PLATFORM)
export function makeRealtimeControllerFactory(p: ControllerPlatform):      // tests inject fakes
  (deps: RealtimeControllerDeps) => RealtimeControllerHandleImpl;

export interface ControllerPlatform {
  transport: MqttTransport;                         // createMqttJsTransport() in production
  clock: { nowMs(): number };                       // performance.now based, monotonic
  setTimer: (atMs: number, fn: () => void) => () => void;
  random: () => number; randomBytes: (n: number) => Uint8Array;
  setLiveLabel: (bus: AppEventBus, v: 'LIVE' | null) => void;   // setDataModeLabel('realtime', v)
}

// model/access-claims.ts (pure, RT-16)
export interface AccessClaims { sub: string; role: Role | null; exp: number }
export function readAccessClaims(token: string): AccessClaims | null;   // base64url JSON payload; null when malformed

// client/controller-core.ts — private to the module
export interface ControllerCore {
  run(target: RealtimeTargetIds): Promise<void>;    // Loading → … (phases above)
  reconnect(): void; retryLoad(): void;             // reached only through registry.ts (RT-18)
  shutdown(): void;                                 // end connection, cancel timers, clear LIVE
  snapshot(): RunStateSnapshot;                     // toRunStateSnapshot of the current state
}
export function createControllerCore(d: RealtimeControllerDeps & ControllerPlatform,
  publish: (s: RunStateSnapshot) => void): ControllerCore;
```

Handle semantics:

| Call | Behaviour |
|---|---|
| `start(t)` while stopped | Registers the core in `activeControllers` under `t.runId`, then runs it for `t` (14.2). Returns after the first snapshot is published or the live check denies. |
| `start(t)` while started for the same `runId` | No effect: same connection, same Displayed_State (14.8). |
| `start(t)` while started for another `runId` | Runs `stop()` first, then starts for `t`, so at most one connection exists (14.6). The shell never does this (it stops first, 20.4), but the handle does not rely on it. |
| `stop()` | `shutdown()`: unsubscribe both topics, `end()` the connection, cancel the Reconnect_Policy and every timer, clear `LIVE` in the same call (14.7 asks within 1 s), write `realtime.runState := null` once if the slot still holds this `runId`, remove the registry entry, and ignore every later message, timer or API response of the old run (each async step checks a per-start generation number). Idempotent. |
| `start` or `stop` throws | Never by design. An unexpected exception inside `start` is caught, logged `REALTIME_START_FAILED` with `runId` and a new correlation ID, and the controller ends stopped. The shell's `REALTIME_HOST_START_FAILED` covers a failed chunk load or factory call. |

Core behaviour per situation:

| Situation | Behaviour |
|---|---|
| Run (start) | `token = await getAccessToken()`, `claims = readAccessClaims(token)`, `decideLiveAccess(claims?.role ?? null)` (13.1). Denied → phase `denied`: no read, no connection, no snapshot (13.2, 13.4). Allowed → `GET /runs/{runId}` (`runs.get`), folded with `mode: 'resync'` before any subscription (4.6, 14.2). Failure → `loadFailed` with the error (4.7). Terminal → `final` (6.2 to 6.5). Otherwise connect. |
| Connect | `token = await getAccessToken()`, `claims = readAccessClaims(token)`, `clientId = buildClientId(claims.sub)`, `url = buildWsUrl(…)`, `transport.connect`, `subscribe([events, telemetry])`. A failed subscription counts as a failed attempt. The refresh timer is armed at `claims.exp − 240` s. |
| Resync after every successful connect (4.3) | While the `GET` is in flight, messages are gated and queued (at most 64, oldest dropped, which the sequence guard tolerates). After the fold, the queue is applied in arrival order. A failed `GET` keeps progress withheld, shows the error, and counts as a failed attempt in the Reconnect_Policy (4.7). A `NOT_FOUND` or `FORBIDDEN` result stops the policy and closes the connection, because retrying cannot help. |
| Connection drops, status not terminal (4.1, 11.1) | `connection := reconnecting(1)`, wait `reconnectDelayMs(1)`, connect with a fresh `getAccessToken()`, and so on to attempt 10. After attempt 10 fails, `connection := offline` and the "Reconnect" button starts a new cycle at attempt 1 (4.8). |
| Refresh timer fires (11.2) | `getAccessToken()` (it waits on the shell's in-flight refresh, due at `exp − 300`). A token with a later `exp` → make before break (RT-9): new connection with the new token and a new client ID, subscribe, resync, then `end()` the old one. The same `exp` → re-arm after 30 s until `exp − 30`. If the new connection fails, the old one stays until it drops, and the normal policy takes over. |
| Session ended or role changed (11.3) | The Realtime_Host calls `stop()` before it resets the bus (shell 20.7). `getAccessToken()` rejecting with `UNAUTHENTICATED` during a connect has the same effect locally: `shutdown()`, `connection := offline`. |
| `run.completed` applied (6.1) | Phase `verifying`, `GET /runs/{runId}`, fold with `mode: 'afterCompleted'`. `SUCCEEDED` with `resultManifestS3Key` → emit `realtime.replayReady { runId, projectId, correlationId: run.correlationId }`, unsubscribe, `end()`, phase `final`, outcome `replayReady` (6.2). `FAILED` → outcome `failed` (6.4). `CANCELLED` → outcome `cancelled` (6.5). Not terminal → re-read after 2, 4 and 8 s (RT-8). |
| Telemetry applied (5.6, 14.9) | `bus.emit('realtime.telemetrySample', { runId, ...sample })`. A `false` return (guard rejected) is logged `EVENT_PAYLOAD_INVALID` by the bus. `playback` receives it on `/projects/{projectId}/playback?runId={runId}` without importing this module. |
| Any state change (14.4) | `bus.set('realtime.runState', core.snapshot())` after each applied event, authoritative fold, phase change, connection change and stale-window change (the `LiveLabelTracker` timer), whether or not the panel is mounted (14.3, RT-17). Unchanged snapshots (deep-equal) are not re-set. |

The controller never derives status from MQTT alone when a terminal decision is made: `final` is reached only through a `Run` from `GET /runs/{runId}` (6.1, product truthfulness 7). The `SIMULATED` claim belongs to the panel, not the controller, because the shell's run views claim it themselves and the controller renders nothing (14.1).

### Browser: Run_Status_Panel and Stored_Run_View (`ui/`)

The panel picks one of three views from `decideLiveAccess(useCurrentRole())` and `useRunState(runId)`, which returns the `realtime.runState` value only when its `runId` equals the route's:

| Live access | Snapshot for this `runId` | View |
|---|---|---|
| denied | — | Stored_Run_View from `useStoredRun` (Requirement 13) |
| allowed | present | live and final views, rendered only from the snapshot (14.5) |
| allowed | absent | stored status from `useStoredRun` plus `realtime.liveNotConnected` ("Live progress is not connected."), no connection of its own (14.10, RT-20). When a snapshot appears, the panel switches to the live view. |

- **Run_Status_Panel (live).** An `<h1 tabIndex={-1}>` heading, then a `<dl>` with "Status" (`realtime.status.<S>`), "Progress" (`<progress>` with `aria-valuetext` from `formatPercent`, shown only when `progressPercent` is non-null), "Connection" (the Connection_Indicator), and a warning list ordered by `sequence`. All are plain text in DOM order, so keyboard and screen-reader users reach them in focus order (10.6).
- **Connection_Indicator.** Text `Connected`, `Reconnecting (attempt {n} of 10)` or `Offline` from `realtime.connection.*`, with an icon marked `aria-hidden` as a supplement (9.4). While `offline`, it shows the "Reconnect" `<button>`, which calls `commandsFor(runId)?.reconnect()` (4.8, RT-18).
- While `reconnecting` or `offline`, the status row adds "Last known status, not live" (4.9). While the snapshot's `stale` is `true`, it shows "No live updates for 30 seconds" (9.3).
- While `latestTelemetry` is non-null and the phase is `live`, it shows "Showing {n} sampled vehicles. Full results are available after the run finishes." (5.7), with `n` from `formatNumber`.
- A fixed note reads "Progress, warnings and vehicle samples are simulation output." (6.7). The panel calls `claimSimulatedLabel('realtime')` on mount and releases it on unmount.
- `final` copy: 6.3 for `replayReady` (`realtime.replayHandoff`) followed by the `ReplayLink` "Open replay" (`realtime.openReplay`) to `/projects/{projectId}/playback?runId={runId}`; "Run failed" with `realtime.failure.<failureCategory>` and `t('errors.reference', { correlationId })` for `failed` (6.4); "Run cancelled" for `cancelled` (6.5).
- `loadFailed`: `ErrorMessage` from the shell's Error_Presenter with the envelope's `code` and `correlationId` from the snapshot and "Try again" when retryable, which calls `commandsFor(runId)?.retryLoad()` (4.7).
- The panel runs the announcement scheduler over successive snapshots (Requirement 10). Announcements happen only while the panel is mounted; on `/playback` the 3D view has its own announcements.
- **Stored_Run_View (Requirement 13).** `useStoredRun(runId)` runs `GET /runs/{runId}` once per panel open (A-12). The view shows the stored status labelled "Stored status" (13.3), `realtime.liveUnavailableForRole` while the status is not terminal (13.5), and the 6.4 or 6.5 copy for `FAILED` or `CANCELLED` (13.8). For `SUCCEEDED` with `resultManifestS3Key` it emits `realtime.replayReady { runId, projectId, correlationId }` once and shows the `ReplayLink` (13.7). It renders no Connection_Indicator, no "Reconnect" button and no telemetry text (13.6), and never sets `LIVE`.

Catalog keys are added to the `realtime` namespace of `en-US.json` and `es-MX.json` through `web-shell-agent` (WS-5, X-04): `status.*` (9 values), `announce.status`, `announce.progress`, `announce.connection.reconnecting`, `announce.connection.offline`, `connection.connected`, `connection.reconnecting`, `connection.offline`, `reconnect`, `lastKnown`, `stale`, `telemetryNote`, `replayHandoff`, `openReplay`, `liveNotConnected`, `runFailed`, `runCancelled`, `failure.*` (7 categories), `liveUnavailableForRole`, `storedStatus`, `simulatedNote`, `title`. Every key has a non-empty value in both locales; the `en-US` values are the requirement texts, and the `es-MX` values are written in the same PR (for example `openReplay` "Abrir repetición", `liveNotConnected` "El progreso en vivo no está conectado."). The shell's catalog parity check covers the new keys.

### Logging (`src/log.ts`, `simtj_realtime/log.py`, `client/log.ts`, Requirement 12)

```ts
export const AUTHORIZER_LOG_FIELDS = ['event', 'runId', 'projectId', 'role', 'decision', 'reason',
  'durationMs', 'userRef', 'connectionId'] as const;
export const PUBLISH_LOG_FIELDS = ['event', 'runId', 'eventId', 'type', 'sequence', 'correlationId',
  'code', 'durationMs', 'attempts'] as const;
export function sanitizeLogValue(v: unknown): string | number | boolean | null;   // pure
export function buildAuthorizerLogLine(f: Partial<Record<(typeof AUTHORIZER_LOG_FIELDS)[number], unknown>>,
  secrets: readonly string[]): string;                                              // secrets = [token, sub] when known
export function buildPublishFailureLogLine(f: Partial<Record<(typeof PUBLISH_LOG_FIELDS)[number], unknown>>): string;
export function userRef(sub: string): string;                                       // first 12 hex of SHA-256

// client/log.ts
export const REALTIME_LOG_FIELDS = ['event', 'failureCategory', 'runId', 'eventId', 'sequence', 'correlationId'] as const;
export function toRealtimeLogEntry(category: string, f: Record<string, unknown>): LogEntry;   // allowlist, then sanitizeEntry
```

- The builders are closed: only the listed fields are emitted, as one JSON line, keys in the listed order. Each value passes `sanitizeLogValue`, which keeps numbers and booleans, and for strings replaces with `[REDACTED]` any value that matches the JWT shape (`^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$`, the same pattern as the shell's `JWT_PATTERN`), contains an email-shaped substring, or matches the UUID pattern of a Caller_Subject. Strings are truncated to 256 characters (12.2, 12.5). `correlationId` and `connectionId` are the only fields allowed to hold a UUID. In every other field a UUID is redacted.
- The authorizer also passes `secrets` (the raw token and the Caller_Subject once known). Any field value containing a secret, including `correlationId` and `connectionId`, is redacted. So a Caller_Subject cannot leak even through a UUID-typed field.
- `userRef` is the only user reference (12.2).
- The browser entry passes the allowlist, then the shell's `sanitizeEntry` (12.4). The token is never an argument to any log call, and the allowlist is a second barrier.
- Python `build_publish_failure_log_line` and `sanitize_log_value` follow the same rules and the same field list.

## Data Models

This spec declares no shared wire contract; its one shared shape is the in-browser `RunStateSnapshot` of the App_Event_Bus below. Every wire type is imported from `@simtj/contracts` / `simtj_contracts`:

| Shape | Owner | Used for |
|---|---|---|
| `RunEvent` (union on `type`), `TelemetrySample`, `isNewerEvent` | `data-contracts` Requirement 11 | gate, reducer, publishers, coalescer |
| `Run`, `RunStatus`, `RUN_TRANSITIONS`, `FAILURE_CATEGORIES` | `data-contracts` Requirement 10 | resync fold, final copy |
| `ErrorEnvelope`, `ERROR_CODE_TABLE`, `toErrorEnvelope`, `parseContract`, `canonicalJson` | `data-contracts` | publisher results, gate |
| `Role`, `ROLES`, `PERMISSION_MATRIX`, `authorize` | `data-contracts` Requirement 23 | authorizer, `decideLiveAccess` |
| `MAX_MQTT_PAYLOAD_BYTES` (65,536), `MAX_TELEMETRY_VEHICLES` (200, DC-3), `MAX_MESSAGE_LENGTH`, `ID_PATTERNS` | `data-contracts` Contract_Constants | limits, generators |
| `LIFECYCLE_RANK` | `simulation-lifecycle` `lifecycle/sequence.ts` (requested into contracts as `RUN_STATUS_RANK`) | reducer rank rule |

Until `RUN_STATUS_RANK` reaches `@simtj/contracts`, the browser cannot import `services/simulation`, so `model/displayed-state.ts` defines `LIFECYCLE_RANK` locally with the Lifecycle_Rank values of this spec's glossary, and a test compares it with `RUN_STATUSES` order. The local copy is deleted when the contract constant lands (X-02).

### Local view types (not wire contracts)

```ts
export interface DisplayedState {
  runId: string; projectId: string;
  status: RunStatus | null;
  progressPercent: number | null;
  lastEventsSequence: number | null;          // state-bearing Events_Topic types only (RT-6)
  lastTelemetrySequence: number | null;
  latestTelemetry: TelemetrySample | null;    // one sample per run (5.5)
  lastEventAt: number | null;                 // monotonic ms of the last applied Events_Topic event
  warnings: readonly { sequence: number; code: string; message: string }[];   // distinct sequences, ≤ 100 (3.8, 3.9)
  lastCompletedStatus: 'SUCCEEDED' | 'FAILED' | 'CANCELLED' | null;
  authoritativeRun: Run | null;
}
```

`DisplayedState` lives inside the controller core. Only its projection `RunStateSnapshot` leaves the core, on the Run_State_Channel; it never goes to storage.

### Run_State_Channel payload (`realtime.runState`, schema owned here, G-11)

The shell's bus slot is `realtime.runState: RunStateSnapshot | null`. This spec defines the schema. `realtime-agent` supplies it in `web-shell-agent`'s serialized `event-map.ts` PR as `apps/web/src/shared/events/run-state-snapshot.ts` (shared code may not import features), and the `realtime` module imports the type from `shared`. The guard is strict (unknown keys rejected) and built only from contract schemas.

```ts
export const MAX_DISPLAYED_WARNINGS = 100;
export const DisplayedStateWireSchema = z.object({
  status: RunStatusSchema.nullable(),
  progressPercent: z.number().min(0).max(100).nullable(),
  warnings: z.array(z.object({ sequence: SequenceSchema, code: WarningCodeSchema,
    message: z.string().max(MAX_MESSAGE_LENGTH) }).strict()).max(MAX_DISPLAYED_WARNINGS),
  lastEventsSequence: SequenceSchema.nullable(),
  lastTelemetrySequence: SequenceSchema.nullable(),
  latestTelemetry: TelemetrySampleSchema.nullable(),
  lastEventAt: z.number().nonnegative().nullable(),        // monotonic ms in this page
  phase: z.enum(['loading', 'loadFailed', 'connecting', 'live', 'verifying', 'final']),
  stale: z.boolean(),
  outcome: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('replayReady'), projectId: ProjectIdSchema }).strict(),
    z.object({ kind: z.literal('failed'), failureCategory: FailureCategorySchema, correlationId: UuidSchema }).strict(),
    z.object({ kind: z.literal('cancelled') }).strict(),
  ]).nullable(),
  error: z.object({ code: ErrorCodeSchema, correlationId: UuidSchema, retryable: z.boolean() }).strict().nullable(),
}).strict();
export const ConnectionWireSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('connected') }).strict(),
  z.object({ kind: z.literal('reconnecting'), attempt: z.number().int().min(1).max(10) }).strict(),
  z.object({ kind: z.literal('offline') }).strict(),
]).nullable();                                              // null before the first connect
export const RunStateSnapshotSchema = z.object({
  runId: RunIdSchema, displayedState: DisplayedStateWireSchema, connection: ConnectionWireSchema,
}).strict();
export type RunStateSnapshot = z.infer<typeof RunStateSnapshotSchema>;
export function toRunStateSnapshot(core: CoreState, nowMs: number): RunStateSnapshot;   // pure, model/run-state.ts
```

- `displayedState` carries the glossary's Displayed_State fields plus the panel's display facts (`phase`, `stale`, `outcome`, `error`). It carries no token, URL, client ID, `resultManifestS3Key`, email or Caller_Subject, which the strict guard enforces.
- `phase` is the controller phase mapped for display: `resyncing` shows as `connecting`, and `denied` and `stopped` never publish (RT-17).
- The largest payload is 100 warnings at `MAX_MESSAGE_LENGTH` plus one 200-vehicle sample, bounded by `MAX_MQTT_PAYLOAD_BYTES` for the sample part. The bus is in-memory, so no transport limit applies; the bound keeps every subscriber's work fixed.

### Wire documents produced here

| Document | Producer | Shape |
|---|---|---|
| MQTT payload | publishers | `canonicalJson(RunEvent)` as UTF-8, QoS 1, retain off, ≤ 65,536 bytes |
| Authorizer allow response | Iot_Authorizer | `{ isAuthenticated: true, principalId: <32 hex>, policyDocuments: [allow, deny], disconnectAfterInSeconds, refreshAfterInSeconds: 300 }` |
| Authorizer deny response | Iot_Authorizer | `{ isAuthenticated: false }`, byte-identical for every reason |
| `realtime.telemetrySample` | Realtime_Client | `{ runId } & TelemetrySample`, checked by the bus guard |
| `realtime.replayReady` | Realtime_Controller, Stored_Run_View | `{ runId, projectId, correlationId }` |
| `realtime.runState` | Realtime_Controller | `RunStateSnapshot \| null`, checked by `RunStateSnapshotSchema` |

### New error codes (requested from `contracts-agent`, A-03)

| Code | HTTP | Retryable | Raised by |
|---|---|---|---|
| `EVENT_INVALID` | 400 | no | publishers (8.3) |
| `PUBLISH_FAILED` | 503 | yes | publishers (8.6) |
| `EVENT_SEQUENCE_STALE` | 409 | no | publishers (8.8) |
| `TOPIC_ID_INVALID` | 400 | no | Topic_Builder, publishers (7.2) |

`PAYLOAD_TOO_LARGE` (413, no) and `INTERNAL_ERROR` (500, no) already exist. The HTTP column is required by `ERROR_CODE_TABLE`. No HTTP route returns these codes.

Browser log categories are `failureCategory` strings of the Client_Logger, not `ErrorEnvelope` codes: `EVENT_TOO_LARGE`, `EVENT_INVALID`, `EVENT_MISROUTED`, `EVENT_SCHEMA_UNSUPPORTED`, `REALTIME_STATE_CONFLICT`, `REALTIME_CONNECT_FAILED`, `REALTIME_SUBSCRIBE_FAILED`, `REALTIME_RESYNC_FAILED`, `REALTIME_START_FAILED`, `REALTIME_WARNINGS_TRUNCATED`. The shell's Realtime_Host logs `REALTIME_HOST_START_FAILED` itself.

### Topic and ARN reference (for `services/realtime/README.md`, 7.6)

| Item | Value |
|---|---|
| Events_Topic | `simtj/{env}/projects/{projectId}/runs/{runId}/events` |
| Telemetry_Topic | `simtj/{env}/projects/{projectId}/runs/{runId}/telemetry` |
| Publisher grant (IS-9) | `iot:Publish` on `arn:aws:iot:<region>:<account>:topic/simtj/<env>/projects/*/runs/*` (both topics) |
| Browser grants | from the authorizer only: `client/<sub>-*`, two `topicfilter/…`, two `topic/…`, `Deny iot:Publish, iot:RetainPublish *` |
| Authorizer name | `simtj-<env>-authorizer` (infra 8.5, G-16), signing disabled |
| WSS URL | `wss://<iotEndpoint>/mqtt?x-amz-customauthorizer-name=…&runId=…&token=…` |

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system-essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

Every `FOR ALL` criterion of the requirements maps to one property below: 1.9 → Property 1, 2.6 → 8, 3.5 → 10, 3.6 → 11, 4.2 → 13, 5.3 → 15, 7.5 → 6, 8.9 → 20, 9.6 → 21, 10.7 → 22, 12.5 → 24 and 25, 13.10 → 26 (with its component test), and, after the 2026-10-31 amendment, 3.9 → 27 and 14.11 → 30. Changed criteria keep their properties: 1.7 → 3 (it already states the clamp) and 3.1 → 9 (its reference model already limits the guard to state-bearing types). New Properties 28 and 29 come from 12.10 with the `deleting` ruling, and from 14.4. The other properties come from criteria the prework classified as testable over generated input. After reflection, overlapping candidates were merged: the uniform deny into Property 2, the terminal rule into Property 11, the after-completed fold into Property 12, the stale guard and correlation ID into Property 16, and the stale-window text and the `REPLAY` ban into Property 21.

### Property 1: The authorizer allows exactly what the access model allows

*For all* generated combinations of token state (valid, expired, wrong `client_id`, wrong `token_use`, wrong issuer, tampered signature, malformed, absent), `cognito:groups` (each of the four Roles, an unknown value, two values, an empty array, a non-array, absent), membership (member, non-member), run (present in a member or non-member project, with `createdBy` equal or not equal to the caller, missing, invalid `runId`), and spoofed extra parameters (a `role`, `projectId` or `groups` query parameter, MQTT username, headers), with the project's META item present and not `deleting` (Property 28 covers the other project states), the handler returns `isAuthenticated: true` exactly when the token is valid, the run is present, `PERMISSION_MATRIX[role]['run.viewLive']` is `ALLOW`, and the role is Admin or the caller is a member. A strongly consistent `MEMBER#<sub>` read happens exactly when the token is valid, the role is granted and not Admin, and the run is present, and never for Admin. Every denied response equals `DENY_RESPONSE`.

Targets `createAuthorizerHandler` with a local RSA JWKS loaded through `aws-jwt-verify`'s `cacheJwks`, in-memory `RunLookup` and `MembershipLookup` that record their reads, and `Date.now` fixed by Vitest fake timers.

**Validates: Requirements 1.1, 1.2, 1.3, 1.4, 1.8, 1.9, 1.12, 1.13, 1.14**

### Property 2: Reason codes follow the precedence and never reach the caller

*For any* `DecisionInput`, `decideConnection` returns the reason given by the precedence table (token, then role or grant → `ROLE_DENIED`, then run → `RUN_NOT_FOUND`, then membership → `NOT_A_MEMBER`, else `ALLOWED`), and its `allowed` value equals `authorize({ role, permission: 'run.viewLive', isProjectMember, isRunCreator: false }).allowed` whenever the token is valid and the run is present. *For any* two denied handler invocations, the serialized responses are byte-identical, and each invocation emits exactly one log line whose `reason` is the decision's reason.

**Validates: Requirements 12.1, 12.7, 12.8, 12.9**

### Property 3: Allowed policies grant one run's two topics and deny every publish

*For any* UUID Caller_Subject, valid Environment, `projectId` and `runId` up to 68 characters, region and 12-digit account, `buildConnectionPolicy` returns documents whose Allow statements are exactly `iot:Connect` on `client/<sub>-*`, `iot:Subscribe` on the two `topicfilter/` ARNs of `buildRunTopics`, and `iot:Receive` on the two `topic/` ARNs, plus one Deny of `iot:Publish` and `iot:RetainPublish` on `*`. No Allow resource contains `+` or `#`, and each serialized document is at most 2,048 characters. *For any* `exp` and `now` with `exp > now`, `connectionTtls` returns `disconnectAfterInSeconds = min(86,400, max(300, exp − now))` and `refreshAfterInSeconds = 300`.

**Validates: Requirements 1.5, 1.6, 1.7**

### Property 4: Generated client IDs match the connect grant

*For any* UUID Caller_Subject and any 8 random bytes, `buildClientId` returns a string matching `^<sub>-[0-9a-f]{16}$`, at most 128 characters long, which the IoT wildcard of the `client/<sub>-*` resource from Property 3 matches. *For any* two different subjects, neither subject's client IDs match the other's resource.

**Validates: Requirements 11.5**

### Property 5: Topic builder output and rejection

*For any* `env` in `ENV_NAMES` and IDs matching the 7.2 patterns, `buildRunTopics` returns exactly `simtj/{env}/projects/{projectId}/runs/{runId}/events` and `…/telemetry`, each at most 256 UTF-8 bytes and 7 levels. *For any* generated string triple built from near-valid and arbitrary characters (including `/`, `+`, `#`, uppercase, whitespace, newline and non-ASCII), the builder throws `TopicIdError` with code `TOPIC_ID_INVALID` exactly when an independent reference predicate in the test rejects the triple, and `argument` names the first failing argument.

**Validates: Requirements 7.1, 7.2, 7.3**

### Property 6: Different runs get different topics

*For any* two different valid `(projectId, runId)` pairs and any `env`, the four topics they produce are pairwise distinct.

**Validates: Requirements 7.5**

### Property 7: The gate accepts valid events on their own topic and classifies the rest

*For any* valid `RunEvent` from `@simtj/contracts/testing` encoded as UTF-8 JSON, `gateMessage` on its own run and topic kind returns `ok: true` with an event deep-equal to the input. The same event on the other topic kind or under another `runId` returns `EVENT_MISROUTED`, and the same event with a different `schemaVersion` major returns `EVENT_SCHEMA_UNSUPPORTED`.

**Validates: Requirements 2.2, 2.4, 2.5**

### Property 8: Rejected messages never change the displayed state

*For any* `DisplayedState` reached by applying generated valid events, and *for any* payload that is an arbitrary byte string, invalid UTF-8, a byte string longer than 65,536 bytes, a JSON value that is not a valid `RunEvent` (one field mutated, removed or added on a valid event), or a valid event for another run or the wrong topic, `processMessage` returns the input state unchanged (deep-equal) and a non-null `rejected` with the matching category.

**Validates: Requirements 2.1, 2.3, 2.6**

### Property 9: The reducer follows the per-topic sequence guard

*For any* sequence of valid events for one run on their correct topics, `reduceRunStatus` agrees step by step with a reference model in the test: a state-bearing Events_Topic event is applied exactly when the status is not terminal (or the event is `run.completed`) and `isNewerEvent(lastEventsSequence, e)` holds; a `run.warning` is added exactly when its `sequence` is new and never moves `lastEventsSequence`; a `run.telemetry` event is applied exactly when the status is not terminal and `isNewerEvent(lastTelemetrySequence, e)` holds. Telemetry never changes `lastEventsSequence` and Events_Topic events never change `lastTelemetrySequence`. After an applied telemetry event, `latestTelemetry` and the returned `telemetry` both equal that event's sample.

**Validates: Requirements 3.1, 3.2, 5.5, 5.6**

### Property 10: Arrival order and duplication do not change the final status

*For any* run lifecycle generated as a path in `RUN_TRANSITIONS` with SL-2 sequences (stage events at counter 0, RUNNING progress and warnings sharing one counter, `run.completed` at rank 6 counter 1, and a cancelled runner's late progress), *for any* subset of its Events_Topic events, and *for any* permutation of that subset with any events duplicated, folding the permuted list from `initialDisplayedState` gives the same `status` and `progressPercent` as folding the deduplicated subset in `sequence` order. The test runs 200 cases, as 3.5 requires.

**Validates: Requirements 3.5**

### Property 11: The displayed status never moves backward, and terminal is absorbing

*For any* sequence of arbitrary valid events for one run, in any order and with duplicates, the Lifecycle_Rank of the displayed status after each step is greater than or equal to the rank before it. *For any* state whose status is terminal and any `run.progress`, `run.stage` or `run.telemetry` event, the result is `TERMINAL_IGNORED` with the state unchanged.

**Validates: Requirements 3.3, 3.4, 3.6**

### Property 12: Authoritative reads fold by the documented rules

*For any* `DisplayedState` and valid `Run` for the same run, the `resync` fold sets the status to `run.status` when it is terminal, and reports a conflict exactly when the displayed status was a different terminal status. When `run.status` is not terminal, it sets the higher-ranked of the two statuses. The `afterCompleted` fold sets the status to `run.status` and reports a conflict exactly when the last applied `run.completed` status differs from `run.status`. In every case `progressPercent` equals `percentFor(newStatus, previous)`.

**Validates: Requirements 4.4, 4.5, 6.6**

### Property 13: Reconnect delays stay inside the full-jitter envelope

*For all* attempt numbers from 1 to 10 and *for any* seeded random source, `reconnectDelayMs(n, random)` is between 0 and `min(30,000, 1,000 × 2^(n−1))` milliseconds inclusive. Attempt numbers outside 1..10 throw a `RangeError`.

**Validates: Requirements 4.2**

### Property 14: The coalescer emits at most once per second with the lowest-hash vehicles of the latest snapshot

*For any* generated timeline of `offer` and `poll` calls on a fake monotonic clock, with snapshots of 0 to 600 vehicles including duplicate IDs, the emitted events are at least 1.0 s apart on that clock. Each event's vehicles are the latest snapshot offered before that emission, selected by a reference implementation that sorts unique IDs by SHA-256 ascending and keeps the first `MAX_TELEMETRY_VEHICLES`. `next_sequence` is called once per emitted event, and nothing is emitted after `close()`.

Targets `TelemetryCoalescer` and `select_vehicles` (Hypothesis).

**Validates: Requirements 5.1, 5.2**

### Property 15: Every telemetry event is bounded and valid

*For any* generated raw vehicle state stream (IDs up to `MAX_SUMO_ID_LENGTH`, coordinates inside `SERVICE_REGION_BBOX_WGS84`, any finite speed in range, any heading in [0, 360)), every event the coalescer emits has at most `MAX_TELEMETRY_VEHICLES` vehicles, serializes with `canonical_json` to at most `MAX_MQTT_PAYLOAD_BYTES` bytes, and passes `parse_contract('RunEvent', …)`. A heading that rounds to 360.0 is emitted as 0.0.

Targets `build_telemetry_event` through `TelemetryCoalescer` (Hypothesis).

**Validates: Requirements 5.3**

### Property 16: The TypeScript publisher sends exactly the valid, fresh events to the right topic

*For any* generated sequence of publish calls on one `createRunEventPublisher` instance with a recording transport, mixing valid events, invalid documents (mutated valid events, and valid `TrajectoryChunk`, `ResultManifest` and `RunMetrics` documents) and repeated or lower sequences: an invalid document sends nothing and returns `EVENT_INVALID` (`retryable: false`); a valid event whose `sequence` is at most the last successfully sent `sequence` for its `runId` and topic kind sends nothing and returns `EVENT_SEQUENCE_STALE`; every other event is sent exactly once, to the Telemetry_Topic when `type` is `run.telemetry` and to the Events_Topic otherwise, with `qos: 1` and `retain: false`, and its payload decodes to a document deep-equal to the input, with `sequence` and `correlationId` unchanged. Every `ok: false` result carries the input's `correlationId` when the input has a UUID `correlationId`.

**Validates: Requirements 5.4, 8.1, 8.2, 8.3, 8.5, 8.8, 8.10, 12.6**

### Property 17: The TypeScript publisher retries only transient failures and never throws

*For any* valid event and *for any* generated failure script (per attempt: success, throttling, HTTP 5xx, timeout, HTTP 4xx, or an arbitrary thrown value including non-`Error` values), `publish` resolves without throwing, makes at most 3 transport calls, retries only after `RETRYABLE` failures with each sleep between 0 and `200 × 2^i` ms, and returns `ok: true` after a success, `PUBLISH_FAILED` (`retryable: true`) after three retryable failures, or `INTERNAL_ERROR` (`retryable: false`) at the first non-retryable failure.

**Validates: Requirements 8.6, 8.7**

### Property 18: The Python publisher sends exactly the valid, fresh events to the right topic

*For any* generated sequence of `publish` calls on one `RunEventPublisher` with a `MemoryTransport`, the Python publisher satisfies the same statement as Property 16 (validation, stale guard, topic choice, QoS 1, retain off, payload identity, correlation ID in errors).

Targets `simtj_realtime.publisher.RunEventPublisher` (Hypothesis).

**Validates: Requirements 8.1, 8.2, 8.3, 8.5, 8.8, 8.10, 12.6**

### Property 19: The Python publisher retries only transient failures and never raises

*For any* valid event and generated failure script of `botocore` `ClientError`s (throttling, 5xx, 4xx), connection and read timeouts and arbitrary exceptions, `publish` returns without raising and satisfies the same attempt, delay and result rules as Property 17.

Targets `RunEventPublisher.publish` and `classify_transport_error` (Hypothesis).

**Validates: Requirements 8.6, 8.7**

### Property 20: TypeScript and Python make the same publish decision with the same bytes

*For all* files in `packages/contracts/fixtures/valid/RunEvent/` and `packages/contracts/fixtures/invalid/RunEvent/`, and all 200 documents of a seeded corpus generated from `@simtj/contracts/testing` and committed in `services/realtime/fixtures/publish-parity.json`, `prepare_publish` in Python returns the same `ok` value, error code, topic and payload bytes as `preparePublish` in TypeScript, recorded in that file. The TS test fails when the committed file is not what the generator produces (drift check).

**Validates: Requirements 8.9**

### Property 21: The LIVE label is set only while live, and cleared promptly

*For any* generated timeline on a fake clock of connection changes (connected, reconnecting, offline), applied events (state-bearing, warning, telemetry), terminal transitions, session end and clock advances, the `LiveLabelTracker` driven by the controller's inputs calls `setLabel` only with `'LIVE'` or `null`. At every instant where the label is `'LIVE'`, `deriveLive` holds. At every instant where `deriveLive` does not hold, the label has been `null` since at most 1,000 ms after it stopped holding. The panel's `stale` flag equals the 9.3 reference predicate at every instant.

**Validates: Requirements 9.1, 9.2, 9.3, 9.5, 9.6**

### Property 22: Announcements are rate limited, terminal statuses are immediate

*For any* generated burst of state inputs (status changes, progress values, connection changes) and ticks at the scheduler's `wakeAtMs` on a fake clock, `announcerStep` speaks at most one non-terminal message in every half-open 5,000 ms interval. A terminal status is spoken at the instant it is input. The last non-terminal message input inside a window is spoken at that window's end unless a terminal status came first. Each of the milestones 25, 50 and 75 is spoken at most once per run, and only when `progressPercent` first reaches or passes it. A connection message is produced only for a change into `reconnecting` (at attempt 1) or `offline`.

**Validates: Requirements 10.1, 10.2, 10.3, 10.4, 10.5, 10.7**

### Property 23: The token travels only in its WSS query parameter

*For any* `iotEndpoint` host, Environment, valid `runId` and JWT-shaped token, `buildWsUrl` returns a `wss:` URL whose host is the endpoint, whose path is `/mqtt`, and whose parsed query has exactly the parameters `x-amz-customauthorizer-name` (`simtj-<env>-authorizer`), `runId` and `token` with the original values. The token occurs in the URL exactly once, inside the `token` parameter.

**Validates: Requirements 11.4**

### Property 24: TypeScript realtime logs never carry tokens, emails or subjects

*For any* field values in which generated JWT-shaped strings, email addresses and UUID Caller_Subjects are placed, alone or embedded in longer strings, `buildAuthorizerLogLine` (with the token and subject passed as `secrets`), `buildPublishFailureLogLine` and `toRealtimeLogEntry` followed by the shell's `sanitizeEntry` produce output that contains none of those values. A Caller_Subject placed in `correlationId` or `connectionId` is excluded from the browser and publisher cases only, because those fields hold UUIDs by contract. The output contains only the declared field names.

**Validates: Requirements 12.2, 12.3, 12.4, 12.5**

### Property 25: Python realtime logs never carry tokens, emails or subjects

*For any* field values carrying generated JWT-shaped strings, email addresses or UUID Caller_Subjects outside `correlationId`, `build_publish_failure_log_line` returns a line containing none of those values and only the fields of `PUBLISH_LOG_FIELDS`.

Targets `simtj_realtime.log` (Hypothesis).

**Validates: Requirements 12.3, 12.5**

### Property 26: The browser tries a live connection exactly for roles granted run.viewLive

*For all* inputs `role ∈ ROLES ∪ { null }` (exhaustive), `decideLiveAccess(role)` equals `PERMISSION_MATRIX[role]['run.viewLive'] === 'ALLOW'` for a Role, and `false` for `null`. The component test of 13.10 then runs, once per Role, the Run_Status_Panel together with a controller from `makeRealtimeControllerFactory` started as the Realtime_Host would start it, with a stubbed Auth_Module, Api_Client and transport, and asserts that `transport.connect` is called exactly when this function returns `true`, and that the Player view shows `realtime.liveUnavailableForRole` and never sets the `LIVE` label.

**Validates: Requirements 13.1, 13.2, 13.4, 13.10**

### Property 27: Warnings are kept once per sequence, in any arrival order

*For any* `DisplayedState` reached by applying generated valid events of one run, and *for any* set of at most `MAX_DISPLAYED_WARNINGS` `run.warning` events of that run, permuted, with any of them duplicated and interleaved with arbitrary state-bearing events, folding the list gives a `warnings` list that holds exactly one entry per distinct warning `sequence`, sorted ascending, whose `code` and `message` equal the first applied warning with that `sequence`. Every `run.warning` step leaves `lastEventsSequence` and `status` unchanged, and a warning whose `sequence` is already present returns `DUPLICATE` with the state unchanged. The `warnings` list is the same for every permutation and duplication of the same set.

**Validates: Requirements 3.8, 3.9**

### Property 28: Dependency failures and non-visible projects get the uniform deny with the right reason

*For any* generated authorizer input from the Property 1 space, *for any* project state (`active`, `deleting`, `missing`) and *for any* fault script that makes at most one of the JWKS fetch, the Simulations_Table read, the project META read or the membership read throw, reject or exceed its timeout on a fake clock, the handler never throws and returns `isAuthenticated: true` only when no fault fired on a read the decision needed, the Property 1 conditions hold, and the project state is `active`. A fault on a read the decision needed gives `DENY_RESPONSE` and exactly one log line with reason `AUTHORIZER_ERROR`. Without a fault, a `deleting` or `missing` project gives `DENY_RESPONSE` with reason `RUN_NOT_FOUND`, for every Role including Admin. Every denied response is byte-identical.

**Validates: Requirements 1.4, 12.1, 12.7, 12.10**

### Property 29: The Run_State_Channel mirrors the controller state and carries no secret

*For any* generated timeline on a fake clock of MQTT messages (valid, invalid, stale, duplicate, misrouted), connection changes, authoritative reads and clock advances driven through `createControllerCore` with a stubbed transport and Api_Client, after each step the last value set on `realtime.runState` equals `toRunStateSnapshot(core, now)`, passes `RunStateSnapshotSchema`, and has `runId` equal to the started run. Its serialization contains none of the generated token, the client ID, the WSS URL, the Caller_Subject or any `resultManifestS3Key`, and no step that leaves the snapshot deep-equal issues another `set`.

**Validates: Requirements 14.3, 14.4**

### Property 30: Start and stop keep exactly one connection for the right run

*For any* generated sequence of `start({ projectId, runId })` and `stop()` calls with generated `runId` values (repeats included), access tokens whose `cognito:groups` hold each of the four Roles, an unknown value, two values or nothing, non-terminal stored runs, and late messages, timers and API responses delivered after each `stop`, driven through `makeRealtimeControllerFactory` with a stubbed transport: after each settled call the number of open connections is 1 exactly when the last call was `start` with a token whose role `PERMISSION_MATRIX` grants `run.viewLive`, and 0 otherwise; the open connection belongs to the last started `runId`; the `GET /runs/{runId}` of that start precedes its `subscribe` and no read or connect happens for a denied role; a repeated `start` for the running `runId` opens no new connection and leaves the published `displayedState` unchanged; and after `stop()` the `LIVE` label is `null` within 1,000 ms on the fake clock, `realtime.runState` is `null` or another run's snapshot, and no later delivery changes the bus.

**Validates: Requirements 13.1, 14.2, 14.6, 14.7, 14.8, 14.11**

## Error Handling

### Server side

| Condition | Component | Behaviour | Caller sees |
|---|---|---|---|
| Token absent, malformed, bad signature, wrong `client_id` / `token_use` / `iss` | Iot_Authorizer | `DENY_RESPONSE`, log `TOKEN_INVALID` | connection refused, same as every deny |
| Token expired | Iot_Authorizer | `DENY_RESPONSE`, log `TOKEN_EXPIRED` | same |
| Groups claim invalid or role lacks `run.viewLive` | Iot_Authorizer | `DENY_RESPONSE`, log `ROLE_DENIED` | same |
| Run missing or `runId` invalid | Iot_Authorizer | `DENY_RESPONSE`, log `RUN_NOT_FOUND` | same |
| Non-member | Iot_Authorizer | `DENY_RESPONSE`, log `NOT_A_MEMBER` | same |
| DynamoDB error or timeout, JWKS fetch failure, `authorize` disagreement | Iot_Authorizer | `DENY_RESPONSE`, log `AUTHORIZER_ERROR` (12.10, RT-11) | same; the browser's Reconnect_Policy retries |
| Project META missing or `deleting = true` | Iot_Authorizer | `DENY_RESPONSE`, log `RUN_NOT_FOUND` (RT-19) | same; an open connection drops at the next 300 s refresh |
| Bad configuration at init | Iot_Authorizer | init throws; every invocation errors; `Errors` alarm (infra 18.3) | connection refused |
| Event fails `RunEvent` | publishers | nothing sent, `EVENT_INVALID` | caller logs, status unchanged |
| Bad `env` or `projectId` | publishers | nothing sent, `TOPIC_ID_INVALID` | same |
| Payload over 65,536 bytes | publishers | nothing sent, `PAYLOAD_TOO_LARGE` | same |
| `sequence` not newer than last sent | publishers | nothing sent, `EVENT_SEQUENCE_STALE` | same |
| Throttling, 5xx, timeout, connection error | publishers | up to 2 retries with full jitter, then `PUBLISH_FAILED` (retryable) | same |
| Other 4xx (for example missing `iot:Publish`) | publishers | no retry, `INTERNAL_ERROR` (RT-10) | same; signals a deployment defect |
| Unexpected exception | publishers | caught, `INTERNAL_ERROR` | same |
| Telemetry sample over size or invalid | Telemetry_Coalescer | trim and log `TELEMETRY_TRIMMED`, or drop and log `TELEMETRY_INVALID` | live view shows the previous sample |

A publish failure never changes run status (8.7). The Simulations_Table stays authoritative, and the browser recovers the status through `GET /runs/{runId}` on reconnect, on panel open and after `run.completed`.

### Browser side

| Condition | Behaviour | User sees |
|---|---|---|
| Message over 65,536 bytes | dropped before decoding, log `EVENT_TOO_LARGE` | nothing changes |
| Not UTF-8 or not JSON, or fails `RunEvent` | dropped, log `EVENT_INVALID` | nothing changes |
| Wrong run or wrong topic kind | dropped, log `EVENT_MISROUTED` | nothing changes |
| Unsupported `schemaVersion` | dropped, log `EVENT_SCHEMA_UNSUPPORTED` | nothing changes |
| Authoritative status disagrees with a terminal displayed or completed status | `Run` wins, log `REALTIME_STATE_CONFLICT` | the stored status |
| Connect or subscribe failure, including authorizer deny | Reconnect_Policy attempt, log `REALTIME_CONNECT_FAILED` / `REALTIME_SUBSCRIBE_FAILED` | `Reconnecting (attempt n of 10)`, last known status, not live |
| 10 attempts failed | stop, `Offline` | "Offline", "Reconnect" button |
| `GET /runs/{runId}` fails at open | `loadFailed` | Error_Presenter copy with Reference and "Try again" if retryable |
| `GET /runs/{runId}` fails during resync | progress withheld, counted as a failed attempt, log `REALTIME_RESYNC_FAILED` | Error_Presenter copy, "Last known status, not live" |
| Resync returns `NOT_FOUND` or `FORBIDDEN` | policy stopped, connection closed | Error_Presenter copy (membership or role was removed) |
| `realtime.telemetrySample` rejected by the bus guard | bus logs `EVENT_PAYLOAD_INVALID` | panel unaffected |
| Session ended | the Realtime_Host calls `stop()`: close, stop, clear `LIVE`, `realtime.runState := null` | shell navigates to sign-in |
| Realtime_Controller chunk fails to load, or the factory or `start` throws | the shell logs `REALTIME_HOST_START_FAILED`; an exception caught inside `start` is logged `REALTIME_START_FAILED` | the panel shows the stored status and "Live progress is not connected." (14.10); no `LIVE` label |
| More than 100 warnings in one run | lowest sequence dropped, log `REALTIME_WARNINGS_TRUNCATED` once | the latest 100 warnings |
| `realtime.runState` rejected by the bus guard | bus logs `EVENT_PAYLOAD_INVALID`; the controller keeps running | the panel keeps the previous snapshot |

No error path shows a success indicator, a cached result or a placeholder value (product truthfulness 7). The panel never shows `SUCCEEDED` unless a `Run` from the Run_Api says so.

## Testing Strategy

PBT applies to this spec's pure logic and is mandatory (`testing.md`): fast-check with Vitest in TypeScript, Hypothesis with pytest in Python, 100 runs per property from the central configuration (`fc.configureGlobal` in the root `vitest.setup.ts`, the Hypothesis profiles in the root `conftest.py`, repo-scaffold). Property 10 raises its budget to 200 runs, because 3.5 requires it. Every property has exactly one test named `Property N: <title>`, tagged `Feature: realtime-mqtt, Property N: <text>` and `Validates: Requirements X.Y`. Generators are bounded by `Contract_Constants` and reuse `@simtj/contracts/testing` arbitraries for `RunEvent`, `Run` and `TelemetrySample`. The SL-2 lifecycle generator for Property 10 is a test helper that computes `rank × 1,000,000 + counter` itself, because the browser test cannot import `services/simulation`. Fixed counterexamples become example tests.

### Test layers

| Layer | Runner | Scope |
|---|---|---|
| TS property tests | `pnpm --filter @simtj/realtime test`, `pnpm --filter @simtj/web test` (jsdom) | Properties 1–13, 16, 17, 20 (TS side), 21–24, 26–30 |
| Python property tests | `uv run pytest services/realtime/python` | Properties 14, 15, 18, 19, 20 (Python side), 25 |
| Example and edge tests | same runners | one happy path, one invalid input with its code, one boundary per requirement (see table) |
| Component tests | Vitest jsdom + Testing Library; axe in Vitest browser mode (`test:browser`, WS-8) | panel copy, indicator text, stored view, 13.10 role test, 10.6 axe and focus order |
| Fixture boundary tests | same runners | `topics.json` in both languages (7.4), `publish-parity.json` (8.9), contract fixtures through the gate |
| Environment-dependent integration | `tests/e2e` and a `services/realtime` script against `dev`, labelled environment-dependent | 1.10, 1.11, 1.15, G4 |

### Example and boundary tests per requirement

| Req | Happy path | Invalid input (code) | Boundary across the real interface |
|---|---|---|---|
| 1 | Scenario Runner member, valid token → allow with the Property 3 policy | expired token → `DENY_RESPONSE`, log `TOKEN_EXPIRED` | handler invoked with a recorded IoT authorizer event shape (`protocolData.http.queryString`) and the DynamoDB adapter against a DynamoDB Local or in-memory stub with the real key layout |
| 2 | valid `run.progress` → state updated | 65,537-byte payload → `EVENT_TOO_LARGE` | every `packages/contracts/fixtures/{valid,invalid}/RunEvent` file through `processMessage` |
| 3 | in-order lifecycle → `SUCCEEDED` | duplicate `run.stage` → `STALE` | late progress from a cancelled runner after `CANCELLED` → `TERMINAL_IGNORED` |
| 4 | drop, reconnect at attempt 2, resync `RUNNING` | resync `GET` 503 → error shown, progress withheld | messages arriving before the resync `GET` resolves are applied after the fold |
| 5 | coalescer emits one event for 3 offers in 1 s | 600-vehicle snapshot → 200 vehicles | sample at 200 vehicles with 128-character IDs measured ≤ 65,536 bytes and recorded |
| 6 | `run.completed` + `SUCCEEDED` read → `realtime.replayReady` once, connection ended, "Open replay" links to `/projects/{projectId}/playback?runId={runId}` | completed `SUCCEEDED` but read `FINALIZING` → shows `FINALIZING`, `REALTIME_STATE_CONFLICT`, re-reads at 2, 4, 8 s | bus guard accepts the emitted payload |
| 7 | fixture triple → expected topics | `prj-A` → `TOPIC_ID_INVALID` (`projectId`) | `topics.json` in TS and Python; README contains the patterns from `topics.ts` |
| 8 | valid stage event → one send to Events_Topic | `TrajectoryChunk` fixture → `EVENT_INVALID` | `preparePublish` with a test-only `maxPayloadBytes` lowered to 1,024 → `PAYLOAD_TOO_LARGE`; Python publisher against a botocore `Stubber` |
| 9 | connected + event → `LIVE` | terminal event → label cleared in the same handler | 30,000 ms after the last event the label clears, at 29,999 ms it is set |
| 10 | status change → "Run status: Running" | three changes in 2 s → one immediate, one at 5 s | terminal during an open window → spoken at once, pending dropped |
| 11 | refresh timer returns a token with a later `exp` → second connection, then old `end()` | `stop()` from the host at session end → no further connect calls | spy on logger, bus, `localStorage`, `sessionStorage` shows no token |
| 12 | allow logs one line with `ALLOWED` and `userRef` | Player → `ROLE_DENIED`; Projects_Table read rejects → `AUTHORIZER_ERROR` (12.10) | log line parsed as JSON has only the declared keys; Admin on a `deleting` project → `RUN_NOT_FOUND` |
| 13 | Player, `RUNNING` → stored view and message, no connect | Player, `SUCCEEDED` → `realtime.replayReady` from the open read and the "Open replay" link | `realtime.liveUnavailableForRole` present and non-empty in both catalogs |
| 14 | host-style `start` → one connection, panel renders from `realtime.runState`; moving to `/playback?runId=` keeps it and `playback` receives `realtime.telemetrySample` (14.9) | `start` for a Player token → no `GET`, no connect | panel with run.viewLive and no snapshot → stored status and "Live progress is not connected.", transport never called (14.10); the factory output renders into no DOM node and `index.tsx` exports `createRealtimeController` (14.1); `openReplay` and `liveNotConnected` non-empty in `en-US` and `es-MX` |

### Integration and measurement (environment-dependent)

- **1.10 and 1.15 (dev).** A Node test client (mqtt.js, same URL builder) connects with real tokens for four test users with the four Roles, all members of one project. It asserts the Player is refused and the others connect, that a publish to the own Events_Topic is rejected (MQTT 5 PUBACK reason code or disconnect), and that a subscription to another run's topic returns a SUBACK failure. These tests need AWS credentials and dev test users. Their local alternative is Property 1 plus the handler boundary test. Neither replaces the broker check, and a skipped run is reported as skipped with the reason.
- **1.11 (dev).** At least 50 connect attempts, cold and warm, with `durationMs` read from the authorizer's log lines. p50, p95 and max are written to `services/realtime/MEASUREMENTS.md` with the date, memory size and architecture. The 2,000 ms figure is a target until measured.
- **G4.** A real run in dev: the browser shows authorized progress, a replayed old event is ignored (test publisher sends a lower `sequence` through a test-only role), and `realtime.replayReady` fires after `SUCCEEDED`. Telemetry message count and IoT cost per run are recorded (R-05).

### Static checks

- An ESLint rule restricts imports in `model/**` to `@simtj/contracts` and sibling model files, so the reducer, gate and schedulers stay pure (3.7).
- `features/realtime/**` may not reference `localStorage`, `sessionStorage`, `indexedDB` or `document.cookie` (11.4).
- A test asserts `services/realtime/src/publisher/**` imports no `TrajectoryChunk`, `ResultManifest` or `RunMetrics` symbols (5.4).

## Cross-spec gaps and requests

Each request goes to its owner's serialized PR before the code that uses it.

| ID | Owner | Request | Why |
|---|---|---|---|
| X-01 | `contracts-agent` | Add `EVENT_INVALID` (400, no), `PUBLISH_FAILED` (503, yes), `EVENT_SEQUENCE_STALE` (409, no), `TOPIC_ID_INVALID` (400, no) to `ERROR_CODES` / `ERROR_CODE_TABLE`. Later, host `buildRunTopics` and `ENV_NAMES` (RT-1). | A-03; data-contracts lists these as an open gap. |
| X-02 | `contracts-agent` | Export `RUN_STATUS_RANK` (the Lifecycle_Rank) so the browser and `simulation-lifecycle` share one table. | The reducer keeps a local copy until then. |
| X-03 | `infra-agent` | Set `IOT_DATA_ENDPOINT` (from the `IotEndpoint` custom resource) on `run-validator`, `run-finalizer`, `run-failure-handler`, `run-reconciler`, `run-cancel` and the SUMO task definition. `run-cancel` writes `CANCELLED` and publishes its stage and completed events, but the infra permission table grants it no `iot:Publish`; add the IS-9 grant. The SUMO task's `iot:Connect` grant is unused by the HTTPS publisher and can be dropped. | The data-plane client needs the account endpoint. |
| X-04 | `web-shell-agent` | Catalog keys in the `realtime` namespace (Run_Status_Panel and Stored_Run_View lists), `en-US` and `es-MX`. | WS-5 makes the catalog a shared file. |
| X-05 | `web-shell-agent` | Add `mqtt` (pinned) and `@simtj/realtime` (`workspace:*`, for the `./topics` subpath) to `apps/web/package.json`; confirm the realtime chunk passes the bundle scan. | `apps/web/*` config files belong to `web-shell-agent`. |
| X-06 | `web-shell-agent` | **Resolved (2026-10-31):** the shell guards `/projects/:projectId/runs/:runId/live` with `run.replay` (shell 17.10, A-24), and the `realtime` module chooses the live or stored view. | Was a conflict between the shell's route table and 13.3 to 13.8. |
| X-07 | `web-shell-agent` | **Withdrawn:** the controller detects a refresh from the `exp` of the token `getAccessToken()` returns (RT-16), so no `accessExp` signal is needed. | The shell deps carry no session readers (20.8). |
| X-08 | `infra-agent` | Add `services/realtime/python` (`simtj-realtime`) to the root uv workspace members, sources and `testpaths`. | RT-12; root manifests belong to `infra-agent`. |
| X-09 | `simulation-lifecycle` | Confirmed name and signature: `from simtj_realtime import RunEventPublisher, PublishTarget, TelemetryCoalescer`; `publish(event_wire_dict, PublishTarget(env, project_id))`. The runner creates the coalescer at `RUNNING`, calls `poll()` between batches and `close()` before `FINALIZING`. | Answers its X-09. Its 2 s telemetry feed sits under the 1 s coalescer cap. |
| X-10 | orchestrator (requirements amendments) | **Resolved (commit d40750b):** 1.7 names the 300 s floor (A-15), 3.1 is limited to state-bearing types with new 3.8 and 3.9 (A-14), 12.1 and 12.10 add `AUTHORIZER_ERROR` (A-16), and 13.1 reads `cognito:groups` from either token (A-17). | Was: the design could not meet the literal text. |
| X-11 | `3d-playback` | Consumes `realtime.telemetrySample`, `realtime.replayReady` and `realtime.runState` (for example to show connection state on `/playback`), and imports nothing from `features/realtime` (14.9). It sets `REPLAY`; this spec never does (9.5). | Coordination only. |
| X-12 | `web-shell-agent` | **Start signature.** Shell WS-16 types `RealtimeControllerHandle.start(): void \| Promise<void>` with `projectId` and `runId` only in the factory deps, while 14.2 and G-11 say `start({ projectId, runId })`. The handle here accepts an optional target, so it type-checks against both (RT-15). Request: widen the shell type to `start(target?: { projectId; runId })` and pass the target, or confirm the no-argument form. | Avoids two readings of the same contract. |
| X-13 | `web-shell-agent` | Add `apps/web/src/shared/events/run-state-snapshot.ts` with `RunStateSnapshotSchema` (Data Models) as the `realtime.runState` guard in the serialized `event-map.ts` PR, replacing the null-only guard (G-11). | The slot's guard must come from this spec, and `shared` may not import features. |
| X-14 | `web-shell-agent` | Catalog keys `realtime.openReplay` and `realtime.liveNotConnected` in `en-US` and `es-MX` (part of X-04). | 6.3, 13.7 and 14.10 copy. |
| X-15 | `geospatial-persistence` | Confirm that the Project META item keeps `PK` `PROJECT#<projectId>` / `SK` `META` and the boolean attribute name `deleting` until the cascade deletes it. The authorizer reads it (RT-19). | Shared key layout dependency. |

## Risks

| ID | Risk | Mitigation |
|---|---|---|
| R-01 | Authorizer cold start (JWKS fetch, SDK init) exceeds 2,000 ms p95 | `hydrate()` at init, one DynamoDB client per container, `arm64`, 2 reads at most. Measure before G4. If still over, request provisioned concurrency of 1 from `infra-agent` with the measured cost. |
| R-02 | Revocation lag of up to 300 s after membership removal or run deletion; a role change waits for the next token | Inherent to `refreshAfterInSeconds` (minimum 300). Documented in README and the panel never claims otherwise. |
| R-03 | Token in the WSS URL is visible in browser developer tools and could appear in proxy logs | TLS protects it in transit. The client never logs or stores the URL. Access tokens live at most 1 hour. Recorded as an accepted risk for A-08. |
| R-04 | Signing disabled lets anyone invoke the authorizer, which costs Lambda time | Cheap rejects: a missing or malformed token returns before any DynamoDB read. The function's `Throttles` alarm and the IoT Core connect quota bound the cost. |
| R-05 | mqtt.js browser build pulls Node polyfills or fails the bundle scan | Build test on the realtime chunk; if it fails, pin a version whose browser ESM build passes, or open an ADR for an alternative client. |
| R-06 | RT-6 and RT-7 change visible behaviour (warnings order, percent after failure) | RT-6 is now in the requirements (3.1, 3.8, 3.9). RT-7 stays a design rule. Properties 9, 10 and 27 encode them. |
| R-07 | Telemetry cost and broker instability during the demo | Telemetry is opt-in per run (`CreateRunRequest.telemetry`) and is the first feature to disable (requirements R-04). Cost per run is measured and recorded, not assumed. |
| R-08 | Make-before-break reconnect briefly doubles connections per tab | Two client IDs per subject are allowed by the connect grant. The old connection is ended right after the resync. |
| R-09 | Authorizer name derived as `simtj-<env>-authorizer` in the browser drifts from CDK | README states the rule, which matches `infrastructure-security` 8.5 and its Realtime_Stack (G-16), and the dev integration test connects with the derived name. If infra renames it, Runtime_Config gains `iotAuthorizerName`. |
| R-10 | Decoding the access token payload in the browser (RT-16) is mistaken for verification | `readAccessClaims` is used only for display decisions, the client ID and the refresh timer, and its doc comment says so. The Iot_Authorizer verifies the token on every connect and refresh. |
