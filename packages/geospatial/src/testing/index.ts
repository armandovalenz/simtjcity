// fast-check arbitraries and test oracles. Subpath "./testing"; fast-check is an optional peer.
import { SERVICE_REGION_BBOX_WGS84 } from '@simtj/contracts';
import type { AxisAlignedBox, NetworkIdIndex, Polygon, Position } from '@simtj/contracts';
import fc from 'fast-check';
import type { BoxExtent } from '../box.js';
import { cellRange, type FeatureIndex, type FeatureIndexEdge } from '../feature-index.js';
import { localFrame, pointToSegmentDistanceMeters } from '../metric.js';
import { pointInPolygon, segmentCrossings } from '../zones/polygon-ops.js';

export const TESTING_ENTRY = '@simtj/geospatial/testing' as const;

const [REGION_WEST, REGION_SOUTH, REGION_EAST, REGION_NORTH] = SERVICE_REGION_BBOX_WGS84;

/**
 * Coordinates sit on a 1e-5° lattice so equality and ordering are reproducible. Lattice values
 * are NOT exactly representable in binary (value / 1e5 is rounded), and derived points such as
 * midpoints of diagonal sides carry rounding error; predicates must tolerate that.
 */
const LATTICE = 100_000;
const toLattice = (value: number): number => Math.round(value * LATTICE);
const fromLattice = (value: number): number => value / LATTICE;

const lonLattice = fc.integer({ min: toLattice(REGION_WEST), max: toLattice(REGION_EAST) });
const latLattice = fc.integer({ min: toLattice(REGION_SOUTH), max: toLattice(REGION_NORTH) });

/** A box extent with positive width and height inside SERVICE_REGION_BBOX_WGS84. */
export const boxExtentArbitrary: fc.Arbitrary<BoxExtent> = fc
  .tuple(
    fc.tuple(lonLattice, lonLattice).filter(([a, b]) => a !== b),
    fc.tuple(latLattice, latLattice).filter(([a, b]) => a !== b),
  )
  .map(([[lonA, lonB], [latA, latB]]) => ({
    west: fromLattice(Math.min(lonA, lonB)),
    east: fromLattice(Math.max(lonA, lonB)),
    south: fromLattice(Math.min(latA, latB)),
    north: fromLattice(Math.max(latA, latB)),
  }));

/** The canonical counterclockwise ring from the south-west corner, closed. */
export function boxRing(extent: BoxExtent): Position[] {
  const { west, south, east, north } = extent;
  return [
    [west, south],
    [east, south],
    [east, north],
    [west, north],
    [west, south],
  ];
}

/** One of the 8 ring forms of a box: 4 start corners × 2 orientations, always closed. */
export function boxRingForm(extent: BoxExtent, startCorner: number, reversed: boolean): Position[] {
  const corners = boxRing(extent).slice(0, 4);
  const oriented = reversed ? [...corners].reverse() : corners;
  const rotated = oriented.map((_, i) => oriented[(i + startCorner) % 4] as Position);
  return [...rotated, rotated[0] as Position];
}

/** A valid Axis_Aligned_Box in any of its 8 ring forms. */
export const boxFormArbitrary: fc.Arbitrary<{ extent: BoxExtent; box: AxisAlignedBox }> = fc
  .tuple(boxExtentArbitrary, fc.integer({ min: 0, max: 3 }), fc.boolean())
  .map(([extent, start, reversed]) => ({
    extent,
    box: { type: 'Polygon', coordinates: [boxRingForm(extent, start, reversed)] },
  }));

const polygonOf = (...rings: unknown[]): unknown => ({ type: 'Polygon', coordinates: rings });

const validBoxValue = boxFormArbitrary.map(({ box }) => box as unknown);

const rotatedRectangle = fc
  .tuple(boxExtentArbitrary, fc.double({ min: 1, max: 89, noNaN: true }))
  .map(([extent, degrees]) => {
    const cx = (extent.west + extent.east) / 2;
    const cy = (extent.south + extent.north) / 2;
    const hx = (extent.east - extent.west) / 2;
    const hy = (extent.north - extent.south) / 2;
    const angle = (degrees * Math.PI) / 180;
    const rotate = (dx: number, dy: number): Position => [
      cx + dx * Math.cos(angle) - dy * Math.sin(angle),
      cy + dx * Math.sin(angle) + dy * Math.cos(angle),
    ];
    const corners = [rotate(-hx, -hy), rotate(hx, -hy), rotate(hx, hy), rotate(-hx, hy)];
    return polygonOf([...corners, corners[0]]);
  });

