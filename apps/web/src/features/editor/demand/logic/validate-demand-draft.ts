// Demand_Draft_Validator (Requirements 21.8, 22.10 to 22.16, 22.37; design "Demand"). Pure: no
// React, no DOM, no network (ED-7). Two layers, in the order the shared fixtures assume:
//
//  1. Schema layer: `parseContract('CreateDemandBuildRequest', draft)`. When it rejects, only
//     schema issues are returned and the builder layer does not run. A `bus` cell is therefore
//     always a schema-layer error (`OD_BUS_NOT_ALLOWED` by field code), alone or with other
//     defects (ED-16).
//  2. Builder layer: checks 1 and 3 to 13 of the synthetic-demand `validate_semantics`, in that
//     order, returning every issue found. Checks 2 and 14 need server limits and are reported by
//     the server through 22.24 and 22.25.
import {
  SLICE_SHARE_SUM_TOLERANCE,
  VEHICLE_CLASSES,
  parseContract,
  type CreateDemandBuildRequest,
  type TimeProfile,
  type ZoneSet,
} from '@simtj/contracts';
import type { LocalMessageKey } from '../../i18n/editor-messages';
import { DEFAULT_TIME_PROFILE, sliceCount } from './time-profile';

export type DemandIssueCode =
  | 'VALIDATION_ERROR'
  | 'OD_BUS_NOT_ALLOWED'
  | 'OD_UNKNOWN_ZONE'
  | 'OD_SURROUNDING_SELF_PAIR'
  | 'ZONE_HAS_NO_SOURCE'
  | 'ZONE_HAS_NO_SINK'
  | 'TRAFFIC_INPUT_NOT_GATEWAY';

export interface DemandIssue {
  readonly code: DemandIssueCode;
  readonly severity: 'ERROR';
  /** JSON Pointer into the request, the thing the fixtures compare. */
  readonly path: string;
  readonly messageKey: LocalMessageKey;
  readonly params: Readonly<Record<string, string>>;
  readonly affectedIds: readonly string[];
}

export interface DemandValidationOptions {
  /** `bicycle` is a P1 class; off by default (22.5). */
  readonly bicycleEnabled?: boolean;
  /** Street name for an edge ID in messages; the ID when absent. */
  readonly edgeName?: (edgeId: string) => string;
}

const SECONDS_PER_HOUR = 3600;
const SECONDS_PER_MINUTE = 60;
const ROW_PATH = /^\/odMatrix\/(\d+)(?:\/|$)/;

function issue(
  code: DemandIssueCode,
  path: string,
  messageKey: LocalMessageKey,
  params: Record<string, string> = {},
  affectedIds: readonly string[] = [],
): DemandIssue {
  return { code, severity: 'ERROR', path, messageKey, params, affectedIds };
}

function schemaIssueKey(path: string, code: DemandIssueCode, fieldCode: string): LocalMessageKey {
  if (code === 'OD_BUS_NOT_ALLOWED') return 'editor.demand.error.OD_BUS_NOT_ALLOWED';
  if (path.endsWith('/vehicleClass')) return 'editor.demand.error.vehicleClass';
  if (path.endsWith('/vehiclesPerHour')) return 'editor.demand.error.vehiclesPerHour';
  if (path === '/odMatrix' || (ROW_PATH.test(path) && fieldCode === 'DUPLICATE')) {
    return 'editor.demand.error.duplicateCell';
  }
  if (path.startsWith('/timeProfile/timeWindow')) return 'editor.demand.error.timeWindow';
  if (path.startsWith('/timeProfile/sliceShares')) return 'editor.demand.error.sliceShares';
  if (path.startsWith('/timeProfile')) return 'editor.demand.error.timeSlices';
  return 'editor.demand.error.other';
}

function rowParams(path: string): Record<string, string> {
  const match = ROW_PATH.exec(path);
  return match === null ? {} : { row: String(Number(match[1]) + 1) };
}

