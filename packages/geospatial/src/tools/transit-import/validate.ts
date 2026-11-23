// Validation gates over normalized candidates. A route that fails an error gate is moved to
// `skipped` with a stable reason; a softer problem is a warning and the route stays.
import { pointToSegmentDistanceMeters, type LonLat } from '../../metric.js';
import type { RouteCandidate } from './normalize.js';
import type { BBox, RouteWarning, SkippedRoute, TransitRouteFeature } from './types.js';

export const DEFAULT_MAX_JOIN_GAP_METERS = 50;
export const DEFAULT_MAX_STOP_DISTANCE_METERS = 100;

export interface ValidateOptions {
  /** Every line and stop coordinate must lie inside (inclusive). */
  readonly bounds: BBox;
  readonly maxJoinGapMeters?: number;
  readonly maxStopDistanceMeters?: number;
  /** Set false for sources that carry no stops at all (KML), so every route is not flagged. */
  readonly warnOnNoStops?: boolean;
}

export interface ValidationResult {
  readonly features: TransitRouteFeature[];
  readonly skipped: SkippedRoute[];
  readonly warnings: RouteWarning[];
}

export function insideBounds(p: LonLat, bounds: BBox): boolean {
  return (
    Number.isFinite(p[0]) &&
    Number.isFinite(p[1]) &&
    p[0] >= bounds[0] &&
    p[0] <= bounds[2] &&
    p[1] >= bounds[1] &&
    p[1] <= bounds[3]
  );
}

/** Distance in metres from `p` to the nearest segment of `line`. */
export function distanceToLineMeters(p: LonLat, line: readonly LonLat[]): number {
  let best = Number.POSITIVE_INFINITY;
  for (let i = 0; i + 1 < line.length; i += 1) {
    best = Math.min(
      best,
      pointToSegmentDistanceMeters(p, line[i] as LonLat, line[i + 1] as LonLat),
    );
  }
  return best;
}

export function validateCandidates(
  candidates: readonly RouteCandidate[],
  options: ValidateOptions,
): ValidationResult {
  const maxGap = options.maxJoinGapMeters ?? DEFAULT_MAX_JOIN_GAP_METERS;
  const maxStop = options.maxStopDistanceMeters ?? DEFAULT_MAX_STOP_DISTANCE_METERS;
  const out: ValidationResult = { features: [], skipped: [], warnings: [] };
  const seen = new Set<string>();

  for (const { feature, joinGapsMeters } of candidates) {
    const p = feature.properties;
    const id = p.routeId;
    const skip = (reason: SkippedRoute['reason'], detail: string): void => {
      out.skipped.push({ routeId: id, reason, detail });
    };

    if (seen.has(id)) {
      skip('DUPLICATE_ROUTE_ID', 'a route with this id was already accepted; this copy is ignored');
      continue;
    }
    const line = feature.geometry.coordinates;
    const outsideLine = line.filter((c) => !insideBounds(c, options.bounds)).length;
    const outsideStops = p.stops.filter((s) => !insideBounds(s.position, options.bounds)).length;
    if (outsideLine + outsideStops > 0) {
      skip(
        'OUT_OF_BOUNDS',
        `${String(outsideLine)} line point(s) and ${String(outsideStops)} stop(s) outside bounds`,
      );
      continue;
    }
    const worstGap = joinGapsMeters.reduce((a, b) => Math.max(a, b), 0);
    if (worstGap > maxGap) {
      skip(
        'DISCONNECTED_GEOMETRY',
        `${String(joinGapsMeters.length)} gap(s) between member ways, largest ${worstGap.toFixed(1)} m (limit ${String(maxGap)} m)`,
      );
      continue;
    }

    seen.add(id);
    out.features.push(feature);
    const warn = (code: RouteWarning['code'], detail: string): void => {
      out.warnings.push({ routeId: id, code, detail });
    };
    if (p.stops.length === 0 && options.warnOnNoStops !== false)
      warn('NO_STOPS', 'relation has no stop members');
    const stopIds = new Set<string>();
    for (const s of p.stops) {
      if (stopIds.has(s.stopId)) warn('DUPLICATE_STOP', `stop ${s.stopId} appears more than once`);
      stopIds.add(s.stopId);
      const d = distanceToLineMeters(s.position, line);
      if (d > maxStop) {
        warn(
          'STOP_FAR_FROM_LINE',
          `stop ${s.stopId} is ${d.toFixed(0)} m from the line (limit ${String(maxStop)} m)`,
        );
      }
    }
  }
  return out;
}
