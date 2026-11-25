# Scoped checks

`.github/workflows/scoped-checks.yml` runs the CI commands for one area of the
repository. Use it for quick feedback on a branch.

**It does not replace the CI gate.** `ci.yml` is the check required for a pull
request into `main`. A green scoped run says nothing about the areas it did not
run, and it skips the browser, SUMO, image and integration jobs.

## Run it

```bash
gh workflow run scoped-checks.yml -f scope=api --ref <branch>
gh run list --workflow scoped-checks.yml --limit 3
gh run watch <run-id>
```

`scope` is required. `ref` is optional and defaults to the ref passed to
`--ref`. It accepts only letters, digits, `.`, `_`, `/` and `-`.

| Scope        | What runs                                                                                                  |
| ------------ | ---------------------------------------------------------------------------------------------------------- |
| `contracts`  | build, `check:generated`, typecheck, lint, vitest, `pytest packages/contracts`, ruff on the package        |
| `api`        | `pnpm prebuild-deps`, then `services/api` typecheck, lint, vitest (no emulators)                           |
| `planning`   | ruff check and format check, `pytest services/agents/planning` (no DynamoDB Local needed)                  |
| `web`        | `pnpm prebuild-deps`, then `apps/web` typecheck, lint, vitest, prettier on changed `apps/web` files        |
| `infra`      | `pnpm build`, `cdk synth` for dev and demo without credentials, Guard check and rule tests, infra tests    |
| `editor-web` | `apps/web` typecheck and lint, vitest for `src/features/editor`, `scenario-engine` tests, prettier on both |

Every scope also runs the gitleaks scan over `origin/main..HEAD`.

## Limits

- A `workflow_dispatch` workflow appears in the Actions tab only after the file
  exists on the default branch. Until it merges, `gh workflow run` cannot find it.
- `--ref <branch>` runs the workflow file from that branch, so after the merge
  you can still test edits to the workflow itself on a branch.
- The workflow has read-only `contents` permission and no AWS credentials.
- The `infra` scope needs the `AWS_REGION` repository variable, as `ci.yml` does.
- Prettier checks only changed files, so formatting problems in untouched files
  are not reported.
