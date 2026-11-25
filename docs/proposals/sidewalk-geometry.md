# Proposal: sidewalk geometry for ambient pedestrians

Status (as of `feat/3d-playback-sidewalks`): done: C-1, G-2, G-3, P-1, W-1. Open: G-1 (blocked on Overpass, see "G-1 result"), G-4, C-2, E-1. Spec IDs use the new numbering (requirements 21-23, properties 25-34, tasks 37-46).

Status: proposal, no code written. Author: `geo-agent` (planning task). Decision owner: human.
Answers X-17 and OQ-5 of `.kiro/specs/3d-playback`. Nothing in that spec is edited here.

## 1. What exists today

- Playback (Requirement 18.5, A-34) builds each Pedestrian_Path from an edge centerline in
  `roads.geojson`, shifted sideways by `PEDESTRIAN_SIDEWALK_OFFSET_METERS`. It cannot skip
  motorway-class edges, because the roads artifact has no road class.
- Edge properties in `roads.geojson` today: `allowsBus`, `allowsVehicles`, `fromJunctionId`,
  `inStudyArea`, `kind`, `laneCount`, `speedMps`, `toJunctionId`. No road class, no width, no sidewalk.
- The roads shape is owned by `packages/geospatial` (`src/roads.ts`, mirrored in
  `simtj_geoprep.roads_model`), not by contracts (known gap X-06).
- The network is built by netconvert 1.28.0 with these options (`conversion-settings.json`):
  `--ramps.guess`, `--junctions.join`, `--tls.guess-signals`, `--tls.join`, no `--sidewalks.guess`,
  no `--crossings.guess`. Measured in `network.net.xml`: 0 lanes with `allow="pedestrian"`,
  0 `<crossing>` elements, 7725 internal edges and no `walkingarea`. The simulated network has no
  pedestrian infrastructure, which is correct for a vehicle-only SUMO run.

## 2. Measurements from the committed fixture

Source: `fixtures/zona-rio/source.osm.xml.gz` (Overpass snapshot 2026-11-08, Fixture_Boundary plus
300 m). I parsed it with a throwaway script (`/tmp`, not committed). Lengths use a local
equirectangular approximation at 32.52° N, so treat them as ±1%.

| Quantity | Measured |
|---|---|
| Ways / nodes in the extract | 1116 / 4836 |
| Ways with `highway=footway`, `path`, `pedestrian`, `steps`, `cycleway` | **0** |
| Road ways with any `sidewalk*` tag | 63 of 1116 (5.6%) |
| Of those, positive (`both`, `left`, `right`, `yes`) | 61 ways, 11.35 km |
| Of those, explicit `no` | 2 ways, 0.16 km |
| Total road way length | 138.6 km |
| Positive sidewalk tags as share of all road length | 8.2% |
| Same share excluding `highway=service` (88.0 km non-service) | 12.9% (11.3 km) |
| Ways tagged `lanes` | 398 (all non-service); `width` is on none |
| Crossing nodes (`highway=crossing`) | 230 (47 uncontrolled, 48 marked, 96 untyped, 38 signalised, 1 zebra) |
| Other crossing-related nodes | 9 `highway=traffic_signals` with `crossing=traffic_signals`, 1 informal |
| Road way length by class | service 50.6 km, residential 25.4, secondary 21.2, primary 15.0, tertiary 12.2, trunk 8.1, links 5.7, unclassified 0.3 |

Findings that matter for the decision:

1. **The fixture has no standalone sidewalks, and that is an extraction artifact, not evidence that
   OSM has none.** The Overpass query asks for `way["highway"]`, but `simtj_geoprep.extract.extract_osm`
   keeps only ways whose `highway` value is in `conversion-settings.highwayTypes` (14 road types),
   so footways are dropped before the file is committed or written to S3 as `source.osm.xml`. I cannot
   measure real footway or `footway=sidewalk` coverage of Zona Río from the fixture. That needs one
   live Overpass count (task G-1 below). I did not run it.
2. **Sidewalk tags on roads are sparse**: 8.2% of road length. A tag-only overlay would leave about
   92% of roads without a sidewalk.
