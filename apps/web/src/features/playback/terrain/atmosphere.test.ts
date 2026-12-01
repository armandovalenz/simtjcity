import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { TERRAIN_SOURCE_ID } from '../../../shared';
import { createRecordingLogger } from '../../../shared/logging/testing';
import { LAYER_IDS } from '../layers/layer-ids';
import {
  DEFAULT_LIGHT,
  HILLSHADE_LAYER_ID,
  LIGHT_SPEC,
  SKY_SPEC,
  mountAtmosphere,
  HAZE_COLOR,
  mountHillshade,
  type AtmosphereMap,
  type HillshadeMap,
} from './atmosphere';

describe('mountAtmosphere', () => {
  it('applies SKY_SPEC and LIGHT_SPEC and restores the previous values', () => {
    const sky = { 'sky-color': '#000000' };
    const light = { anchor: 'viewport', color: '#ffffff', intensity: 0.2, position: [1, 2, 3] };
    const map = { setSky: vi.fn(), getSky: () => sky, setLight: vi.fn(), getLight: () => light };
    const off = mountAtmosphere(map);
    expect(map.setSky).toHaveBeenLastCalledWith(SKY_SPEC);
    expect(map.setLight).toHaveBeenLastCalledWith(LIGHT_SPEC);
    off();
    expect(map.setSky).toHaveBeenLastCalledWith(sky);
    expect(map.setLight).toHaveBeenLastCalledWith(light);
  });

  it('applies sky and light again after a style reload, and stops listening on cleanup', () => {
    const listeners = new Set<() => void>();
    const map = {
      setSky: vi.fn(),
      getSky: () => undefined,
      setLight: vi.fn(),
      getLight: () => undefined,
      on: (_t: 'style.load', l: () => void) => listeners.add(l),
      off: (_t: 'style.load', l: () => void) => listeners.delete(l),
    };
    const off = mountAtmosphere(map);
    expect(map.setSky).toHaveBeenCalledTimes(1);
    for (const l of listeners) l();
    expect(map.setSky).toHaveBeenCalledTimes(2);
    expect(map.setSky).toHaveBeenLastCalledWith(SKY_SPEC);
    expect(map.setLight).toHaveBeenLastCalledWith(LIGHT_SPEC);
    off();
    expect(listeners.size).toBe(0);
  });

  it('restores the default light when the style had none', () => {
    const map = {
      setSky: vi.fn(),
      getSky: () => undefined,
      setLight: vi.fn(),
      getLight: () => undefined,
    };
    mountAtmosphere(map)();
    expect(map.setLight).toHaveBeenLastCalledWith(DEFAULT_LIGHT);
    expect(map.setLight).not.toHaveBeenLastCalledWith(LIGHT_SPEC);
  });

  it('completes a partial previous light with defaults, so no LIGHT_SPEC key survives', () => {
    const map = { setLight: vi.fn(), getLight: () => ({ intensity: 0.9 }) };
    mountAtmosphere(map)();
    expect(map.setLight).toHaveBeenLastCalledWith({ ...DEFAULT_LIGHT, intensity: 0.9 });
  });

  it('does not throw when setSky and setLight are missing', () => {
    const logger = createRecordingLogger();
    const off = mountAtmosphere({}, logger);
    expect(() => {
      off();
    }).not.toThrow();
    expect(logger.entries.map((e) => e.event)).toEqual([
      'atmosphere.sky.unsupported',
      'atmosphere.light.unsupported',
    ]);
  });

  it('does not throw when setSky or setLight throw, and reports a warning', () => {
    const logger = createRecordingLogger();
    const boom = (): never => {
      throw new Error('rejected');
    };
    const map: AtmosphereMap = { setSky: boom, setLight: boom };
    let off = (): void => undefined;
    expect(() => {
      off = mountAtmosphere(map, logger);
    }).not.toThrow();
    expect(() => {
      off();
    }).not.toThrow();
    expect(
      logger.entries.filter((e) => e.event === 'PLAYBACK_ATMOSPHERE_UNAVAILABLE'),
    ).toHaveLength(2);
    expect(logger.entries.every((e) => e.level === 'debug' || e.level === 'warn')).toBe(true);
  });

  it('does not throw when a logger throws', () => {
    const logger = createRecordingLogger();
    vi.spyOn(logger, 'log').mockImplementation(() => {
      throw new Error('sink');
    });
    const map: AtmosphereMap = {
      setSky: () => {
        throw new Error('x');
      },
    };
    expect(() => {
      mountAtmosphere(map, logger)();
    }).not.toThrow();
  });

  it('tolerates the map being removed before the cleanup runs', () => {
    const removed = (): never => {
      throw new TypeError("Cannot read properties of undefined (reading 'getImage')");
    };
    const state = { gone: false };
    const map: AtmosphereMap = {
      setSky: (s) => {
        if (state.gone) removed();
        return s;
      },
      setLight: (l) => {
        if (state.gone) removed();
        return l;
      },
    };
    const logger = createRecordingLogger();
    const off = mountAtmosphere(map, logger);
    state.gone = true;
    expect(() => {
      off();
    }).not.toThrow();
    expect(logger.entries).toEqual([]);
  });

  it('reports, without throwing, a non-TypeError fault in the cleanup', () => {
    const logger = createRecordingLogger();
    let calls = 0;
    const map: AtmosphereMap = {
      setSky: () => {
        calls += 1;
        if (calls > 1) throw new Error('boom');
      },
    };
    const off = mountAtmosphere(map, logger);
    expect(() => {
      off();
    }).not.toThrow();
    expect(logger.entries.some((e) => e.event === 'PLAYBACK_ATMOSPHERE_UNAVAILABLE')).toBe(true);
  });
});

