// ZoneController: owns the sources and layers of the places, gateways, drawing and desire lines on
// a map port, and the opacity of each Map_Focus group (scenario-setup-ux R9.5). Idempotent like the
// network overlay: every add is guarded, and a `style.load` re-adds sources and layers and replays
// the last data and opacity. A layer outside the focus is dimmed with a paint property, never
// removed.
import { registerImages, type ImageFactory } from './images';
import type { MapPort } from './map-port';
import { firstSymbolLayerId } from './layers';
import { EMPTY_ZONE_COLLECTION, type ZoneCollection } from './zone-sources';
import { ZONE_LAYER, ZONE_LAYER_GROUP, ZONE_SRC, zoneLayers } from './zone-layers';
import type { FocusLayer } from '../setup/focus/map-focus';

/** The part of the real map the controller needs beyond `MapPort`. */
export interface ZonePort extends MapPort {
  setPaintProperty(layerId: string, name: string, value: unknown): void;
}

export type ZoneGroup = 'zones' | 'gateways' | 'desireLines';

type SourceId = (typeof ZONE_SRC)[keyof typeof ZONE_SRC];

/** Network layers the Map_Focus dims together (the road network is the `network` focus layer). */
const NETWORK_OPACITY: ReadonlyArray<readonly [string, string, number]> = [
  ['ed-edges-context', 'line-opacity', 0.8],
  ['ed-edges', 'line-opacity', 1],
  ['ed-junctions', 'circle-opacity', 1],
  ['ed-junctions', 'circle-stroke-opacity', 1],
];

export interface ZoneController {
  /** Dims or restores the road network layers that exist (selection and issue highlights stay). */
  setNetworkOpacity(factor: number): void;
  setData(id: SourceId, data: ZoneCollection): void;
  /** Factor 0 to 1 for a Map_Focus group: 1 in focus, 0.3 outside it, 0 turned off. */
  setOpacity(group: ZoneGroup, factor: number): void;
  dispose(): void;
}

/** What each layer's opacity paint properties are at full strength. */
const OPACITY: Readonly<
  Record<string, ReadonlyArray<readonly [string, number | readonly unknown[]]>>
> = {
  [ZONE_LAYER.fill]: [['fill-opacity', 0.08]],
  [ZONE_LAYER.hatch]: [['fill-opacity', 0.35]],
  [ZONE_LAYER.outline]: [['line-opacity', 1]],
  [ZONE_LAYER.outlineDashed]: [['line-opacity', 1]],
  [ZONE_LAYER.drawingLine]: [['line-opacity', 1]],
  [ZONE_LAYER.drawingCorners]: [
    ['circle-opacity', 1],
    ['circle-stroke-opacity', 1],
  ],
  [ZONE_LAYER.badge]: [['text-opacity', 1]],
  [ZONE_LAYER.gateways]: [['icon-opacity', 1]],
  [ZONE_LAYER.gatewayRing]: [['circle-stroke-opacity', 1]],
  [ZONE_LAYER.desireSolid]: [
    ['line-opacity', ['case', ['boolean', ['get', 'selected'], false], 1, 0.7]],
  ],
  [ZONE_LAYER.desireDashed]: [
    ['line-opacity', ['case', ['boolean', ['get', 'selected'], false], 1, 0.7]],
  ],
  [ZONE_LAYER.desireArrows]: [['icon-opacity', 1]],
};

/** The value to hand to `setPaintProperty`: the base scaled by `factor`. */
export function scaledOpacity(base: number | readonly unknown[], factor: number): unknown {
  return typeof base === 'number' ? base * factor : ['*', factor, base];
}

export function createZoneController(
  map: ZonePort,
  options: { imageFactory?: ImageFactory } = {},
): ZoneController {
  const data = new Map<string, ZoneCollection>();
  const factors = new Map<ZoneGroup, number>();
  let disposed = false;
  let networkFactor = 1;

  function applyNetwork(): void {
    for (const [layerId, name, base] of NETWORK_OPACITY) {
      if (map.getLayer(layerId) !== undefined)
        map.setPaintProperty(layerId, name, base * networkFactor);
    }
  }

  function apply(group?: ZoneGroup): void {
    for (const [layerId, props] of Object.entries(OPACITY)) {
      const g = ZONE_LAYER_GROUP[layerId as keyof typeof ZONE_LAYER_GROUP];
      if (group !== undefined && g !== group) continue;
      if (map.getLayer(layerId) === undefined) continue;
      const factor = factors.get(g) ?? 1;
      for (const [name, base] of props)
        map.setPaintProperty(layerId, name, scaledOpacity(base, factor));
    }
  }

  function install(): void {
    registerImages(map, options.imageFactory);
    for (const id of Object.values(ZONE_SRC)) {
      if (map.getSource(id) === undefined) {
        map.addSource(id, {
          type: 'geojson',
          data: data.get(id) ?? EMPTY_ZONE_COLLECTION,
        });
      }
    }
    const beforeId = firstSymbolLayerId(map.getStyle());
    for (const plan of zoneLayers()) {
      if (map.getLayer(plan.spec.id) !== undefined) continue;
      map.addLayer(plan.spec, plan.placement === 'belowLabels' ? beforeId : undefined);
    }
    apply();
    applyNetwork();
  }

  const onStyleLoad = (): void => {
    if (!disposed) install();
  };
  map.on('style.load', onStyleLoad);
  install();

  return {
    setData(id, next) {
      data.set(id, next);
      map.getSource(id)?.setData(next);
    },
    setNetworkOpacity(factor) {
      networkFactor = factor;
      applyNetwork();
    },
    setOpacity(group, factor) {
      if (factors.get(group) === factor) return;
      factors.set(group, factor);
      apply(group);
    },
    dispose() {
      disposed = true;
      map.off('style.load', onStyleLoad);
      for (const layerId of Object.values(ZONE_LAYER).reverse()) {
        if (map.getLayer(layerId) !== undefined) map.removeLayer(layerId);
      }
      for (const id of Object.values(ZONE_SRC)) {
        if (map.getSource(id) !== undefined) map.removeSource(id);
      }
    },
  };
}

/** Maps the focus table's layer names to the controller's groups. */
export function groupOf(layer: FocusLayer): ZoneGroup | null {
  switch (layer) {
    case 'zones':
    case 'gateways':
    case 'desireLines':
      return layer;
    case 'network':
    case 'studyBox':
      return null;
  }
}
