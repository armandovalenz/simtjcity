import { describe, expect, it } from 'vitest';
import { STEP_IDS } from '../progress/derive-setup-progress';
import {
  DIM_OPACITY,
  FOCUS_LAYERS,
  HIDDEN_LAYERS,
  MAP_FOCUS,
  layerOpacity,
  showsDesireLines,
} from './map-focus';
describe('Map_Focus (R9.5, R9.6, design table)', () => {
  it('in focus 100 percent; outside it at most 30 percent; 0 only where the design table says so', () => {
    for (const step of STEP_IDS) {
      for (const layer of FOCUS_LAYERS) {
        const o = layerOpacity(step, layer);
        if (MAP_FOCUS[step].includes(layer)) {
          expect(o).toBe(1);
        } else if (HIDDEN_LAYERS[step].includes(layer)) {
          expect(o).toBe(0);
        } else {
          expect(o).toBe(DIM_OPACITY);
        }
      }
    }
    expect(DIM_OPACITY).toBe(0.3);
  });
  it('the 0 percent cells of the design table: desire lines in Area, Places and Entrances; gateways in Area, Build and Create', () => {
    for (const step of ['area', 'places', 'entrances'] as const) {
      expect(layerOpacity(step, 'desireLines'), step).toBe(0);
    }
    for (const step of ['area', 'build', 'create'] as const) {
      expect(layerOpacity(step, 'gateways'), step).toBe(0);
    }
    expect(layerOpacity('places', 'gateways')).toBe(0.3);
    expect(layerOpacity('trips', 'desireLines')).toBe(1);
    expect(layerOpacity('build', 'desireLines')).toBe(0.3);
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
    expect(layerOpacity('area', 'desireLines', { desireLines: 'on' })).toBe(1);
  });
  it('the synthetic line shows exactly wherever desire lines are drawn (R9.9)', () => {
    const overrideSets = [{}, { desireLines: 'on' as const }, { desireLines: 'off' as const }];
    for (const step of STEP_IDS) {
      for (const overrides of overrideSets) {
        expect(showsDesireLines(step, overrides), step).toBe(
          layerOpacity(step, 'desireLines', overrides) > 0,
        );
      }
    }
    expect(showsDesireLines('trips')).toBe(true);
    expect(showsDesireLines('build')).toBe(true);
    expect(showsDesireLines('places')).toBe(false);
    expect(showsDesireLines('trips', { desireLines: 'off' })).toBe(false);
  });
});
