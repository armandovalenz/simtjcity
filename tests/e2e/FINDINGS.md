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
## F-5 Local_Stack scope reached (this run)
- Built and passing (`pnpm --filter @simtj/e2e test:substitutes`, 2 tests): MinIO + DynamoDB Local by digest via
  docker compose, tables from `cdk synth -c env=dev` (GlobalTable resources), versioned artifact bucket, storage self-test.
  Containers are stopped afterwards.
- NOT built: tls.ts, Contract_Fake base, identity/lambda-host/apigw/sfn/iot/agentcore/ssm fakes, web-server,
  runner-bridge (tasks 11.2-11.11, 12-19, 21-24). global-setup does not start the stack yet; no Playwright spec exists.
- `@aws-sdk/*` is not a dependency of `@simtj/e2e` and `pnpm-lock.yaml` is not ours; S3 uses a hand-written SigV4 client
  (`src/local/s3-lite.ts`). infra-agent/repo-scaffold: add SDK clients to the catalog if the fakes should use them.
- `pnpm trace:check` exits 1 only with `TRACE_P0_UNMAPPED` for P0 requirements that have no spec yet (expected until 15-19).
- Verified_Run: still impossible here (no SUMO). `src/verify/real-fixture.test.ts` runs `verifyManifest` on the committed REAL
  `baseline-real` bytes; it verifies the verifier, it is not a run by this suite.
