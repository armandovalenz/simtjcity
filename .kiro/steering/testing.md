---
inclusion: fileMatch
fileMatchPattern: ["**/*.test.ts", "**/*.test.tsx", "**/*.spec.ts", "**/test_*.py", "**/*_test.py", "tests/**"]
---

# Testing and evidence standard

Every spec's task list requires the same three tests per requirement, plus a
property test for every `FOR ALL` criterion. Every definition-of-done requires
reporting what actually ran. This file is that
standard in one place.

## Per requirement, minimum

1. **One happy path** with explicit input and output.
2. **One invalid input** asserting the documented error code, not just "throws".
3. **One fixture-based boundary integration test** across the real service
   boundary the requirement describes.

Edge cases to cover where they apply to the unit: missing required field, wrong
network revision, duplicate idempotency key, unauthorized caller, malformed
payload, and timeout.

## Property-based testing is mandatory

Property-based testing (PBT) is part of every spec's definition of done. This
rule overrides any "optional", "if time permits" or "run on demand" wording in a
spec, task list or older document.

**Tooling**

| Language | Library | Runner |
|---|---|---|
| TypeScript | `fast-check` (devDependency) | Vitest, `pnpm test` |
| Python | `hypothesis` (dev dependency group) | pytest, `uv run pytest` |

**Traceability: criterion → property → test**

- Every acceptance criterion written as `FOR ALL ...` in a `requirements.md` is a
  property. The spec's `design.md` lists it under "Correctness Properties" as
  `Property N`, and names the criterion it validates.
- Every `Property N` has exactly one property test. The test name carries
  `Property N` and `Validates: Requirements X.Y`.
- A new or changed testable criterion updates its property and its test in the
  same PR.
- Property-test tasks in `tasks.md` are never marked optional. A task that owns
  pure logic is not done until its property tests exist and pass.

**Where PBT applies**

Pure, deterministic logic. In this repo that means at least:

- `packages/contracts`: schema round-trips, TS/Python parse equivalence,
  key and topic builders, `authorize` against the permission matrix.
- `packages/scenario-engine`: apply/undo inverse, validation rejection, version
  numbering.
- `packages/geospatial`: WGS84 ↔ SUMO x/y round-trip within tolerance,
  `[longitude, latitude]` ordering, topology checks.
- `packages/playback`: simulation clock monotonicity, interpolation bounds.
- `packages/demand`: same seed and inputs give the same checksum.
- Comparison deltas, comparability gating, wording checks and Message_Catalog
  key parity.
- Lambda handler logic, once it is separated from AWS SDK calls.

UI rendering, map and WebGL output, MQTT transport, SUMO execution and AWS
behavior stay example-based or fixture-based. They are still tested, just not
with PBT. A `FOR ALL` criterion over UI state (for example, the layers shown
per role) is tested as a model-based property against the pure derivation
function, not against the DOM.

**Running and reproducing**

- Property tests run in the normal single-shot suites. Never use watch mode.
- Default budget: 100 runs per property locally and in CI. Raise it per property
  only with a stated reason.
- Generators are bounded by `Contract_Constants` limits, so a property never
  builds payloads the contract rejects for size alone.
- A failure reports its seed and shrunk counterexample. Commit the
  counterexample as a regular example test once it is fixed. In Python,
  `.hypothesis/` stays out of git.
- A shrunk counterexample means fixing the code, tightening the property or
  correcting the requirement, decided case by case. Never weaken or delete a
  property just to make it pass.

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
