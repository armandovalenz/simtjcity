// Playback_Core constants (design "Constants"). Values marked "A-06 hypothesis"
// are starting points, not measurements; they are confirmed or replaced by the
// numbers recorded in apps/web/src/features/playback/PERFORMANCE.md.

/** The only terrain exaggeration value (14.9). */
export const TERRAIN_EXAGGERATION = 1.0;
/** Selectable playback speed multipliers (4.2). */
export const PLAYBACK_SPEEDS = [0.25, 0.5, 1, 2, 4, 8, 16] as const;
export type PlaybackSpeed = (typeof PLAYBACK_SPEEDS)[number];
/** Integer microseconds per second: simulation time is exact integer ticks (PB-6). */
export const TICKS_PER_SECOND = 1_000_000;
/** Largest wall-clock gap one frame may advance the clock by (4.13). */
export const MAX_FRAME_DELTA_SECONDS = 0.25;
/** Jump of the seek keys (10.2). */
export const SEEK_JUMP_SECONDS = 30;
/** Look-ahead window of chunk prefetch (8.2). A-06 hypothesis; see PERFORMANCE.md. */
export const PREFETCH_WINDOW_SECONDS = 60;
/** Decoded chunks kept in memory (8.3). A-06 hypothesis; see PERFORMANCE.md. */
export const CHUNK_CACHE_CAPACITY = 4;
/** A telemetry sample older than this no longer counts as LIVE (7.2). */
export const LIVE_FRESHNESS_MS = 10_000;
/** A pitch below this is raised on entering 3D (1.2). */
export const ENTRY_PITCH_MIN_DEGREES = 45;
/** The pitch applied when entering 3D from a flat view (1.2). A-06 hypothesis; see PERFORMANCE.md. */
export const ENTRY_PITCH_DEGREES = 60;
/** Frame rate below which the vehicle count is reduced (6.5). A-06 hypothesis; see PERFORMANCE.md. */
export const FPS_FALLBACK_THRESHOLD = 20;
/** Window over which the frame rate is averaged (6.5). */
export const FPS_WINDOW_SECONDS = 5;
/** Camera center difference, in degrees, treated as equal (1.1). */
export const CAMERA_CENTER_TOLERANCE_DEG = 1e-7;
/** Camera bearing difference, in degrees, treated as equal (1.1). */
export const CAMERA_BEARING_TOLERANCE_DEG = 0.1;
