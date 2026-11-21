// OverlayController: owns the sources, layers, images and feature state of the editor overlay on a
// MapPort (Requirements 1.4, 2.6, 6.3, 8.1). It is idempotent: every add is guarded, and a
// `style.load` re-registers images, sources and layers and replays the last data and feature state.
import { featureStateDiff, type StateMap } from './feature-state';
import { registerImages, type ImageFactory, canvasImageFactory } from './images';
import { LAYER, PROMOTE_ID, SRC } from './layer-ids';
import { firstSymbolLayerId, networkLayers, type LayerLabels } from './layers';
import type { MapPort } from './map-port';
import type { OverlayCollection } from './sources';

const EMPTY: OverlayCollection = { type: 'FeatureCollection', features: [] };

export type SourceData = Partial<Record<(typeof SRC)[keyof typeof SRC], OverlayCollection>>;

export interface OverlayController {
  /** Replaces the data of the named sources (base sources once per load, derived on every change). */
  setData(data: SourceData): void;
  setFeatureState(next: StateMap): void;
  /** Shows or hides the closed and non-vehicle lanes (hidden by default, Requirement 26). */
  setAuxLanesVisible(visible: boolean): void;
  dispose(): void;
}

export function createOverlay(
  map: MapPort,
  options: {
    labels: LayerLabels;
    imageFactory?: ImageFactory;
    /** Set when the network has a `NetworkGeometry`; the latitude sizes the lane widths. */
    geometry?: { latitude: number } | null;
  },
): OverlayController {
  const data = new Map<string, OverlayCollection>();
  let applied: StateMap = new Map();
  let wanted: StateMap = new Map();
  let disposed = false;
  let auxVisible = false;

  function install(): void {
    registerImages(map, options.imageFactory ?? canvasImageFactory);
    const sourceIds = Object.values(SRC);
    for (const id of sourceIds) {
      if (map.getSource(id) === undefined) {
        map.addSource(id, { type: 'geojson', data: data.get(id) ?? EMPTY, promoteId: PROMOTE_ID });
      }
    }
    const beforeId = firstSymbolLayerId(map.getStyle());
    for (const plan of networkLayers(options.labels, { geometry: options.geometry ?? null })) {
      if (map.getLayer(plan.spec.id) !== undefined) continue;
      map.addLayer(plan.spec, plan.placement === 'belowLabels' ? beforeId : undefined);
    }
    // A new style has no feature state; replay what the user is looking at.
    applied = new Map();
    applyFeatureState();
    applyAuxVisibility();
  }
  function applyAuxVisibility(): void {
    for (const id of [LAYER.lanesAux, LAYER.connectionsAux]) {
      if (map.getLayer(id) !== undefined) {
        map.setLayoutProperty(id, 'visibility', auxVisible ? 'visible' : 'none');
      }
    }
  }

  function applyFeatureState(): void {
    const { set, clear } = featureStateDiff(applied, wanted);
    for (const op of clear) map.removeFeatureState({ source: op.source, id: op.id }, op.key);
    for (const op of set) map.setFeatureState({ source: op.source, id: op.id }, { [op.key]: true });
    applied = wanted;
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
    setAuxLanesVisible(visible) {
      auxVisible = visible;
      applyAuxVisibility();
    },
    dispose() {
      disposed = true;
      map.off('style.load', onStyleLoad);
      for (const layerId of Object.values(LAYER).reverse()) {
        if (map.getLayer(layerId) !== undefined) map.removeLayer(layerId);
      }
      for (const id of Object.values(SRC)) {
        if (map.getSource(id) !== undefined) {
          map.removeFeatureState({ source: id });
          map.removeSource(id);
        }
      }
    },
  };
}
