// A recording fake of the part of the MapLibre map the playback view touches (test use only).
import { vi } from 'vitest';

export class FakeMap {
  static instances: FakeMap[] = [];
  static styleLayers: unknown[] = [];
  handlers = new Map<string, Array<(e: unknown) => void>>();
  sources = new Map<string, unknown>();
  layers: Array<{ id: string; type: string; spec?: unknown; beforeId?: string }> = [];
  removed = false;
  terrainCalls: unknown[] = [];
  canvas = document.createElement('canvas');
  canvasContainer = document.createElement('div');
  center = { lng: -117.0175, lat: 32.525 };
  zoom = 14;
  bearing = 0;
  pitch = 60;
  constructor(public options: Record<string, unknown>) {
    FakeMap.instances.push(this);
    const view = options as {
      center?: [number, number];
      zoom?: number;
      pitch?: number;
      bearing?: number;
    };
    if (view.center !== undefined) this.center = { lng: view.center[0], lat: view.center[1] };
    this.zoom = view.zoom ?? this.zoom;
    this.pitch = view.pitch ?? this.pitch;
    this.bearing = view.bearing ?? this.bearing;
    setTimeout(() => {
      this.emit('load');
    }, 0);
  }
  on(name: string, fn: (e: unknown) => void): void {
    this.handlers.set(name, [...(this.handlers.get(name) ?? []), fn]);
  }
  once(name: string, fn: (e: unknown) => void): void {
    const wrapper = (e: unknown): void => {
      this.off(name, wrapper);
      fn(e);
    };
    this.on(name, wrapper);
  }
  off(name: string, fn: (e: unknown) => void): void {
    this.handlers.set(
      name,
      (this.handlers.get(name) ?? []).filter((f) => f !== fn),
    );
  }
  emit(name: string, event: unknown = {}): void {
    for (const fn of [...(this.handlers.get(name) ?? [])]) fn(event);
  }
  remove(): void {
    this.removed = true;
  }
  getCanvas(): HTMLCanvasElement {
    return this.canvas;
  }
  getCanvasContainer(): HTMLElement {
    return this.canvasContainer;
  }
  getStyle(): { layers: unknown[] } {
    return { layers: FakeMap.styleLayers };
  }
  /** One stable API object per source, so a test can read the `setData` calls. */
  sourceApis = new Map<string, { setData: ReturnType<typeof vi.fn>; attribution: undefined }>();
  images = new Map<string, unknown>();
  getSource(id: string): unknown {
    if (!this.sources.has(id)) return undefined;
    let api = this.sourceApis.get(id);
    if (api === undefined) {
      api = { setData: vi.fn(), attribution: undefined };
      this.sourceApis.set(id, api);
    }
    return api;
  }
  addSource(id: string, spec: unknown): void {
    this.sources.set(id, spec);
  }
  removeSource(id: string): void {
    this.sources.delete(id);
    this.sourceApis.delete(id);
  }
  hasImage(id: string): boolean {
    return this.images.has(id);
  }
  addImage(id: string, image: unknown): void {
    this.images.set(id, image);
  }
  removeImage(id: string): void {
    this.images.delete(id);
  }
  featureStates: Array<{ source: string; id: string; state: unknown }> = [];
  setFeatureState(target: { source: string; id: string }, state: unknown): void {
    this.featureStates.push({ ...target, state });
  }
  getLayer(id: string): unknown {
    return this.layers.find((l) => l.id === id);
  }
  addLayer(spec: { id: string; type: string }, beforeId?: string): void {
    this.layers.push({
      id: spec.id,
      type: spec.type,
      spec,
      ...(beforeId === undefined ? {} : { beforeId }),
    });
  }
  removeLayer(id: string): void {
    this.layers = this.layers.filter((l) => l.id !== id);
  }
  getLayoutProperty(): unknown {
    return undefined;
  }
  setLayoutProperty(): void {
    /* not needed */
  }
  jumpTo(o: { center: [number, number]; zoom: number; bearing: number; pitch: number }): void {
    this.center = { lng: o.center[0], lat: o.center[1] };
    this.zoom = o.zoom;
    this.bearing = o.bearing;
    this.pitch = o.pitch;
  }
  getCenter(): { lng: number; lat: number } {
    return this.center;
  }
  getZoom(): number {
    return this.zoom;
  }
  getBearing(): number {
    return this.bearing;
  }
  getPitch(): number {
    return this.pitch;
  }
  triggerRepaint(): void {
    /* no frames in jsdom */
  }
  getTerrain(): null {
    return null;
  }
  setTerrain(spec: unknown): void {
    this.terrainCalls.push(spec);
  }
  queryTerrainElevation(): null {
    return null;
  }
  isSourceLoaded(): boolean {
    return false;
  }
  hasLayer(id: string): boolean {
    return this.layers.some((l) => l.id === id);
  }
}

export const STYLE_WITH_BUILDINGS = [
  { id: 'building', type: 'fill', source: 'omt', 'source-layer': 'building' },
  { id: 'label', type: 'symbol', source: 'omt', 'source-layer': 'name' },
];
