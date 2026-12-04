# First `dev` deploy — layered order

Human-run procedure for the first deploy of the `dev` Environment in account
`<AWS_ACCOUNT_ID>`, region `us-west-2` (plus `us-east-1` for `SimTJ-Dev-WebCert`).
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
- Route 53 public zone `forkork.com` exists. [verified] Look up its ID with
  `aws route53 list-hosted-zones-by-name --dns-name forkork.com --query 'HostedZones[0].Id' --output text`
  (strip the `/hostedzone/` prefix).
- SES identity `forkork.com` does not exist in `us-west-2`, and the SES account is
  in the sandbox (200 messages/day). [verified]
- Bedrock inference profile `us.anthropic.claude-sonnet-4-6` (`SYSTEM_DEFINED`)
  routes to `anthropic.claude-sonnet-4-6` in `us-east-1`, `us-east-2` and
  `us-west-2`. `cdk.json` `dev.bedrockModelArns` lists the profile ARN and those
  three foundation-model ARNs, because a cross-region profile needs
  `bedrock:InvokeModel*` on the profile and on each routed model. [verified]
  The account cannot invoke Claude Sonnet 5.5 (Bedrock returns
  `AccessDeniedException`), so `dev` uses Sonnet 4.6 (IR-050).

## Safe local deploy (built code is mandatory)

`cdk deploy` fails at synth if any Lambda build output is missing: the CDK app
requires built code by default and names each missing bundle. Placeholder code
is allowed only with `-c allowPlaceholderCode=true`, which only the `synth`
package script passes. Never pass it to `diff` or `deploy`: a placeholder
handler throws at run time (this broke login once, `PreTokenGeneration` in
`SimTJ-Dev-Auth`).

```bash
pnpm install --frozen-lockfile
pnpm build        # builds every Lambda bundle; required before any deploy
pnpm --filter infrastructure exec cdk deploy SimTJ-Dev-Auth --exclusively -c env=dev -c region=us-west-2
```

`scripts/deploy.sh` also sets `-c requireBuiltCode=true`. If the error says
`has no build output at "<path>"`, run `pnpm build` and retry.

## What the first deploy needs, in one place
Order:
1. **Layer 0 by hand.** `SimTJ-Shared-CiAccess` creates the GitHub OIDC provider
   and the roles `SimTJ-Shared-Diff` and `SimTJ-Shared-Deploy-dev`. The workflow
   cannot deploy the stack that creates its own role.
2. **GitHub setup** (environments, variables, secret).
3. **Images stack.** `SimTJ-Dev-Images` owns the three ECR repositories.
4. **Build and push the three images**, read their digests, and set the three
   digest variables.
5. **Layers 1 to 5** through the `deploy` workflow: Foundation, Identity,
   Engines, Front door, Observability.
6. **After deploy:** SES DKIM wait, MapTiler key, first Admin, tester addresses.
## Why there is an Images stack (IS-6)
The ECR repositories used to be created by `SimTJ-Dev-Simulation` and
`SimTJ-Dev-Agents`, the same stacks that need a pushed image. A first deploy
could not push before the repositories existed, and a rollback in `dev` deleted
them. `SimTJ-<Env>-Images` now owns `simtj-<env>-sumo-runner`,
`simtj-<env>-planning` and `simtj-<env>-evaluation` (same names, immutable tags,
scan on push, keep 10 images) with removal policy RETAIN in every Environment.
Simulation and Agents receive the repositories as typed props and keep their
pull-only grants on exactly those repositories.
`scripts/deploy-gates.sh` requires an image digest only for the stacks in the
`stacks` input: Simulation needs `SUMO_IMAGE_DIGEST`; Agents needs
`PLANNING_IMAGE_DIGEST` and `EVALUATION_IMAGE_DIGEST`. Images and every other
stack need none, so no placeholder digest is needed. An `all` or empty input
still requires all three.
Because RETAIN repositories outlive their stack, a teardown of `dev` leaves the
three repositories (and their images) in place. Delete them by hand only when
you want the images gone.
## Layer 0 — operator terminal, once

Prerequisites:

