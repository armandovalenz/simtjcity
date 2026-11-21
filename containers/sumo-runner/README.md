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

## Signal states (3d-sumo-scene tasks 3.1 to 3.4, Requirements 6 and 7)
The runner asks SUMO for its traffic light states and stores them for the 3D replay. No TraCI
client reads them: the same single `sumo` process that writes `fcd.xml` and `edgedata.xml` writes
`tls-states.xml`.
### A-01 result: one source-less `SaveTLSStates` event is enough
`tls-states.add.xml` (constant bytes, listed in the `run.sumocfg` header with its checksum, after
`tls.add.xml`) holds `<timedEvent type="SaveTLSStates" dest="tls-states.xml"/>` and no `source`.
Checked with the real `sumo` 1.28.0 on the Zona Río network
(`test_signals_sumo.py`): the 40 `tlLogic` ids of the network all appear, one row per traffic
light per second (`time` 0 to end - 1, state length equal to the link count). The documented
fallback, one event per sorted `tlsId` with `dest="tls-states-<n>.xml"`
(`tls_states_additional(tls_ids)`), writes identical rows and is kept for reference; the pipeline
does not use it. The file is written only when the candidate network has a `tlLogic`; otherwise it
is omitted and the manifest records `signalStateKeys: []` and `signalizedJunctionCount: 0`.
### What is exported
- A traffic light is a `tlLogic` of the candidate `net.xml` (read with `sumolib`); its `tlsId` is
  the `tlLogic` id and its link count is the length of the first phase state. A joined traffic light
  covers several junctions, so the Zona Río network has 40 traffic lights on 63 `traffic_light`
  junctions. `inputSummary.signalizedJunctionCount` counts traffic lights (the unit of the chunks),
  not junction elements.
- `signals.py`: `iter_tls_states` streams the rows, `decimate` keeps the row at time 0 and every
  row whose state differs from the last kept one, `chunk_signals` cuts `(start, end]` windows of
  `SIGNAL_CHUNK_SECONDS` (600 s) with the state in force at `start` as `initial` and one entry per
  traffic light in every chunk, halving a window that exceeds `MAX_SIGNAL_CHANGES_PER_CHUNK` (per
  traffic light) or `MAX_SIGNAL_CHUNK_BYTES` (uncompressed JSON). A one-second window over the
  bounds, more than `MAX_SIGNALS_PER_CHUNK` lights or more than `MAX_SIGNAL_STATE_KEYS` chunks is
  `SIGNAL_EXPORT_TOO_LARGE`. A missing, empty or inconsistent output (unknown id, wrong state
  length, no row for a light, first row after time 0, times that do not increase) is
  `SIGNAL_OUTPUT_INVALID`. Both exit 4 (`SUMO_ERROR`, code `INTERNAL_ERROR`, not retryable) before
  anything is uploaded, so the run is never `SUCCEEDED`.
- Chunks are canonical JSON validated against `SignalStateChunk`, then deterministic gzip (no name,
  `mtime` 0, level 6). Keys come from `signal_state_chunk_key`. The chunks cover only the seconds
  SUMO wrote (`min(durationSeconds, last row time + 1)`), so a run that ends early never shows a
  state for time SUMO did not simulate.
- `ResultManifest`: `signalStateKeys`, `signalStateChunks`, one `artifactChecksums` entry per
  chunk, and `inputSummary` (`transitRouteCount` is the number of transit routes that run).
### Deviations to ratify
- `write_signal_chunks(chunks, out_dir)` of the design is `signal_chunk_object(chunk, project_id)`
  returning key and bytes, like `trajectory_object`: the uploader takes bytes, so nothing is
  written to disk.
- The log field set is closed and shared with the TypeScript logger, so requirement 6.12 is logged
  as `runner.step.finished` lines with `count` under the steps `signal_signals`, `signal_chunks`,
  `signal_changes` and `signal_bytes`, plus `signal_export` with `durationMs`, next to `runId` and
  `correlationId`.
### Measured on the Zona Río fixture
Real SUMO 1.28.0 baseline run, seed 42, 3,600 s, `EMPTY` patch set (local development machine, macOS): `tls-states.xml` 16,683,231 bytes and 144,000 rows (40 lights x 3,600 s) reduce to 7,231
state changes in 6 chunks of 600 s: 303,120 bytes of canonical JSON and 33,032 bytes gzip in total
(5.4 to 5.6 KB per chunk). The two real runs of the test suite give byte-identical chunks.
### Changelog: runs are not comparable across this runner version
`RUNNER_VERSION` and the package version go from 0.0.0 to 0.1.0, and `tls-states.add.xml` joins the
`.sumocfg` header, so `sumoConfigChecksum` and therefore the run fingerprint change for every
input. A run from this runner and a run from the earlier one share no fingerprint and the
comparison gate reports them as incomparable (product truthfulness rule 6). That is intended:
re-run the baseline with this runner before comparing. `services/comparison` is unchanged.
