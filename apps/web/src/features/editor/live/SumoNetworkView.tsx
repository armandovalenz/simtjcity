// SumoNetworkView: a read-only 2D view of the SUMO network (lanes at real width on dark asphalt,
// simplified roads for a revision without `NetworkGeometry`) with optional live vehicle points.
// It shares the overlay layers of the editor but registers no click, hover or camera-store
// listener and holds no editor state, so nothing can be edited here. `livePoints` is plain GeoJSON
// (WGS84 `[longitude, latitude]`); the map is created once and a new value only calls `setData`.
import { parseContract, type NetworkGeometry } from '@simtj/contracts';
import { RoadsFeatureCollectionSchema, type RoadsFeatureCollection } from '@simtj/geospatial';
import { useEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { MapProvider, useApiClient, useMap, useT } from '../../../shared';
import { useEditorT } from '../i18n/editor-messages';
import { networkArtifact } from '../endpoints';
import { SRC } from '../map/layer-ids';
import type { MapPort } from '../map/map-port';
import {
  geometryLatitude,
  connectionSourceData,
  junctionShapeSourceData,
  laneSourceData,
} from '../map/network-geometry';
import { createOverlay } from '../map/overlay-controller';
import { edgeSourceData, junctionSourceData, stopSourceData } from '../map/sources';
import { browserFetch } from '../session/effect-runner';
import { createLiveLayer, type LiveLayer } from './live-layer';
import type { LiveTiming } from './live-interpolation';
import { countLivePoints, type LivePoints } from './live-points';

export interface SumoNetworkViewProps {
  readonly projectId: string;
  readonly areaId: string;
  readonly networkRevisionId: string;
  /** Vehicle positions, WGS84 `[longitude, latitude]`. Properties may hold `vehicleId`, `vehicleType`, `speedMps`, `headingDeg`, `prevLon`, `prevLat`, `prevHeadingDeg`. */
  readonly livePoints?: LivePoints;
  /**
   * Timing of the newest sample. With it, points that carry `prevLon`, `prevLat` (and optionally
   * `prevHeadingDeg`) glide from the previous to the current position over `sampleIntervalMs`.
   * `sampleReceivedAtMs` is on the `Date.now()` clock. Omitted, or with reduced motion: no glide.
   */
  readonly liveTiming?: { readonly sampleReceivedAtMs: number; readonly sampleIntervalMs: number };
  /**
   * Optional layers mounted inside the map context, only after the network overlay and the live
   * layer are installed, so their map layers stack above both. They `useMap()` as usual. Omitted:
   * nothing changes.
   */
  readonly children?: ReactNode;
}

interface Network {
  readonly roads: RoadsFeatureCollection;
  readonly geometry: NetworkGeometry | null;
}
type Load = { kind: 'loading' } | { kind: 'ready'; network: Network } | { kind: 'failed' };

const INITIAL_VIEW = { center: [-117.0, 32.53] as [number, number], zoom: 13 };
const FRAME =
  'relative h-full min-h-[320px] w-full overflow-hidden rounded-lg border border-line bg-sunken';

/** Renders the network of one revision, read-only. */
export function SumoNetworkView(props: SumoNetworkViewProps): ReactElement {
  const te = useEditorT();
  const { projectId, areaId, networkRevisionId } = props;
  const load = useNetwork(projectId, areaId, networkRevisionId);
  const [installed, setInstalled] = useState(false);
  const label = te('editor.live.networkLabel', {
    count: String(countLivePoints(props.livePoints)),
  });
  return (
    <div role="img" aria-label={label} className={FRAME} data-testid="sumo-network-view">
      <MapProvider initialView={INITIAL_VIEW}>
        {load.kind === 'ready' ? (
          <NetworkLayers
            network={load.network}
            livePoints={props.livePoints}
            liveTiming={props.liveTiming}
            onInstalled={props.children === undefined ? undefined : setInstalled}
          />
        ) : null}
        {props.children !== undefined && load.kind === 'ready' && installed ? props.children : null}
      </MapProvider>
      {load.kind === 'loading' ? (
        <p role="status" className="absolute left-3 top-3 m-0 rounded bg-raised px-2 py-1 text-sm">
          {te('editor.live.loading')}
        </p>
      ) : null}
      {load.kind === 'failed' ? (
        <p role="alert" className="absolute left-3 top-3 m-0 rounded bg-raised px-2 py-1 text-sm">
          {te('editor.live.failed')}
        </p>
      ) : null}
    </div>
  );
}

function NetworkLayers(props: {
  readonly network: Network;
  readonly livePoints: LivePoints | undefined;
  readonly liveTiming: LiveTiming | undefined;
  readonly onInstalled: ((installed: boolean) => void) | undefined;
}): null {
  const { map, status } = useMap();
  const t = useT();
  const te = useEditorT();
  const { roads, geometry } = props.network;
  const port = map === null || status !== 'ready' ? null : (map as unknown as MapPort);
  const aiSuggested = t('editor.overlay.aiSuggested');
  const busLane = te('editor.map.busLane');
  const live = useRef<LiveLayer | null>(null);
  const { onInstalled } = props;
  const latest = useRef(props.livePoints);
  latest.current = props.livePoints;
  const received = props.liveTiming?.sampleReceivedAtMs;
  const interval = props.liveTiming?.sampleIntervalMs;
  const timing = useMemo(
    () =>
      received === undefined || interval === undefined
        ? undefined
        : { sampleReceivedAtMs: received, sampleIntervalMs: interval },
    [received, interval],
  );
  const latestTiming = useRef(timing);
  latestTiming.current = timing;

  const bounds = useMemo(() => networkBounds(roads, geometry), [roads, geometry]);

  // Install the overlay and the live layer once per map and network; fit the camera to the network.
  useEffect(() => {
    if (port === null) return undefined;
    const overlay = createOverlay(port, {
      labels: { aiSuggested, busLane },
      geometry: geometry === null ? null : { latitude: geometryLatitude(geometry) },
    });
    overlay.setData({
      [SRC.edges]: edgeSourceData(roads, { edges: new Map() }),
      [SRC.junctions]: junctionSourceData(roads),
      [SRC.stops]: stopSourceData(roads),
      ...(geometry === null
        ? {}
        : {
            [SRC.lanes]: laneSourceData(geometry, roads),
            [SRC.connections]: connectionSourceData(geometry),
            [SRC.junctionShapes]: junctionShapeSourceData(geometry),
          }),
    });
    // Installed after the overlay, so it is above every road layer.
    const layer = createLiveLayer(port);
    layer.setPoints(latest.current, latestTiming.current);
    live.current = layer;
    if (bounds !== null) port.fitBounds(bounds, { padding: 32 });
    onInstalled?.(true);
    return () => {
      onInstalled?.(false);
      layer.dispose();
      live.current = null;
      overlay.dispose();
    };
  }, [port, roads, geometry, bounds, aiSuggested, busLane, onInstalled]);

  // New points: `setData` only.
  useEffect(() => {
    live.current?.setPoints(props.livePoints, timing);
  }, [props.livePoints, timing]);
  return null;
}

type Bounds = readonly [readonly [number, number], readonly [number, number]];

/** The network bounding box: the geometry's own bbox, else the extent of the road features. */
export function networkBounds(
  roads: RoadsFeatureCollection,
  geometry: NetworkGeometry | null,
): Bounds | null {
  if (geometry !== null) {
    const [west, south, east, north] = geometry.bboxWgs84;
    return [
      [west, south],
      [east, north],
    ];
  }
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  for (const f of roads.features) {
    if (f.geometry.type !== 'LineString') continue;
    for (const [lon = NaN, lat = NaN] of f.geometry.coordinates) {
      west = Math.min(west, lon);
      east = Math.max(east, lon);
      south = Math.min(south, lat);
      north = Math.max(north, lat);
    }
  }
  return Number.isFinite(west)
    ? [
        [west, south],
        [east, north],
      ]
    : null;
}

/** Fetches the `roads` and `networkGeometry` artifacts of one revision (geometry 404 = old revision). */
function useNetwork(projectId: string, areaId: string, networkRevisionId: string): Load {
  const api = useApiClient();
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  useEffect(() => {
    const guard = { cancelled: false };
    setLoad({ kind: 'loading' });
    const read = async (role: 'roads' | 'networkGeometry'): Promise<unknown> => {
      const presigned = await api.send(networkArtifact, {
        params: { projectId, areaId, networkRevisionId, role },
      });
      if (!presigned.ok) throw new Error('presign');
      const response = await browserFetch(presigned.data.url, {
        credentials: 'omit',
        method: 'GET',
      });
      if (role === 'networkGeometry' && response.status === 404) return null;
      if (!response.ok) throw new Error('fetch');
      return (await response.json()) as unknown;
    };
    void (async () => {
      try {
        const [rawRoads, rawGeometry] = await Promise.all([read('roads'), read('networkGeometry')]);
        const roads = RoadsFeatureCollectionSchema.safeParse(rawRoads);
        if (!roads.success) throw new Error('roads');
        let geometry: NetworkGeometry | null = null;
        if (rawGeometry !== null) {
          const parsed = parseContract('NetworkGeometry', rawGeometry);
          if (!parsed.ok) throw new Error('geometry');
          geometry = parsed.value;
        }
        if (!guard.cancelled) setLoad({ kind: 'ready', network: { roads: roads.data, geometry } });
      } catch {
        if (!guard.cancelled) setLoad({ kind: 'failed' });
      }
    })();
    return () => {
      guard.cancelled = true;
    };
  }, [api, projectId, areaId, networkRevisionId]);
  return load;
}