function timeProfileIssues(t: TimeProfile): DemandIssue[] {
  const out: DemandIssue[] = [];
  const length = t.timeWindow.endSeconds - t.timeWindow.startSeconds;
  // 1: the window is a positive whole number of hours.
  if (!(length > 0 && length % SECONDS_PER_HOUR === 0)) {
    out.push(
      issue('VALIDATION_ERROR', '/timeProfile/timeWindow', 'editor.demand.error.timeWindow'),
    );
  }
  // 3: the slice length divides the window.
  if (!(length > 0 && length % t.sliceSeconds === 0)) {
    out.push(issue('VALIDATION_ERROR', '/timeProfile', 'editor.demand.error.timeSlices'));
  }
  // 4: whole minutes (22.37).
  if (
    t.timeWindow.startSeconds % SECONDS_PER_MINUTE !== 0 ||
    t.sliceSeconds % SECONDS_PER_MINUTE !== 0
  ) {
    out.push(issue('VALIDATION_ERROR', '/timeProfile', 'editor.demand.error.wholeMinutes'));
  }
  // 5: one share per slice.
  const count = sliceCount(t);
  if (count !== null && t.sliceShares.length !== count) {
    out.push(
      issue('VALIDATION_ERROR', '/timeProfile/sliceShares', 'editor.demand.error.timeSlices'),
    );
  }
  // 6: no negative share, and the shares add up to 1.
  const sum = t.sliceShares.reduce((a, b) => a + b, 0);
  if (t.sliceShares.some((s) => s < 0) || Math.abs(sum - 1) > SLICE_SHARE_SUM_TOLERANCE) {
    out.push(
      issue('VALIDATION_ERROR', '/timeProfile/sliceShares', 'editor.demand.error.sliceShares'),
    );
  }
  return out;
}

/** Source and Sink_Edges of a zone, as the Demand_Builder's `effective_zones` derives them. */
function effectiveEdges(
  zone: ZoneSet['features'][number],
  inputs: CreateDemandBuildRequest['trafficInputs'],
): { sources: number; sinks: number } {
  if (zone.properties.kind === 'INTERNAL') {
    return {
      sources: zone.properties.sourceEdgeIds.length,
      sinks: zone.properties.sinkEdgeIds.length,
    };
  }
  const mine = inputs.filter((i) => i.zoneId === zone.properties.zoneId);
  return {
    sources: mine.filter((i) => i.direction === 'SOURCE' || i.direction === 'BOTH').length,
    sinks: mine.filter((i) => i.direction === 'SINK' || i.direction === 'BOTH').length,
  };
}