const nonFinite = fc.constantFrom(Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY);

/** Polygon-like values around the Axis_Aligned_Box definition, valid and invalid (Property 1). */
export const boxCandidateArbitrary: fc.Arbitrary<unknown> = fc.oneof(
  { weight: 3, arbitrary: validBoxValue },
  // 4 or 6 positions instead of 5
  boxFormArbitrary.map(({ box }) => polygonOf((box.coordinates[0] as Position[]).slice(0, 4))),
  boxFormArbitrary.map(({ box }) => {
    const ring = box.coordinates[0] as Position[];
    return polygonOf([...ring, ring[1]]);
  }),
  // unclosed: last position differs from the first
  fc.tuple(boxFormArbitrary, fc.integer({ min: 1, max: 50 })).map(([{ box }, delta]) => {
    const ring = [...(box.coordinates[0] as Position[])];
    const lastIndex = ring.length - 1;
    const last = ring[lastIndex] as Position;
    ring[lastIndex] = [last[0] + delta / LATTICE, last[1]];
    return polygonOf(ring);
  }),
  // a hole
  fc
    .tuple(boxFormArbitrary, boxFormArbitrary)
    .map(([a, b]) => polygonOf(a.box.coordinates[0], b.box.coordinates[0])),
  rotatedRectangle,
  // zero width or zero height
  fc
    .tuple(boxExtentArbitrary, fc.boolean())
    .map(([extent, zeroWidth]) =>
      polygonOf(
        boxRing(zeroWidth ? { ...extent, east: extent.west } : { ...extent, north: extent.south }),
      ),
    ),
  // repeated corner
  fc.tuple(boxFormArbitrary, fc.integer({ min: 1, max: 3 })).map(([{ box }, index]) => {
    const ring = [...(box.coordinates[0] as Position[])];
    ring[index] = ring[index - 1] as Position;
    return polygonOf(ring);
  }),
  // non-finite position
  fc
    .tuple(boxFormArbitrary, fc.integer({ min: 0, max: 4 }), fc.boolean(), nonFinite)
    .map(([{ box }, index, onLongitude, bad]) => {
      const ring = (box.coordinates[0] as Position[]).map((p): Position => [p[0], p[1]]);
      const target = ring[index] as Position;
      ring[index] = onLongitude ? [bad, target[1]] : [target[0], bad];
      return polygonOf(ring);
    }),
  // not a Polygon
  boxFormArbitrary.map(({ box }) => ({ ...box, type: 'MultiPolygon' })),
  fc.constantFrom<unknown>(null, undefined, 0, 'Polygon', [], {}, { type: 'Polygon' }),
);

/** Any simple polygon ring inside the service region (not necessarily a box), closed. */
export const polygonRingArbitrary: fc.Arbitrary<Position[]> = fc
  .array(fc.tuple(lonLattice, latLattice), { minLength: 3, maxLength: 12 })
  .map((points) => {
    const ring = points.map(([lon, lat]): Position => [fromLattice(lon), fromLattice(lat)]);
    return [...ring, ring[0] as Position];
  });

// ---- Spatial_Lookup test support (task 3.1) --------------------------------------------------

export { bruteForceLookup } from '../spatial-lookup.js';

/** Synthetic study area for Feature_Index generation: about 1 km × 1 km inside the service region. */
const INDEX_ORIGIN_LON = -117.0;
const INDEX_ORIGIN_LAT = 32.5;
const INDEX_SPAN_LATTICE = 1_000; // 0.01° ≈ 1 km
const CELL_METERS = 50 as const;

/**
 * Build a Feature_Index the way the preparer does: every edge is listed in every cell that its
 * bounding box overlaps (a superset of the cells its segments cross), every junction in its cell.
 */
