// Layer and source IDs of Replay 2D (design "Vehicle_Layer_2D"). One source, two layers; MapLibre
// shows exactly one of the layers at any zoom (17.8).
export const LAYER_IDS_2D = {
  source: 'simtj-pb2d-vehicles',
  icons: 'simtj-pb2d-icons',
  circles: 'simtj-pb2d-circles',
} as const;

/** Prefix of the four SDF image IDs: `simtj-pb2d-car`, `-truck`, `-bus`, `-generic`. */
export const ICON_IMAGE_PREFIX = 'simtj-pb2d-';