```bash
export PATH="/opt/homebrew/opt/node@24/bin:/opt/homebrew/bin:$PATH"
aws sts get-caller-identity          # expect your dev account ID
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

Do not use `scripts/deploy.sh` for this layer: it runs the full gate (including
the image digests) and deploys all stacks. `CiAccessStack` takes `githubRepo`, `githubOwnerId` and `githubRepoId` from
`cdk.json` (`armandovalenz/simtjcity`, `60020693`, `1440599644`). The repository
uses immutable OIDC subjects (`use_immutable_subject`), so GitHub's token `sub`
is `repo:<owner>@<ownerId>/<repo>@<repoId>:environment:<env>`. The plain
`repo:<owner>/<repo>` form never matches and fails with "Not authorized to
perform sts:AssumeRoleWithWebIdentity". The trust subjects are:
- `SimTJ-Shared-Diff` trusts `repo:armandovalenz@60020693/simtjcity@1440599644:environment:dev-plan` (and `demo-plan`)
- `SimTJ-Shared-Deploy-dev` trusts `repo:armandovalenz@60020693/simtjcity@1440599644:environment:dev`
To apply a change to these subjects, an operator redeploys the shared stack (one line):
```bash
pnpm --filter infrastructure exec cdk deploy SimTJ-Shared-CiAccess --exclusively -c env=dev -c region=us-west-2
```
These values are per-account, so `demo` carries the same ones.

The deploy roles may assume only the `deploy`, `lookup` and `file-publishing`
CDK bootstrap roles (`cdk-hnb659fds-<function>-role-<account>-<region>`, in
`us-west-2` and `us-east-1`). A deploy run that reports "not authorized to
perform cloudformation:DescribeStacks" for `SimTJ-Shared-Deploy-<env>` means
`SimTJ-Shared-CiAccess` is deployed without the `lookup` role grant (IR-031).
The operator must redeploy `SimTJ-Shared-CiAccess` with the command above before
re-running the deploy workflow.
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
| `AWS_ACCOUNT_ID` | the 12-digit dev account ID (the workflow builds the full role ARN from it and fails early if it is missing) |
| `WEB_HOSTED_ZONE_ID` | the `forkork.com` public hosted zone ID (see "Verified facts" for the lookup) |
| `SES_MODE` | `DOMAIN_CREATE` |
| `SES_HOSTED_ZONE_ID` | the `forkork.com` public hosted zone ID (see "Verified facts" for the lookup) |
| `SES_REQUIRE_PRODUCTION_ACCESS` | `false` |
| `SUMO_IMAGE_DIGEST` | set in step "Images" below, once the image is pushed |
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

## Images — repositories, push, digests
### Step A — deploy the Images stack
Actions → `deploy` → Run workflow, branch `main`, `environment=dev`,
`stacks` = `SimTJ-Dev-Images`. No digest variable is needed for this run.
### Step B — build and push the three images (operator terminal)
Linux ARM64, build context is the repo root. Repositories use immutable tags, so
each push needs a new tag (for example the git short SHA). The digest, not the
tag, goes into the variable. The SUMO image requires `SUMO_VERSION`, which must
match the `eclipse-sumo` pin in `uv.lock`.
```bash
REGION=us-west-2
ACCOUNT=$(aws sts get-caller-identity --query Account --output text)
TAG="$(git rev-parse --short HEAD)"
REGISTRY="$ACCOUNT.dkr.ecr.$REGION.amazonaws.com"
SUMO_VERSION="$(awk '/^name = "eclipse-sumo"$/{getline; gsub(/[^0-9.]/,"",$3); print $3; exit}' uv.lock)"
aws ecr get-login-password --region "$REGION" \
  | docker login --username AWS --password-stdin "$REGISTRY"
docker buildx build --platform linux/arm64 --build-arg "SUMO_VERSION=$SUMO_VERSION" \
  -f containers/sumo-runner/Dockerfile -t "$REGISTRY/simtj-dev-sumo-runner:$TAG" --push .
docker buildx build --platform linux/arm64 -f services/agents/planning/Dockerfile \
  -t "$REGISTRY/simtj-dev-planning:$TAG" --push .
docker buildx build --platform linux/arm64 -f services/agents/evaluation/Dockerfile \
  -t "$REGISTRY/simtj-dev-evaluation:$TAG" --push .
```
### Step C — read the digests and set the variables
```bash
for repo in simtj-dev-sumo-runner simtj-dev-planning simtj-dev-evaluation; do
  printf '%s ' "$repo"
  aws ecr describe-images --region "$REGION" --repository-name "$repo" \
    --image-ids imageTag="$TAG" --query 'imageDetails[0].imageDigest' --output text
