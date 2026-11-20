// Scene constants (3d-sumo-scene design "Constants"). Values that come from measurement (zoom
// thresholds, sizes) are HYPOTHESES until PERFORMANCE.md records a number.
export const ASPHALT_COLOR = '#202124' as const;
export const AUX_LANE_COLOR = '#3C4043' as const;
export const MARKING_COLOR = '#FFFFFF' as const;
export const MARKING_MIN_ZOOM = 17;
export const ARROW_MIN_ZOOM = 17;
export const HEAD_MIN_ZOOM = 16;
/** Distance of a Signal_Head to the right of the right edge of its lane (Requirement 9.1). */
export const HEAD_OFFSET_METERS = 0.8;
/** Distance backwards along the lane per rank of a second, third, ... head (Requirement 9.2). */
export const HEAD_RANK_SPACING_METERS = 1.5;
export const ARROW_POSITION_FRACTION = 0.7;
export const ARROW_SHORT_LANE_METERS = 20;
export const SIGNAL_PREFETCH_SECONDS = 60;
export const SIGNAL_CACHE_CAPACITY = 4;
/** Mitre length limit as a multiple of the half width; beyond it the join is bevelled. */
export const MITRE_LIMIT_FACTOR = 2;
/** Meters per degree of latitude of the local equirectangular frame. */
export const METERS_PER_DEGREE_LAT = 111_320;

/** Fixed source and layer ids, prefixed `scene-` (Requirement 12.6). */
export const SCENE_SOURCE_IDS = {
  surfaces: 'scene-surfaces',
  markings: 'scene-markings',
  arrows: 'scene-arrows',
  heads: 'scene-heads',
  roads: 'scene-roads',
} as const;
export const SCENE_LAYER_IDS = {
  surfaceLane: 'scene-surface-lane',
  surfaceAux: 'scene-surface-aux',
  surfaceJunction: 'scene-surface-junction',
  markingSolid: 'scene-marking-solid',
  markingDashed: 'scene-marking-dashed',
  arrows: 'scene-arrows',
  heads: 'scene-heads',
  roads: 'scene-roads',
} as const;
/** Bottom to top (design "Scene layers"); the Vehicle_Layer is added after all of them. */
export const SCENE_LAYER_ORDER = [
  SCENE_LAYER_IDS.surfaceLane,
  SCENE_LAYER_IDS.surfaceAux,
  SCENE_LAYER_IDS.surfaceJunction,
  SCENE_LAYER_IDS.markingSolid,
  SCENE_LAYER_IDS.markingDashed,
  SCENE_LAYER_IDS.arrows,
  SCENE_LAYER_IDS.heads,
] as const;

/** SUMO vClasses of Requirement 1.5 that are not motor vehicles. */
export const NON_MOTOR_CLASSES: ReadonlySet<string> = new Set([
  'pedestrian',
  'bicycle',
  'tram',
  'rail',
  'rail_urban',
  'rail_electric',
  'rail_fast',
  'subway',
  'cable_car',
  'ship',
  'aircraft',
  'drone',
  'wheelchair',
  'scooter',
  'container',
]);
