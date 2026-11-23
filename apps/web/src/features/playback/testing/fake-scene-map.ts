// An ordered fake of the map calls the scene makes (test use only). Unlike `FakeMap`, `addLayer`
// honours `beforeId`, so a test can assert the bottom-to-top order, and `getStyle` reflects the
// layers added so far.
import { vi } from 'vitest';
import type { SceneMapLike, SceneStyleLayer } from '../scene/scene-layers';

export class FakeSceneMap implements SceneMapLike {
  layers: SceneStyleLayer[];
  sources = new Map<string, unknown>();
  images = new Set<string>();
  visibility = new Map<string, string>();
  featureStates: Array<{ source: string; id: string; state: Record<string, unknown> }> = [];
  handlers = new Map<string, Array<() => void>>();
  addLayerCalls: Array<{ id: string; beforeId: string | undefined }> = [];
  repaints = 0;

  constructor(style: SceneStyleLayer[]) {
    this.layers = [...style];
  }

  getStyle(): { layers: readonly SceneStyleLayer[] } {
    return { layers: this.layers };
  }
  addSource(id: string, source: unknown): void {
    if (this.sources.has(id)) throw new Error(`Source "${id}" already exists`);
    this.sources.set(id, source);
  }
  getSource(id: string): unknown {
    return this.sources.get(id);
  }
  removeSource(id: string): void {
    this.sources.delete(id);
  }
  addLayer(layer: unknown, beforeId?: string): void {
    const spec = layer as SceneStyleLayer;
    if (this.layers.some((l) => l.id === spec.id)) throw new Error(`Layer "${spec.id}" exists`);
    this.addLayerCalls.push({ id: spec.id, beforeId });
    const at = beforeId === undefined ? -1 : this.layers.findIndex((l) => l.id === beforeId);
    const entry = { id: spec.id, type: spec.type };
    if (at < 0) this.layers.push(entry);
    else this.layers.splice(at, 0, entry);
  }
  moveLayer(id: string, beforeId?: string): void {
    const entry = this.layers.find((l) => l.id === id);
    if (entry === undefined) return;
    this.layers = this.layers.filter((l) => l.id !== id);
    const at = beforeId === undefined ? -1 : this.layers.findIndex((l) => l.id === beforeId);
    if (at < 0) this.layers.push(entry);
    else this.layers.splice(at, 0, entry);
  }
  getLayer(id: string): unknown {
    return this.layers.find((l) => l.id === id);
  }
  removeLayer(id: string): void {
    this.layers = this.layers.filter((l) => l.id !== id);
  }
  setLayoutProperty(id: string, name: string, value: unknown): void {
    if (name === 'visibility') this.visibility.set(id, String(value));
  }
  hasImage(id: string): boolean {
    return this.images.has(id);
  }
  addImage(id: string): void {
    this.images.add(id);
  }
  removeImage(id: string): void {
    this.images.delete(id);
  }
  setFeatureState = vi.fn(
    (target: { source: string; id: string }, state: Record<string, unknown>): void => {
      this.featureStates.push({ ...target, state });
    },
  );
  on(type: string, listener: () => void): void {
    this.handlers.set(type, [...(this.handlers.get(type) ?? []), listener]);
  }
  off(type: string, listener: () => void): void {
    this.handlers.set(
      type,
      (this.handlers.get(type) ?? []).filter((f) => f !== listener),
    );
  }
  emit(type: string): void {
    for (const fn of [...(this.handlers.get(type) ?? [])]) fn();
  }
  triggerRepaint(): void {
    this.repaints += 1;
  }

  ids(): string[] {
    return this.layers.map((l) => l.id);
  }
  /** A style reload: the style layers and sources of the scene vanish, images too. */
  reloadStyle(style: SceneStyleLayer[]): void {
    this.layers = [...style];
    this.sources.clear();
    this.images.clear();
    this.visibility.clear();
  }
}

export const BASE_STYLE: SceneStyleLayer[] = [
  { id: 'water', type: 'fill' },
  { id: 'roads', type: 'line' },
  { id: 'building', type: 'fill-extrusion' },
  { id: 'labels', type: 'symbol' },
];
