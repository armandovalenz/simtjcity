// Per-class totals of the OD table (Requirement 22.18). Pure: no React, no DOM, no network (ED-7).
import {
  VEHICLE_CLASSES,
  type OdMatrix,
  type TimeProfile,
  type VehicleClass,
} from '@simtj/contracts';
import { cellTripTotal } from './time-profile';

export interface ClassTotal {
  readonly vehicleClass: VehicleClass;
  readonly vehiclesPerHour: number;
  /** `null` when the window is not a multiple of an hour, so no whole trip count exists. */
  readonly trips: number | null;
}

/** One entry per Vehicle_Class that has a cell, in enum order. */
export function classTotals(
  odMatrix: Readonly<OdMatrix>,
  timeProfile: TimeProfile,
): readonly ClassTotal[] {
  const out: ClassTotal[] = [];
  for (const vehicleClass of VEHICLE_CLASSES) {
    const cells = odMatrix.filter((c) => c.vehicleClass === vehicleClass);
    if (cells.length === 0) continue;
    let vehiclesPerHour = 0;
    let trips: number | null = 0;
    for (const cell of cells) {
      vehiclesPerHour += cell.vehiclesPerHour;
      const cellTrips = cellTripTotal(cell.vehiclesPerHour, timeProfile);
      trips = trips === null || cellTrips === null ? null : trips + cellTrips;
    }
    out.push({ vehicleClass, vehiclesPerHour, trips });
  }
  return out;
}
