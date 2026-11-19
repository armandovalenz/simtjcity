# @simtj/e2e

Integrated vertical-slice tests. Owner: `integration-owner`. Read-only elsewhere.
Findings for other owners: `FINDINGS.md`.

## Default-demand path (new study area to a ready "Preparación del área" panel)

```bash
pnpm install --frozen-lockfile && uv sync --frozen --all-packages && pnpm build   # once
pnpm --filter @simtj/e2e test:default-demand                                      # ~45 s on an Apple M-series laptop
```

Needs Docker (MinIO and DynamoDB Local, stopped afterwards), `openssl`, and a Chromium for Playwright. No AWS call, no
credential. `cdk synth` runs on demand (credential-free) and `@simtj/web` is rebuilt with `build:test`.

| Real (same code as dev) | Substituted (labeled) |
|---|---|
| esbuild Lambda bundles of `services/api` (`area`, `project`, `default-demand`, `default-demand-trigger`, `version`, `artifact-access`, both failure handlers) | S3 and DynamoDB: MinIO, DynamoDB Local |
| `simtj_geoprep.task` and `simtj_demand.task` through `containers/sumo-runner/entrypoint.sh`, production conversion settings, netconvert, od2trips, duarouter (eclipse-sumo wheel), committed `fixtures/zona-rio` OSM | Fargate: a local process (no image, no ARM64, no IAM) |
| NetworkPrep and DemandBuild ASL, Lambda env var names, HTTP API routes and CORS, SSM limits, all from `cdk synth` | Step Functions and SSM: `src/local/fakes.ts` (JSON wire protocol); ASL run by `src/local/asl.ts` (no Retry back-off, no machine timeout) |
| production CSP from `infrastructure/cdk` `buildCsp`; `apps/web` test build in Chromium | Lambda runtime: child process; API Gateway: `src/local/http-hosts.ts` with an authorizer that checks issuer, audience and expiry but not the Cognito signature; Cognito: unsigned JWTs through the test build's Session_Hook |

Tests marked `FAULT INJECTION` change one input of a real component (a task's input object or environment, or deny
`StartExecution`) and say so in the title. Nothing fakes a task result.
