// Map_Focus (scenario-setup-ux R9.5, R9.6): which layers each step puts in focus. A table, not
// logic spread over layers. A layer outside the focus is dimmed to 30 percent, never removed. The
// user's Layers menu choice overrides the table for the session.
//
// NOTE: design.md lists 60 percent for some context layers; requirement 9.5 says layers outside the
// focus are dimmed to at most 30 percent. The requirement wins, so out-of-focus is 30 percent.
import type { StepId } from '../progress/derive-setup-progress';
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
  return MAP_FOCUS[step].includes(layer) ? 1 : DIM_OPACITY;
}
/**
 * Desire lines are on screen: in focus (Trips), or as a summary in Build and Create (design table).
 * Then the short synthetic line must stay visible (R9.9).
 */
export function showsDesireLines(step: StepId, overrides: LayerOverrides = {}): boolean {
  if (overrides.desireLines === 'off') return false;
  if (overrides.desireLines === 'on') return true;
  return MAP_FOCUS[step].includes('desireLines') || step === 'build' || step === 'create';
}