done
```
Set the repository variables `SUMO_IMAGE_DIGEST`, `PLANNING_IMAGE_DIGEST` and
`EVALUATION_IMAGE_DIGEST` to the printed `sha256:…` values (the part after the
repository name). For an operator `scripts/deploy.sh` run, export the same
three variables instead.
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
the stacks it imports from exist fails with a missing-export error. Layer 3 is
the first layer that needs the digest variables.
### Layer 1, then layer 2
Deploy layer 1 and then layer 2.
**SES DKIM wait.** `SimTJ-Dev-Auth` creates the `forkork.com` SES identity with
Easy DKIM and, because `SES_HOSTED_ZONE_ID` is set, the three CNAME records in the
zone. A `SesVerificationWaiter` polls `GetEmailIdentity` until verification and
DKIM are `SUCCESS`, for up to 60 minutes, so the stack run can take that long.
Typical propagation time is not measured. [unverified] If it times out, check
the records with section 3 of [`ses-email.md`](./ses-email.md) and run layer 2 again.
### Layer 3 — Engines
Deploy `SimTJ-Dev-Simulation SimTJ-Dev-Agents` with the real digests. Whether
`CreateAgentRuntime` accepts the pushed image is not yet verified. [unverified]
If it fails, the Images stack and its images are untouched (RETAIN), so fix the
cause and redeploy `SimTJ-Dev-Agents`; record the outcome in the README IS-6 line.
### Layers 4 and 5
Deploy `SimTJ-Dev-Api SimTJ-Dev-Web`, then `SimTJ-Dev-Observability`. Before the
first full `all` run, check that `plan` shows no unexpected replacement.
## If a layer rolls back

A first deploy that fails leaves the stack in `ROLLBACK_COMPLETE`. CDK deletes
and redeploys a `ROLLBACK_COMPLETE` stack automatically on the next deploy, so
do not delete the stack by hand. Rollback does not remove every resource,
though. Fixed-name resources with a RETAIN policy end as `DELETE_SKIPPED`, and a
recreate then fails with `AlreadyExists`.

Observed after the first `SimTJ-Dev-Auth` rollback (SES waiter timeout, DKIM
never verified):

| Retained resource | Name | Cleanup (operator terminal, region `us-west-2`) |
|---|---|---|
| SES EmailIdentity | `forkork.com` | `aws sesv2 delete-email-identity --email-identity forkork.com --region us-west-2` |
| Lambda LogGroup | `/aws/lambda/SimTJ-Dev-pre-token` | `aws logs delete-log-group --log-group-name /aws/lambda/SimTJ-Dev-pre-token --region us-west-2` |

Generic cleanup for any layer. List what the rollback left behind, then delete
the fixed-name resources (log groups, SES identity) by hand:

```bash
aws cloudformation describe-stack-resources --stack-name SimTJ-Dev-<Layer> --region us-west-2 \
  --query "StackResources[?ResourceStatus=='DELETE_SKIPPED'].[ResourceType,PhysicalResourceId]" --output text
aws logs delete-log-group --log-group-name <PhysicalResourceId> --region us-west-2
```

In `dev` every log group is `DESTROY`, so a rollback of a stack deployed from this
revision leaves none. The 12 groups left by the first `SimTJ-Dev-Simulation`
rollback (`/aws/lambda/SimTJ-Dev-{demand-build-failure,network-prep-failure,run-cancel,run-create,run-failure-handler,run-finalizer,run-read,run-reconciler,run-validator}`
and `/aws/vendedlogs/states/SimTJ-Dev-{DemandBuild,NetworkPrep,Run}`) need this
one-time cleanup.

Before deleting the SES identity, confirm no other app (the Kork_App shares
`forkork.com`) uses it in this region. Check the stack's `DELETE_SKIPPED`
resources in the CloudFormation events for any further fixed-name resource
before redeploying, and clean those up the same way.

## After deploy

1. **MapTiler key.** `TILE_API_KEY` is the origin-restricted key. In the MapTiler
   account, restrict it to `https://dev.simtjcity.forkork.com` and
   `http://localhost:5173` (the origins in `dev.webOrigins`). The key is public in
   `/config.json` by design (ADR-010); the restriction is the protection.
   Dev also sets `terrainSourceUrl` (MapTiler `terrain-rgb-v2` TileJSON, no key in the
   URL; the web app appends the key). Terrain tiles for 3D relief and hillshade count
   against the same MapTiler quota as the map style, so watch usage in the MapTiler
   account.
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
   logging in the account), IS-6 (AgentCore runtime creation with a pushed image).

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
