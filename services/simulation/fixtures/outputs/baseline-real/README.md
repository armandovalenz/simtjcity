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
- Date: 2026-11-11 (UTC); regenerated on branch `feat/simulation-runner-edge-metrics` (base e3e398d)
  with the runner that writes `trajectoryChunks` and `edge-metrics.json` (DC-32 X-01, X-02). The
  command is the same; the earlier set (without those two fields) is replaced, so a manifest
  without them is covered by `src/finalize/verify.test.ts` only.
- Seed 42, duration 3600 s, demand `demand-fixture-zona-rio-v1` (synthetic), network
  `net-fixture-zona-rio-v1`
- Metrics: 265 arrivals, meanTravelTimeSeconds about 482.6 (simulated, synthetic demand)

## Contents and sizes (about 1.0 MB total, nothing omitted that verification reads)

| File | Bytes |
|---|---|
| `outputs/trajectories-0001.json.gz` | 863,240 |
| `outputs/edge-metrics.json` | 62,338 |
| `outputs/summary.xml.gz` | 46,277 |
| `outputs/tripinfo.xml.gz` | 15,771 |
| `outputs/candidate-routes.rou.xml.gz` | 8,030 |
| `outputs/manifest.json` | 3,550 |
| `outputs/run.sumocfg` | 1,432 |
| `outputs/stats.xml` | 1,148 |
| `outputs/metrics.json` | 234 |
| `outputs/candidate-id-map.json` | 147 |
| `inputs/run-input.json`, `local-run.json`, `events.jsonl`, `run-item.json` | about 4 KB |

Omitted: the study-area network (`network.net.xml`, 8.4 MB), `roads.geojson`, the demand revision
and the scenario version. They are inputs, available under `fixtures/zona-rio`, and the finalizer
reads only the run-input manifest and the outputs, as for the fake fixture.

## New fields (X-01, X-02)
- `manifest.json` has `trajectoryChunks` (one entry, chunkIndex 1, window 25 to 3600 s: the last
  end is clamped to `durationSeconds`) and `edgeMetricsKey` (`outputs/edge-metrics.json`, listed in
  `artifactChecksums`). `edge-metrics.json` is an `EdgeMetrics` for `net-fixture-zona-rio-v1` with
  645 edges: only edges a vehicle sampled, one whole-run interval (see
  `containers/sumo-runner/README.md`). `output-fixtures.test.ts` asserts all of it.
## Not reproducible

`summary.xml` and `stats.xml` hold wall-clock values (duration, real time, memory), so the
checksums in `manifest.json` belong to this one run. Re-running the command gives the same
simulated metrics for the same seed but different checksums (`edge-metrics.json` itself was
byte-identical across two real runs, so its checksum is stable; the manifest's is not). Do not regenerate this fixture
without updating every consumer; `generate-output-fixtures.mjs` does not touch it.