function builderIssues(
  request: CreateDemandBuildRequest,
  zoneSet: ZoneSet | null,
  opts: DemandValidationOptions,
): DemandIssue[] {
  const out: DemandIssue[] = [];
  out.push(...timeProfileIssues(request.timeProfile ?? DEFAULT_TIME_PROFILE));
  const zones = new Map((zoneSet?.features ?? []).map((f) => [f.properties.zoneId, f] as const));
  const edgeName = opts.edgeName ?? ((id: string) => id);

  // 7: the cell count fits zones² × classes.
  if (
    zoneSet !== null &&
    request.odMatrix.length > zones.size * zones.size * VEHICLE_CLASSES.length
  ) {
    out.push(issue('VALIDATION_ERROR', '/odMatrix', 'editor.demand.error.duplicateCell'));
  }

  const cells = request.odMatrix;
  const rowOf = (i: number): Record<string, string> => ({ row: String(i + 1) });

  // 8: origin, then destination, exists. Same check order as the builder, so the first issue of a
  // draft carries the code the builder reports as its top-level code.
  if (zoneSet !== null) {
    cells.forEach((cell, i) => {
      if (!zones.has(cell.originZoneId)) {
        out.push(
          issue(
            'OD_UNKNOWN_ZONE',
            `/odMatrix/${String(i)}/originZoneId`,
            'editor.demand.error.OD_UNKNOWN_ZONE',
            rowOf(i),
            [cell.originZoneId],
          ),
        );
      }
      if (!zones.has(cell.destinationZoneId)) {
        out.push(
          issue(
            'OD_UNKNOWN_ZONE',
            `/odMatrix/${String(i)}/destinationZoneId`,
            'editor.demand.error.OD_UNKNOWN_ZONE',
            rowOf(i),
            [cell.destinationZoneId],
          ),
        );
      }
    });
    // 9: one Surrounding_Zone on both ends.
    cells.forEach((cell, i) => {
      const origin = zones.get(cell.originZoneId);
      if (
        origin !== undefined &&
        origin.properties.kind === 'SURROUNDING' &&
        cell.originZoneId === cell.destinationZoneId
      ) {
        out.push(
          issue(
            'OD_SURROUNDING_SELF_PAIR',
            `/odMatrix/${String(i)}`,
            'editor.demand.error.OD_SURROUNDING_SELF_PAIR',
            rowOf(i),
            [cell.originZoneId],
          ),
        );
      }
    });
  }
  // 10: bicycle only where enabled.
  if (opts.bicycleEnabled !== true) {
    cells.forEach((cell, i) => {
      if (cell.vehicleClass === 'bicycle') {
        out.push(
          issue(
            'VALIDATION_ERROR',
            `/odMatrix/${String(i)}/vehicleClass`,
            'editor.demand.error.vehicleClass',
            rowOf(i),
          ),
        );
      }
    });
  }

  // 11: a Traffic_Input names a Gateway_Edge of a Surrounding_Zone.
  if (zoneSet !== null) {
    request.trafficInputs.forEach((input, k) => {
      const zone = zones.get(input.zoneId);
      const ok =
        zone !== undefined &&
        zone.properties.kind === 'SURROUNDING' &&
        zone.properties.gatewayEdgeIds.includes(input.edgeId);
      if (!ok) {
        out.push(
          issue(
            'TRAFFIC_INPUT_NOT_GATEWAY',
            `/trafficInputs/${String(k)}/edgeId`,
            'editor.demand.error.TRAFFIC_INPUT_NOT_GATEWAY',
            { edgeName: edgeName(input.edgeId), zoneName: zone?.properties.name ?? input.zoneId },
            [input.edgeId],
          ),
        );
      }
    });
    // 12 and 13: demand needs a source at the origin and a sink at the destination.
    cells.forEach((cell, i) => {
      const origin = zones.get(cell.originZoneId);
      if (
        cell.vehiclesPerHour > 0 &&
        origin !== undefined &&
        effectiveEdges(origin, request.trafficInputs).sources === 0
      ) {
        out.push(
          issue(
            'ZONE_HAS_NO_SOURCE',
            `/odMatrix/${String(i)}/originZoneId`,
            'editor.demand.error.ZONE_HAS_NO_SOURCE',
            { zoneName: origin.properties.name },
            [origin.properties.zoneId],
          ),
        );
      }
    });
    cells.forEach((cell, i) => {
      const destination = zones.get(cell.destinationZoneId);
      if (
        cell.vehiclesPerHour > 0 &&
        destination !== undefined &&
        effectiveEdges(destination, request.trafficInputs).sinks === 0
      ) {
        out.push(
          issue(
            'ZONE_HAS_NO_SINK',
            `/odMatrix/${String(i)}/destinationZoneId`,
            'editor.demand.error.ZONE_HAS_NO_SINK',
            { zoneName: destination.properties.name },
            [destination.properties.zoneId],
          ),
        );
      }
    });
  }
  return out;
}

/**
 * The Demand_Draft issues, `ERROR` only. `draft` is typed `unknown` so the schema layer can reject a
 * request the type system would refuse; `zoneSet` is `null` before an Active_Zone_Set is loaded, and
 * then the checks that need zones are skipped.
 */
export function validateDemandDraft(
  draft: unknown,
  zoneSet: ZoneSet | null,
  opts: DemandValidationOptions = {},
): readonly DemandIssue[] {
  const parsed = parseContract('CreateDemandBuildRequest', draft);
  if (!parsed.ok) {
    return parsed.issues.fieldErrors.map((fieldError) => {
      const code: DemandIssueCode =
        fieldError.code === 'OD_BUS_NOT_ALLOWED' ? 'OD_BUS_NOT_ALLOWED' : 'VALIDATION_ERROR';
      return issue(
        code,
        fieldError.path,
        schemaIssueKey(fieldError.path, code, fieldError.code),
        rowParams(fieldError.path),
      );
    });
  }
  return builderIssues(parsed.value, zoneSet, opts);
}
