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

// Camera, focus and ambient pedestrians (Requirements 21 to 23, design "New constants").
// Every value below is a hypothesis (A-31, A-33, A-36). The camera values are tuned only
// from the manual comfort check (task 45, apps/web/src/features/playback/COMFORT_CHECK.md);
// the pedestrian values and the fade zooms are confirmed or replaced by the numbers in
// apps/web/src/features/playback/PERFORMANCE.md.

/** Lowest camera pitch (21.2). Hypothesis: comfort check of task 45. */
export const CAMERA_PITCH_MIN_DEGREES = 0;
/** Highest camera pitch (21.2). Hypothesis: comfort check of task 45. */
export const CAMERA_PITCH_MAX_DEGREES = 70;
/** Pan key and button step as a fraction of the viewport (21.4). Hypothesis: comfort check. */
export const CAMERA_PAN_STEP_VIEWPORT_FRACTION = 0.2;
/** Rotate key and button step (21.4). Hypothesis: comfort check. */
export const CAMERA_ROTATE_STEP_DEGREES = 15;
/** Tilt key and button step (21.4). Hypothesis: comfort check. */
export const CAMERA_PITCH_STEP_DEGREES = 5;
/** Zoom key and button step (21.4). Hypothesis: comfort check. */
export const CAMERA_ZOOM_STEP = 0.5;
/** Longest ease of a camera operation (21.17, 21.20). Hypothesis: comfort check. */
export const CAMERA_EASE_DURATION_MS = 600;
/** Glide of "Show busiest area" (22.18). Hypothesis: comfort check. */
export const FOCUS_GLIDE_DURATION_MS = 1500;
/** Cap on the wall-clock delta that drives camera smoothing (21.18). Hypothesis: comfort check. */
export const CAMERA_MAX_DT_SECONDS = 0.1;
/** Follow rate at playback speed 1 (22.4), per second. Hypothesis: comfort check. */
export const FOLLOW_RATE_AT_1X = 3;
/** Follow rate at playback speed 16 (22.4), per second. Hypothesis: comfort check. */
export const FOLLOW_RATE_AT_16X = 10;
/** Pitch applied when follow starts (22.7). Hypothesis: comfort check. */
export const FOLLOW_PITCH_DEGREES = 55;
/** Lower end of the follow pitch range (22.7). Hypothesis: comfort check. */
export const FOLLOW_PITCH_MIN_DEGREES = 45;
/** Upper end of the follow pitch range (22.7). Hypothesis: comfort check. */
export const FOLLOW_PITCH_MAX_DEGREES = 60;
/** Zoom below which starting a follow zooms in (27.12). Hypothesis: comfort check. */
export const FOLLOW_ENTRY_ZOOM_THRESHOLD = 16.5;
/** Zoom a follow starts at when the view was wider than the threshold (27.12). Hypothesis: comfort check. */
export const FOLLOW_ENTRY_ZOOM = 17.5;
/** Cap on how fast follow turns the bearing (22.7). Hypothesis: comfort check. */
export const FOLLOW_MAX_ROTATION_DEG_PER_SECOND = 30;
/** Cap on the vertical (terrain height) camera speed (22.7). Hypothesis: comfort check. */
export const FOLLOW_MAX_VERTICAL_SPEED_MPS = 6;
/** Cap on the vertical camera acceleration (22.7). Hypothesis: comfort check. */
export const FOLLOW_MAX_VERTICAL_ACCEL_MPS2 = 4;
/** Overview preset pitch (21.20). Hypothesis: comfort check. */
export const PRESET_OVERVIEW_PITCH_DEGREES = 30;
/** Street level preset pitch (21.20); must not exceed `CAMERA_PITCH_MAX_DEGREES`. Hypothesis: comfort check. */
export const PRESET_STREET_PITCH_DEGREES = 70;
/** Street level preset zoom (21.20). Hypothesis: comfort check. */
export const PRESET_STREET_ZOOM = 18;
/** Window of the smoothed visual heading (21.21), in simulation seconds. Hypothesis: comfort check. */
export const HEADING_SMOOTH_WINDOW_SECONDS = 0.6;
/** Highest speed multiplier at which pedestrians still walk in step (23.25). Hypothesis: PERFORMANCE.md review. */
export const PEDESTRIAN_MAX_VISUAL_SPEED = 4;
/** Zoom at or below which pedestrians are fully faded out (23.26). Hypothesis: PERFORMANCE.md review. */
export const PEDESTRIAN_FADE_ZOOM_START = 14.5;
/** Zoom at or above which pedestrians are fully visible (23.26). Hypothesis: PERFORMANCE.md review. */
export const PEDESTRIAN_FADE_ZOOM_END = 16;
/** Half-extent of the follow Deadzone on each axis (22.5). Hypothesis: comfort check. */
export const FOLLOW_DEADZONE_METERS = 8;
/** Largest look-ahead offset (22.6). Hypothesis: comfort check. */
export const FOLLOW_LOOKAHEAD_MAX_METERS = 15;
/** Target speed at which the look-ahead reaches its maximum (22.6). Hypothesis: comfort check. */
export const FOLLOW_LOOKAHEAD_FULL_SPEED_MPS = 10;
/** Distance from the camera focus above which follow cuts instead of gliding (22.9). Hypothesis: comfort check. */
export const FOLLOW_SNAP_DISTANCE_METERS = 200;
/** Shortest wall time between re-centers under Reduced_Motion (22.11). */
export const FOLLOW_REDUCED_MIN_INTERVAL_MS = 1000;
/** Click radius for picking a vehicle to follow (22.2). Hypothesis: comfort check. */
export const VEHICLE_PICK_RADIUS_PIXELS = 24;
/** Speed below which a vehicle is stopped (22.6, 22.15). Hypothesis: comfort check. */
export const STOPPED_SPEED_MPS = 0.5;
/** Distance within which stopped vehicles join a cluster (22.15). Hypothesis: comfort check. */
export const STOPPED_CLUSTER_RADIUS_METERS = 20;
/** Fewest stopped vehicles that make a cluster (22.15). Hypothesis: comfort check. */
export const STOPPED_CLUSTER_MIN_VEHICLES = 3;
/** Distance within which a cluster is named "near" a road segment (22.16). Hypothesis: comfort check. */
export const CLUSTER_EDGE_SNAP_METERS = 10;
/** Entries kept per ranked focus list (22.14). */
export const FOCUS_LIST_SIZE = 5;
/** Padding around a cluster extent (22.18). Hypothesis: comfort check. */
export const FOCUS_PADDING_METERS = 15;
/** Smallest extent on each axis of a framed target (22.18). Hypothesis: comfort check. */
export const FOCUS_MIN_EXTENT_METERS = 60;
/** Most ambient pedestrians (23.6, raised from 300 by 25.9). Hypothesis: confirmed or replaced by PERFORMANCE.md. */
export const MAX_AMBIENT_PEDESTRIANS = 600;
/** Most ambient pedestrians per kilometre of road (23.6). Hypothesis: PERFORMANCE.md review. */
export const PEDESTRIANS_PER_KILOMETER = 12;
/** Walking speed of an ambient pedestrian (23.5). Hypothesis: PERFORMANCE.md review. */
export const PEDESTRIAN_WALK_SPEED_MPS = 1.3;
/** Sideways offset of a pedestrian path from the road centerline (23.5). Hypothesis: PERFORMANCE.md review. */
export const PEDESTRIAN_SIDEWALK_OFFSET_METERS = 5.0;
/** Shortest road segment that gets a pedestrian path (23.3). Hypothesis: PERFORMANCE.md review. */
export const PEDESTRIAN_MIN_EDGE_METERS = 20;
/** Distance of one walking stride, used for the walk-cycle phase (23.3). Hypothesis: PERFORMANCE.md review. */
export const PEDESTRIAN_STRIDE_METERS = 1.4;
/** Different people models one run uses, so draw calls and downloaded bytes stay bounded (25.4). */
export const PEDESTRIAN_VARIANTS_PER_RUN = 12;
/** Share of adult figures that walk a dog (25.7). */
export const PEDESTRIAN_DOG_WALKER_FRACTION = 0.08;
