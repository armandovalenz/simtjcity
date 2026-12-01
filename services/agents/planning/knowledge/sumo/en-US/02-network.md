# The SUMO road network

Audience: Spín. Language: en-US. Spanish twin: `../es-MX/02-network.md`.

> **Reading convention.** Every section, table column and sentence is tagged `[SUMO]` (how SUMO itself works, from the official documentation) or `[SimTJ City]` (how this product uses, renames or limits it). The two often differ. Never present a `[SUMO]` fact as a SimTJ City feature, or the reverse. Read `00-sumo-vs-simtj-city.md` first.

## [SUMO] Structure of a network

A SUMO network (`.net.xml`) is a directed graph.

- **Junction** (shown in the UI as **intersection**): a node where roads meet. It has a position, a shape, a type and right-of-way rules.
- **Edge** (shown in the UI as **road segment**): a one-way connection between two junctions. Edges are always unidirectional. A two-way street is two edges, one per direction.
- **Lane**: one traffic lane inside an edge. Lane ids are the edge id plus `_` and an index, with index 0 the right-most lane. A lane has a speed limit (m/s), a length (m) and a center-line shape.
- **Connection**: which lane of an incoming edge leads to which lane of an outgoing edge. Connections carry a direction (`s` straight, `l` left, `r` right, `t` turn) and a priority state.
- **Internal edges and lanes**: short lanes inside an intersection, with ids that start with `:`. They exist so vehicles drive through an intersection and can wait there (for example a left turn yielding to oncoming traffic). Internal edges are not "streets".
- **Traffic light logic** (`tlLogic`): a signal program referenced by junctions and connections (see `04-signals-and-transit.md`).
- **Roundabouts**: recorded in the network and used by right-of-way and lane-change rules.

**[SimTJ City]** Words in the UI: say "road segment" and "intersection". Mention the SUMO terms edge and junction once in parentheses when it helps.

## [SUMO] Right of way

Every signalized intersection has priority rules underneath its signal. Approaching an intersection, a vehicle falls into one of three cases: it has priority and drives through; it must merge in a zipper; or it does not have priority and brakes until it can see that no higher-priority vehicle conflicts. Vehicles on a minor road wait at the end of their lane. Without internal links, vehicles would jump across the intersection; the default network has internal links.

## [SUMO] Coordinates and projection

- SUMO networks use Cartesian, metric x/y coordinates, not longitude and latitude. The leftmost node is at x=0 and the lowest at y=0.
- The `location` element of the network records `netOffset`, `convBoundary`, `origBoundary` and `projParameter`. To get back to longitude/latitude, subtract `netOffset` and apply the inverse of the projection in `projParameter`.
- OSM data is WGS84. `netconvert` converts it to UTM automatically unless another projection is given.
- **[SimTJ City]** SUMO x/y never crosses an API boundary. GeoJSON is `[longitude, latitude]`. The projection used is recorded in the network manifest.

## [SUMO] Importing OpenStreetMap

`netconvert --osm-files file.osm.xml -o file.net.xml` builds a network from OSM. The recommended options from the SUMO documentation are `--geometry.remove`, `--ramps.guess`, `--junctions.join`, `--tls.guess-signals`, `--tls.discard-simple`, `--tls.join` and `--tls.default-type actuated`. **[SimTJ City]** SimTJ City records the exact conversion settings of each network revision; do not assume the list above is what was used.

What the importer does, in short:

1. **Edge types** come from the OSM key and value (`highway.primary`). A type map gives default lanes, speed and permissions. If OSM states `lanes`, `maxspeed` or `oneway`, those override the type defaults. Roundabouts are one-way.
2. **Ids**: an OSM node id becomes a junction id. An OSM way id becomes several edge ids split at every intersection, such as `5678#0`, `5678#1`. The opposite direction gets a `-` prefix: `-5678#0`. Ways without an intersection between them can merge into one edge. Joined junction clusters are named `cluster_<id1>_<id2>`.
3. **Junction joining** (`--junctions.join`) merges nearby junctions of one real intersection, such as a dual carriageway. Unjoined clusters risk low throughput, jams and deadlocks.
4. **Traffic lights** come from OSM signal nodes, often placed upstream of the intersection. `--tls.guess-signals` interprets them; guessed signals have ids that begin with `GS_`. `--tls.join` builds one joint controller for nearby junctions; its id starts with `joinedS_`. OSM cannot say that several nodes share a signal, so check joined signals.
5. **Lane-to-lane connections** are guessed unless OSM turn lanes are evaluated (`--osm.turn-lanes`).
6. **Unwanted modes** (rail, bicycle, pedestrian) can be removed with `--remove-edges.by-vclass`; isolated edges can be removed with `--remove-edges.isolated`.
7. **Left-hand traffic** needs `--lefthand`. Not relevant for Tijuana.

**[SUMO]** Hand edits of a `.net.xml` are not supported. Changes are made by feeding `netconvert` with XML description files (nodes, edges, connections, traffic light definitions) or patch files. **[SimTJ City]** This is why SimTJ City stores changes as patch sets and rebuilds the candidate network.

## [SUMO] and [SimTJ City]: what a change in the network implies

- **[SUMO]** Reversing or changing the direction of an edge changes which routes are possible. Routes that used the edge are no longer valid and routes must be regenerated (duarouter).
- **[SimTJ City]** Ids are scoped to a network revision. An edge id from one network revision means nothing in another. Name the network revision when you cite an id.
- **[SUMO]** A mistake in connectivity (no connection between two edges) shows up as a route error such as "No connection between edge A and edge B". It is a network problem, not a driver choice.

## [SimTJ City] Network checks used by SimTJ City

A polygon is not a network. The import adds a margin around the study area, checks topology (connectivity, lane continuity, no orphan edges, signals resolve), and marks the study area `READY` only after the checks pass. These are product rules; state them as such.