3. **Crossings are available as nodes** (230), but they sit on road ways. Without footway ways there
   is no pedestrian graph to join them to.
4. `highway=service` is 36% of road length (50.6 of 138.6 km) and, in the roads artifact, all 1563
   service edges have `allowsVehicles: false`. A road-class property is needed to decide which hosts
   get sidewalks at all. Today it must be inferred from `speedMps`, which is ambiguous.
5. Edges in the roads artifact are directed. Two-way roads are two overlapping edges, which is why
   per-edge offsetting works for two-way roads (right side of each) and needs care for one-way roads.

## 3. Options

| | (a) OSM overlay | (b) Derived offset | (c) Both, tagged source per segment |
|---|---|---|---|
| Correctness | Real geometry where mapped. Coverage unknown until G-1. Tagged roads alone cover 8% | Plausible but invented. Can cross buildings, curves and medians. Honest only if labelled | Real where mapped, derived elsewhere, each segment says which |
| Effort | Extractor change (keep footway ways), new parser, topology between footways and crossings | Small: shapely offset of existing edges, class table | (b) first, then (a) as an increment on the same shape |
| Licensing | ODbL derived database, same posture as `roads.geojson` | Derived from OSM geometry already in the revision, same posture | Same, attribution carried in the manifest |
| Size (estimate, not measured) | Footway ways are far shorter than the road network: well under 1 MB raw | About 2 sides over about 88 km of non-service way, so on the order of the roads artifact (1.33 MB raw, 156 KB gzipped): 1 to 2 MB raw, 150 to 300 KB gzipped | Sum of the two, bounded by one feature cap |
| Risk to SUMO inputs | Must not change `network.net.xml`. Adding footways to `source.osm.xml` could change netconvert output unless proven otherwise | None | Same as (a) if (a) is in |

**Rejected: `--sidewalks.guess` / `--crossings.guess` in netconvert.** It would make the sidewalks
part of the simulated network. That changes `network.net.xml`, `id-mapping.json`, the network checksum
and every run fingerprint, adds lanes SUMO does not use for any metric, and contradicts "SUMO does not
simulate pedestrians". Sidewalk geometry stays a separate, visual-only artifact.

## 4. Recommendation

**Option (c), delivered in two steps. Step 1 is (b) plus tag awareness. Step 2 adds OSM footway ways
after the live count justifies it.**

- Step 1 needs no new OSM input: it uses `source.osm.xml` (sidewalk, `lanes` and highway tags are
  already there) and the network geometry. It also fixes the motorway/trunk skip (OQ-5) and honours
  `sidewalk=no`.
- Step 2 is gated on G-1. If the live count shows good footway coverage, build it. If not, stop at
  step 1 and the product is still truthful, because every segment is labelled derived.
- Pedestrians never cross at derived crossings. They may cross only at a mapped OSM crossing node
  (`crossing` features, source `OSM_NODE`). Inventing a crossing location is fabrication.

## 5. Artifact shape

**A new file, not extra fields on `roads.geojson`.**

Reasons: `roads.geojson` is loaded by the highlight layer for every user, while sidewalks are
needed only when the Pedestrian_Toggle is on, so a separate file keeps the default load unchanged
(1.33 MB today). A new file also lets sidewalks evolve and be rebuilt without touching the roads
checksum. The one thing worth adding to `roads.geojson` edges is a `highwayClass` string (answers
OQ-5 for the playback fallback). That is a separate, small additive change under the existing 1.0.x
reader pattern, and it can be skipped if the sidewalks file lands first.

Proposed document `sidewalks.geojson` (WGS84 `[longitude, latitude]`):

