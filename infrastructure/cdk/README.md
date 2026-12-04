# SimTJ City — Infrastructure (`infrastructure/cdk`)

## Overview

This is the AWS CDK v2 (TypeScript) application for SimTJ City. It defines every
AWS resource for two Environments — `dev` and `demo` — plus the account-scoped
`SimTJ-Shared-CiAccess` stack (the GitHub OIDC provider and CI roles, deployed
once per AWS account). Stacks are isolated by `Env_Prefix`, tags and env-scoped
ARNs. The app synthesizes with **no AWS credentials**: there are no `fromLookup`
calls or other context lookups that need an account, so `synth` runs clean in CI
and on a fresh clone (Requirement 1 criterion 3, R-04). Development agents never
deploy; a human runs the deploy (Requirement 15 criterion 8).

## Commands

All commands are single-shot. `synth` needs **no AWS credentials** — run it with
`AWS_PROFILE`, every `AWS_*` credential variable and `CDK_DEFAULT_ACCOUNT` unset.

```bash
pnpm --filter infrastructure synth -c env=dev -c region=us-west-2   # synth dev, no credentials
pnpm --filter infrastructure synth -c env=demo -c region=us-west-2  # synth demo, no credentials
pnpm --filter infrastructure diff -c env=dev -c region=us-west-2    # diff against deployed stacks (needs credentials; never run by an agent)
pnpm --filter infrastructure test                                  # Vitest unit + property tests, single run
pnpm --filter infrastructure typecheck                             # tsc --noEmit
pnpm --filter infrastructure lint                                  # ESLint
```

`synth` and `test` are the only infrastructure commands an agent runs, together
with `diff` (which needs credentials and is run by a human, not an agent). There
is no `deploy` or `destroy` script in this package (Requirement 15 criterion 1).

## Deploy prerequisites

Complete every item below before the first deploy of an Environment. None of
these steps is performed by CDK synth or by a development agent.

- [ ] **CDK bootstrap in both regions.** Bootstrap the deploy region
      (`us-west-2`) **and** `us-east-1`. The `Web_Cert_Stack` lives in
      `us-east-1` because CloudFront accepts ACM certificates only from that
      region, and the cross-region reference from the `Web_Stack` needs the
      `us-east-1` environment bootstrapped as well (R-04, ADR-011).

      ```bash
      cdk bootstrap aws://<account>/us-west-2
      cdk bootstrap aws://<account>/us-east-1
      ```
      Status for account `<AWS_ACCOUNT_ID>` (read-only check): `us-west-2` is at
      bootstrap version 29 and `us-east-1` at 30; the app needs 8 or newer, so no
      re-bootstrap is needed.

- [ ] **Bedrock model access.** Enable Amazon Bedrock model access for every ARN
      in `bedrockModelArns` (the latest Claude Sonnet inference profile plus every
      routed foundation-model ARN) in the deployment account and region. For
      `dev` the list is the profile `us.anthropic.claude-sonnet-4-6` plus
      `anthropic.claude-sonnet-4-6` in `us-east-1`, `us-east-2` and `us-west-2`,
      the three regions the profile routes to (`aws bedrock get-inference-profile`).
      `dev` moved from Claude Sonnet 5.5 to Sonnet 4.6 because account
      `<AWS_ACCOUNT_ID>` has no access to Sonnet 5.5 (IR-050).
      A cross-region profile needs `bedrock:InvokeModel*` on the profile and on
      each routed model, so the profile ARN alone is not enough. `demo` still
      holds the placeholder. Confirm access with:

      ```bash
      aws bedrock list-inference-profiles
      ```

      Confirmed on: ______ (date)

- [ ] **Cost allocation tag.** Activate the `simtj:env` cost allocation tag in
      the AWS Billing console, so per-Environment cost appears on the bill and in
      the budgets the `Cost_Stack` creates (filtered by `simtj:env`).

- [ ] **GitHub environments (A-07).** GitHub settings are human-configured;
      they live in repository settings, not in `.github/`. Create, for `dev`
      (and later `demo`):
      - `<env>` — the deploy environment used by the `deploy` job.
      - `<env>-plan` — used by the read-only `plan` (diff) job.
      Both restrict deployment branches to `main`. Required reviewers are not
      available on a private repository on the GitHub Pro plan (this repo,
      `armandovalenz/simtjcity`), so the `<env>` environment does not pause for
      approval there. The controls that remain are `workflow_dispatch` only, the
      `main`-only deployment-branch rule and the OIDC trust. Where reviewers are
      available (public repo, Team or Enterprise), add at least one to `<env>`
      and the workflow pauses with no file change (Requirement 15 criterion 3).
      These environment names back the OIDC trust subjects of the
      `CI_Access_Stack`, which are built from `githubRepo`, `githubOwnerId` and `githubRepoId` in
      `cdk.json` (`armandovalenz/simtjcity`, immutable subject
      `repo:armandovalenz@60020693/simtjcity@1440599644:environment:<env>`). Exact variable and secret names:
      [`docs/runbooks/first-dev-deploy.md`](../../docs/runbooks/first-dev-deploy.md).
