// Types for the transit-import tool (first slice). Node-only build/ingest tool; never exported
// from the package barrel and never imported from browser code.
import type { LonLat } from '../../metric.js';

/** [west, south, east, north] in WGS84 degrees, same order as GeoJSON `bbox`. */
export type BBox = readonly [west: number, south: number, east: number, north: number];

export const TRANSIT_MODES = [
  'bus',
  'minibus',
  'share_taxi',
  'trolleybus',
  'tram',
  'train',
] as const;
export type TransitMode = (typeof TRANSIT_MODES)[number];

export interface OsmProvenance {
  readonly source: 'osm';
  readonly license: 'ODbL';
  readonly attribution: '© OpenStreetMap contributors';
  /** ISO 8601 time the data was retrieved (injected clock). */
  readonly retrievedAt: string;
}
/** A Google My Maps KML export. The publisher states no license, so `license` says so. */
export interface KmlProvenance {
  readonly source: 'google-my-maps-kml';
  readonly title: string;
  readonly mapId: string;
  /** ISO 8601. For a local file this is the file modification time (injected by the caller). */
  readonly retrievedAt: string;
  readonly license: string;
  readonly attribution: string;
  /** Caveat about the data's currency or reliability. */
  readonly note: string;
}
/** Discriminated on `source`; the OSM path only ever produces `OsmProvenance`. */
export type Provenance = OsmProvenance | KmlProvenance;

export interface TransitStop {
  /** OSM node id. */
  readonly stopId: string;
  readonly name: string | null;
  readonly ref: string | null;
  /** [lon, lat], WGS84. */
  readonly position: LonLat;
  /** Zero-based order of the stop in the relation. */
  readonly sequence: number;
  readonly role: string;
}

export interface TransitRouteProperties {
  /**
   * OSM: `osm-route-<relationId>`, matching BASE_TRANSIT_ROUTE_ID_PATTERN.
   * KML: `kml-<mapId>-<folderIndex>-<placemarkIndex>`, stable by document order.
   */
  readonly routeId: string;
  /** Present only for OSM-sourced routes. */
  readonly osmRelationId?: number;
  readonly mode: TransitMode;
  readonly name: string | null;
  readonly ref: string | null;
  readonly operator: string | null;
  readonly direction: string | null;
  readonly stops: readonly TransitStop[];
  readonly provenance: Provenance;
  /** KML only. Plain text from the placemark description (HTML and image URLs removed). */
  readonly description?: string | null;
  /** KML only. Raw text copied from the description, never parsed into numbers. */
  readonly scheduleText?: string | null;
  readonly fareText?: string | null;
  readonly destinationsText?: string | null;
}

export interface TransitRouteFeature {
  readonly type: 'Feature';
  readonly geometry: { readonly type: 'LineString'; readonly coordinates: LonLat[] };
  readonly properties: TransitRouteProperties;
}

export interface TransitRouteCollection {
  readonly type: 'FeatureCollection';
  readonly features: TransitRouteFeature[];
}

/** Stable skip reasons: a route that is not in the output is always listed with one of these. */
export type SkipReason =
  | 'NO_WAY_GEOMETRY'
  | 'GEOMETRY_TOO_SHORT'
  | 'UNSUPPORTED_MODE'
  | 'INVALID_COORDINATE'
  | 'OUT_OF_BOUNDS'
  | 'DISCONNECTED_GEOMETRY'
  | 'DUPLICATE_ROUTE_ID'
  | 'UNSUPPORTED_GEOMETRY';

export type WarningCode =
  | 'INCOMPLETE_MEMBER_GEOMETRY'
  | 'DUPLICATE_CONSECUTIVE_POINTS'
  | 'DUPLICATE_STOP'
  | 'STOP_FAR_FROM_LINE'
  | 'STOP_MISSING_POSITION'
  | 'NO_STOPS'
  | 'RING_CLOSED';

export interface SkippedRoute {
  readonly routeId: string;
  readonly reason: SkipReason;
  readonly detail: string;
}

export interface RouteWarning {
  readonly routeId: string;
  readonly code: WarningCode;
  readonly detail: string;
}

/** Raw Overpass JSON element subset the adapter reads. Unknown fields are ignored. */
export interface OverpassMember {
  readonly type: 'node' | 'way' | 'relation';
  readonly ref: number;
  readonly role?: string;
  readonly lat?: number;
  readonly lon?: number;
  readonly geometry?: ReadonlyArray<{ lat: number; lon: number } | null> | null;
}
export interface OverpassElement {
  readonly type: 'node' | 'way' | 'relation';
  readonly id: number;
  readonly lat?: number;
  readonly lon?: number;
  readonly tags?: Readonly<Record<string, string>>;
  readonly members?: readonly OverpassMember[];
}
export interface OverpassResponse {
  readonly elements: readonly OverpassElement[];
  readonly remark?: string;
}

/** A terminal, base or office drawn as a polygon in a KML map. Not a route and not a stop. */
export interface TerminalProperties {
  /** `kml-<mapId>-<folderIndex>-<placemarkIndex>`, same numbering as routes. */
  readonly terminalId: string;
  readonly name: string | null;
  readonly operator: string | null;
  readonly description: string | null;
  /** Area centroid of the outer ring, [lon, lat], WGS84. */
  readonly centroid: LonLat;
  readonly provenance: Provenance;
}
export interface TerminalFeature {
  readonly type: 'Feature';
  /** GeoJSON rings: the first is the outer boundary, closed. */
  readonly geometry: { readonly type: 'Polygon'; readonly coordinates: LonLat[][] };
  readonly properties: TerminalProperties;
}
export interface TerminalCollection {
  readonly type: 'FeatureCollection';
  readonly features: TerminalFeature[];
}
