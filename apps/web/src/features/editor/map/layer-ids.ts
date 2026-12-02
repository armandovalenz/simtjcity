// Source and layer IDs of the editor overlay. Every ID starts with `ed-` so the overlay never
// collides with the provider's style layers (Requirement 1.4).
export const SRC = Object.freeze({
  edges: 'ed-edges',
  changes: 'ed-changes',
  routes: 'ed-routes',
  junctions: 'ed-junctions',
  signalChanges: 'ed-signal-changes',
  stops: 'ed-stops',
  preview: 'ed-preview',
  lanes: 'ed-lanes',
  connections: 'ed-connections',
  junctionShapes: 'ed-junction-shapes',
} as const);

export type SourceId = (typeof SRC)[keyof typeof SRC];

export const LAYER = Object.freeze({
  edgesContext: 'ed-edges-context',
  edgesHalo: 'ed-edges-halo',
  edges: 'ed-edges',
  edgesSelected: 'ed-edges-selected',
  edgesIssue: 'ed-edges-issue',
  changesOutline: 'ed-changes-outline',
  changesArrows: 'ed-changes-arrows',
  routesLine: 'ed-routes-line',
  routesLabel: 'ed-routes-label',
  routesHelperCasing: 'ed-routes-helper-casing',
  routesHelperLine: 'ed-routes-helper-line',
  routesHelperLabel: 'ed-routes-helper-label',
  junctions: 'ed-junctions',
  junctionsHalo: 'ed-junctions-halo',
  junctionsRing: 'ed-junctions-ring',
  signals: 'ed-signals',
  signalChangesRing: 'ed-signal-changes-ring',
  signalChangesMark: 'ed-signal-changes-mark',
  stopsHalo: 'ed-stops-halo',
  stops: 'ed-stops',
  previewOutline: 'ed-preview-outline',
  previewLabel: 'ed-preview-label',
  junctionShapesGlow: 'ed-junction-shapes-glow',
  lanesGlow: 'ed-lanes-glow',
  connectionsGlow: 'ed-connections-glow',
  lanesCasing: 'ed-lanes-casing',
  connectionsCasing: 'ed-connections-casing',
  junctionShapesFill: 'ed-junction-shapes-fill',
  lanesFill: 'ed-lanes-fill',
  connectionsFill: 'ed-connections-fill',
  lanesAux: 'ed-lanes-aux',
  connectionsAux: 'ed-connections-aux',
  laneSeparators: 'ed-lane-separators',
  connectionsTls: 'ed-connections-tls',
  laneArrows: 'ed-lane-arrows',
  laneBusLabel: 'ed-lane-bus-label',
} as const);

export const IMAGE = Object.freeze({
  arrow: 'ed-arrow',
  arrowDouble: 'ed-arrow-double',
  signal: 'ed-signal',
  busStop: 'ed-bus-stop',
  diamond: 'ed-diamond',
  forward: 'ed-forward',
  back: 'ed-back',
  hatch: 'ed-hatch',
  laneArrow: 'ed-lane-arrow',
} as const);

/** The property that feature IDs are promoted from, so SUMO IDs such as `-123#1` work (1.4). */
export const PROMOTE_ID = 'fid';

/** Sources and layers of the zone, desire line and study area box overlays (19, 23, 18). */
export const AUX_SRC = Object.freeze({
  zones: 'ed-zones',
  gateways: 'ed-gateways',
  desire: 'ed-desire',
  box: 'ed-box',
  zoneVertices: 'ed-zone-vertices',
} as const);

export const AUX_LAYER = Object.freeze({
  zonesHatch: 'ed-zones-hatch',
  zonesHalo: 'ed-zones-halo',
  zonesInternalOutline: 'ed-zones-internal-outline',
  zonesSurroundingOutline: 'ed-zones-surrounding-outline',
  zonesSelected: 'ed-zones-selected',
  zonesLabel: 'ed-zones-label',
  gatewayDiamond: 'ed-gateway-diamond',
  trafficInput: 'ed-traffic-input',
  desireHalo: 'ed-desire-halo',
  desireSolid: 'ed-desire-solid',
  desireDashed: 'ed-desire-dashed',
  desireSelected: 'ed-desire-selected',
  desireArrow: 'ed-desire-arrow',
  fixtureDim: 'ed-fixture-dim',
  fixtureOutline: 'ed-fixture-outline',
  fixtureLabel: 'ed-fixture-label',
  boxFill: 'ed-box-fill',
  boxValid: 'ed-box-valid',
  boxInvalid: 'ed-box-invalid',
  boxHandles: 'ed-box-handles',
  boxSize: 'ed-box-size',
  zoneVertices: 'ed-zone-vertices',
} as const);