interface Fake extends HillshadeMap {
  added: Array<{ layer: { id: string; type: string; source: string }; before: string | undefined }>;
  removed: string[];
  present: Set<string>;
}

function fakeMap(o: {
  source?: boolean;
  existing?: string[];
  style?: Array<{ id: string; type: string }>;
  addThrows?: boolean;
}): Fake {
  const present = new Set(o.existing ?? []);
  const fake: Fake = {
    added: [],
    removed: [],
    present,
    getSource: (id) => (o.source === false || id !== TERRAIN_SOURCE_ID ? undefined : {}),
    getLayer: (id) => (present.has(id) ? {} : undefined),
    addLayer: (layer, before) => {
      if (o.addThrows === true) throw new Error('bad layer');
      const l = layer as Fake['added'][number]['layer'];
      fake.added.push({ layer: l, before });
      present.add(l.id);
    },
    removeLayer: (id) => {
      fake.removed.push(id);
      present.delete(id);
    },
    getStyle: () => ({ layers: o.style ?? [] }),
  };
  return fake;
}

describe('mountHillshade', () => {
  it('is a no-op without the terrain source', () => {
    const m = fakeMap({ source: false });
    mountHillshade(m)();
    expect(m.added).toEqual([]);
    expect(m.removed).toEqual([]);
  });

  it('is a no-op, and its cleanup leaves the layer alone, when the layer already exists', () => {
    const m = fakeMap({ existing: [HILLSHADE_LAYER_ID] });
    mountHillshade(m)();
    expect(m.added).toEqual([]);
    expect(m.removed).toEqual([]);
  });

  it('inserts before the first existing of congestion, highlight, buildings', () => {
    const m = fakeMap({ existing: [LAYER_IDS.highlight, LAYER_IDS.buildings] });
    mountHillshade(m);
    expect(m.added[0]?.before).toBe(LAYER_IDS.highlight);
    expect(m.added[0]?.layer).toMatchObject({ type: 'hillshade', source: TERRAIN_SOURCE_ID });
    const m2 = fakeMap({ existing: [LAYER_IDS.congestion, LAYER_IDS.buildings] });
    mountHillshade(m2);
    expect(m2.added[0]?.before).toBe(LAYER_IDS.congestion);
    const m3 = fakeMap({ existing: [LAYER_IDS.buildings] });
    mountHillshade(m3);
    expect(m3.added[0]?.before).toBe(LAYER_IDS.buildings);
  });

  it('falls back to the first symbol layer, else the top of the stack', () => {
    const style = [
      { id: 'road', type: 'line' },
      { id: 'label', type: 'symbol' },
      { id: 'label2', type: 'symbol' },
    ];
    const m = fakeMap({ style });
    mountHillshade(m);
    expect(m.added[0]?.before).toBe('label');
    const top = fakeMap({ style: [{ id: 'road', type: 'line' }] });
    mountHillshade(top);
    expect(top.added).toHaveLength(1);
    expect(top.added[0]?.before).toBeUndefined();
  });

  it('cleanup removes the layer', () => {
    const m = fakeMap({});
    const off = mountHillshade(m);
    off();
    expect(m.removed).toEqual([HILLSHADE_LAYER_ID]);
    expect(() => {
      off();
    }).not.toThrow();
  });

  it('does not throw when addLayer throws, and reports a warning', () => {
    const logger = createRecordingLogger();
    const m = fakeMap({ addThrows: true });
    let off = (): void => undefined;
    expect(() => {
      off = mountHillshade(m, logger);
    }).not.toThrow();
    expect(() => {
      off();
    }).not.toThrow();
    expect(logger.entries.some((e) => e.event === 'PLAYBACK_ATMOSPHERE_UNAVAILABLE')).toBe(true);
    expect(m.removed).toEqual([]);
  });

  it('tolerates a removed map in the cleanup', () => {
    const m = fakeMap({});
    const off = mountHillshade(m);
    m.getLayer = () => {
      throw new TypeError("reading 'getImage'");
    };
    expect(() => {
      off();
    }).not.toThrow();
  });
});

describe('fog and horizon values', () => {
  it('uses one haze colour for horizon and fog, and a fog that starts nearer than the default', () => {
    expect(SKY_SPEC['horizon-color']).toBe(HAZE_COLOR);
    expect(SKY_SPEC['fog-color']).toBe(HAZE_COLOR);
    expect(SKY_SPEC['fog-ground-blend']).toBeLessThan(0.5);
  });
  it('keeps the overlay stylesheet colour equal to HAZE_COLOR', () => {
    const css = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), '../ui/overlay.css'),
      'utf8',
    );
    expect(css.toLowerCase()).toContain(`--simtj-haze-color: ${HAZE_COLOR.toLowerCase()}`);
  });
});