export function buildFeatureIndex(
  networkRevisionId: string,
  edges: readonly { edgeId: string; allowsVehicles: boolean; coordinates: readonly Position[] }[],
  junctions: readonly { junctionId: string; position: Position }[],
  bbox: readonly [number, number, number, number],
): FeatureIndex {
  const frame = localFrame((bbox[1] + bbox[3]) / 2);
  const cellLonDeg = CELL_METERS / frame.metersPerDegreeLon;
  const cellLatDeg = CELL_METERS / frame.metersPerDegreeLat;
  const grid = {
    originLon: bbox[0],
    originLat: bbox[1],
    cellLonDeg,
    cellLatDeg,
    cols: Math.max(1, Math.ceil((bbox[2] - bbox[0]) / cellLonDeg)),
    rows: Math.max(1, Math.ceil((bbox[3] - bbox[1]) / cellLatDeg)),
    cellSizeMeters: CELL_METERS,
  };
  const cells = new Map<
    number,
    { col: number; row: number; edges: number[]; junctions: number[] }
  >();
  const cellAt = (col: number, row: number) => {
    const key = row * grid.cols + col;
    let cell = cells.get(key);
    if (cell === undefined) {
      cell = { col, row, edges: [], junctions: [] };
      cells.set(key, cell);
    }
    return cell;
  };
  const indexEdges = edges.map((e): FeatureIndexEdge => {
    const lons = e.coordinates.map((c) => c[0]);
    const lats = e.coordinates.map((c) => c[1]);
    return {
      ...e,
      coordinates: [...e.coordinates],
      bbox: [Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats)],
    };
  });
  indexEdges.forEach((e, i) => {
    const range = cellRange(grid, e.bbox);
    if (range === null) return;
    for (let row = range.rowMin; row <= range.rowMax; row += 1) {
      for (let col = range.colMin; col <= range.colMax; col += 1) cellAt(col, row).edges.push(i);
    }
  });
  junctions.forEach((j, i) => {
    const range = cellRange(grid, [j.position[0], j.position[1], j.position[0], j.position[1]]);
    if (range !== null) cellAt(range.colMin, range.rowMin).junctions.push(i);
  });
  return {
    schemaVersion: '1.0.0',
    networkRevisionId,
    bboxWgs84: [bbox[0], bbox[1], bbox[2], bbox[3]],
    grid,
    edges: indexEdges,
    junctions: [...junctions],
    cells: [...cells.values()].sort((a, b) => a.row - b.row || a.col - b.col),
  };
}

const indexLon = fc.integer({ min: 0, max: INDEX_SPAN_LATTICE });
const indexLat = fc.integer({ min: 0, max: INDEX_SPAN_LATTICE });
const toIndexPosition = ([lon, lat]: readonly [number, number]): Position => [
  INDEX_ORIGIN_LON + lon / LATTICE,
  INDEX_ORIGIN_LAT + lat / LATTICE,
];

/** A cluster-biased position: dense regions force overlapping and near-coincident features. */
const indexPosition = fc.oneof(
  { weight: 2, arbitrary: fc.tuple(indexLon, indexLat) },
  {
    weight: 3,
    arbitrary: fc.tuple(fc.integer({ min: 400, max: 440 }), fc.integer({ min: 400, max: 440 })),
  },
);

const edgeCoordinates: fc.Arbitrary<Position[]> = fc.oneof(
  // ordinary polylines of 2 to 5 positions (may revisit a position)
  fc.array(indexPosition, { minLength: 2, maxLength: 5 }).map((ps) => ps.map(toIndexPosition)),
  // zero-length: every position identical
  indexPosition.chain((p) =>
    fc.integer({ min: 2, max: 3 }).map((n) => Array.from({ length: n }, () => toIndexPosition(p))),
  ),
);

/**
 * Synthetic Feature_Indexes: dense clusters, overlapping and duplicated segments, zero-length
 * edges, junctions sitting on edge vertices. IDs are unique; ties on distance are common.
 */