```jsonc
{
  "type": "FeatureCollection",
  "schemaVersion": "1.0.0",
  "networkRevisionId": "net-...",
  "visualOnly": true,                  // never read by SUMO, trajectories or metrics
  "dataLabel": "DECORATIVE_SIDEWALKS", // name for contracts-agent to confirm
  "features": [
    { "type": "Feature", "id": "sw:<hostEdgeId>:R",
      "geometry": { "type": "LineString", "coordinates": [[lon, lat], ...] },
      "properties": {
        "kind": "sidewalk",
        "source": "DERIVED_OFFSET",    // | "OSM_SIDEWALK_TAG" | "OSM_FOOTWAY"
        "side": "RIGHT",               // | "LEFT" (relative to hostEdge direction), absent for footways
        "hostEdgeId": "…",             // absent for OSM_FOOTWAY
        "osmWayIds": [123],
        "offsetMeters": 5.0,           // present only for DERIVED_OFFSET
        "highwayClass": "secondary" } },
    { "type": "Feature", "id": "cr:<osmNodeId>",
      "geometry": { "type": "Point", "coordinates": [lon, lat] },
      "properties": { "kind": "crossing", "source": "OSM_NODE", "osmNodeId": 456,
                      "crossing": "marked" } }
  ]
}
```

- `source` is the truthfulness switch. `OSM_FOOTWAY` is mapped geometry. `OSM_SIDEWALK_TAG` means a
  tag says a sidewalk exists on that side but its position is still derived by offset. `DERIVED_OFFSET`
  means no tag. A consumer can show a single "approximate" notice when any non-`OSM_FOOTWAY`
  feature is drawn.
- Derived offset rule (parameters are assumptions to record, not measurements): offset the directed
  edge to the right by `laneCount × lane width / 2 + sidewalk centre offset`; also offset left for
  one-way edges whose tags say a left sidewalk exists. The numbers go in a committed constants table
  with a comment that they are not surveyed values.
- Skip hosts: motorway, trunk, `*_link` ramps, `highway=service`, and sides tagged `sidewalk=no`.
- Derive offsets in the network projection recorded in the manifest (`+proj=utm +zone=11`), using
  `pyproj`/`shapely` in `packages/geospatial/prep`, then convert to WGS84. SUMO x/y never appears in
  the artifact.
- Feature cap: a `MAX_SIDEWALK_FEATURES` constant in contracts, next to `MAX_ROADS_FEATURES`
  (which is `MAX_INDEX_EDGES + MAX_INDEX_JUNCTIONS + MAX_INDEX_TRANSIT_STOPS`).

## 6. Storage, immutability and IDs

- **S3 key** (extends the `docs/DATA_MODEL.md` list; kept inside the revision prefix):
  `projects/{projectId}/areas/{areaId}/revisions/{networkRevisionId}/sidewalks.geojson`
- **Immutable per network revision.** The manifest lists every artifact with a checksum, so the
  sidewalks file must be a new manifest role. That is a closed enum today (eight roles in
  `NETWORK_ARTIFACT_ROLES`), so the change is: optional role `sidewalks`, manifest `schemaVersion`
  bump to 1.1.0, and consumers treat absence as "no sidewalk data, fall back to A-34".
- **Existing revisions are not backfilled in place.** A revision built before this change has no
  `sidewalks` entry and never gains one, because its manifest is immutable. A user who wants
  sidewalks on an old study area gets them by a new network revision. Playback must keep the A-34
  fallback for this reason.
- **Write order:** S3 first, then the DynamoDB pointer by conditional write, as for every artifact.
  `sidewalks.geojson` is written before the manifest that lists it.
- **IDs are scoped to a network revision.** `sw:<hostEdgeId>:<side>` reuses the revision's edge IDs
  and inherits their provenance (`INHERITED` or `GENERATED`/`EDGE_SPLIT` in `id-mapping.json`).
  `sw:`/`cr:` and the `OSM_FOOTWAY` ID `fw:<osmWayId>:<seq>` are deterministic functions of the
  revision's inputs, with no counters or timestamps, so two builds give identical bytes. The IDs are
  meaningless without `networkRevisionId`. Each feature carries `osmWayIds` or `osmNodeId`, which is
  the provenance a rebuilt network needs.
- **Patch sets and sidewalks.** A reversed edge does not move its sidewalks, and the sidewalks file
  is never regenerated per scenario version. Sidewalks belong to the base network revision. This keeps
  them off the run fingerprint (`docs/DATA_MODEL.md`, the eight fingerprint fields), and a sidewalk
  change cannot make two runs incomparable.
- **Licensing.** ODbL applies as for `roads.geojson`. Carry the manifest `source` attribution
  ("© OpenStreetMap contributors") through to the UI. No tiles are involved. Whether sharing the
  derived overlay outside the project triggers ODbL share-alike is a question for the human, as it
  already is for `roads.geojson`.

