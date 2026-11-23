# Zona Río default demand fixture

**SYNTHETIC_DEMAND: generated, not observed.** Every volume is an assumption of
`default-demand-1.0.0` and is not measured Tijuana traffic.

Built by `build-default` from `default-demand-inputs.json` (a copy of
`../../zones-default/default-demand-inputs.json`, owned by `packages/geospatial`, checked equal by
a test) over `../../reference` and `../../zones-default`. Seed 42, `createdAt`
`2026-11-08T00:00:00.000Z`, `demandRevisionId` `demand-fixture-zona-rio-default-v1`.

Committed: `default-demand-inputs.json`, `od-inputs.json`, `vtypes.add.xml`, `manifest.json`,
`SHA256SUMS`. Not committed: `trips.trips.xml` (1.7 MB) and `routes.rou.xml` (4.8 MB); their
checksums are in `SHA256SUMS` and the manifest. Regenerate by running the rebuild test, which
prints expected and actual checksums on a difference.
