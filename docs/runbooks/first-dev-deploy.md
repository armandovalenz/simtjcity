# First `dev` deploy — layered order

Human-run procedure for the first deploy of the `dev` Environment in account
`925307898120`, region `us-west-2` (plus `us-east-1` for `SimTJ-Dev-WebCert`).
Development agents do not run any step here. MVP is `dev` only; `demo` is not
covered.

Status marks used below: **[verified]** was checked read-only against the
account or GitHub before this runbook was written (see "Verified facts"). **[unverified]** is inferred from code or docs and
must be recorded at the first deploy.

## Verified facts

- GitHub repo `armandovalenz/simtjcity`, private, GitHub Pro. Environments,
  environment secrets/variables and deployment-branch rules work. Required
  reviewers do **not** work on a private Pro repository. [verified]
- CDK bootstrap: `us-west-2` version 29, `us-east-1` version 30 (the app needs
  8 or newer). No re-bootstrap is needed. [verified]
- Route 53 public zone `forkork.com` = `Z0866965NX6RGEXNCQ00`. [verified]
- SES identity `forkork.com` does not exist in `us-west-2`, and the SES account is
  in the sandbox (200 messages/day). [verified]
- Bedrock inference profile `us.anthropic.claude-sonnet-5-5` (`SYSTEM_DEFINED`)
  routes to `anthropic.claude-sonnet-5-5` in `us-east-1`, `us-east-2` and
  `us-west-2`. `cdk.json` `dev.bedrockModelArns` lists the profile ARN and those
  three foundation-model ARNs, because a cross-region profile needs
  `bedrock:InvokeModel*` on the profile and on each routed model. [verified]

## What the first deploy needs, in one place

1. **Layer 0 by hand.** `SimTJ-Shared-CiAccess` creates the GitHub OIDC provider
   and the roles `SimTJ-Shared-Diff` and `SimTJ-Shared-Deploy-dev`. The workflow
   cannot deploy the stack that creates its own role.
2. **GitHub setup** (environments, variables, secret).
3. **Layers 1 to 5** through the `deploy` workflow with the `stacks` input.
4. **Images.** See "Two-pass answer" below. This is the one step that is not
   finished by documentation alone.
5. **After deploy:** SES DKIM wait, MapTiler key, first Admin, tester addresses.

## Two-pass answer

**Yes, the first deploy needs two passes for images, and one part of it may be
blocked.**

- The three ECR repositories are created by the stacks that consume the digests:
  `simtj-dev-sumo-runner` by `SimTJ-Dev-Simulation`, and `simtj-dev-planning` and
  `simtj-dev-evaluation` by `SimTJ-Dev-Agents`. An image digest cannot exist
  before its repository does.
- `scripts/deploy-gates.sh` rejects an empty or `UNSET` value for all three
  digests on every deploy, whatever stacks are selected. So layers 1 and 2 also
  need a syntactically valid placeholder. Use
  `sha256:0000000000000000000000000000000000000000000000000000000000000000`
  for each of the three variables until the real digests exist. The gate checks
  only that the value is set and not `UNSET`; the config accepts any
  `sha256:<64 hex>`.
- **Simulation** (SUMO): ECS task definitions are registered with the
  `<repo>@sha256:000…` URI and the image is pulled only when a task starts.
  Registration with a missing image is expected to succeed. [unverified]
  After the first pass, push the image and set `SUMO_IMAGE_DIGEST`, then deploy
  `SimTJ-Dev-Simulation` again (pass two).
- **Agents**: `CfnRuntime` takes the same `<repo>@<digest>` URI. If
  `CreateAgentRuntime` rejects an image that is not yet pushed, the stack fails
  on creation, CloudFormation rolls back, and in `dev` (removal policy DESTROY)
  the repositories are deleted with it. Nothing can then be pushed. This is
  open item **IS-6** in `infrastructure/cdk/README.md`. [unverified]
  If it fails, the documented remedy is a requirements amendment that moves the
  ECR repositories into a new `SimTJ-<Env>-Images` stack deployed first. That is a
  stack-structure change and is not made in this PR.

Plan for the Agents layer: try it with the placeholder digests (step 3.2).
Record the outcome in the README IS-6 line. If it is rejected, stop and request
the `Images` stack change from `infra-agent` before continuing; layers 1, 2 and
`SimTJ-Dev-Simulation` stay valid.

## Layer 0 — operator terminal, once

Prerequisites:

```bash
export PATH="/opt/homebrew/opt/node@24/bin:/opt/homebrew/bin:$PATH"
aws sts get-caller-identity          # expect account 925307898120
aws iam list-open-id-connect-providers
```

The stack creates `token.actions.githubusercontent.com`. An account holds one
provider per URL, so if the list above already shows it, stop and ask
`infra-agent`: the stack would fail on creation. [unverified: not checked]

