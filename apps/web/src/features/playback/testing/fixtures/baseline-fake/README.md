# baseline-fake (LABELLED FAKE)

Copied unchanged from `services/simulation/fixtures/outputs/baseline-fake` (written by the Python
runner with `--engine fake`; `sumoVersion` ends in `-fake`). **Nothing here came from a SUMO
simulation.** SUMO is not installed on the development machine, so no real baseline was produced.
It exercises the real Python `chunk_frames` writer, gzip bytes and the manifest checksum path only.
Replace it with the real Zona Río baseline (X-08) when `simulation-agent` commits one.
