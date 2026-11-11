# simtj_runner (Sumo_Runner)

The Python package behind the SUMO run: Patch_Applier, rerouting, the SUMO engine, metrics,
trajectories, the ordered upload and Local_Runner_Mode. Spec:
`.kiro/specs/simulation-lifecycle`. Build target is `linux/arm64`; nothing here is deployed from
a development session.

## Run it locally (real SUMO)

```bash
uv run python -m simtj_runner.cli build-inputs --fixture fixtures/zona-rio \
    --patch-set EMPTY --seed 42 --duration 3600 --out /tmp/run/inputs
uv run python -m simtj_runner.cli local --inputs /tmp/run/inputs --out /tmp/run/outputs
```

`--patch-set` takes `EMPTY` or a patch set file (examples in `fixtures/patch-sets/`, all over
`net-fixture-zona-rio-v1`). The exit code is the Runner_Exit_Code. Outputs land under the same
key layout as S3, plus `events.jsonl` and `run-item.json`. `--engine fake` writes labelled fake
output and needs `SIMTJ_ALLOW_FAKE_ENGINE=1`; only unit tests use it.

## Design deviations (for the user to ratify)

### D-1: demand departures are re-based onto the run clock

The design fixes SUMO to `begin` 0 and `end` = `durationSeconds` and says nothing about the demand
Time_Profile. The Zona Río demand revision departs its vehicles from 25,200 s (window 07:00 to
08:00), so a literal run sees no arrival and ends with exit 4 `NO_ARRIVALS` (shown by
`test_without_the_departure_shift_a_baseline_run_sees_no_arrival`). Transit flows are unaffected:
they already use `begin` 0.

Minimal runner-local fix, in `pipeline.py` step 5: the `timeWindow.startSeconds` of the demand
revision manifest is subtracted from every `depart` in the run-local derived trips file
(`demand.shift_departures`). The demand revision is never modified (3.10), and the offset comes
from a checksum-verified artifact, so the same inputs always give the same file. A vehicle that
departs before the window start exits 3 `DEMAND_DEPART_OUTSIDE_WINDOW` (new template). The shift
is visible in the checksums of `candidate-routes.rou.xml` and so in `sumoConfigChecksum`.

Not recorded in the result manifest: `ResultManifest` is a strict contract and a new field would
need a contracts PR. A longer demand window than `durationSeconds` simulates its first
`durationSeconds` seconds only.

### D-2: the SUMO process is killed directly, not through `killpg` of the task's group

`SumoEngine` starts SUMO in its own session (`start_new_session=True`) and kills that process
group on SIGTERM or the wall-clock limit. The design says "kill the SUMO process group"; this is
the same thing, made explicit so the runner never signals its own group.

### D-3: `RunStatusStore.record_result_manifest_checksum`

The design's step 9 (`SET resultManifestChecksum`, condition `status = RUNNING`) had no port. The
`RunStatusStore` port gained that method, implemented for DynamoDB and for the local file store.

### D-4: the realtime publisher (resolved)
`task.py` publishes through `simtj_realtime.RunEventPublisher` over `IotDataTransport`
(`adapters/realtime.py`), endpoint from `IOT_DATA_ENDPOINT`. With the variable unset it falls back
to `UnavailableEventSink`. A failed publish is logged and never changes run state (4.7).
Local_Runner_Mode still writes contract-validated events to `events.jsonl`. Tests use the
labelled fake `MemoryTransport`; no real IoT Core delivery has been exercised.
## Trajectory windows and edge metrics (DC-32 X-01, X-02)
- `manifest.trajectoryChunks[k]` describes `trajectoryKeys[k]` (`chunkIndex` k + 1) with the chunk's
  own `startSimTimeSeconds` and `endSimTimeSeconds`, except that the last end is clamped to
  `durationSeconds`. The chunk file itself keeps `max(last timestep + sample, durationSeconds)` so
  its last frame stays inside its window; the manifest range must not pass the run (the contract's
  `OUT_OF_RANGE`). A window that is empty after the clamp fails the run (`OUTPUT_INCONSISTENT`).
- `edgedata.add.xml` (constant, listed in the `run.sumocfg` header so the configuration checksum
  covers it) defines one whole-run `edgeData` with `excludeEmpty="true"`. `outputs/edge-metrics.json`
  (`EdgeMetrics`, items sorted by `edgeId`, `edgeMetricsKey` in the manifest and `artifactChecksums`)
  is built from it (`edge_metrics.py`):
  | Field | SUMO source |
  |---|---|
  | `meanSpeedMps` | `speed` (m/s, mean over vehicle-seconds) |
  | `meanWaitingTimeSeconds` | `waitingTime / (entered + departed)`; `waitingTime` is the sum over vehicles, so this is seconds per vehicle that was on the edge |
  | `occupancyPercent` | `occupancy`, capped at 100 (the contract maximum) |
  Edges no vehicle sampled are omitted, not written as zero: the playback layer shows them as "No
  data". All three figures are averages over the whole run, not a peak. `entered + departed` was
  checked against the number of vehicle visits on the Zona Río baseline (7,758 + 300 against 7,761
  left + 265 arrived + about 30 still on an edge). A negative or non-numeric attribute fails the run.
- `FakeEngine` writes up to 20 hash-derived edges (labelled fake in the file); the manifest is
  `-fake` and the verifier refuses it without `allowFakeEngine`.

## Fixture notes

`fixtures/zona-rio/reference/roads.geojson` has no stop features and no base transit routes, so
transit tests derive a copy with three stops and one base route (`testing/zona_rio.py`). The
committed fixture is not changed.
