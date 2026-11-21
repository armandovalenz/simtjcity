// Layer IDs and bottom-to-top order (design "Building_Layer"): basemap, congestion, highlight,
// buildings, pedestrians, vehicles, telemetry, then symbols. The first symbol layer is the `beforeId`.
export const LAYER_IDS = {
  congestion: 'simtj-pb-congestion',
  highlight: 'simtj-pb-highlight',
  buildings: 'simtj-pb-buildings',
  pedestrians: 'simtj-pb-pedestrians',
  vehicles: 'simtj-pb-vehicles',
  telemetry: 'simtj-pb-telemetry',
} as const;

export const LAYER_ORDER = [
  LAYER_IDS.congestion,
  LAYER_IDS.highlight,
  LAYER_IDS.buildings,
  LAYER_IDS.pedestrians,
  LAYER_IDS.vehicles,
  LAYER_IDS.telemetry,
] as const;

export type PlaybackLayerId = (typeof LAYER_IDS)[keyof typeof LAYER_IDS];
