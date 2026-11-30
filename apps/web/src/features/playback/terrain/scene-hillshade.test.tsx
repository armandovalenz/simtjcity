// SceneLayers + hillshade (visual only): mounted when terrain turns on, removed when it turns off
// and on unmount. Same harness as scene-integration.test.tsx; the shell's terrain source
// registration is stubbed because the harness config carries no `terrainSourceUrl`.
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installEventBus } from '../../../shared/events/use-bus';
import { TERRAIN_SOURCE_ID } from '../../../shared';
import { FakeMap, renderPlayback, STYLE_WITH_BUILDINGS } from '../testing/harness';
import { HILLSHADE_LAYER_ID } from './atmosphere';

vi.mock('../../../shared/map/maplibre', async () => {
  const { FakeMap: Fake } = await import('../testing/fake-map');
  return { createMap: (o: Record<string, unknown>) => new Fake(o), hasWebGl2: () => true };
});
vi.mock('../../../shared/map/terrain', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../../shared/map/terrain')>();
  return {
    ...original,
    registerTerrainSource: (map: { addSource(id: string, spec: unknown): void }) => {
      map.addSource(original.TERRAIN_SOURCE_ID, { type: 'raster-dem' });
      return original.TERRAIN_SOURCE_ID;
    },
  };
});
vi.mock('../fallback/detect-webgl', () => ({ detectWebGL2: () => true }));
vi.mock('../layers/vehicle-layer', () => ({
  createVehicleLayer: (o: { id: string }) => ({
    id: o.id,
    type: 'custom',
    renderingMode: '3d',
    render: () => undefined,
    setTrackWindow: vi.fn(),
    setShownLimit: vi.fn(),
    setTerrainOn: vi.fn(),
    setSelection: vi.fn(),
    invalidate: vi.fn(),
    meshes: () => new Map(),
    renderer: () => null,
  }),
}));

beforeEach(() => {
  FakeMap.instances = [];
  FakeMap.styleLayers = STYLE_WITH_BUILDINGS;
});
afterEach(() => {
  cleanup();
  installEventBus(null);
  vi.restoreAllMocks();
});

const settle = async (): Promise<void> => {
  for (let i = 0; i < 16; i += 1) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
};
const map = (): FakeMap => {
  const m = FakeMap.instances.at(-1);
  if (m === undefined) throw new Error('no map');
  return m;
};
const hasHillshade = (): boolean => map().layers.some((l) => l.id === HILLSHADE_LAYER_ID);

describe('SceneLayers hillshade', () => {
  it('mounts when terrain goes on, unmounts when it goes off and on view unmount', async () => {
    const h = renderPlayback({ role: 'simtj-admin' });
    await settle();
    const m = map();
    expect(m.sources.has(TERRAIN_SOURCE_ID)).toBe(true);
    expect(hasHillshade()).toBe(false);

    const toggle = await screen.findByRole('button', { name: 'Terrain' });
    fireEvent.click(toggle);
    expect(m.terrainCalls.at(-1)).toMatchObject({ source: TERRAIN_SOURCE_ID });
    expect(hasHillshade()).toBe(true);
    expect(m.layers.filter((l) => l.id === HILLSHADE_LAYER_ID)).toHaveLength(1);

    fireEvent.click(toggle);
    expect(m.terrainCalls.at(-1)).toBeNull();
    expect(hasHillshade()).toBe(false);

    fireEvent.click(toggle);
    expect(hasHillshade()).toBe(true);
    h.unmount();
    expect(m.layers.some((l) => l.id === HILLSHADE_LAYER_ID)).toBe(false);
  });
});