export const featureIndexArbitrary: fc.Arbitrary<FeatureIndex> = fc
  .tuple(
    fc.array(fc.tuple(edgeCoordinates, fc.boolean()), { minLength: 0, maxLength: 25 }),
    fc.array(indexPosition, { minLength: 0, maxLength: 15 }),
    fc.boolean(),
  )
  .map(([rawEdges, rawJunctions, junctionsOnVertices]) => {
    const edges = rawEdges.map(([coordinates, allowsVehicles], i) => ({
      edgeId: `edge-${String(i)}`,
      allowsVehicles,
      coordinates,
    }));
    const junctions = rawJunctions.map((p, i) => {
      const firstEdge = edges[i % Math.max(edges.length, 1)];
      const position =
        junctionsOnVertices && firstEdge !== undefined
          ? (firstEdge.coordinates[0] as Position)
          : toIndexPosition(p);
      return { junctionId: `junction-${String(i)}`, position };
    });
    const bbox: [number, number, number, number] = [
      INDEX_ORIGIN_LON,
      INDEX_ORIGIN_LAT,
      INDEX_ORIGIN_LON + INDEX_SPAN_LATTICE / LATTICE,
      INDEX_ORIGIN_LAT + INDEX_SPAN_LATTICE / LATTICE,
    ];
    return buildFeatureIndex('net-synthetic', edges, junctions, bbox);
  });

/** Points inside the synthetic bbox: free, or snapped to a junction or edge vertex of `index`. */
export function lookupPointArbitrary(index: FeatureIndex): fc.Arbitrary<[number, number]> {
  const free = fc.tuple(indexLon, indexLat).map((p): [number, number] => {
    const pos = toIndexPosition(p);
    return [pos[0], pos[1]];
  });
  const vertices: Position[] = [
    ...index.junctions.map((j) => j.position),
    ...index.edges.flatMap((e) => [...e.coordinates]),
  ];
  if (vertices.length === 0) return free;
  const near = fc
    .tuple(
      fc.nat({ max: vertices.length - 1 }),
      fc.integer({ min: -40, max: 40 }),
      fc.integer({ min: -40, max: 40 }),
    )
    .map(([i, dLon, dLat]): [number, number] => {
      const v = vertices[i] as Position;
      const [minLon, minLat, maxLon, maxLat] = index.bboxWgs84;
      return [
        Math.min(maxLon, Math.max(minLon, v[0] + dLon / LATTICE)),
        Math.min(maxLat, Math.max(minLat, v[1] + dLat / LATTICE)),
      ];
    });
  return fc.oneof(free, near);
}

// ---- Zone_Edge_Deriver test support (tasks 4.2 / 4.3) ----------------------------------------

/** Oracle on-boundary radius: 1e-4 m. Float noise is ~1e-7 m; the nearest lattice neighbour is ~1 m. */
const ORACLE_BOUNDARY_METERS = 1e-4;

/**
 * Independent OUTSIDE decision for the oracle. ON_BOUNDARY is decided by metric point-to-segment
 * distance against every ring side (never by `pointInPolygon`'s own boundary test); only points
 * clearly away from every side fall back on `pointInPolygon` for the inside/outside parity.
 */
function oracleOutside(point: Position, polygon: Polygon): boolean {
  for (const ring of polygon.coordinates) {
    for (let i = 0; i + 1 < ring.length; i += 1) {
      const d = pointToSegmentDistanceMeters(point, ring[i] as Position, ring[i + 1] as Position);
      if (d <= ORACLE_BOUNDARY_METERS) return false;
    }
  }
  return pointInPolygon(point, polygon) === 'OUTSIDE';
}

/**
 * Test oracle for Property 19. Checks every vertex and every segment piece against every ring
 * edge of the polygon, with no grid and no bounding-box prefilter. A polyline is within when each
 * vertex is inside or on the polygon, no segment properly crosses a ring, and the midpoint of
 * each piece between consecutive touching points is inside or on the polygon.
 */
export function bruteForceWithin(polyline: readonly Position[], polygon: Polygon): boolean {
  if (polyline.length === 0 || polygon.coordinates.length === 0) return false;
  if (polyline.some((vertex) => oracleOutside(vertex, polygon))) return false;
  for (let i = 0; i + 1 < polyline.length; i += 1) {
    const a = polyline[i] as Position;
    const b = polyline[i + 1] as Position;
    const cuts: { t: number; point: Position }[] = [];
    for (const ring of polygon.coordinates) {
      for (const crossing of segmentCrossings([a, b], ring)) {
        if (crossing.kind === 'PROPER') return false;
        cuts.push({ t: crossing.t, point: crossing.point });
      }
    }
    cuts.sort((x, y) => x.t - y.t);
    const chain = [a, ...cuts.map((c) => c.point), b];
    for (let k = 0; k + 1 < chain.length; k += 1) {
      const p = chain[k] as Position;
      const q = chain[k + 1] as Position;
      if (p[0] === q[0] && p[1] === q[1]) continue;
      if (oracleOutside([(p[0] + q[0]) / 2, (p[1] + q[1]) / 2], polygon)) return false;
    }
  }
  return true;
}

