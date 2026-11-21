// A recording fake of the map subset Vehicle_Layer_2D uses (test use only): sources with a `setData`
// spy, layers with their specs, images (`addImage` throws on a duplicate, like MapLibre), handlers.
import { vi } from 'vitest';
import type { Vehicle2DMap } from '../layers2d/vehicle-layer-2d';

export class FakeMap2D implements Vehicle2DMap {
  sources = new Map<string, { spec: unknown; setData: ReturnType<typeof vi.fn> }>();
  layers: Array<{ id: string; spec: Record<string, unknown>; beforeId: string | undefined }> = [];
  images = new Map<string, { sdf: boolean | undefined; pixelRatio: number | undefined }>();
  handlers = new Map<string, Set<(e: unknown) => void>>();
  addImageCalls = 0;
  addSource(id: string, spec: unknown): void {
    this.sources.set(id, { spec, setData: vi.fn() });
  }
  getSource(id: string): unknown {
    return this.sources.get(id);
  }
  removeSource(id: string): void {
    this.sources.delete(id);
  }
  addLayer(spec: unknown, beforeId?: string): void {
    const s = spec as Record<string, unknown>;
    this.layers.push({ id: s['id'] as string, spec: s, beforeId });
  }
  getLayer(id: string): unknown {
    return this.layers.find((l) => l.id === id);
  }
  removeLayer(id: string): void {
    this.layers = this.layers.filter((l) => l.id !== id);
  }
  hasImage(id: string): boolean {
    return this.images.has(id);
  }
  addImage(id: string, _image: unknown, options?: { sdf?: boolean; pixelRatio?: number }): void {
    if (this.images.has(id)) throw new Error(`An image named "${id}" already exists.`);
    this.addImageCalls += 1;
    this.images.set(id, { sdf: options?.sdf, pixelRatio: options?.pixelRatio });
  }
  removeImage(id: string): void {
    this.images.delete(id);
  }
  on(type: string, fn: (e: unknown) => void): void {
    const set = this.handlers.get(type) ?? new Set();
    set.add(fn);
    this.handlers.set(type, set);
  }
  off(type: string, fn: (e: unknown) => void): void {
    this.handlers.get(type)?.delete(fn);
  }
  emit(type: string, event: unknown = {}): void {
    for (const fn of [...(this.handlers.get(type) ?? [])]) fn(event);
  }
  handlerCount(): number {
    return [...this.handlers.values()].reduce((n, s) => n + s.size, 0);
  }
  /** The `setData` spy of a source. */
  setData(id: string): ReturnType<typeof vi.fn> {
    const source = this.sources.get(id);
    if (source === undefined) throw new Error(`no source ${id}`);
    return source.setData;
  }
  layerSpec(id: string): Record<string, unknown> {
    const l = this.layers.find((x) => x.id === id);
    if (l === undefined) throw new Error(`no layer ${id}`);
    return l.spec;
  }
}
