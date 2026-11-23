# services/realtime

Run status delivery for SimTJ City: the IoT Core custom authorizer, the run event publishers
(TypeScript and Python), the telemetry coalescer and the topic builder. MQTT carries run **status**
and **bounded telemetry parts** only. It is neither a database nor bulk transport: full
trajectories go to S3, and the final state of a run is read from `GET /runs/{runId}`.

Spec: `.kiro/specs/realtime-mqtt/`. Owner: `realtime-agent`.

## Topic scheme

| Item | Value |
|---|---|
| Events_Topic | `simtj/{env}/projects/{projectId}/runs/{runId}/events` |
| Telemetry_Topic | `simtj/{env}/projects/{projectId}/runs/{runId}/telemetry` |

`run.telemetry` goes to the Telemetry_Topic. Every other event type goes to the Events_Topic.
Built by `buildRunTopics` (`src/topics.ts`) and `build_run_topics` (`simtj_realtime/topics.py`);
both read the shared fixture `fixtures/topics.json`.

### Authorizer name

`authorizerNameFor(env)` returns the IoT custom authorizer name `simtj-<env>-authorizer`, the
same value as `RealtimeStack.authorizerName` in `infrastructure/cdk`. Clients send it as the
`x-amz-customauthorizer-name` query parameter. An unknown `env` throws `TopicIdError('env')`.

### ID patterns and environments

| Argument | Pattern or values |
|---|---|
| `env` (`ENV_NAMES`) | `dev`, `demo` |
| `projectId` | `^prj-[a-z0-9-]{1,64}$` |
| `runId` | `^run-[a-z0-9-]{1,64}$` |

A topic is at most 256 bytes and 7 levels. Anything else is rejected with `TOPIC_ID_INVALID`
naming the argument.

## Iot_Authorizer

The browser connects with the Cognito access token and the run ID as query parameters, and the
authorizer decides on the token, the Role, the run, the project state and the membership.

- Authorizer name: `simtj-<env>-authorizer`, signing disabled.
- WSS URL: `wss://<iotEndpoint>/mqtt?x-amz-customauthorizer-name=…&runId=…&token=…`
- An allowed connection returns two policy documents, built by `buildConnectionPolicy`:

```json
[
  {
    "Version": "2012-10-17",
    "Statement": [
      { "Effect": "Allow", "Action": "iot:Connect", "Resource": "arn:aws:iot:<region>:<account>:client/<sub>-*" },
      { "Effect": "Allow", "Action": "iot:Subscribe", "Resource": ["…:topicfilter/<events>", "…:topicfilter/<telemetry>"] },
      { "Effect": "Allow", "Action": "iot:Receive", "Resource": ["…:topic/<events>", "…:topic/<telemetry>"] }
    ]
  },
  {
    "Version": "2012-10-17",
    "Statement": [
      { "Effect": "Deny", "Action": ["iot:Publish", "iot:RetainPublish"], "Resource": "*" }
    ]
  }
]
```

- Every deny is the same `{ "isAuthenticated": false }`. The reason code (`TOKEN_INVALID`,
  `TOKEN_EXPIRED`, `ROLE_DENIED`, `RUN_NOT_FOUND`, `NOT_A_MEMBER`, `AUTHORIZER_ERROR`) is only in
  the sanitized server log line.
- `refreshAfterInSeconds` is 300 and `disconnectAfterInSeconds` is `min(86400, max(300, exp − now))`.

### Revocation lag (R-02)

IoT Core re-invokes the authorizer at most every **300 s** (`refreshAfterInSeconds`, minimum 300).
After a membership is removed or a run is deleted, an open connection can keep receiving for up to
300 s. A role change waits for the next token. The panel never claims otherwise.

## Publishers

Both publishers validate the event against the `RunEvent` contract, reject a payload over
`MAX_MQTT_PAYLOAD_BYTES` (65,536), refuse a non-increasing `sequence` per run and topic kind, retry
only transient failures (at most two retries), and never throw.

Publisher grant (IS-9, requested from `infra-agent`): `iot:Publish` on

```
arn:aws:iot:<region>:<account>:topic/simtj/<env>/projects/*/runs/*
```

(both topics). The endpoint comes from `IOT_DATA_ENDPOINT` (gap X-03).

### Python API (X-09)

```python
from simtj_realtime import RunEventPublisher, PublishTarget, TelemetryCoalescer, IotDataTransport

publisher = RunEventPublisher(IotDataTransport())          # endpoint from IOT_DATA_ENDPOINT
result = publisher.publish(event_wire_dict, PublishTarget(env, project_id))   # never raises
```

`TelemetryCoalescer(run_id=…, correlation_id=…, next_sequence=…, event_id_for=…, monotonic=…,
utc_now_iso=…)` offers snapshots with `offer(sim_time_seconds, states)`, emits at most one sample per second, and is
drained with `poll()` and closed with `close()` before `FINALIZING`. A sample carries **every**
vehicle of the latest snapshot (ADR-013): `offer` and `poll` return a `list` of `run.telemetry`
parts (empty when nothing is due). Parts share `simTimeSeconds`, carry `part`/`partCount`, hold at
most `MAX_TELEMETRY_VEHICLES_PER_PART` vehicles and take consecutive sequences. The runner publishes
the list in order. `RawVehicleState` takes an optional `vehicle_type`. `MemoryTransport` is a
labelled fake for tests.

## Local testing

`@simtj/realtime/testing` exports labelled fakes: `createLocalJwks`, `createMemoryLookups`,
`createMemoryTransport` and `startLocalBroker`, an `aedes` broker on `127.0.0.1` that applies the
real authorizer decision and enforces the returned policy documents. It speaks MQTT 3.1.1 only, so
clients connect with `protocolVersion: 4`. It is not AWS IoT Core.

## Commands

```bash
pnpm --filter @simtj/realtime test              # unit, property and local-broker tests
pnpm --filter @simtj/realtime measure:authorizer  # local in-process handler timing (MEASUREMENTS.md)
pnpm --filter @simtj/realtime check:dev         # dev IoT check; skips without a human-approved dev deploy
uv run pytest services/realtime/python          # Python publisher tests
```

`check:dev` (criteria 1.10, 1.11, 1.15) needs a deployed dev stack and real tokens. It is run by a
human and never from an agent session.