/** Zone coordinates are integer "half units" of 5 lattice steps (5e-5°) from a fixed origin. */
const ZONE_BASE_LATTICE = 200;
const ZONE_UNIT_LATTICE = 5;
const ZONE_BBOX: [number, number, number, number] = [-117, 32.5, -116.99, 32.51];

type Cell = readonly [number, number];

function zonePosition([x, y]: Cell): Position {
  return [
    INDEX_ORIGIN_LON + (ZONE_BASE_LATTICE + ZONE_UNIT_LATTICE * x) / LATTICE,
    INDEX_ORIGIN_LAT + (ZONE_BASE_LATTICE + ZONE_UNIT_LATTICE * y) / LATTICE,
  ];
}

const gridOrigin = fc.tuple(fc.integer({ min: 0, max: 4 }), fc.integer({ min: 0, max: 4 }));

function rectRing(x: number, y: number, w: number, h: number): Cell[] {
  return [
    [x, y],
    [x + w, y],
    [x + w, y + h],
    [x, y + h],
    [x, y],
  ];
}

/** Rings in grid cells (each cell is two half units). Every shape is a simple polygon. */
const zoneRingsArbitrary: fc.Arbitrary<Cell[][]> = fc.oneof(
  // rectangle
  fc
    .tuple(gridOrigin, fc.integer({ min: 1, max: 8 }), fc.integer({ min: 1, max: 8 }))
    .map(([[x, y], w, h]) => [rectRing(x, y, w, h)]),
  // triangle
  fc
    .tuple(gridOrigin, fc.integer({ min: 1, max: 8 }), fc.integer({ min: 1, max: 8 }))
    .map(([[x, y], w, h]): Cell[][] => [
      [
        [x, y],
        [x + w, y],
        [x, y + h],
        [x, y],
      ],
    ]),
  // diamond
  fc.tuple(gridOrigin, fc.integer({ min: 1, max: 4 })).map(([[x, y], r]): Cell[][] => [
    [
      [x + r, y],
      [x + 2 * r, y + r],
      [x + r, y + 2 * r],
      [x, y + r],
      [x + r, y],
    ],
  ]),
  // L shape (one reflex vertex)
  fc
    .tuple(
      gridOrigin,
      fc.integer({ min: 2, max: 8 }),
      fc.integer({ min: 2, max: 8 }),
      fc.nat(),
      fc.nat(),
    )
    .map(([[x, y], w, h, a, b]): Cell[][] => {
      const w1 = 1 + (a % (w - 1));
      const h1 = 1 + (b % (h - 1));
      return [
        [
          [x, y],
          [x + w, y],
          [x + w, y + h1],
          [x + w1, y + h1],
          [x + w1, y + h],
          [x, y + h],
          [x, y],
        ],
      ];
    }),
  // rectangle with a rectangular hole
  fc
    .tuple(
      gridOrigin,
      fc.integer({ min: 4, max: 8 }),
      fc.integer({ min: 4, max: 8 }),
      fc.nat(),
      fc.nat(),
      fc.nat(),
      fc.nat(),
    )
    .map(([[x, y], w, h, a, b, c, d]): Cell[][] => {
      const hx = 1 + (a % (w - 2));
      const hw = 1 + (b % (w - 1 - hx));
      const hy = 1 + (c % (h - 2));
      const hh = 1 + (d % (h - 1 - hy));
      return [rectRing(x, y, w, h), [...rectRing(x + hx, y + hy, hw, hh)].reverse()];
    }),
);

/**
 * Simple Internal_Zone polygons on the 1e-5° lattice: convex and concave, with and without holes,
 * in either ring orientation.
 */
