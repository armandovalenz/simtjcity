// Owns the live points source and layer on a MapPort. `setPoints` only calls `setData`; the source
// and layer are added once and again after a style reload, so the map is never re-created.
import type { MapPort } from '../map/map-port';
import {
  EMPTY_LIVE,
  LIVE_LAYER,
  LIVE_PROMOTE_ID,
  LIVE_SRC,
  livePointsLayer,
  livePointsSourceData,
  type LivePoints,
  type LiveSourceData,
} from './live-points';

export interface LiveLayer {
  setPoints(points: LivePoints | undefined): void;
  dispose(): void;
}

export function createLiveLayer(map: MapPort): LiveLayer {
  let data: LiveSourceData = EMPTY_LIVE;
  let disposed = false;
  function install(): void {
    if (map.getSource(LIVE_SRC) === undefined) {
      map.addSource(LIVE_SRC, { type: 'geojson', data, promoteId: LIVE_PROMOTE_ID });
    }
    // No `beforeId`: the layer goes on top of the roads (and the basemap labels).
    if (map.getLayer(LIVE_LAYER) === undefined) map.addLayer(livePointsLayer());
  }
  const onStyleLoad = (): void => {
    if (!disposed) install();
  };
  map.on('style.load', onStyleLoad);
  install();
  return {
    setPoints(points) {
      data = livePointsSourceData(points);
      map.getSource(LIVE_SRC)?.setData(data);
    },
    dispose() {
      disposed = true;
      map.off('style.load', onStyleLoad);
      if (map.getLayer(LIVE_LAYER) !== undefined) map.removeLayer(LIVE_LAYER);
      if (map.getSource(LIVE_SRC) !== undefined) map.removeSource(LIVE_SRC);
    },
  };
}
