// The compact read-only summary of the trips draft shown beside the dialog opener. Pure: no React,
// no DOM, no network (ED-7).
import type { TimeProfile } from '@simtj/contracts';
import type { OdRow } from './demand-draft';

export interface OdSummary {
  readonly rowCount: number;
  readonly vehiclesPerHour: number;
  /** Whole trips over the window (rounded); the figure is an assumption, never a measurement. */
  readonly trips: number;
  /** Window length in hours, at most two decimals. */
  readonly hours: number;
}

export function summarizeOd(rows: readonly OdRow[], profile: TimeProfile): OdSummary {
  const vehiclesPerHour = rows.reduce((sum, r) => sum + r.cell.vehiclesPerHour, 0);
  const seconds = Math.max(0, profile.timeWindow.endSeconds - profile.timeWindow.startSeconds);
  const hours = Number((seconds / 3600).toFixed(2));
  return {
    rowCount: rows.length,
    vehiclesPerHour,
    trips: Math.round((vehiclesPerHour * seconds) / 3600),
    hours,
  };
}
