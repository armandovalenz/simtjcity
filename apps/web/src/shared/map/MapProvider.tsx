// Map_Provider (Requirement 8). Imported only by Feature_Modules, so `maplibre-gl` stays in a
// shared lazy chunk. No service worker, Cache Storage or IndexedDB is used (8.3).
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react';
import { useRuntimeConfig } from '../config/runtime-config';
import { useT } from '../i18n/i18n';
import { newCorrelationId } from '../ids';
import { useLogger } from '../logging/use-logger';
import { MapAttribution } from './MapAttribution';
import { createMap, hasWebGl2, type MlMap, type RequestParameters } from './maplibre';
import { registerTerrainSource } from './terrain';
import { addMissingTileKey, withTileKey } from './tile-url';

export interface MapInitialView {
  /** `[longitude, latitude]` (8.5). */
  center: [number, number];
  zoom: number;
  bearing?: number;
  pitch?: number;
}

export interface MapProviderProps {
  initialView?: MapInitialView;
  children?: ReactNode;
}

export type MapStatus = 'loading' | 'ready' | 'failed';

export interface MapContextValue {
  map: MlMap | null;
  status: MapStatus;
  terrainSourceId: string | null;
}

type Failure =
  | { kind: 'style'; correlationId: string }
  | { kind: 'webgl' };

const MapContext = createContext<MapContextValue | null>(null);

export function useMap(): MapContextValue {
  const value = useContext(MapContext);
  if (value === null) throw new Error('useMap must be used inside MapProvider');
  return value;
}

interface MapErrorShape {
  status?: unknown;
  url?: unknown;
}

export function MapProvider({ initialView, children }: MapProviderProps): ReactElement {
  const t = useT();
  const config = useRuntimeConfig();
  const logger = useLogger();
  const container = useRef<HTMLDivElement>(null);
  const view = useRef(initialView);
  const [map, setMap] = useState<MlMap | null>(null);
  const [status, setStatus] = useState<MapStatus>('loading');
  const [terrainSourceId, setTerrainSourceId] = useState<string | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);

  const { tileStyleUrl, tileApiKey, terrainSourceUrl } = config;

  useEffect(() => {
    const element = container.current;
    if (element === null) return undefined;
    if (!hasWebGl2()) {
      logger.error('map.webgl.unavailable', { failureCategory: 'WEBGL_UNAVAILABLE' });
      setFailure({ kind: 'webgl' });
      setStatus('failed');
      return undefined;
    }

    const styleUrl = withTileKey(tileStyleUrl, tileApiKey);
    const initial = view.current;
    const created = createMap({
      container: element,
      style: styleUrl,
      attributionControl: false,
      transformRequest: (url: string): RequestParameters => ({
        url: addMissingTileKey(url, tileApiKey),
      }),
      ...(initial === undefined
        ? {}
        : {
            center: initial.center,
            zoom: initial.zoom,
            ...(initial.bearing === undefined ? {} : { bearing: initial.bearing }),
            ...(initial.pitch === undefined ? {} : { pitch: initial.pitch }),
          }),
    });

    let loaded = false;
    let failed = false;
    created.on('error', (event: { error?: unknown }) => {
      if (loaded || failed) return;
      const error = (event.error ?? {}) as MapErrorShape;
      const httpStatus = typeof error.status === 'number' ? error.status : undefined;
      const isStyleUrl = typeof error.url === 'string' && error.url === styleUrl;
      if (!isStyleUrl && !(httpStatus !== undefined && httpStatus >= 400)) return;
      failed = true;
      const correlationId = newCorrelationId();
      // Only the category and the status are logged: never the key or the style URL (8.6).
      logger.error('map.style.failed', {
        failureCategory: 'MAP_STYLE_FAILED',
        correlationId,
        ...(httpStatus === undefined ? {} : { httpStatus }),
      });
      setFailure({ kind: 'style', correlationId });
      setStatus('failed');
    });
    created.once('load', () => {
      if (failed) return;
      loaded = true;
      setTerrainSourceId(registerTerrainSource(created, terrainSourceUrl, tileApiKey));
      setStatus('ready');
    });
    setMap(created);

    return () => {
      created.remove();
      setMap(null);
      setStatus('loading');
      setTerrainSourceId(null);
      setFailure(null);
    };
  }, [tileStyleUrl, tileApiKey, terrainSourceUrl, logger]);

  const value = useMemo<MapContextValue>(
    () => ({ map, status, terrainSourceId }),
    [map, status, terrainSourceId],
  );

  return (
    <MapContext.Provider value={value}>
      <div style={{ position: 'relative', width: '100%', height: '100%' }}>
        <div ref={container} style={{ position: 'absolute', inset: 0 }} />
        <MapAttribution />
        {failure === null ? null : (
          <div role="alert" style={{ position: 'absolute', top: 0, left: 0, padding: '8px 16px' }}>
            {failure.kind === 'webgl' ? (
              <p>{t('map.webglUnavailable')}</p>
            ) : (
              <>
                <p>{t('map.tilesFailed')}</p>
                <p>{t('errors.reference', { correlationId: failure.correlationId })}</p>
              </>
            )}
          </div>
        )}
        {children}
      </div>
    </MapContext.Provider>
  );
}
