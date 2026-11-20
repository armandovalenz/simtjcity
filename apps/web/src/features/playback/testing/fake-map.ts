// A recording fake of the part of the MapLibre map the playback view touches (test use only).
import { vi } from 'vitest';

function toggleHandler(): { enable(): void; disable(): void; isEnabled(): boolean; on: boolean } {
  const h = {
    on: true,
    enable() {
      h.on = true;
    },
    disable() {
      h.on = false;
    },
    isEnabled: () => h.on,
  };
  return h;
}

export class FakeMap {
  static instances: FakeMap[] = [];
  static styleLayers: unknown[] = [];
  handlers = new Map<string, Array<(e: unknown) => void>>();
  sources = new Map<string, unknown>();
  layers: Array<{ id: string; type: string }> = [];
  removed = false;
  terrainCalls: unknown[] = [];
  /** Camera calls in order (`jumpTo`, `easeTo`, `panBy`), for the reduced-motion tests. */
  cameraCalls: string[] = [];
  pitchLimits: { min?: number; max?: number } = {};
  canvas = document.createElement('canvas');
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
  getStyle(): { layers: unknown[] } {
    return { layers: FakeMap.styleLayers };
  }
  getSource(id: string): unknown {
    return this.sources.has(id) ? { setData: vi.fn(), attribution: undefined } : undefined;
  }
  addSource(id: string, spec: unknown): void {
    this.sources.set(id, spec);
  }
  removeSource(id: string): void {
    this.sources.delete(id);
  }
  getLayer(id: string): unknown {
    return this.layers.find((l) => l.id === id);
  }
  addLayer(spec: { id: string; type: string }): void {
    this.layers.push({ id: spec.id, type: spec.type });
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
  jumpTo(o: { center?: [number, number]; zoom?: number; bearing?: number; pitch?: number }): void {
    this.cameraCalls.push('jumpTo');
    this.apply(o);
  }
  easeTo(o: {
    center?: [number, number];
    zoom?: number;
    bearing?: number;
    pitch?: number;
    duration?: number;
  }): void {
    this.cameraCalls.push('easeTo');
    this.apply(o);
  }
  panBy(): void {
    this.cameraCalls.push('panBy');
  }
  private apply(o: {
    center?: [number, number];
    zoom?: number;
    bearing?: number;
    pitch?: number;
  }): void {
    if (o.center !== undefined) this.center = { lng: o.center[0], lat: o.center[1] };
    this.zoom = o.zoom ?? this.zoom;
    this.bearing = o.bearing ?? this.bearing;
    this.pitch = o.pitch ?? this.pitch;
  }
  setMinPitch(n: number): void {
    this.pitchLimits.min = n;
  }
  setMaxPitch(n: number): void {
    this.pitchLimits.max = n;
  }
  getMinZoom(): number {
    return 0;
  }
  getMaxZoom(): number {
    return 22;
  }
  project(p: [number, number]): { x: number; y: number } {
    return { x: (p[0] - this.center.lng) * 1e6, y: (this.center.lat - p[1]) * 1e6 };
  }
  unproject(p: [number, number]): { lng: number; lat: number } {
    return { lng: this.center.lng + p[0] / 1e6, lat: this.center.lat - p[1] / 1e6 };
  }
  cameraForBounds(b: [[number, number], [number, number]]): {
    center: [number, number];
    zoom: number;
  } {
    return { center: [(b[0][0] + b[1][0]) / 2, (b[0][1] + b[1][1]) / 2], zoom: 16 };
  }
  dragPan = toggleHandler();
  dragRotate = toggleHandler();
  doubleClickZoom = toggleHandler();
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
