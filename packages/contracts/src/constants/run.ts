// Run defaults and runner constants (simulation-lifecycle gaps A-03, A-13; DC-30).
// Hypotheses until measured on the Zona Rio fixture: record the measured numbers
// before relying on them (A-04).

/** Seed used when `CreateRunRequest.seed` is absent. */
export const DEFAULT_RUN_SEED = 42;
/** Duration in seconds used when `CreateRunRequest.durationSeconds` is absent. */
export const DEFAULT_RUN_DURATION_SECONDS = 3_600;
/** Trajectory sampling period in simulated seconds (`device.fcd.period`). */
export const DEFAULT_TRAJECTORY_SAMPLE_SECONDS = 1;
/** Length in meters of the `simtj_bus` vType the runner writes for transit buses. */
export const TRANSIT_BUS_LENGTH_METERS = 12.0;
