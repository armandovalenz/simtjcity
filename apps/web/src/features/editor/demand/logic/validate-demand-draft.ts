// validateDemandDraft (2d-editor design "Demand", Requirements 21.8, 22.9 to 22.16, 22.37). Pure.
// Two layers, in the order the shared fixtures assume:
//  1. schema layer: `parseContract('CreateDemandBuildRequest', draft)`. On failure only schema
//     issues come back (a `bus` cell is always a schema-layer error, 22.12);
//  2. builder layer: synthetic-demand `validate_semantics` checks 1 and 3 to 13, in that order.
// Checks 2 (`maxDemandWindowSeconds`) and 14 (`maxDemandTrips`) need server limits the browser does
// not read; the server reports them and the Build step shows them.
import {
  SLICE_SHARE_SUM_TOLERANCE,
  VEHICLE_CLASSES,
  parseContract,
  type CreateDemandBuildRequest,
} from '@simtj/contracts';

export interface ZoneFacts {
  readonly zoneId: string;
  readonly kind: 'INTERNAL' | 'SURROUNDING';
  readonly gatewayEdgeIds: readonly string[];
  /** Server-derived edge lists. Absent when the browser cannot know them: checks 12 and 13 then skip. */
  readonly sourceEdgeIds?: readonly string[];
  readonly sinkEdgeIds?: readonly string[];
}

export type DemandIssueCode =
  | 'VALIDATION_ERROR'
  | 'OD_BUS_NOT_ALLOWED'
  | 'OD_UNKNOWN_ZONE'
  | 'OD_SURROUNDING_SELF_PAIR'
  | 'TRAFFIC_INPUT_NOT_GATEWAY'
  | 'ZONE_HAS_NO_SOURCE'
  | 'ZONE_HAS_NO_SINK';

export interface DemandIssue {
  readonly code: DemandIssueCode;
  readonly severity: 'ERROR';
  readonly path: string;
  readonly message: string;
  readonly affectedIds: readonly string[];
}

export interface ValidateOptions {
  readonly bicycleEnabled?: boolean;
}

const issue = (
  code: DemandIssueCode,
  path: string,
  message: string,
  affectedIds: readonly string[] = [],
): DemandIssue => ({ code, severity: 'ERROR', path, message, affectedIds });

function effectiveEdges(
  zone: ZoneFacts,
  inputs: CreateDemandBuildRequest['trafficInputs'],
  direction: 'source' | 'sink',
): readonly string[] | null {
  if (zone.kind === 'INTERNAL') {
    const own = direction === 'source' ? zone.sourceEdgeIds : zone.sinkEdgeIds;
    return own ?? null;
  }
  const wanted = direction === 'source' ? 'SOURCE' : 'SINK';
  return inputs
    .filter((i) => i.zoneId === zone.zoneId && (i.direction === wanted || i.direction === 'BOTH'))
    .map((i) => i.edgeId);
}

