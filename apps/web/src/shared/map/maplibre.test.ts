// maplibre.ts calls setWorkerUrl once, before any Map (Requirement 8.1).
import { describe, expect, it, vi } from 'vitest';

const calls: string[] = [];
const setWorkerUrl = vi.fn((url: string) => {
  calls.push(`setWorkerUrl:${url}`);
});
const FakeMap = vi.fn(function FakeMap() {
  calls.push('Map');
});

vi.mock('maplibre-gl', () => ({ Map: FakeMap, setWorkerUrl }));
vi.mock('maplibre-gl/dist/maplibre-gl.css', () => ({}));
vi.mock('maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url', () => ({ default: '/worker.js' }));

describe('maplibre.ts', () => {
  it('sets the worker URL once at module load, before any Map', async () => {
    const mod = await import('./maplibre');
    expect(setWorkerUrl).toHaveBeenCalledTimes(1);
    expect(setWorkerUrl).toHaveBeenCalledWith('/worker.js');
    mod.createMap({ container: document.createElement('div') });
    mod.createMap({ container: document.createElement('div') });
    expect(setWorkerUrl).toHaveBeenCalledTimes(1);
    expect(calls).toEqual(['setWorkerUrl:/worker.js', 'Map', 'Map']);
  });
});