export const zonePolygonArbitrary: fc.Arbitrary<Polygon> = fc
  .tuple(zoneRingsArbitrary, fc.boolean())
  .map(([rings, reverse]) => ({
    type: 'Polygon' as const,
    coordinates: rings.map((ring, i) => {
      const doubled = ring.map(([x, y]): Cell => [2 * x, 2 * y]);
      return (i === 0 && reverse ? [...doubled].reverse() : doubled).map(zonePosition);
    }),
  }));

function edgeSetArbitrary(polygon: Polygon): fc.Arbitrary<FeatureIndex> {
  const toCell = (p: Position): Cell => [
    Math.round(((p[0] - INDEX_ORIGIN_LON) * LATTICE - ZONE_BASE_LATTICE) / ZONE_UNIT_LATTICE),
    Math.round(((p[1] - INDEX_ORIGIN_LAT) * LATTICE - ZONE_BASE_LATTICE) / ZONE_UNIT_LATTICE),
  ];
  const cells: Cell[] = polygon.coordinates.flatMap((ring) => ring.map(toCell));
  const xs = cells.map((c) => c[0]);
  const ys = cells.map((c) => c[1]);
  const free = fc.tuple(
    fc.integer({ min: Math.min(...xs) - 4, max: Math.max(...xs) + 4 }),
    fc.integer({ min: Math.min(...ys) - 4, max: Math.max(...ys) + 4 }),
  );
  const vertex = fc.constantFrom(...cells);
  const ringSegments: [Cell, Cell][] = [];
  for (const ring of polygon.coordinates) {
    const ringCells = ring.map(toCell);
    for (let i = 0; i + 1 < ringCells.length; i += 1) {
      ringSegments.push([ringCells[i] as Cell, ringCells[i + 1] as Cell]);
    }
  }
  const ringSegment = fc.constantFrom(...ringSegments);
  const polyline: fc.Arbitrary<Cell[]> = fc.oneof(
    { weight: 4, arbitrary: fc.array(fc.oneof(free, vertex), { minLength: 2, maxLength: 4 }) },
    // lies on a polygon edge: collinear and overlapping, or leaving through a vertex
    { weight: 1, arbitrary: ringSegment.map(([a, b]): Cell[] => [a, b]) },
    {
      weight: 1,
      arbitrary: ringSegment.map(([a, b]): Cell[] => [a, [2 * b[0] - a[0], 2 * b[1] - a[1]]]),
    },
    {
      weight: 1,
      arbitrary: ringSegment.map(([a, b]): Cell[] => [[2 * a[0] - b[0], 2 * a[1] - b[1]], b]),
    },
  );
  const allowsVehicles = fc.oneof(
    { weight: 4, arbitrary: fc.constant(true) },
    { weight: 1, arbitrary: fc.constant(false) },
  );
  return fc.array(fc.tuple(polyline, allowsVehicles), { minLength: 0, maxLength: 12 }).map((raw) =>
    buildFeatureIndex(
      'net-zone',
      raw.map(([cellsOfEdge, vehicles], i) => ({
        edgeId: `edge-${String(i)}`,
        allowsVehicles: vehicles,
        coordinates: cellsOfEdge.map(zonePosition),
      })),
      [],
      ZONE_BBOX,
    ),
  );
}

/**
 * A zone polygon and a Feature_Index of edges around it: inside, crossing, touching, collinear
 * with a ring edge, through reflex vertices, and with `allowsVehicles` true or false.
 */
export const zoneScenarioArbitrary: fc.Arbitrary<{ polygon: Polygon; index: FeatureIndex }> =
  zonePolygonArbitrary.chain((polygon) =>
    edgeSetArbitrary(polygon).map((index) => ({ polygon, index })),
  );

// ---- Zone_Validator test support (tasks 4.5 to 4.7) -------------------------------------------

export interface ScenarioZoneFeature {
  type: 'Feature';
  geometry: Polygon;
  properties: {
    zoneId: string;
    name: string;
    kind: 'INTERNAL' | 'SURROUNDING';
    gatewayEdgeIds: string[];
  };
}