export function validateDemandDraft(
  draft: CreateDemandBuildRequest,
  zones: readonly ZoneFacts[],
  opts: ValidateOptions = {},
): readonly DemandIssue[] {
  const parsed = parseContract('CreateDemandBuildRequest', draft);
  if (!parsed.ok) {
    return parsed.issues.fieldErrors.map((f) =>
      issue(
        f.code === 'OD_BUS_NOT_ALLOWED' ? 'OD_BUS_NOT_ALLOWED' : 'VALIDATION_ERROR',
        f.path,
        f.message,
      ),
    );
  }
  const out: DemandIssue[] = [];
  const t = draft.timeProfile ?? null;
  if (t !== null) {
    const window = t.timeWindow.endSeconds - t.timeWindow.startSeconds;
    // 1
    if (window <= 0 || window % 3600 !== 0) {
      out.push(
        issue('VALIDATION_ERROR', '/timeProfile/timeWindow', 'The window is not whole hours.'),
      );
    }
    // 3
    const divides = window > 0 && window % t.sliceSeconds === 0;
    if (!divides) {
      out.push(issue('VALIDATION_ERROR', '/timeProfile', 'The slice does not divide the window.'));
    }
    // 4
    if (t.timeWindow.startSeconds % 60 !== 0 || t.sliceSeconds % 60 !== 0) {
      out.push(issue('VALIDATION_ERROR', '/timeProfile', 'Times must be whole minutes.'));
    }
    // 5
    if (divides && t.sliceShares.length !== window / t.sliceSeconds) {
      out.push(
        issue('VALIDATION_ERROR', '/timeProfile/sliceShares', 'Wrong number of slice shares.'),
      );
    }
    // 6
    const sum = t.sliceShares.reduce((a, b) => a + b, 0);
    if (t.sliceShares.some((s) => s < 0) || Math.abs(sum - 1) > SLICE_SHARE_SUM_TOLERANCE) {
      out.push(issue('VALIDATION_ERROR', '/timeProfile/sliceShares', 'Shares must add up to 1.'));
    }
  }
  // 7
  if (draft.odMatrix.length > zones.length * zones.length * VEHICLE_CLASSES.length) {
    out.push(issue('VALIDATION_ERROR', '/odMatrix', 'More cells than places allow.'));
  }
  const byId = new Map(zones.map((z) => [z.zoneId, z]));
  draft.odMatrix.forEach((cell, i) => {
    const origin = byId.get(cell.originZoneId);
    const destination = byId.get(cell.destinationZoneId);
    // 8
    if (origin === undefined) {
      out.push(
        issue('OD_UNKNOWN_ZONE', `/odMatrix/${String(i)}/originZoneId`, 'Unknown origin.', [
          cell.originZoneId,
        ]),
      );
    } else if (destination === undefined) {
      out.push(
        issue(
          'OD_UNKNOWN_ZONE',
          `/odMatrix/${String(i)}/destinationZoneId`,
          'Unknown destination.',
          [cell.destinationZoneId],
        ),
      );
    }
    // 9
    if (
      origin !== undefined &&
      destination !== undefined &&
      origin.kind === 'SURROUNDING' &&
      destination.kind === 'SURROUNDING' &&
      origin.zoneId === destination.zoneId
    ) {
      out.push(
        issue('OD_SURROUNDING_SELF_PAIR', `/odMatrix/${String(i)}`, 'Same outside place twice.', [
          origin.zoneId,
        ]),
      );
    }
    // 10
    if (cell.vehicleClass === 'bicycle' && opts.bicycleEnabled !== true) {
      out.push(
        issue('VALIDATION_ERROR', `/odMatrix/${String(i)}/vehicleClass`, 'Bicycles are off.'),
      );
    }
  });
  // 11
  draft.trafficInputs.forEach((input, k) => {
    const zone = byId.get(input.zoneId);
    if (
      zone === undefined ||
      zone.kind !== 'SURROUNDING' ||
      !zone.gatewayEdgeIds.includes(input.edgeId)
    ) {
      out.push(
        issue(
          'TRAFFIC_INPUT_NOT_GATEWAY',
          `/trafficInputs/${String(k)}/edgeId`,
          'Not a gateway road segment.',
          [input.edgeId],
        ),
      );
    }
  });
  // 12 and 13 skip cells with an unknown zone, and zones whose edge lists the browser cannot know.
  draft.odMatrix.forEach((cell, i) => {
    if (cell.vehiclesPerHour <= 0) return;
    const origin = byId.get(cell.originZoneId);
    const destination = byId.get(cell.destinationZoneId);
    if (origin === undefined || destination === undefined) return;
    const sources = effectiveEdges(origin, draft.trafficInputs, 'source');
    if (sources !== null && sources.length === 0) {
      out.push(
        issue('ZONE_HAS_NO_SOURCE', `/odMatrix/${String(i)}/originZoneId`, 'No source.', [
          origin.zoneId,
        ]),
      );
    }
    const sinks = effectiveEdges(destination, draft.trafficInputs, 'sink');
    if (sinks !== null && sinks.length === 0) {
      out.push(
        issue('ZONE_HAS_NO_SINK', `/odMatrix/${String(i)}/destinationZoneId`, 'No sink.', [
          destination.zoneId,
        ]),
      );
    }
  });
  return out;
}
