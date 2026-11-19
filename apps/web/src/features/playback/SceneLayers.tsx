// The map-bound half of the playback view. It renders inside `MapProvider`, so it can use `useMap()`,
// and mounts the layers in the design order (congestion, highlight, buildings, vehicles, telemetry)
// below the first symbol layer. Everything it shows is driven by the view model of its parent.
import { useEffect, useRef, useState, type ReactElement } from 'react';
import type { EdgeMetrics } from './layers/congestion-layer';
import { type SimulationClock, type TelemetryDot, type PlaybackViewModel } from '@simtj/playback';
import {
  announce,
  Button,
  TERRAIN_SOURCE_ID,
  useMap,
  useT,
  type SharedViewState,
} from '../../shared';
import { getEventBus } from '../../shared/events/use-bus';
import type { MlMap } from '../../shared/map/maplibre';
import type { ClientLogger } from '../../shared/logging/types';
import type { ChunkLoader } from './chunks/chunk-loader';
import type { PlaybackDeps } from './deps';
import { buildPlaybackLog } from './logging';
import { findBuildingSpec, mountBuildingLayer, type BuildingSpec } from './layers/building-layer';
import { buildCongestionGeoJson, mountCongestionLayer } from './layers/congestion-layer';
import { CongestionLegend } from './layers/CongestionLegend';
import { mountHighlightLayer, type HighlightLayer } from './layers/highlight-layer';
import { LAYER_IDS } from './layers/layer-ids';
import { mountTelemetryLayer, type TelemetryLayer } from './layers/telemetry-layer';
import { createVehicleLayer, type FrameStats, type VehicleLayer } from './layers/vehicle-layer';
import { enterSharedView } from './session/shared-view';
import type { RoadsIndex } from './session/roads';
import { createElevationSampler } from './terrain/elevation-sampler';
import { createTerrainController, type TerrainController } from './terrain/terrain-controller';
import { TerrainAttribution, TerrainToggle } from './terrain/TerrainToggle';
import { prefersReducedMotion, startPlaybackLoop } from './controls/playback-loop';
import { bindCanvasKeys } from './controls/canvas-keys';
import { useReplayT } from './replay/replay-catalog';

export interface SceneLayersProps {
  vm: PlaybackViewModel;
  clock: SimulationClock | null;
  loader: ChunkLoader | null;
  loaderVersion: number;
  dots: readonly TelemetryDot[];
  selected: SharedViewState['selectedFeature'] | undefined;
  roads: RoadsIndex | null;
  /** Origin of the placement: the study area bounding box centre. */
  origin: readonly [number, number];
  edgeMetrics: EdgeMetrics | null;
  /** The Congestion_Layer toggle lives in the view so it can request the roads it paints. */
  congestionOn: boolean;
  onCongestionChange: (on: boolean) => void;
  deps: PlaybackDeps;
  logger: ClientLogger;
  runId: string | null;
  correlationId: string;
  sampleIntervalSeconds: number;
  waitingChunkIndex: number | null;
  onMap: (map: MlMap | null) => void;
  onBuildingsAvailable: (available: boolean) => void;
  onTerrainChange: (on: boolean) => void;
  onFrameStats: (stats: FrameStats) => void;
  onShownLimit: (limit: number | null) => void;
  onLayerError: (e: unknown) => void;
  onContextLost: () => void;
}

