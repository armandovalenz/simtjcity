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
