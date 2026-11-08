# Zona Río fixture attribution

© OpenStreetMap contributors

- License: ODbL-1.0 (https://opendatacommons.org/licenses/odbl/1-0/)
- Copyright and license information: https://www.openstreetmap.org/copyright
- Extract date: 2026-11-08
- Source URL: https://overpass-api.de/api/interpreter (official OSM Overpass API, single request,
  Overpass data timestamp `2026-11-08T03:24:02Z`)

## Source query

```
[out:xml][timeout:60];
way["highway"](32.5173,-117.0282,32.5327,-117.0068)->.w;
rel(bw.w)["type"="route"]["route"="bus"]->.r;
(.w; >;)->.a;
node(r.r:"stop")->.s;
(.a; .s; .r;);
out;
```

The query bbox (south,west,north,east) is the Fixture_Boundary plus about 300 m.

## Processing

`source.osm.xml.gz` was produced with `simtj-geoprep extract-fixture-source`, which clips to the
Fixture_Boundary plus 300 m (complete ways) and strips `user`, `uid`, `changeset`, `timestamp`
and `version`. The OSM data itself is unmodified otherwise.

## Fixture_Boundary

`boundary.geojson`: Axis_Aligned_Box, WGS84 `[longitude, latitude]`, west -117.025, south 32.52,
east -117.010, north 32.53 (about 1.56 km²).
