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

## F-6 No box gives `DEFAULT_DEMAND_NO_GATEWAYS`; a box without roads gives `DEFAULT_ZONE_SET_INVALID` — geo-agent (geospatial-persistence 30), demand-agent (synthetic-demand 16.12)
Repro: `pnpm --filter @simtj/e2e test:default-demand` (test "box without roads or gateways"). The box
`[-117.01999,32.52635,-117.01819,32.52848]` (inside the fixture, 205 of 20,000 searched boxes have no road within the 15 m
tolerance of their ring) prepares to READY, then `defaultDemand` is `FAILED`, `DEFAULT_ZONE_SET_INVALID`, `retryable: false`.
Cause: `buildDefaultZoneSet` returns the Internal_Zone alone (30.4), and `validateZones` rejects it with `ZONE_HAS_NO_EDGES`
(`packages/geospatial`, reproduced offline with the reference feature index). The builder's `DEFAULT_DEMAND_NO_GATEWAYS` (16.12)
therefore cannot be reached from a real study-area box. The suite covers that builder path only with a labeled fault injection
(gateway list emptied in the inputs object just before the real builder reads it). Decide which code is intended and which layer
should reject a roadless box (ideally at study-area creation, not after a READY network).
## F-7 Panel offers no next step after a non-retryable default-demand failure — map-editor-agent (2d-editor 27.6), product owner
Both `DEFAULT_ZONE_SET_INVALID` and `DEFAULT_DEMAND_NO_GATEWAYS` are `retryable: false` in `ERROR_CODE_TABLE`, and 27.6 shows
"Reintentar" only for a retryable failure, so the panel shows "Falló" and the alert but no retry and no "Crear escenario base".
This matches the requirement but not the request "panel shows the failure + retry". The retry path is covered with a retryable
failure (`StartExecution` denied -> `SERVICE_UNAVAILABLE`; click "Reintentar" -> Lista).
## F-8 The `default_demand.job` failure log has no cause for validation failures — geo-agent (services/api)
For `DEFAULT_ZONE_SET_INVALID` the Lambda log carries only `errorCode`; the validator's `ZONE_HAS_NO_EDGES` is dropped when
`VALIDATION_ERROR` is remapped (`domain/default-demand.ts`). Same for `SERVICE_UNAVAILABLE` from a denied `StartExecution`: the
log has no AWS error name. This is what made the dev "Algo salió mal" failures slow to diagnose. Suggest logging the zone failure
codes and the SDK error name (`describeFailure`) for these `DomainError`s.
## F-9 Local default-demand suite: limits of what it proves
Not proven: real Lambda runtime and IAM (a missing `states:StartExecution` or `s3:PutObject` grant is invisible here; the suite
only proves the handler's env var names and ASL payloads), the CloudFront CSP header (the string comes from `buildCsp`, but the
connect-src artifact origin is MinIO's, not `https://<bucket>.s3.<region>.amazonaws.com`), S3 virtual-host presign, the deployed
bucket CORS (only its synthesized rules are asserted), Cognito signature verification, the ARM64 container image, SSM
`maxStudyAreaKm2` beyond the synthesized value. Not run: `docker build` of `containers/sumo-runner`.
## Snippet for infra-agent: add the default-demand suite to `.github/workflows/e2e-local.yml`
(`.github/**` is not owned by `integration-owner`; this file was not edited.) Insert after the "E2E (Local_Fixture_Mode)" step.
The runner needs Docker, `openssl` and the `uv sync` environment already present in the job; confirm the pinned MinIO and
DynamoDB Local images run on `ubuntu-24.04-arm` (not verified).
```yaml
      - name: E2E default-demand path (Local_Fixture_Mode)
        run: pnpm --filter @simtj/e2e test:default-demand
```
## F-10 The Helper reject route is not in the CDK route table; deployed reject would 404 — infra-agent (ai-planning-agent 18.2, IR-H*)
Repro: `pnpm --filter infrastructure test --run` → `test/handler-contracts.test.ts` "serves every routed key" fails with
`handler routes missing from routes.ts: POST /projects/{projectId}/ai/proposals/{proposalId}/candidates/{candidateId}/reject`.
The `services/api` approval handler dispatches the reject route, `infrastructure/cdk` does not route it. The local Spín slice cannot see this
(its API is a fake), so a green `test:helper-proposals` does not prove Reject works in a deployed stack.
## F-11 `pnpm lint` fails on property-run-count overrides in tasks 15 to 20 — contracts-agent, web-shell-agent, map-editor-agent, geo-agent
Repro: `pnpm lint` → 9 × `WS-PBT … property run-count/seed override 'numRuns' is not allowed (Requirement 7.10)` in
`packages/contracts/src/ai/helper-proposal.test.ts` (4), `apps/web/src/features/editor/helper/proposal-port-logic.test.ts` (2),
`apps/web/src/shared/helper/proposal-card-state.property-36.test.ts`, `proposal-strings.property-37.test.ts`,
`services/api/src/domain/helper-proposals.property.test.ts` (1 each). `testing.md` allows a raised budget only with a stated reason; the rule wants none.
`pnpm --filter @simtj/e2e lint` itself passes.
## F-12 Spín slice (task 21.1): what the local run does not prove
Not proven: the Helper_Proposal_Persister, Patch_Set_Validator and Approval/reject endpoints in `services/api` (replaced by a Contract Fake in
`helper-proposals/backend.ts`), the planning agent and any model, Cognito signatures, deployed CORS and IAM. Task 21.2 (live test) is written and
skipped: no deployed Environment was available. See the "Spín proposal slice" section of `README.md`.
