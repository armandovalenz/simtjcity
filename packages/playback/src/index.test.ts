import { describe, expect, it } from 'vitest';
import * as api from './index.js';

/** The public API of design "Components and Interfaces" for the core modules. */
const EXPECTED_RUNTIME_EXPORTS = [
  'PACKAGE_NAME',
  // constants
  'TERRAIN_EXAGGERATION',
  'PLAYBACK_SPEEDS',
  'TICKS_PER_SECOND',
  'MAX_FRAME_DELTA_SECONDS',
  'SEEK_JUMP_SECONDS',
  'PREFETCH_WINDOW_SECONDS',
  'CHUNK_CACHE_CAPACITY',
  'LIVE_FRESHNESS_MS',
  'ENTRY_PITCH_MIN_DEGREES',
  'ENTRY_PITCH_DEGREES',
  'FPS_FALLBACK_THRESHOLD',
  'FPS_WINDOW_SECONDS',
  'CAMERA_CENTER_TOLERANCE_DEG',
  'CAMERA_BEARING_TOLERANCE_DEG',
  // decoder, clock, windows
  'normalizeHeading',
  'decodeChunk',
  'encodeDecodedChunk',
  'createSimulationClock',
  'frameDeltaTicks',
  'buildTrackWindow',
  'interpolateHeading',
  'interpolateAt',
  'createInterpolator',
  // height, grouping, meshes
  'placeHeights',
  'resolveBaseHeights',
  'GENERIC_GROUP',
  'groupKeyFor',
  'groupVehicles',
  'VEHICLE_MESH_SPECS',
  'meshSignature',
  // chunks, ramp
  'planChunks',
  'chunkDistance',
  'chooseEvictions',
  'DEFAULT_CONGESTION_RAMP',
  'rampPosition',
  'colorForValue',
  // view model and live feed
  'derivePlaybackView',
  'isTelemetryFresh',
  'isTerminalStatus',
  'emptyLiveFeed',
  'reduceLiveFeed',
  'effectiveRunStatus',
  'liveDots',
  // camera, detail, summary
  'deriveEntryCamera',
  'reconcileCamera',
  'decideVisibleCount',
  'selectShownVehicles',
  'buildSceneSummary',
  'formatSimTime',
  // Replay 2D
  'ICON_CLASSES',
  'iconClassFor',
  'countByIconClass',
  'legendEntries',
  'buildReplayFeatures',
  'switchViewMode',
].sort();

describe('public API', () => {
  it('exports exactly the documented runtime names', () => {
    expect(Object.keys(api).sort()).toEqual(EXPECTED_RUNTIME_EXPORTS);
  });
});
