// Playback log entries (Requirement 8.11). A closed key set: only allowed fields are copied, numbers
// only for numeric fields and IDs only when they match the contract patterns, so a presigned URL,
// query string or token cannot reach the log. The shell `sanitizeEntry` still runs in the logger.
import { ID_PATTERNS, UuidSchema } from '@simtj/contracts';
import type { LogEntry, LogLevel } from '../../shared/logging/types';

export const PLAYBACK_LOG_CATEGORIES = [
  'PLAYBACK_UNKNOWN_VEHICLE_TYPE',
  'PLAYBACK_CHECKSUM_MISMATCH',
  'PLAYBACK_CHUNK_INVALID',
  'PLAYBACK_CHUNK_FETCH_FAILED',
  'PLAYBACK_CHUNK_LOADED',
  'PLAYBACK_RESULTS_REFRESHED',
  'PLAYBACK_RENDER_ERROR',
  'PLAYBACK_CONTEXT_LOST',
  'PLAYBACK_FORBIDDEN',
  'PLAYBACK_TERRAIN_UNAVAILABLE',
  'PLAYBACK_EDGE_METRICS_UNAVAILABLE',
  // 3d-sumo-scene (Requirements 3.5, 4.2, 4.7, 8.3, 8.4, 9.10, 12.4, 13.3)
  'PLAYBACK_SCENE_GEOMETRY_LOADED',
  'PLAYBACK_SCENE_GEOMETRY_INVALID',
  'PLAYBACK_SCENE_GEOMETRY_FAILED',
  'PLAYBACK_SCENE_LAYER_ANCHOR_MISSING',
  'PLAYBACK_SIGNAL_CHECKSUM_MISMATCH',
  'PLAYBACK_SIGNAL_CHUNK_INVALID',
  'PLAYBACK_SIGNAL_LINK_OUT_OF_RANGE',
  'PLAYBACK_TRANSIT_INCONSISTENT',
  'PLAYBACK_PEDESTRIANS_AUTO_OFF',
  'PLAYBACK_SIDEWALKS_UNAVAILABLE',
  // ADR-014 models (Requirements 24.12, 25.12): a load that fell back to boxes or to no figures
  'PLAYBACK_MODELS_LOADED',
  'PLAYBACK_MODELS_UNAVAILABLE',
  // Sky, light or hillshade could not be applied; the scene is drawn without them.
  'PLAYBACK_ATMOSPHERE_UNAVAILABLE',
  // The building extrusion layer was rejected; the style's own buildings stay visible.
  'PLAYBACK_BUILDINGS_UNAVAILABLE',
] as const;
export type PlaybackLogCategory = (typeof PLAYBACK_LOG_CATEGORIES)[number];

export interface PlaybackLogFields {
  runId?: string;
  projectId?: string;
  scenarioVersionId?: string;
  correlationId?: string;
  chunkIndex?: number;
  durationMs?: number;
  /** Worker time for checksum, gunzip, parse and decode of one chunk (benchmark, task 22). */
  decodeMs?: number;
  count?: number;
  httpStatus?: number;
  /** 3d-sumo-scene: the network revision and the counts and durations of the geometry load (4.7). */
  networkRevisionId?: string;
  tlsId?: string;
  laneCount?: number;
  connectionCount?: number;
  junctionCount?: number;
  parseMs?: number;
  buildMs?: number;
}

const LEVELS: Readonly<Record<PlaybackLogCategory, LogLevel>> = {
  PLAYBACK_UNKNOWN_VEHICLE_TYPE: 'warn',
  PLAYBACK_CHECKSUM_MISMATCH: 'error',
  PLAYBACK_CHUNK_INVALID: 'error',
  PLAYBACK_CHUNK_FETCH_FAILED: 'error',
  PLAYBACK_CHUNK_LOADED: 'info',
  PLAYBACK_RESULTS_REFRESHED: 'info',
  PLAYBACK_RENDER_ERROR: 'error',
  PLAYBACK_CONTEXT_LOST: 'warn',
  PLAYBACK_FORBIDDEN: 'warn',
  PLAYBACK_TERRAIN_UNAVAILABLE: 'warn',
  PLAYBACK_EDGE_METRICS_UNAVAILABLE: 'warn',
  PLAYBACK_SCENE_GEOMETRY_LOADED: 'info',
  PLAYBACK_SCENE_GEOMETRY_INVALID: 'error',
  PLAYBACK_SCENE_GEOMETRY_FAILED: 'error',
  PLAYBACK_SCENE_LAYER_ANCHOR_MISSING: 'warn',
  PLAYBACK_SIGNAL_CHECKSUM_MISMATCH: 'error',
  PLAYBACK_SIGNAL_CHUNK_INVALID: 'error',
  PLAYBACK_SIGNAL_LINK_OUT_OF_RANGE: 'warn',
  PLAYBACK_TRANSIT_INCONSISTENT: 'warn',
  PLAYBACK_PEDESTRIANS_AUTO_OFF: 'info',
  PLAYBACK_SIDEWALKS_UNAVAILABLE: 'warn',
  PLAYBACK_MODELS_LOADED: 'info',
  PLAYBACK_MODELS_UNAVAILABLE: 'warn',
  PLAYBACK_ATMOSPHERE_UNAVAILABLE: 'warn',
  PLAYBACK_BUILDINGS_UNAVAILABLE: 'warn',
};

const NUMERIC = [
  'chunkIndex',
  'durationMs',
  'decodeMs',
  'count',
  'httpStatus',
  'laneCount',
  'connectionCount',
  'junctionCount',
  'parseMs',
  'buildMs',
] as const;
/** A SUMO id: letters, digits and `_ : . # - ` only, so a URL (`/`, `?`, `=`) never passes. */
const SUMO_ID = /^[A-Za-z0-9_:.#-]{1,128}$/;
const VERSION_ID = /^v[0-9]{6}$/;

function isId(value: unknown, pattern: RegExp): value is string {
  return typeof value === 'string' && pattern.test(value);
}

/** Pure; copies only the closed key set. */
export function buildPlaybackLog(category: PlaybackLogCategory, f: PlaybackLogFields): LogEntry {
  const entry: LogEntry = {
    level: LEVELS[category],
    event: category,
    failureCategory: category,
  };
  const source = f as Record<string, unknown>;
  if (isId(source['runId'], ID_PATTERNS.run)) entry.runId = source['runId'];
  if (isId(source['projectId'], ID_PATTERNS.prj)) entry.projectId = source['projectId'];
  if (isId(source['scenarioVersionId'], VERSION_ID)) {
    entry.scenarioVersionId = source['scenarioVersionId'];
  }
  if (isId(source['networkRevisionId'], ID_PATTERNS.net)) {
    entry.networkRevisionId = source['networkRevisionId'];
  }
  if (isId(source['tlsId'], SUMO_ID)) entry.tlsId = source['tlsId'];
  const correlation = source['correlationId'];
  if (typeof correlation === 'string' && UuidSchema.safeParse(correlation).success) {
    entry.correlationId = correlation;
  }
  for (const key of NUMERIC) {
    const value = source[key];
    if (typeof value === 'number' && Number.isFinite(value)) entry[key] = value;
  }
  return entry;
}