The operator IAM user has no IAM write permission, but the CDK bootstrap
`cfn-exec-role` does, and `cdk deploy` reaches it through the bootstrap deploy
role. [verified for the roles' existence; the user's right to assume the deploy
role is unverified]

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm --filter infrastructure exec cdk diff  SimTJ-Shared-CiAccess --exclusively -c env=dev -c region=us-west-2
pnpm --filter infrastructure exec cdk deploy SimTJ-Shared-CiAccess --exclusively -c env=dev -c region=us-west-2
```

Do not use `scripts/deploy.sh` for this layer: it runs the image-digest gate and
deploys all stacks. `CiAccessStack` takes `githubRepo` from `cdk.json`
(`armandovalenz/simtjcity`), which fixes the trust subjects:

- `SimTJ-Shared-Diff` trusts `repo:armandovalenz/simtjcity:environment:dev-plan`
- `SimTJ-Shared-Deploy-dev` trusts `repo:armandovalenz/simtjcity:environment:dev`

Because `githubRepo` is a per-account value, `demo` carries the same slug.

## GitHub setup

Done in the repository settings by a human. Secrets are typed by you; this
document never holds a value.

**Environments** (Settings → Environments):

| Name | Deployment branches | Required reviewers |
|---|---|---|
| `dev-plan` | Selected branches: `main` | none |
| `dev` | Selected branches: `main` | not available on private Pro |

The deployment-branch rule (`main` only) is the human-side control. Because
`dev` does not pause for approval, the deploy starts as soon as `plan` passes.
The real gates are: `workflow_dispatch` only, `main` only, the OIDC trust, and
the person who clicks "Run workflow". Read the `plan` job summary first when
deploying layer by layer, since the `plan` job runs the diff for exactly the
stacks you selected.

**Variables** (Settings → Secrets and variables → Actions → Variables, repository
level, so both `dev-plan` and `dev` read them):

| Name | Value |
|---|---|
| `AWS_REGION` | `us-west-2` |
| `WEB_HOSTED_ZONE_ID` | `Z0866965NX6RGEXNCQ00` |
| `SES_MODE` | `DOMAIN_CREATE` |
| `SES_HOSTED_ZONE_ID` | `Z0866965NX6RGEXNCQ00` |
| `SES_REQUIRE_PRODUCTION_ACCESS` | `false` |
| `SUMO_IMAGE_DIGEST` | placeholder `sha256:` + 64 zeros, then the real digest |
| `PLANNING_IMAGE_DIGEST` | same |
| `EVALUATION_IMAGE_DIGEST` | same |

`SES_MODE=DOMAIN_CREATE` must be set because `dev` now has
`sesExistingIdentity: false`. The CDK config derives `DOMAIN_CREATE` from
`sesSenderDomain` plus `sesExistingIdentity=false`, but the gate reads the
`SES_MODE` variable, not the config. If the variable is missing, the gate
skips the hosted-zone check and the stack would synth without DKIM records.
The workflow passes `SES_HOSTED_ZONE_ID` as `-c sesHostedZoneId`, so the Route 53
CNAMEs for DKIM are created in the `forkork.com` zone. The `sesHostedZoneId`
workflow input overrides the variable for one run.

**Secrets** (Environments → `dev-plan` and again `dev` → Environment secrets;
the job reads the secret from its own environment):

| Name | Value |
|---|---|
| `TILE_API_KEY` | the MapTiler key, typed by you |

No AWS key is stored anywhere. `AWS_ACCESS_KEY_ID`-style secrets must not exist.

## Layers 1 to 5 — `deploy` workflow

Run Actions → `deploy` → Run workflow, branch `main`, `environment=dev`. Set the
`stacks` input to the space-separated list for the layer. The workflow validates
each name against the `dev` allowlist and runs `cdk diff|deploy --exclusively`
for those stacks only. Wait for each run to finish before starting the next.

| Layer | `stacks` input |
|---|---|
| 1 Foundation | `SimTJ-Dev-Network SimTJ-Dev-Storage SimTJ-Dev-Metadata SimTJ-Dev-Cost SimTJ-Dev-WebCert` |
| 2 Identity | `SimTJ-Dev-Auth SimTJ-Dev-Realtime` |
| 3 Engines | `SimTJ-Dev-Simulation SimTJ-Dev-Agents` |
| 4 Front door | `SimTJ-Dev-Api SimTJ-Dev-Web` |
| 5 Observability | `SimTJ-Dev-Observability` |

Dependencies follow `infrastructure/cdk/bin/app.ts`. A stack selected before
the stacks it imports from exist fails with a missing-export error.

### Step 1 — layers 1 and 2

Set the three digest variables to the placeholder. Deploy layer 1 and then
layer 2.

**SES DKIM wait.** `SimTJ-Dev-Auth` creates the `forkork.com` SES identity with
Easy DKIM and, because `SES_HOSTED_ZONE_ID` is set, the three CNAME records in the
zone. A `SesVerificationWaiter` polls `GetEmailIdentity` until verification and
DKIM are `SUCCESS`, for up to 60 minutes, so the stack run can take that long.
Typical propagation time is not measured. [unverified] If it times out, check
the records with section 3 of [`ses-email.md`](./ses-email.md) and run layer 2 again.

### Step 2 — images (pass one)

Layer 3, Simulation only, with placeholder digests:

`stacks` = `SimTJ-Dev-Simulation`

Then build and push the SUMO image (Linux ARM64, build context is the repo root):

```bash
REGION=us-west-2
ACCOUNT=925307898120
aws ecr get-login-password --region "$REGION" \
  | docker login --username AWS --password-stdin "$ACCOUNT.dkr.ecr.$REGION.amazonaws.com"
