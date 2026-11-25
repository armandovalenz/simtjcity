# realtime-mqtt measurements

Only numbers that were observed appear here, each with the date, Node version, machine and command.
Performance targets are hypotheses until a row below holds a measured number. Rows marked
"not run" were not measured and hold no estimate.

**Environment of every measured row:** 2026-11-11, Node v24.22.2, Apple M5 (10 cores), 16 GiB,
macOS (darwin 25.6.0, arm64), one run of the script (2026-11-11T07:19:56Z; an earlier run the same day gave similar order-of-magnitude values), no other benchmark load controlled for. Local machine, not
Lambda and not Fargate.

## Measured locally

| What | Value | Command | Notes |
|---|---|---|---|
| Authorizer handler, in process, "cold" (new handler and verifier per run, n = 50) | p50 0.072 ms, p95 2.242 ms, max 23.995 ms | `pnpm --filter @simtj/realtime measure:authorizer` | **Local handler timing, not criterion 1.11.** Re-measured 2026-11-20 (Node v24.22.2, Apple M5, 16 GiB, macOS arm64). Local JWKS preloaded, memory lookups, no network, no DynamoDB, no Lambda init. "Cold" only means a fresh verifier object. |
| Authorizer handler, in process, warm (one handler, n = 50) | p50 0.031 ms, p95 0.360 ms, max 14.265 ms | same | Same limits and date as above. |
| `run.telemetry` part, 260 vehicles (`MAX_TELEMETRY_VEHICLES_PER_PART`), `vehicleId` 8 characters, `vehicleType` set, 16-digit doubles | 42,819 bytes | same | Limit `MAX_MQTT_PAYLOAD_BYTES` 131,072 (ADR-013). Sized with the real `preparePublish`, so the part also passed contract validation. Measured 2026-11-20, same machine. |
| `run.telemetry` part, 260 vehicles, `vehicleId` 128 characters, `vehicleType` set | 74,019 bytes | same | Same limit, method and date. Worst case I constructed, not an observed run. A full sample is `partCount` such parts (at most 80). |
| `realtime` chunk size | 356,453 bytes raw, 106,508 bytes gzip (Vite reports 107.68 kB) | `pnpm --filter @simtj/web build`, then `gzip -c apps/web/dist/assets/realtime-*.js \| wc -c` | Includes `mqtt` and the Run_Status_Panel. `check-bundle` passed on this build. |
| Property 10 test (`reducer-order.property.test.ts`) | 13 ms | `pnpm --filter @simtj/web exec vitest run src/features/realtime/model/reducer-order.property.test.ts src/features/realtime/client/g4-local.test.ts --reporter=verbose` | Vitest-reported test duration, 100 runs (default budget). |
| Local G4 test (`g4-local.test.ts`) | 254 ms | same | One test, real publisher, local `aedes` broker, real mqtt.js (MQTT 3.1.1), real controller. |

## Not run

| What | Status |
|---|---|
| Dev authorizer `durationMs` p50, p95, max over at least 50 cold and warm connects (criterion 1.11, target 2,000 ms p95) | not run: needs a human-approved dev deploy (IR-013). Script: `pnpm --filter @simtj/realtime check:dev`. |
| Publish latency from `iot:Publish` to browser receipt | not run: needs a human-approved dev deploy (IR-013). |
| Telemetry message count and IoT Core cost per run (R-05) | not run: needs a human-approved dev deploy (IR-013). |
| Authorizer Lambda cold-start duration, memory and package size | not run: needs a human-approved dev deploy (IR-013). |
| Browser fps or memory with the live panel | not run: not measured by this spec's local checks. |
