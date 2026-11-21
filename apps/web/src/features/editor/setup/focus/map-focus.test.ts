import { describe, expect, it } from 'vitest';
import { STEP_IDS } from '../progress/derive-setup-progress';
import { DIM_OPACITY, FOCUS_LAYERS, MAP_FOCUS, layerOpacity, showsDesireLines } from './map-focus';
describe('Map_Focus (R9.5, R9.6)', () => {
  it('layers outside the focus are dimmed to at most 30 percent, never removed', () => {
    for (const step of STEP_IDS) {
      for (const layer of FOCUS_LAYERS) {
        const o = layerOpacity(step, layer);
        if (MAP_FOCUS[step].includes(layer)) {
          expect(o).toBe(1);
        } else {
          expect(o).toBeLessThanOrEqual(0.3);
          expect(o).toBeGreaterThan(0);
        }
      }
    }
    expect(DIM_OPACITY).toBe(0.3);
  });
  it('follows the steps of R9.5', () => {
    expect(MAP_FOCUS.area).toEqual(['studyBox', 'network']);
    expect(MAP_FOCUS.places).toEqual(['zones']);
    expect(MAP_FOCUS.entrances).toEqual(['gateways', 'zones']);
    expect(MAP_FOCUS.trips).toEqual(['desireLines']);
    expect(MAP_FOCUS.build).toEqual(['network']);
  });
  it('the Layers menu overrides the step for the session', () => {
    expect(layerOpacity('places', 'network', { network: 'on' })).toBe(1);
    expect(layerOpacity('places', 'zones', { zones: 'off' })).toBe(0);
  });
  it('the synthetic line shows wherever desire lines do', () => {
    expect(showsDesireLines('trips')).toBe(true);
    expect(showsDesireLines('build')).toBe(true);
    expect(showsDesireLines('places')).toBe(false);
    expect(showsDesireLines('trips', { desireLines: 'off' })).toBe(false);
  });
});