- [ ] **IS-3 — SES identity verification (first-deploy check).** Where the
      Auth_Stack creates the SES **domain** identity and `sesHostedZoneId` is set,
      a `SesVerificationWaiter` polls until identity verification and DKIM are
      `SUCCESS`. `dev` sets `sesExistingIdentity=false`: no `forkork.com` identity
      exists in `us-west-2` (read-only check) and the account is in the SES
      sandbox, so `dev` creates the domain identity with Easy DKIM and writes the
      CNAMEs into the `forkork.com` zone (`Z0866965NX6RGEXNCQ00`). Set the
      `SES_MODE=DOMAIN_CREATE` and `SES_HOSTED_ZONE_ID` workflow variables to
      match. `demo` keeps `sesExistingIdentity=true`, which does not hold until
      an identity exists; revisit before any `demo` deploy. With
      `sesExistingIdentity=true` no waiter runs. At the first `dev`
      deploy, **record whether Cognito accepts an unverified SES `SourceArn`**; if
      it does, the waiter is removed in a follow-up PR. Follow
      [`docs/runbooks/ses-email.md`](../../docs/runbooks/ses-email.md) for identity
      setup and the DKIM `SUCCESS` check.

- [ ] **IS-5 — IoT Core logging owner (first-deploy check).** IoT Core logging is
      an account singleton. The committed `iotLoggingOwner` context key (`dev`,
      `demo`, or `none`; default `demo`) chooses the one Environment whose
      Realtime_Stack creates `AWS::IoT::Logging`. If the Kork_App already
      configures IoT logging in this account, set `iotLoggingOwner` to `none`
      and **record the existing log level here:** ______.

- [x] **IS-6 — AgentCore runtime before its image exists (resolved by structure).**
      The three ECR repositories now live in `SimTJ-<Env>-Images`, deployed
      first with RETAIN removal. Images are pushed and digests set before
      Simulation and Agents deploy. Still to record at the first `dev` deploy:
      whether `CreateAgentRuntime` accepts the pushed image (IR-029).
## First-deploy sequence

A human performs this sequence. Development agents do not deploy: per
Requirement 15 criterion 8 (and `agent-coordination.md` rule 7), a development
agent session running infrastructure commands runs **only**
`pnpm --filter infrastructure synth`, `pnpm --filter infrastructure diff` and
`pnpm test` — never a deploy.

1. **Clean build.** From a fresh checkout:

   ```bash
   pnpm install --frozen-lockfile
   pnpm build
   ```

2. **Deploy.** Use either path:
   - **Script:** `scripts/deploy.sh --env <env>` — prints the target
     Environment, account ID and region and requires the operator to type the
     Environment name on an interactive terminal (it refuses to run under `CI` or
     without a TTY), runs `deploy-gates.sh`, prints `cdk diff`, then
     `cdk deploy --all`. It always deploys every stack; use the workflow to
     deploy in layers.
   - **Deploy_Workflow:** the `workflow_dispatch` job in
     `.github/workflows/deploy.yml` with the `environment` input (`dev` or
     `demo`) and the `stacks` input (`all`, or a space-separated list of full
     stack names checked against an allowlist and deployed with
     `--exclusively`, to deploy in layers). The `plan` job runs under
     `<env>-plan` and prints the diff; the `deploy` job runs under `<env>` and
     waits for a required reviewer where the plan allows one (A-07); on a
     private Pro repository it does not pause. `SimTJ-Shared-CiAccess` is not
     deployable from the workflow (layer 0, operator terminal).
   - **Order and images.** The first `dev` deploy goes layer by layer and needs
     two passes for container images (the ECR repositories are created by the
     Simulation and Agents stacks). The full sequence, GitHub variable names and
     the open IS-6 risk are in
     [`docs/runbooks/first-dev-deploy.md`](../../docs/runbooks/first-dev-deploy.md).

3. **SES setup.** Follow the SES runbook,
   [`docs/runbooks/ses-email.md`](../../docs/runbooks/ses-email.md), for the SES
   identity, DKIM verification and first-admin steps (`scripts/create-first-admin.sh`).

## Measured

These are measured observations, not hypotheses. Each row stays **not measured**
until a human-approved deploy records a real number here — do not fill them from
synth, from CI, or by estimation. The matching alarm thresholds and performance
targets remain hypotheses until the corresponding row is recorded.

| Measurement | Value | Date | Environment | Status |
|---|---|---|---|---|
| Pre_Token_Trigger p95 `Duration` over ≥ 20 real sign-ins and refreshes (Req 20.12) | — | — | — | not measured (awaiting a human-approved deploy) |
| First credential-free `synth` duration | — | — | — | not measured (awaiting a human-approved deploy) |
| First-month cost | — | — | — | not measured (awaiting a human-approved deploy) |

The 1,000 ms Pre_Token_Trigger p95 `Duration` alarm threshold remains a
hypothesis until the first row above is recorded.
