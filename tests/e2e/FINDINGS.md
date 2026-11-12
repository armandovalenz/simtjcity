# Findings for other owners

Raised by `integration-owner`. Nothing here was fixed outside `tests/e2e/**`.

## F-1 `authorizerNameFor` is not exported by `@simtj/realtime` (R-RT-1) — realtime-agent
Repro: `pnpm --filter @simtj/e2e test:unit` → `src/contract-prerequisites.test.ts`
fails with `missing from @simtj/realtime: authorizerNameFor (R-RT-1)`.
`buildRunTopics`, `decideConnection` and `createAuthorizerHandler` are present.
Blocks tasks 1.1 and the iot-fake substitute (task 11).

## F-2 Winner_Wording_List path differs from the handoff (R-EV-2) — contracts-agent
The list is at `packages/contracts/fixtures/wording/winner-wording.json`, not `fixtures/wording/`.
`tests/e2e` reads the former. Confirm that is the intended home.

## F-3 `ResultManifest` field names differ from tasks.md 3.1 wording — spec owner
tasks.md says "`metrics.json` and a `trajectories/` key listed". The contract uses
`metricsKey` and `trajectoryKeys`, and its own refinement already rejects a manifest
whose `metricsKey` is not in `artifactChecksums`. `verifyManifest` relies on that, so
the `NOT_LISTED` branch is unreachable for contract-valid input.

## F-4 Not runnable here
- SUMO binary is not installed (`which sumo` empty): no Verified_Run, so manifest
  and delta checks ran only on contract fixtures.
- Local_Stack (MinIO, DynamoDB Local, aedes, sfn/lambda/apigw fakes), `web build:test`
  and the Playwright specs were not built; see unticked tasks.
