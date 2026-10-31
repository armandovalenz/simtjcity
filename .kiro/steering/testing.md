---
inclusion: fileMatch
fileMatchPattern: ["**/*.test.ts", "**/*.test.tsx", "**/*.spec.ts", "**/test_*.py", "**/*_test.py", "tests/**"]
---

# Testing and evidence standard

Every spec's task list requires the same three tests per requirement, and every
definition-of-done requires reporting what actually ran. This file is that
standard in one place.

## Per requirement, minimum

1. **One happy path** with explicit input and output.
2. **One invalid input** asserting the documented error code, not just "throws".
3. **One fixture-based boundary integration test** across the real service
   boundary the requirement describes.

Edge cases to cover where they apply to the unit: missing required field, wrong
network revision, duplicate idempotency key, unauthorized caller, malformed
payload, and timeout.

## Determinism

- Fix the seed for anything stochastic, including SUMO runs. An unseeded
  comparison is not a comparison.
- Never assert on wall-clock time, real network calls, or ambient system state.
  Inject the clock.
- Trajectory and playback tests assert against a deterministic simulation clock,
  not frame timing.

## Running tests

- **Single-shot only.** Use `pnpm test`, `uv run pytest`. Never start watch mode
  or a dev server from an agent session.
- Tests that need AWS credentials are labeled environment-dependent and **must**
  have a local fixture alternative that runs in CI without credentials.
- `cdk synth` is the credential-free infrastructure check. Prefer it over deploy.

## Fixtures

- Small, sanitized, license-cleared, committed under a `fixtures/` directory.
  `.gitignore` blocks bulk OSM/SUMO artifacts by extension and re-allows only
  `fixtures/` paths.
- Contract fixtures in `packages/contracts/fixtures/` must parse identically in
  TypeScript and Python. A fixture that only one language can read is a broken
  contract test.
- Record a checksum for binary or large artifacts.
- No credentials, no private location traces, no paid map tiles.

## Evidence rules

These are the ones that get violated under time pressure:

- **Exit code 0 is not success.** For a run, validate the result manifest,
  checksums and required metric files before asserting success.
- **A fake is labeled a fake, conspicuously.** Contract fakes are allowed and
  useful; presenting one as a real execution is not.
- **No claim of an end-to-end or cloud run that did not happen.** A labeled
  local-fixture implementation plus a stated blocker is an acceptable
  deliverable. A fabricated result is not.
- **Screenshots and videos are supporting material, never primary evidence.** A
  static image cannot stand in for a functional test, and a mocked AI response
  cannot stand in for the agent.
- **Report measured numbers.** fps, latency, memory, cost and artifact load times
  are recorded as observed, with the benchmark environment stated. Performance
  targets are hypotheses until measured — do not assert a target as if met.
- A failing check is documented, not concealed or skipped. If you must skip, say
  why and what unblocks it.
