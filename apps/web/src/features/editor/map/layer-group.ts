// A group of overlay sources and layers on a MapPort, for the zone, desire line and box overlays.
// Like the OverlayController it is idempotent: every add is guarded, and `style.load` re-registers
// images, sources and layers and replays the last data and feature state (maplibre-source-wiring).
import { featureStateDiff, type StateMap } from './feature-state';
import { canvasImageFactory, registerImages, type ImageFactory } from './images';
import { PROMOTE_ID } from './layer-ids';
import { firstSymbolLayerId, type LayerPlan } from './layers';
import type { MapPort } from './map-port';
import type { OverlayCollection } from './sources';

const EMPTY: OverlayCollection = { type: 'FeatureCollection', features: [] };

export interface LayerGroup {
  setData(data: Readonly<Record<string, OverlayCollection>>): void;
  setFeatureState(next: StateMap): void;
  dispose(): void;
}

export function createLayerGroup(
  map: MapPort,
  sourceIds: readonly string[],
  plans: readonly LayerPlan[],
  imageFactory: ImageFactory = canvasImageFactory,
): LayerGroup {
  const data = new Map<string, OverlayCollection>();
  let applied: StateMap = new Map();
  let wanted: StateMap = new Map();
  let disposed = false;

  function applyFeatureState(): void {
    const { set, clear } = featureStateDiff(applied, wanted);
    for (const op of clear) map.removeFeatureState({ source: op.source, id: op.id }, op.key);
    for (const op of set) map.setFeatureState({ source: op.source, id: op.id }, { [op.key]: true });
    applied = wanted;
  }

  function install(): void {
    registerImages(map, imageFactory);
    for (const id of sourceIds) {
      if (map.getSource(id) === undefined) {
        map.addSource(id, { type: 'geojson', data: data.get(id) ?? EMPTY, promoteId: PROMOTE_ID });
      }
    }
    const beforeId = firstSymbolLayerId(map.getStyle());
    for (const plan of plans) {
      if (map.getLayer(plan.spec.id) !== undefined) continue;
      map.addLayer(plan.spec, plan.placement === 'belowLabels' ? beforeId : undefined);
    }
    applied = new Map();
    applyFeatureState();
  }

  const onStyleLoad = (): void => {
    if (!disposed) install();
  };
  map.on('style.load', onStyleLoad);
  install();

  return {
    setData(next) {
      for (const [id, collection] of Object.entries(next)) {
        data.set(id, collection);
        map.getSource(id)?.setData(collection);
      }
    },
    setFeatureState(next) {
      wanted = next;
      applyFeatureState();
    },
    dispose() {
      disposed = true;
      map.off('style.load', onStyleLoad);
      for (const plan of [...plans].reverse()) {
        if (map.getLayer(plan.spec.id) !== undefined) map.removeLayer(plan.spec.id);
      }
      for (const id of sourceIds) {
        if (map.getSource(id) !== undefined) {
          map.removeFeatureState({ source: id });
          map.removeSource(id);
        }
      }
    },
  };
}
