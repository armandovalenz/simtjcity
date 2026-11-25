// What the map can say about vehicles at the playhead (Requirement 29.1). Pure: the view feeds it
// the chunk loader's facts and shows an indicator for `loading`, a hint for `empty`, and leaves
// `failed` to the existing replay failure path. It is the difference between "the cars are still
// coming" and "there are no cars", which look the same on an empty road.
export type VehicleDataStatus = 'loading' | 'ready' | 'empty' | 'failed';
export interface VehicleDataStatusInput {
  /** The chunk loader holds a failure that stopped playback. */
  failed: boolean;
  timeSeconds: number;
  /** The chunk window the loader last built, or `null` before any chunk is decoded. */
  window: {
    startSimTimeSeconds: number;
    endSimTimeSeconds: number;
    chunkIndexes: readonly number[];
  } | null;
  /** Every chunk the planner requires for the playhead is decoded (`ChunkLoader.status`). */
  requiredReady: boolean;
  /** Number of chunks in the run (the manifest's trajectory keys). */
  chunkCount: number;
  /** Vehicles the interpolator returns at `timeSeconds`; only read once the data is covered. */
  vehicleCount: number;
}
/**
 * True when a decoded window covers `t`: inside its time span, before it only when the window holds
 * the first chunk (nothing earlier exists, a run may start its first chunk at the first departure),
 * and after it only when it holds the last chunk.
 */
export function windowCoversTime(
  window: VehicleDataStatusInput['window'],
  timeSeconds: number,
  chunkCount: number,
): boolean {
  if (window === null || !Number.isFinite(timeSeconds)) return false;
  if (timeSeconds < window.startSimTimeSeconds) return window.chunkIndexes.includes(1);
  if (timeSeconds <= window.endSimTimeSeconds) return true;
  // Past the last frame of the window: nothing more to wait for only when the last chunk is in it.
  return chunkCount > 0 && window.chunkIndexes.includes(chunkCount);
}
/**
 * `failed` wins. Otherwise `loading` unless the required chunks are decoded and the window covers
 * the time; then `empty` when no vehicle exists at that time, else `ready`.
 */
export function vehicleDataStatus(i: VehicleDataStatusInput): VehicleDataStatus {
  if (i.failed) return 'failed';
  if (!i.requiredReady || !windowCoversTime(i.window, i.timeSeconds, i.chunkCount))
    return 'loading';
  return i.vehicleCount > 0 ? 'ready' : 'empty';
}
