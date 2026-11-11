// A recording fake of the MapLibre style API used by the layer modules (test use only).
export interface FakeLayer {
  id: string;
  type: string;
  beforeId: string | undefined;
  spec: Record<string, unknown>;
}

export class FakeStyleMap {
  layers: FakeLayer[] = [];
  sources = new Map<string, { spec: unknown; data: unknown }>();
  layout = new Map<string, Record<string, unknown>>();

  addLayer(spec: unknown, beforeId?: string): void {
    const s = spec as Record<string, unknown> & { id: string; type: string };
    const index = beforeId === undefined ? -1 : this.layers.findIndex((l) => l.id === beforeId);
    const layer: FakeLayer = { id: s.id, type: s.type, beforeId, spec: s };
    if (index < 0) this.layers.push(layer);
    else this.layers.splice(index, 0, layer);
  }
  getLayer(id: string): unknown {
    return this.layers.find((l) => l.id === id);
  }
  removeLayer(id: string): void {
    this.layers = this.layers.filter((l) => l.id !== id);
  }
  getLayoutProperty(id: string, name: string): unknown {
    return this.layout.get(id)?.[name];
  }
  setLayoutProperty(id: string, name: string, value: unknown): void {
    this.layout.set(id, { ...this.layout.get(id), [name]: value });
  }
  addSource(id: string, spec: unknown): void {
    this.sources.set(id, { spec, data: (spec as { data?: unknown }).data });
  }
  getSource(id: string): unknown {
    const entry = this.sources.get(id);
    if (entry === undefined) return undefined;
    return {
      setData: (data: unknown) => {
        entry.data = data;
      },
    };
  }
  removeSource(id: string): void {
    this.sources.delete(id);
  }
  dataOf(id: string): unknown {
    return this.sources.get(id)?.data;
  }
}
