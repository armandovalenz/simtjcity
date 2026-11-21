// Demand_Draft (Requirements 21.2, 22.6 to 22.8, 22.21). Pure: no React, no DOM, no network (ED-7).
import type {
  CreateDemandBuildRequest,
  DemandOdInputs,
  OdCell,
  TimeProfile,
  TrafficInput,
} from '@simtj/contracts';
import { DEFAULT_TIME_PROFILE } from './time-profile';

/** `rowKey` is UI-only identity for React lists; it never leaves the browser (22.21). */
export interface OdRow {
  readonly rowKey: string;
  readonly cell: OdCell;
}

export interface DemandDraft {
  readonly zoneSetRevisionId: string;
  readonly trafficInputs: readonly TrafficInput[];
  readonly rows: readonly OdRow[];
  readonly timeProfile: TimeProfile;
  readonly seed: number;
}

export { DEFAULT_TIME_PROFILE };

function copyProfile(t: TimeProfile): TimeProfile {
  return {
    timeWindow: { startSeconds: t.timeWindow.startSeconds, endSeconds: t.timeWindow.endSeconds },
    sliceSeconds: t.sliceSeconds,
    sliceShares: [...t.sliceShares],
  };
}

/**
 * The draft starts from the stored `odInputs` when they belong to the same zone set revision, and
 * otherwise from no Traffic_Inputs, no cells and the default profile (21.2).
 */
export function initialDemandDraft(i: {
  readonly zoneSetRevisionId: string;
  readonly odInputs: DemandOdInputs | null;
  readonly odInputsZoneSet: string | null;
  readonly seed: number;
}): DemandDraft {
  const odInputs = i.odInputsZoneSet === i.zoneSetRevisionId ? i.odInputs : null;
  if (odInputs === null) {
    return {
      zoneSetRevisionId: i.zoneSetRevisionId,
      trafficInputs: [],
      rows: [],
      timeProfile: copyProfile(DEFAULT_TIME_PROFILE),
      seed: i.seed,
    };
  }
  return {
    zoneSetRevisionId: i.zoneSetRevisionId,
    trafficInputs: odInputs.trafficInputs.map((t) => ({ ...t })),
    rows: odInputs.odMatrix.map((cell, k) => ({ rowKey: `row-${String(k)}`, cell: { ...cell } })),
    timeProfile: copyProfile(odInputs.timeProfile),
    seed: i.seed,
  };
}

/** Exactly the five request fields, in row order and without `rowKey` (22.21). */
export function toCreateDemandBuildRequest(d: DemandDraft): CreateDemandBuildRequest {
  return {
    zoneSetRevisionId: d.zoneSetRevisionId,
    trafficInputs: d.trafficInputs.map((t) => ({
      edgeId: t.edgeId,
      zoneId: t.zoneId,
      direction: t.direction,
    })),
    odMatrix: d.rows.map((r) => ({
      originZoneId: r.cell.originZoneId,
      destinationZoneId: r.cell.destinationZoneId,
      vehicleClass: r.cell.vehicleClass,
      vehiclesPerHour: r.cell.vehiclesPerHour,
    })),
    timeProfile: copyProfile(d.timeProfile),
    seed: d.seed,
  };
}
