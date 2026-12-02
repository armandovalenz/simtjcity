---
inclusion: always
---

# Validation and deploy

- Do not run the complete CI suite locally (full `pnpm build`, all tests, all browser tests).
  Run only quick checks scoped to the files you changed (typecheck, lint, the related tests).
- To ship a change, use the GitHub `deploy` workflow (`.github/workflows/deploy.yml`, manual
  `workflow_dispatch`) instead of local builds:
  `gh workflow run deploy.yml -R armandovalenz/simtjcity --ref main -f environment=<dev|demo> -f stacks=all`
- The `dev` and `demo` environments only accept runs from `main`, so the change must be merged
  into `main` before the deploy picks it up.