## 7. Truthfulness rules (product.md rules 1, 2, 7)

1. Sidewalks and pedestrians are visual only. SUMO does not simulate pedestrians, crossings or
   pedestrian signals. `visualOnly: true` is in the artifact and the schema should reject `false`.
2. The existing Pedestrian_Label "Ambient pedestrians, not simulated" stays. When any drawn segment
   is not `OSM_FOOTWAY`, the Scene_Summary adds that sidewalk positions are approximate. The exact
   copy and its `es-MX` text go through the web-shell catalog request, not this proposal.
3. `DERIVED_OFFSET` and `OSM_SIDEWALK_TAG` features must not be styled as surveyed sidewalks in any
   layer that draws them (for example a dashed line versus a solid one is the design call of
   `3d-agent`).
4. No pedestrian metric, count or path reaches the Scene_Summary vehicle counts, comparison or
   evaluation (Requirement 18.8 remains unchanged).
5. A failed or empty sidewalks build is reported as absent or failed. Playback falls back to A-34
   and says so, not silently.

## 8. Sequenced tasks

Order is fixed by `agent-coordination.md`: contracts first, as its own PR, then dependents rebase.

| # | Owner | Unit | Depends on |
|---|---|---|---|
| G-1 | `geo-agent` | Spike, not committed: one Overpass count of `highway=footway`/`footway=sidewalk`/`crossing` ways and nodes in the Zona Río bbox. Report numbers in a PR note. Decides whether step 2 is worth building | none |
| C-1 | `contracts-agent` | Own PR, no feature code: optional manifest role `sidewalks`, manifest `schemaVersion` 1.1.0, S3 key builder `networkSidewalks`, `SidewalksFeatureCollection` schema (TS + JSON Schema + Pydantic), `MAX_SIDEWALK_FEATURES`, cross-language fixtures, `DECISIONS.md` entry, `docs/DATA_MODEL.md` key list. Open decision: contracts owns the shape (recommended, it has a web consumer and a manifest role) or `geospatial` owns it as with roads (X-06) | human approval |
| C-2 | `contracts-agent` (optional) | `highwayClass` on roads edge properties, if the roads shape moves to contracts; otherwise this is a geo-owned additive field in G-2 | C-1 |
| G-2 | `geo-agent` | Step 1: `simtj_geoprep` sidewalk deriver (class skip table, tag handling, offset in the manifest projection), writes `sidewalks.geojson` and its manifest entry; `network.net.xml` and `id-mapping.json` checksums must stay byte-identical (test). Property tests (hypothesis): same inputs give the same bytes; every sidewalk coordinate is finite, `[lon, lat]` and inside the buffered bbox; every `hostEdgeId` resolves in the revision; `source` is `DERIVED_OFFSET` when no tag and never `OSM_FOOTWAY` | C-1 |
| G-3 | `geo-agent` | TS reader/validator in `packages/geospatial` (parse, schema, host-edge resolution check), API presigned-URL exposure in `services/api` (read-only, same authorization as roads), regenerate `fixtures/zona-rio/reference` (manifest checksums change; list dependants that pin them) | G-2 |
| G-4 | `geo-agent` | Step 2, only if G-1 supports it: keep footway ways and crossing nodes in the OSM input without changing netconvert output (prove with the network checksum, or store them in a separate raw artifact), emit `OSM_FOOTWAY` features and `OSM_NODE` crossings | G-1, G-3 |
| P-1 | `3d-agent` | Update A-34, OQ-5 and Requirement 18.5 in its spec; Pedestrian_Path from sidewalk polylines with a seeded pick over sorted feature IDs (keeps the subset property of 18.22); A-34 centerline fallback when the artifact is absent; approximate-sidewalk notice; benchmark rows per 18.18 re-measured | G-3 |
| W-1 | `web-shell-agent` | New catalog keys with `es-MX` review (extends X-14) | P-1 wording |
| E-1 | `integration-owner` | Fixture case with and without the `sidewalks` role | P-1 |

## 9. Risks and open questions for the human