/** A zone set the Zone_Validator must accept, with the network it is validated against. */
export interface ZoneSetScenario {
  features: ScenarioZoneFeature[];
  studyArea: AxisAlignedBox;
  box: BoxExtent;
  networkIdIndex: NetworkIdIndex;
  featureIndex: FeatureIndex;
  gatewayToleranceMeters: number;
}

/** The study area is 1000 × 1000 lattice steps (about 0.93 km × 1.11 km) from this corner. */
const SCENARIO_BOX_LATTICE = 1_000;
const scenarioLon = (x: number): number => INDEX_ORIGIN_LON + x / LATTICE;
const scenarioLat = (y: number): number => INDEX_ORIGIN_LAT + y / LATTICE;
const scenarioPoint = (x: number, y: number): Position => [scenarioLon(x), scenarioLat(y)];
/** Exported so tests can place defects relative to the exact box edges. */
export const SCENARIO_FAR_EDGE_ID = 'far-edge';
const SCENARIO_INDEX_BBOX: [number, number, number, number] = [-117.04, 32.49, -116.96, 32.52];

const SIDES = ['W', 'E', 'S', 'N'] as const;
type Side = (typeof SIDES)[number];

function surroundingRing(
  side: Side,
  gap: number,
  width: number,
  c1: number,
  c2: number,
): Position[] {
  const full = SCENARIO_BOX_LATTICE;
  const [x0, x1, y0, y1] =
    side === 'W'
      ? [-width, -gap, -c1, full + c2]
      : side === 'E'
        ? [full + gap, full + width, -c1, full + c2]
        : side === 'S'
          ? [-c1, full + c2, -width, -gap]
          : [-c1, full + c2, full + gap, full + width];
  return [
    scenarioPoint(x0, y0),
    scenarioPoint(x1, y0),
    scenarioPoint(x1, y1),
    scenarioPoint(x0, y1),
    scenarioPoint(x0, y0),
  ];
}

/** A Gateway_Edge lying `d` lattice steps outside one side of the box, never crossing it. */
function gatewayPolyline(side: Side, along: number, d: number, len: number): Position[] {
  const full = SCENARIO_BOX_LATTICE;
  switch (side) {
    case 'W':
      return [scenarioPoint(-d - len, along), scenarioPoint(-d, along)];
    case 'E':
      return [scenarioPoint(full + d, along), scenarioPoint(full + d + len, along)];
    case 'S':
      return [scenarioPoint(along, -d - len), scenarioPoint(along, -d)];
    case 'N':
      return [scenarioPoint(along, full + d), scenarioPoint(along, full + d + len)];
  }
}

const surroundingSpecArbitrary = fc.record({
  side: fc.constantFrom(...SIDES),
  gap: fc.oneof(fc.constant(0), fc.integer({ min: 1, max: 20 })),
  width: fc.integer({ min: 100, max: 2_000 }),
  c1: fc.integer({ min: 0, max: 200 }),
  c2: fc.integer({ min: 0, max: 200 }),
  reverseRing: fc.boolean(),
  reverseIds: fc.boolean(),
  gateways: fc.array(
    fc.record({
      along: fc.integer({ min: 0, max: SCENARIO_BOX_LATTICE }),
      d: fc.integer({ min: 0, max: 10 }),
      len: fc.integer({ min: 5, max: 50 }),
    }),
    { minLength: 1, maxLength: 3 },
  ),
});

/**
 * One edge guaranteed to lie within `polygon`: the first side of the outer ring, axis-parallel or
 * diagonal (a side is on the polygon boundary, which counts as within).
 */
function anchorPolyline(polygon: Polygon): Position[] {
  const ring = polygon.coordinates[0] as Position[];
  return [ring[0] as Position, ring[1] as Position];
}

/**
 * Zone sets the Zone_Validator accepts by construction: 1 to 3 Internal_Zones from the Property 19
 * polygon generators with the edges of `zoneScenarioArbitrary` plus one anchor edge inside them, and 1 to 3 Surrounding_Zones on any side of the box (touching it or not) with 1 to 3
 * generated Gateway_Edges within 10 lattice steps (under 10 m) of the box ring. The index also
 * holds `SCENARIO_FAR_EDGE_ID`, an edge about 2.7 km from the box, for distant-gateway defects.
 */
