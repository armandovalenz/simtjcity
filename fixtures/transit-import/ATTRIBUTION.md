# Transit import fixture attribution
© OpenStreetMap contributors
- License: ODbL-1.0 (https://opendatacommons.org/licenses/odbl/1-0/)
- Copyright and license information: https://www.openstreetmap.org/copyright
- `overpass-routes.json` is a re-encoding, in Overpass JSON `out geom` shape, of the two
  `route=bus` relations (8903260 SITT T102, 8903261 SITT T101) and their stop nodes already
  committed in `fixtures/zona-rio/source.osm.xml.gz` (Overpass data timestamp `2026-11-08T03:24:02Z`).
  No new request to any service was made to produce it.
- Test input for `packages/geospatial/src/tools/transit-import`. It covers 2 routes inside the
  Zona Río box only; it says nothing about coverage of Tijuana.
- Route geometry in this fixture is partial: only the member ways present in the Zona Río extract
  are included, so each route has gaps where other member ways are missing. Tests rely on that
  to exercise the DISCONNECTED_GEOMETRY gate. It is not a faithful picture of either route.
- `synthetic-map.kml` is a hand-authored KML for the Google My Maps adapter tests. It is invented
  test data, not derived from any real map, and carries no third-party license. No data from any
  user-supplied map is committed here.
