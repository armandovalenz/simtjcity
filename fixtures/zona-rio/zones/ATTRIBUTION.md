# Zona Río zone set fixture attribution

Zone set `zones-fixture-zona-rio-v1`, built over network revision `net-fixture-zona-rio-v1`.

- Edge IDs in `zones.geojson` and `zones.taz.xml` come from the reference network in
  `../reference`, derived from OpenStreetMap data. © OpenStreetMap contributors, ODbL-1.0
  (https://opendatacommons.org/licenses/odbl/1-0/). See `../ATTRIBUTION.md`.
- The zone polygons are **synthetic, illustrative rectangles** drawn for this fixture. They are
  assumptions, not observed catchments, administrative boundaries or measured traffic origins.
  Zona Centro, Otay and San Ysidro / El Chaparral border crossing are labels for the direction
  of the surrounding traffic only.
- Gateway edges are the vehicle-permitted edges of the reference network that cross the
  Fixture_Boundary side facing each surrounding zone.
- Regenerate with `node packages/geospatial/dist/tools/zona-rio-zones.js` after
  `pnpm --filter @simtj/geospatial build`. Output is byte-identical.
