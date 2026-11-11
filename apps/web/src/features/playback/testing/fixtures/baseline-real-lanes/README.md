# baseline-real-lanes (derived, test use only)

`first-frame-lanes.json` is **derived**, not produced by SUMO. The chunk of the real SUMO baseline
(`services/simulation/fixtures/outputs/baseline-real`) carries no lane id per vehicle (X-08, A-04:
"FCD lane mapping per first frame" is still a request to `simulation-agent`). `derive-lanes.py`
finds, for each of the 300 vehicles, the nearest SUMO lane (internal lanes included) to its first
frame in the committed Zona Río network, and stores those lane centerlines as lon/lat polylines
using the network's own projection. The derivation measured a maximum of 0.010 m between a first
frame and its nearest lane (median 0.003 m).

Because the lane is derived from the position, the alignment test (`integration/fixture-replay`)
checks the rendered position against that lane's centerline and also against the raw frame, so
a rendering offset fails either check. Replace this file with the simulation-agent's mapping when it
exists.

## Re-check after the baseline-real regeneration (2026-11-11)

`baseline-real` was regenerated with the runner that writes `trajectoryChunks` and `edge-metrics.json`.
`trajectories-0001.json.gz` is unchanged (sha256 `5719e4b8…caa3d`, still the value in the new
`manifest.json`; git shows no change to it) and `derive-lanes.py` re-run against it reproduces the
`lanes`, `vehicles` and `runId` of `first-frame-lanes.json` exactly (only the `derivedFrom` text
differs), so nothing was re-derived. The lane mapping is still derived, not the simulation-agent's.
