# baseline-real: REAL SUMO output (not fake)

Output of one real SUMO run over the committed Zona Río fixture, empty patch set (baseline).
`manifest.json` has `sumoVersion` `1.28.0` (no `-fake` suffix); `verifyRunOutputs` accepts it
with `allowFakeEngine=false` (`src/finalize/output-fixtures.test.ts`).

- Command (repo root, `containers/sumo-runner/README.md`):
  ```bash
  uv run python -m simtj_runner.cli build-inputs --fixture fixtures/zona-rio \
      --patch-set EMPTY --seed 42 --duration 3600 --out $R/inputs
  uv run python -m simtj_runner.cli local --inputs $R/inputs --out $R/outputs
  ```
  Runner exit code 0.
- Engine: Eclipse SUMO 1.28.0 (`eclipse-sumo` wheel from the uv workspace)
- Machine: macOS 26.6.2, arm64 (Apple Silicon), local development machine, not the Fargate image
- Date: 2026-11-11 (UTC), repository base commit 7e22092 plus the batch-2 branch
- Seed 42, duration 3600 s, demand `demand-fixture-zona-rio-v1` (synthetic), network
  `net-fixture-zona-rio-v1`
- Metrics: 265 arrivals, meanTravelTimeSeconds about 482.6 (simulated, synthetic demand)

## Contents and sizes (about 0.95 MB total, nothing omitted that verification reads)

| File | Bytes |
|---|---|
| `outputs/trajectories-0001.json.gz` | 863,240 |
| `outputs/summary.xml.gz` | 46,728 |
| `outputs/tripinfo.xml.gz` | 15,771 |
| `outputs/candidate-routes.rou.xml.gz` | 8,030 |
| `outputs/manifest.json` | 3,180 |
| `outputs/run.sumocfg` | 1,326 |
| `outputs/stats.xml` | 1,148 |
| `outputs/metrics.json` | 234 |
| `outputs/candidate-id-map.json` | 147 |
| `inputs/run-input.json`, `local-run.json`, `events.jsonl`, `run-item.json` | about 4 KB |

Omitted: the study-area network (`network.net.xml`, 8.4 MB), `roads.geojson`, the demand revision
and the scenario version. They are inputs, available under `fixtures/zona-rio`, and the finalizer
reads only the run-input manifest and the outputs, as for the fake fixture.

## Not reproducible

`summary.xml` and `stats.xml` hold wall-clock values (duration, real time, memory), so the
checksums in `manifest.json` belong to this one run. Re-running the command gives the same
simulated metrics for the same seed but different checksums. Do not regenerate this fixture
without updating every consumer; `generate-output-fixtures.mjs` does not touch it.
