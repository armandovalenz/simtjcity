# Zona Río default demand fixture, `default-demand-1.1.0`

**SYNTHETIC_DEMAND: generated, not observed.** Every volume is an assumption of
`default-demand-1.1.0` (passenger 0.87, motorcycle 0.05, truck 0.08) and is not measured Tijuana
traffic. The 1.0.0 fixture in `../demand/default` is unchanged and keeps its checksums.

`default-demand-inputs.json` is the `zones-default` inputs object with `assumptionsVersion` set to
`default-demand-1.1.0` (everything else byte-identical; checked by a test). The artifacts were built
with the real `od2trips` and `duarouter` over `../reference` and `../zones-default`, seed 42.

Committed: `default-demand-inputs.json`, `od-inputs.json`, `vtypes.add.xml`, `manifest.json`, `SHA256SUMS`. Not
committed: `trips.trips.xml` and `routes.rou.xml` (bulk); their checksums are in `SHA256SUMS`.

`manifest.json` (`demandRevisionId` `demand-fixture-zona-rio-default-v1-1-0`, `createdAt`
`2026-11-08T00:00:00.000Z`, correlation id `00000000-0000-4000-8000-000000000000`) is committed. It was
built with:

```bash
uv run simtj-demand build-default --inputs fixtures/zona-rio/demand-1.1.0/default-demand-inputs.json \
  --network fixtures/zona-rio/reference --zone-set fixtures/zona-rio/zones-default --out <dir> \
  --demand-revision-id demand-fixture-zona-rio-default-v1-1-0 \
  --created-at 2026-11-08T00:00:00.000Z --correlation-id 00000000-0000-4000-8000-000000000000
```

The build requested 9805 trips and routed 9767 (38 unroutable, under the 5 % limit).
