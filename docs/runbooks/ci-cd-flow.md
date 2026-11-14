# CI/CD flow diagram

`ci-cd-flow.drawio` has two pages, written for a non-technical reader.
Open it at <https://app.diagrams.net/?libs=aws4> (File > Open from > Device),
or with the draw.io desktop app or VS Code extension. Use the page tabs at the
bottom to switch pages.

Sources checked: `.github/workflows/*.yml`, `infrastructure/cdk/bin/app.ts`,
`scripts/deploy-gates.sh`.

## Page 1: CI/CD flow

- A developer or a Kiro development agent works on a feature branch, opens a
  pull request, and a human merges to `main`.
- No workflow runs on pull request, push or merge. All five workflows
  (CI, E2E local, E2E trace, E2E cloud, deploy) run only by hand
  (`workflow_dispatch`). E2E cloud also needs a human `approvedBy` name.
- `deploy` has two jobs. The plan job (GitHub environment `<env>-plan`) builds,
  signs in with OIDC as `SimTJ-Shared-Diff`, runs the deploy gates and writes
  `cdk diff` to the job summary. A human reviewer then approves in GitHub
  environment `<env>`. The deploy job signs in as `SimTJ-Shared-Deploy-<env>`,
  re-runs gates and diff, then runs `cdk deploy --all`.
- Target is the AWS account in us-west-2, plus us-east-1 for WebCert.
  No static AWS keys are used.
- Status note: nothing is deployed yet. CI is red on a CDK ENOSPC error on the
  runner and on the g2-flow integration test (status as reported by the owner,
  not re-run here).

## Page 2: Deployment layers

Stacks in dependency order: 0 Account setup, 1 Foundation, 2 Identity,
3 Engines, 4 Front door, 5 Observability. Each stack lists its direct
dependencies from `app.ts`. Each layer shows the gate it enables (G2 to G5).
The "Unverified" box notes that container image digests may force a two-pass
first deploy, because the Simulation and Agents stacks create the ECR repos.

## Regenerating

The file was produced by a script and checked with
`python3 docs/diagrams/tools/critique_drawio.py docs/runbooks/ci-cd-flow.drawio`.
