# Zona Río default zone set fixture attribution

Zone set `zones-fixture-zona-rio-default-v1`, built over network revision `net-fixture-zona-rio-v1`
by the Default_Zone_Set_Builder (geospatial-persistence Requirement 30).

- Edge IDs come from the reference network in `../reference`, derived from OpenStreetMap data.
  © OpenStreetMap contributors, ODbL-1.0 (https://opendatacommons.org/licenses/odbl/1-0/).
  See `../ATTRIBUTION.md`.
- The zones are **synthetic assumptions** derived from the network geometry: one Internal_Zone
  for the study area box and Surrounding_Zones beside the box sides where vehicle edges cross
  the boundary. They are not observed catchments or administrative boundaries.
- `default-demand-inputs.json` is the `DefaultDemandInputs` object of assumptions
  `default-demand-1.0.0`. It holds no volume.
- Regenerate with `node packages/geospatial/dist/tools/zona-rio-default-zones.js` after
  `pnpm --filter @simtj/geospatial build`. Output is byte-identical.