docker buildx build --platform linux/arm64 -f containers/sumo-runner/Dockerfile \
  -t "$ACCOUNT.dkr.ecr.$REGION.amazonaws.com/simtj-dev-sumo-runner:first" --push .
aws ecr describe-images --region "$REGION" --repository-name simtj-dev-sumo-runner \
  --image-ids imageTag=first --query 'imageDetails[0].imageDigest' --output text
```

Repositories use immutable tags, so each push needs a new tag (for example the
git short SHA). The digest, not the tag, goes into the variable.
Set `SUMO_IMAGE_DIGEST` to the printed `sha256:…` value.

### Step 3 — Agents (pass one) and pass two

3.1 Deploy `stacks` = `SimTJ-Dev-Agents` with placeholder digests. This is the
IS-6 test described in "Two-pass answer". If it succeeds, continue. If
`CreateAgentRuntime` fails, stop (see above).

3.2 Build and push `simtj-dev-planning` and `simtj-dev-evaluation` the same way:

```bash
docker buildx build --platform linux/arm64 -f services/agents/planning/Dockerfile \
  -t "$ACCOUNT.dkr.ecr.$REGION.amazonaws.com/simtj-dev-planning:first" --push .
docker buildx build --platform linux/arm64 -f services/agents/evaluation/Dockerfile \
  -t "$ACCOUNT.dkr.ecr.$REGION.amazonaws.com/simtj-dev-evaluation:first" --push .
```

Read each digest with `aws ecr describe-images` as above and set
`PLANNING_IMAGE_DIGEST` and `EVALUATION_IMAGE_DIGEST`.

3.3 Pass two: deploy `SimTJ-Dev-Simulation SimTJ-Dev-Agents` again. The task
definitions and runtimes now point at real digests.

### Step 4 — layers 4 and 5

Deploy `SimTJ-Dev-Api SimTJ-Dev-Web`, then `SimTJ-Dev-Observability`. Before the
first full `all` run, check that `plan` shows no unexpected replacement.

## After deploy

1. **MapTiler key.** `TILE_API_KEY` is the origin-restricted key. In the MapTiler
   account, restrict it to `https://dev.simtjcity.forkork.com` and
   `http://localhost:5173` (the origins in `dev.webOrigins`). The key is public in
   `/config.json` by design (ADR-010); the restriction is the protection.
2. **First Admin.** Operator terminal, interactive TTY required:
   ```bash
   scripts/create-first-admin.sh --env dev <admin-email>
   ```
   In the sandbox the Admin's address must be a verified SES identity first.
3. **Tester verification.** While the account is in the SES sandbox, SES delivers
   only to verified recipients (200 messages/day). For each tester and for the
   Admin:
   ```bash
   aws sesv2 create-email-identity --email-identity tester@example.com --region us-west-2
   ```
   The tester must click the link in the verification email before the Admin
   adds them. Details: [`ses-email.md`](./ses-email.md) section 4.
4. **Record the first-deploy checks** in `infrastructure/cdk/README.md`: IS-3
   (does Cognito accept an unverified SES `SourceArn`), IS-5 (existing IoT
   logging in the account), IS-6 (runtime with an unpushed image).

## Not covered / open

- `demo` Environment. Its `sesExistingIdentity` stays `true` and its
  `bedrockModelArns` is still the placeholder. Both must change before a `demo`
  deploy. The account has no `forkork.com` SES identity in `us-west-2` today, so
  `demo` with `sesExistingIdentity: true` would fail until `dev` creates it, and
  then the two Environments would share one identity created by the `dev` stack.
  Decide ownership before deploying `demo`.
- IoT Core logging owner is `demo` in `cdk.json` (`iotLoggingOwner`), so a
  `dev`-only deploy creates no IoT logging. Whether the account already has IoT
  logging configured is not verified.