export function SceneLayers(p: SceneLayersProps): ReactElement | null {
  const t = useT();
  const rt = useReplayT();
  const { map, status, terrainSourceId } = useMap();
  const ready = status === 'ready' && map !== null;
  const latest = useRef(p);
  latest.current = p;
  const vehicleRef = useRef<VehicleLayer | null>(null);
  const statsRef = useRef({ shown: 0, total: 0 });
  const [buildingSpec, setBuildingSpec] = useState<BuildingSpec | null>(null);
  const [terrain, setTerrain] = useState<TerrainController | null>(null);
  const [terrainState, setTerrainState] = useState<'unavailable' | 'off' | 'on' | 'failed'>('off');
  const [attribution, setAttribution] = useState<string | null>(null);

  // Hand the map to the parent so the exit write (1.5) runs before the Map_Provider removes it.
  useEffect(() => {
    p.onMap(ready ? map : null);
    return () => {
      latest.current.onMap(null);
    };
  }, [ready, map]);

  // Entry camera (1.1 to 1.4) and the style facts (2.1, 2.3).
  useEffect(() => {
    if (!ready) return;
    enterSharedView(getEventBus(), map);
    const spec = findBuildingSpec(map.getStyle());
    setBuildingSpec(spec);
    latest.current.onBuildingsAvailable(spec !== null);
  }, [ready, map]);

  const firstSymbolId = (m: MlMap): string | undefined =>
    m.getStyle().layers.find((l) => l.type === 'symbol')?.id;

  // Buildings.
  const wantBuildings = p.vm.layers.has('buildings');
  useEffect(() => {
    if (!ready || buildingSpec === null || !wantBuildings) return undefined;
    return mountBuildingLayer(map, buildingSpec);
  }, [ready, map, buildingSpec, wantBuildings]);

  // Vehicles (Three.js custom layer in the map's WebGL2 context).
  const wantVehicles = p.vm.layers.has('vehicles');
  useEffect(() => {
    if (!ready || !wantVehicles || p.clock === null) return undefined;
    const clock = p.clock;
    const layer = createVehicleLayer({
      id: LAYER_IDS.vehicles,
      origin: [p.origin[0], p.origin[1]],
      clock,
      elevation: () => (map.getTerrain() === null ? null : createElevationSampler(map)),
      onError: (e) => {
        latest.current.onLayerError(e);
      },
      onUnknownTypes: (m) => {
        const count = [...m.values()].reduce((a, b) => a + b, 0);
        latest.current.logger.log(
          buildPlaybackLog('PLAYBACK_UNKNOWN_VEHICLE_TYPE', {
            ...(latest.current.runId === null ? {} : { runId: latest.current.runId }),
            correlationId: latest.current.correlationId,
            count,
          }),
        );
      },
      onFrameStats: (s) => {
        statsRef.current = { shown: s.shownCount, total: s.totalCount };
        latest.current.onFrameStats(s);
      },
    });
    map.addLayer(layer, firstSymbolId(map));
    vehicleRef.current = layer;
    layer.setTrackWindow(p.loader?.window() ?? null);
    layer.setTerrainOn(map.getTerrain() !== null);
    map.triggerRepaint();
    return () => {
      vehicleRef.current = null;
      if (map.getLayer(LAYER_IDS.vehicles) !== undefined) map.removeLayer(LAYER_IDS.vehicles);
    };
    // The loader window is pushed by the effect below.
  }, [ready, map, wantVehicles, p.clock]);

  // New decoded chunks: swap the track window (the layer rebuilds meshes as needed).
  useEffect(() => {
    vehicleRef.current?.setTrackWindow(p.loader?.window() ?? null);
    if (ready) map.triggerRepaint();
  }, [p.loader, p.loaderVersion, ready, map]);

  // Telemetry dots (LIVE only).
  const wantTelemetry = p.vm.layers.has('telemetry');
  const telemetryRef = useRef<TelemetryLayer | null>(null);
  useEffect(() => {
    if (!ready || !wantTelemetry) return undefined;
    const layer = mountTelemetryLayer(map, firstSymbolId(map));
    telemetryRef.current = layer;
    return () => {
      telemetryRef.current = null;
      layer.remove();
    };
  }, [ready, map, wantTelemetry]);
  useEffect(() => {
    telemetryRef.current?.setDots(p.dots);
  }, [p.dots, wantTelemetry]);

  // Highlight of the selected road segment or intersection (1.4, 1.7).
  const wantHighlight = p.vm.layers.has('highlight');
  const highlightRef = useRef<HighlightLayer | null>(null);
  useEffect(() => {
    if (!ready || !wantHighlight) return undefined;
    const layer = mountHighlightLayer(map, LAYER_IDS.buildings);
    highlightRef.current = layer;
    return () => {
      highlightRef.current = null;
      layer.remove();
    };
  }, [ready, map, wantHighlight]);
  useEffect(() => {
    const layer = highlightRef.current;
    if (layer === null) return;
    layer.setRoads(p.roads);
    const found = layer.setSelected(p.selected ?? null);
    if (!found && p.roads !== null) announce(t('playback.selectionNotInNetwork'));
  }, [p.selected, p.roads, wantHighlight, t]);

  // Congestion (P1): mounted only with contract-validated per-edge metrics (X-02).
  useEffect(() => {
    if (!ready || !p.congestionOn || p.edgeMetrics === null || p.roads === null) return undefined;
    return mountCongestionLayer(
      map,
      buildCongestionGeoJson(p.roads, p.edgeMetrics),
      LAYER_IDS.highlight,
    );
  }, [ready, map, p.congestionOn, p.edgeMetrics, p.roads]);

  // Terrain (14).
  useEffect(() => {
    if (!ready) return undefined;
    const controller = createTerrainController(map, terrainSourceId, p.logger);
    setTerrain(controller);
    setTerrainState(controller.state());
    const off = controller.onChange(() => {
      const on = controller.state() === 'on';
      setTerrainState(controller.state());
      vehicleRef.current?.setTerrainOn(on);
      latest.current.onTerrainChange(on);
      const source = map.getSource(TERRAIN_SOURCE_ID) as { attribution?: string } | undefined;
      setAttribution(on ? (source?.attribution ?? null) : null);
      map.triggerRepaint();
    });
    const onData = (e: object): void => {
      if ('sourceId' in e && e.sourceId === TERRAIN_SOURCE_ID) {
        vehicleRef.current?.invalidate();
        map.triggerRepaint();
      }
    };
    map.on('data', onData);
    return () => {
      off();
      map.off('data', onData);
      controller.dispose();
      setTerrain(null);
    };
  }, [ready, map, terrainSourceId, p.logger]);

  // Context loss (11.3): keep the browser's chance to restore, pause, report.
  useEffect(() => {
    if (!ready) return undefined;
    const canvas = map.getCanvas();
    const onLost = (event: Event): void => {
      event.preventDefault();
      latest.current.clock?.pause();
      latest.current.onContextLost();
    };
    canvas.addEventListener('webglcontextlost', onLost);
    return () => {
      canvas.removeEventListener('webglcontextlost', onLost);
    };
  }, [ready, map]);

  // The playback loop: one rAF chain while playing (4.13) and the frame-rate fallback (6.5).
  useEffect(() => {
    if (!ready || p.clock === null) return undefined;
    return startPlaybackLoop({
      clock: p.clock,
      map,
      raf: p.deps.raf,
      caf: p.deps.caf,
      counts: () => statsRef.current,
      onShownLimit: (limit) => {
        vehicleRef.current?.setShownLimit(limit);
        latest.current.onShownLimit(limit);
      },
    });
  }, [ready, map, p.clock, p.deps.raf, p.deps.caf]);

  // Keys on the map canvas container as well as on the controls (10.2, 18.7).
  useEffect(() => {
    if (!ready || p.clock === null) return undefined;
    return bindCanvasKeys(map.getCanvasContainer(), p.clock, { t, rt });
  }, [ready, map, p.clock, t, rt]);
  if (!ready) return null;
  const reduced = prefersReducedMotion(p.deps.matchMedia);
  return (
    <div
      className="absolute top-2 left-2 z-2 flex max-w-72 flex-col items-start gap-2"
      data-reduced-motion={reduced}
    >
      <TerrainToggle
        state={terrainState}
        onSet={(on) => {
          terrain?.setOn(on);
        }}
      />
      <Button
        aria-pressed={p.congestionOn && p.edgeMetrics !== null}
        disabled={p.edgeMetrics === null}
        onClick={() => {
          p.onCongestionChange(!p.congestionOn);
        }}
      >
        {t('playback.congestion.toggle')}
      </Button>
      {p.edgeMetrics === null ? (
        <p className="m-0 rounded-md border border-map-overlay-line bg-map-overlay px-2 py-1 text-xs text-muted shadow-overlay">
          {t('playback.congestion.unavailable')}
        </p>
      ) : null}
      {p.congestionOn && p.edgeMetrics !== null ? <CongestionLegend /> : null}
      <TerrainAttribution html={terrainState === 'on' ? attribution : null} />
    </div>
  );
}