- Live footway coverage is unknown (G-1). The recommendation does not depend on it for step 1.
- Offset parameters are assumptions. Derived lines may cross buildings or medians on wide or curved
  roads, as A-34 already admits. Labelling is the mitigation, not accuracy.
- The `sidewalks` manifest role changes the manifest schema, so regenerated fixtures change
  checksums that other specs may pin.
- Choosing who owns the sidewalks shape (contracts vs geospatial) is needed before C-1 starts.
- Nothing here was run against live OSM, SUMO or AWS. All numbers in section 2 come from the committed
  fixture files. Section 3 size estimates are extrapolations from `roads.geojson`, not measurements.

## G-1 result

Date: 2026-11-20 (UTC) first attempt, 2026-11-21 (UTC) second attempt. Status: **BLOCKED, no numbers measured.**

First attempt: `https://overpass-api.de/api/status` answered `502 Gateway Timeout` ("at capacity, all
query workers busy and the request queue is full"), then timed out on three further checks. The
mirror `overpass.private.coffee` also timed out.

Second attempt (2026-11-21, about 17:35 to 17:41 UTC): three status checks on `overpass-api.de`, spaced
about 60 s apart, using the one-off User-Agent. A first probe with the default curl agent returned
`406 Not Acceptable`. Results with the proper User-Agent: check 1 timed out after 20 s, check 2
returned an empty response within 30 s, check 3 returned `502` with the same "at capacity, request
queue is full" text. No free slot was ever shown, so I sent no count query to the main endpoint.
I then probed one alternative mirror once, `https://overpass.kumi.systems/api/status`, which returned
an empty response within 30 s. I did not send the count query there and gave up, as agreed. I did not
estimate any figure.

Prepared query, not yet run. It uses the Fixture_Boundary bbox from `boundary.geojson`
(south 32.52, west -117.025, north 32.53, east -117.01). Note this is the boundary itself. The section 2
fixture counts come from the boundary plus 300 m (extract bbox 32.5173,-117.0282,32.5327,-117.0068),
so a raw comparison is not like for like. Re-run with the extract bbox as well if the comparison matters.

```
[out:json][timeout:60];
(
  way["highway"="footway"](32.52,-117.025,32.53,-117.01);
);
out count;
way["highway"="footway"]["footway"="sidewalk"](32.52,-117.025,32.53,-117.01);
out count;
way["highway"="pedestrian"](32.52,-117.025,32.53,-117.01);
out count;
way["highway"="path"](32.52,-117.025,32.53,-117.01);
out count;
way["highway"="steps"](32.52,-117.025,32.53,-117.01);
out count;
way["highway"="footway"]["footway"="crossing"](32.52,-117.025,32.53,-117.01);
out count;
node["highway"="crossing"](32.52,-117.025,32.53,-117.01);
out count;
way["highway"]["sidewalk"](32.52,-117.025,32.53,-117.01);
out count;
```

Send it as one POST with `User-Agent: simtjcity-geo-agent/0.1 (G-1 one-off count spike)`, after
`/api/status` shows a free slot. Run it once and do not loop on failure.

Baseline from section 2 for comparison: 0 footway/path/pedestrian/steps ways (extraction artifact),
63 road ways with a `sidewalk*` tag, 230 crossing nodes.

**Recommendation:** no-go or go cannot be decided from this attempt. Step 1 (G-2, G-3) does not
depend on G-1 and can proceed. Hold G-4 until the query above returns.

Proposed decision rule, an assumption to confirm with the human: **go for G-4 if mapped
`footway=sidewalk` ways total at least about 30% of non-service road length** (88.0 km in the extract,
so about 26 km). Reason for the number: tag-only coverage is 12.9%, and below roughly a third most
roads would still need derived offsets (option b), so the OSM overlay would not justify its extra
extraction and checksum work. The 30% figure is not derived from data. Total `footway=sidewalk`
length is not measured, so the rule cannot be applied yet. To measure it cheaply, add
`way["footway"="sidewalk"](bbox); out geom;` and sum segment lengths locally, or use `out count` first.
Both bboxes (boundary, and extract 32.5173,-117.0282,32.5327,-117.0068) should be run once each.
