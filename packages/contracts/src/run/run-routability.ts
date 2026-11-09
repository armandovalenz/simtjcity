// Run-level pieces of the ResultManifest (simulation-lifecycle gaps A-03, A-13; DC-30):
// the routability report of one run, the vehicle counts, the stage timings and the
// measurements recorded on a Run. Kept in their own file so `run.ts` stays a thin
// composition of them.
//
// `RunRoutability` reuses the demand `RoutabilityCounts` and `PerClassRoutability`
// shapes, so `byVehicleClass` has one key per `VehicleClass` (never `bus`: transit buses
// come from transit lines, not from demand). It has no `unroutableTripIds`; the IDs live
// in the `UnroutableTrips` document. The balance rules are those of RF-25.
import { z } from 'zod';
import { VEHICLE_CLASSES } from '../demand/vehicle-class.js';
import { PerClassRoutabilitySchema } from '../demand/demand-builds.js';
import { boundedInt, boundedNumber } from '../primitives/bounded.js';
import { addRefinementIssue } from '../primitives/refinement.js';

export const RunRoutabilitySchema = z.strictObject({
  requestedTrips: boundedInt(0, 'MAX_TRIP_COUNT'),
  routedTrips: boundedInt(0, 'MAX_TRIP_COUNT'),
  unroutableTrips: boundedInt(0, 'MAX_TRIP_COUNT'),
  byVehicleClass: PerClassRoutabilitySchema,
});
export type RunRoutability = z.infer<typeof RunRoutabilitySchema>;

/** Vehicle counts from the last `summary` step, plus the transit buses that arrived (11.7). */
export const VehicleCountsSchema = z.strictObject({
  inserted: boundedInt(0, 'MAX_TRIP_COUNT'),
  arrived: boundedInt(0, 'MAX_TRIP_COUNT'),
  running: boundedInt(0, 'MAX_TRIP_COUNT'),
  waiting: boundedInt(0, 'MAX_TRIP_COUNT'),
  arrivedTransitBuses: boundedInt(0, 'MAX_TRIP_COUNT'),
});
export type VehicleCounts = z.infer<typeof VehicleCountsSchema>;

/** Wall-clock seconds spent in each runner stage. */
export const StageTimingsSchema = z.strictObject({
  patchApplySeconds: boundedNumber(0, 'MAX_RUN_RUNTIME_SECONDS'),
  rerouteSeconds: boundedNumber(0, 'MAX_RUN_RUNTIME_SECONDS'),
  simulationSeconds: boundedNumber(0, 'MAX_RUN_RUNTIME_SECONDS'),
  uploadSeconds: boundedNumber(0, 'MAX_RUN_RUNTIME_SECONDS'),
});
export type StageTimings = z.infer<typeof StageTimingsSchema>;

/**
 * `Run.measurements` (17.1, 17.2): wall-clock and queue seconds, and an estimated cost.
 * `costIsEstimate` is the literal `true`, so a cost is never presented as billed.
 * `estimatedCostUsd` is omitted when prices were unavailable.
 */
export const RunMeasurementsSchema = z.strictObject({
  wallClockSeconds: boundedNumber(0, 'MAX_RUN_RUNTIME_SECONDS'),
  queueSeconds: boundedNumber(0, 'MAX_RUN_RUNTIME_SECONDS'),
  estimatedCostUsd: boundedNumber(0, 'MAX_METRIC_VALUE').optional(),
  costIsEstimate: z.literal(true),
});
export type RunMeasurements = z.infer<typeof RunMeasurementsSchema>;

type CountField = 'requestedTrips' | 'routedTrips' | 'unroutableTrips';
const COUNT_FIELDS: readonly CountField[] = ['requestedTrips', 'routedTrips', 'unroutableTrips'];

/**
 * RF-25 balance of a run's `routability`, reported under `pathPrefix` (`['routability']` on
 * the manifest): each block has `requestedTrips = routedTrips + unroutableTrips`; the
 * totals equal the sum of the per-class blocks. Same order as the demand manifest check.
 */
export function refineRunRoutability(
  routability: RunRoutability,
  pathPrefix: readonly (string | number)[],
  ctx: z.RefinementCtx,
): void {
  if (routability.requestedTrips !== routability.routedTrips + routability.unroutableTrips) {
    addRefinementIssue(
      ctx,
      [...pathPrefix, 'requestedTrips'],
      { fieldCode: 'INVARIANT_VIOLATED' },
      'Requested trips must equal routed plus unroutable trips.',
    );
  }
  for (const vehicleClass of VEHICLE_CLASSES) {
    const counts = routability.byVehicleClass[vehicleClass];
    if (counts.requestedTrips !== counts.routedTrips + counts.unroutableTrips) {
      addRefinementIssue(
        ctx,
        [...pathPrefix, 'byVehicleClass', vehicleClass, 'requestedTrips'],
        { fieldCode: 'INVARIANT_VIOLATED' },
        'Requested trips must equal routed plus unroutable trips.',
      );
    }
  }
  for (const field of COUNT_FIELDS) {
    const sum = VEHICLE_CLASSES.reduce(
      (acc, vehicleClass) => acc + routability.byVehicleClass[vehicleClass][field],
      0,
    );
    if (routability[field] !== sum) {
      addRefinementIssue(
        ctx,
        [...pathPrefix, field],
        { fieldCode: 'INVARIANT_VIOLATED' },
        'The total must equal the sum of the per-class counts.',
      );
    }
  }
}
