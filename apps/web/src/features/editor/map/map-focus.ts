// Map_Focus (scenario-setup-ux R9.5, R9.6, design "Map_Focus"): which layers each step puts in
// focus. A table, not logic spread over layers. A layer in focus is drawn at 100 percent; a layer
// outside it is dimmed to 30 percent, the most R9.5 allows; and a layer the design table sets to
// 0 percent for a step (gateways in Area and in Build/Create, desire lines in Area, Places and
// Entrances) is not drawn. The user's Layers menu choice overrides the table for the session.
//
// Desire lines are drawn exactly where `showsDesireLines` is true, so the map's synthetic line
// ("Synthetic demand: assumed volumes, not observed.") is on screen whenever a desire line is (R9.9).
export const STEP_IDS = ['area', 'places', 'entrances', 'trips', 'build', 'create'] as const;
export type StepId = (typeof STEP_IDS)[number];
export const FOCUS_LAYERS = ['network', 'studyBox', 'zones', 'gateways', 'desireLines'] as const;
export type FocusLayer = (typeof FOCUS_LAYERS)[number];
export const DIM_OPACITY = 0.3;
/** The layers each step puts in focus (R9.5). */
export const MAP_FOCUS: Readonly<Record<StepId, readonly FocusLayer[]>> = {
  area: ['studyBox', 'network'],
  places: ['zones'],
  entrances: ['gateways', 'zones'],
  trips: ['desireLines'],
  build: ['network'],
  create: ['network'],
};
/** The 0 percent cells of the design table: layers a step does not draw at all. */
export const HIDDEN_LAYERS: Readonly<Record<StepId, readonly FocusLayer[]>> = {
  area: ['gateways', 'desireLines'],
  places: ['desireLines'],
  entrances: ['desireLines'],
  trips: [],
  build: ['gateways'],
  create: ['gateways'],
};
export type LayerOverride = 'on' | 'off';
export type LayerOverrides = Readonly<Partial<Record<FocusLayer, LayerOverride>>>;
/** Opacity to draw `layer` at for `step`, after the user's Layers menu choices. */
export function layerOpacity(
  step: StepId,
  layer: FocusLayer,
  overrides: LayerOverrides = {},
): number {
  const o = overrides[layer];
  if (o === 'off') return 0;
  if (o === 'on') return 1;
  if (MAP_FOCUS[step].includes(layer)) return 1;
  return HIDDEN_LAYERS[step].includes(layer) ? 0 : DIM_OPACITY;
}
/**
 * Desire lines are on screen: in focus (Trips), or dimmed as a summary in Build and Create (design
 * table). Then the short synthetic line must stay visible (R9.9).
 */
export function showsDesireLines(step: StepId, overrides: LayerOverrides = {}): boolean {
  return layerOpacity(step, 'desireLines', overrides) > 0;
}