export const zoneSetScenarioArbitrary: fc.Arbitrary<ZoneSetScenario> = fc
  .tuple(
    fc.array(zoneScenarioArbitrary, { minLength: 1, maxLength: 3 }),
    fc.array(surroundingSpecArbitrary, { minLength: 1, maxLength: 3 }),
  )
  .map(([internals, surroundings]) => {
    const extent: BoxExtent = {
      west: scenarioLon(0),
      east: scenarioLon(SCENARIO_BOX_LATTICE),
      south: scenarioLat(0),
      north: scenarioLat(SCENARIO_BOX_LATTICE),
    };
    const features: ScenarioZoneFeature[] = [];
    const edges: { edgeId: string; allowsVehicles: boolean; coordinates: Position[] }[] = [];
    internals.forEach(({ polygon, index }, k) => {
      for (const e of index.edges) {
        edges.push({
          edgeId: `z${String(k)}-${e.edgeId}`,
          allowsVehicles: e.allowsVehicles,
          coordinates: [...e.coordinates],
        });
      }
      edges.push({
        edgeId: `z${String(k)}-anchor`,
        allowsVehicles: true,
        coordinates: anchorPolyline(polygon),
      });
      features.push({
        type: 'Feature',
        geometry: polygon,
        properties: {
          zoneId: `zone-${String(features.length)}`,
          name: `Zona Río ${String(features.length)}`,
          kind: 'INTERNAL',
          gatewayEdgeIds: [],
        },
      });
    });
    surroundings.forEach((spec, k) => {
      const ids: string[] = [];
      spec.gateways.forEach((g, i) => {
        const edgeId = `s${String(k)}-gw${String(i)}`;
        ids.push(edgeId);
        edges.push({
          edgeId,
          allowsVehicles: true,
          coordinates: gatewayPolyline(spec.side, g.along, g.d, g.len),
        });
      });
      const ring = surroundingRing(spec.side, spec.gap, spec.width, spec.c1, spec.c2);
      features.push({
        type: 'Feature',
        geometry: {
          type: 'Polygon',
          coordinates: [spec.reverseRing ? [...ring].reverse() : ring],
        },
        properties: {
          zoneId: `zone-${String(features.length)}`,
          name: `Zona Río ${String(features.length)}`,
          kind: 'SURROUNDING',
          gatewayEdgeIds: spec.reverseIds ? [...ids].reverse() : ids,
        },
      });
    });
    edges.push({
      edgeId: SCENARIO_FAR_EDGE_ID,
      allowsVehicles: true,
      coordinates: [scenarioPoint(-3_000, 500), scenarioPoint(-2_900, 500)],
    });
    return {
      features,
      studyArea: { type: 'Polygon', coordinates: [boxRing(extent)] },
      box: extent,
      networkIdIndex: {
        schemaVersion: '1.0.0',
        networkRevisionId: 'net-zone',
        edgeIds: edges.map((e) => e.edgeId),
        junctionIds: [],
        signalizedJunctionIds: [],
        transitStopIds: [],
        transitRouteIds: [],
      },
      featureIndex: buildFeatureIndex('net-zone', edges, [], SCENARIO_INDEX_BBOX),
      gatewayToleranceMeters: 15,
    };
  });

// ---- TAZ writer and parser test support (task 4.10) --------------------------------------------

/**
 * A `SumoId` (printable ASCII 0x21..0x7E except `/`, 1 to 20 characters), weighted towards the five
 * XML-special characters `&`, `<`, `>`, `"` and `'` and the entity-like fragments `&amp;` and `&#38;`.
 */
export const sumoIdArbitrary: fc.Arbitrary<string> = fc
  .array(
    fc.oneof(
      { weight: 3, arbitrary: fc.constantFrom('&', '<', '>', '"', "'") },
      { weight: 1, arbitrary: fc.constantFrom('&amp;', '&#38;', '&lt;', ']]>') },
      {
        weight: 4,
        arbitrary: fc
          .integer({ min: 0x21, max: 0x7e })
          .filter((code) => code !== 0x2f)
          .map((code) => String.fromCharCode(code)),
      },
    ),
    { minLength: 1, maxLength: 6 },
  )
  .map((parts) => parts.join('').slice(0, 20));
