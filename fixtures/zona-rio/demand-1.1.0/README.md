# Zona Río default demand fixture, `default-demand-1.1.0`

**SYNTHETIC_DEMAND: generated, not observed.** Every volume is an assumption of
`default-demand-1.1.0` (passenger 0.87, motorcycle 0.05, truck 0.08) and is not measured Tijuana
traffic. The 1.0.0 fixture in `../demand/default` is unchanged and keeps its checksums.

`default-demand-inputs.json` is the `zones-default` inputs object with `assumptionsVersion` set to
`default-demand-1.1.0` (everything else byte-identical; checked by a test). The artifacts were built
with the real `od2trips` and `duarouter` over `../reference` and `../zones-default`, seed 42.

Committed: `default-demand-inputs.json`, `od-inputs.json`, `vtypes.add.xml`, `SHA256SUMS`. Not
committed: `trips.trips.xml` and `routes.rou.xml` (bulk); their checksums are in `SHA256SUMS`.

**`manifest.json` is not committed yet (blocker).** The Contract `DefaultProfile.vehicleClassSplit`
accepts only `passenger` and `truck`, so a 1.1.0 manifest fails `DemandRevisionManifest` validation
and `build-default` stops with `INTERNAL_ERROR` before writing. When `contracts-agent` widens
`DefaultProfile` (motorcycle in the split, `motorcycleVehiclesPerHour`), run `build-default` with
`--demand-revision-id demand-fixture-zona-rio-default-v1-1-0`, add `manifest.json` and its checksum
here, and remove the `xfail` in `test_default_fixture_rebuild_1_1_0.py`.
