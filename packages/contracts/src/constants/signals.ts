// Signal-state constants (3d-sumo-scene Requirement 5, A-04, DC-44). Starting values
// are HYPOTHESES until measured on the Zona Rio fixture run (X-03): record the
// measured numbers in DECISIONS.md before treating any of them as tuned.
//
// This module imports nothing, so `bounds.ts` can import it without a cycle. The
// six bounds below are in `BOUNDS` (parity-tested); `SIGNAL_CHUNK_SECONDS` and
// `DEFAULT_SIGNAL_HEAD_LIMIT` bound no field and are exported to Python by
// `python-constants.ts`.

/** Simulated seconds covered by one signal-state chunk. The Runner cuts at this period. */
export const SIGNAL_CHUNK_SECONDS = 600;
/**
 * Most signal-state chunks per run (and the ceiling of `SignalStateChunk.chunkIndex`):
 * `MAX_RUN_DURATION_SECONDS / SIGNAL_CHUNK_SECONDS` is 12, so 100 leaves headroom for a
 * smaller `SIGNAL_CHUNK_SECONDS` without a MAJOR change.
 */
export const MAX_SIGNAL_STATE_KEYS = 100;
/** Most Signal_Change_Lists (signalized junctions) in one chunk. */
export const MAX_SIGNALS_PER_CHUNK = 2_000;
/** Most `changes` entries in one Signal_Change_List. */
export const MAX_SIGNAL_CHANGES_PER_CHUNK = 20_000;
/**
 * Producer and reader ceiling for one decompressed chunk (8 MiB). Not enforceable by a
 * schema; readers check it before `JSON.parse`, like `MAX_NETWORK_GEOMETRY_BYTES`.
 */
export const MAX_SIGNAL_CHUNK_BYTES = 8_388_608;
/** Most Signal_Heads the 3D scene draws at once; a client limit shared so both sides agree. */
export const DEFAULT_SIGNAL_HEAD_LIMIT = 4_096;
