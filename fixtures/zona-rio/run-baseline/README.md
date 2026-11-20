# Baseline run fixture with signal states (X-03)

**SIMULATED output over SYNTHETIC demand.** Nothing here is observed city traffic or
observed signal timing. The demand is the committed `../demand` revision
(`demand-fixture-zona-rio-v1`, `SYNTHETIC_DEMAND`); the signal programs are SUMO's
`netconvert` defaults for the OSM-derived network, not the city's real timings. The manifest
carries `labels: ["SIMULATED", "SYNTHETIC_DEMAND"]`.

## What produced it

| Field | Value |
|---|---|
| Producer | `containers/sumo-runner` Local_Runner_Mode (`simtj_runner.cli local`), real SUMO, not the fake engine |
| SUMO | 1.28.0 (`sumoVersion` in `manifest.json`) |
| Runner source | `containers/sumo-runner` at commit `4d88490` (`feat/simulation-lifecycle-signal-states`, 3d-sumo-scene tasks 3-4) or later; the manifest has no separate runner version field |
| Run | `run-local-42-d6864ce0`, seed 42, 3600 s, `scenarioVersionId` `v000001`, empty patch set |
| Network / demand | `net-fixture-zona-rio-v1` (`../reference`) / `demand-fixture-zona-rio-v1` (`../demand`) |
| Signals | 40 signalized junctions, 6 chunks of 600 s |

## Files

| File | Role |
|---|---|
| `manifest.json` | The runner's `ResultManifest`, unmodified. Includes `signalStateKeys`, `signalStateChunks`, `inputSummary`, `artifactChecksums`. |
| `signal-states-0001..0006.json.gz` | The `SignalStateChunk` objects the runner uploaded, byte-identical (their SHA-256 equals the `artifactChecksums` entries). |
| `tls-states.excerpt.xml` | SUMO's own `tls-states.xml` rows, **trimmed**: 3 traffic lights (the busiest by change count), simulation time 0 to 600 s (chunk 1), 1,805 rows. Reference for the replay test: the state of light `id` at second `t` equals the chunk's state at `t`. |

## Not committed

Other `artifactChecksums` entries in the manifest (metrics, trajectories, tripinfo, summary,
routes, `run.sumocfg`) point to files that are not here: the manifest is verbatim, so those keys
are dangling by design. The full `tls-states.xml` was 16.7 MB and 144,000 rows. The excerpt keeps
the first 600 s of 3 lights, about 0.3 MB.

## Regenerate

From the repo root, with SUMO 1.28.0 installed:

```
uv run python -m simtj_runner.cli build-inputs --fixture fixtures/zona-rio \
    --patch-set EMPTY --seed 42 --duration 3600 --out /tmp/run/inputs
uv run python -m simtj_runner.cli local --inputs /tmp/run/inputs --out /tmp/run/outputs --engine sumo
```

Copy `manifest.json` and `signal-states-*.json.gz` from the outputs. Take the excerpt from
SUMO's `tls-states.xml` by keeping rows with `time <= 600` for the three `id` values named in
the excerpt. The run id contains a hash, so regenerating may change it. Update `SHA256SUMS`
(`shasum -a 256 <files>`), and update the test expectations in
`packages/geospatial/test/signal-fixture.test.ts` if the ids change.

Check: `pnpm --filter @simtj/geospatial test` validates every chunk against
`SignalStateChunk`, the manifest against `ResultManifest`, the checksums, and the excerpt
against the chunk replay.
