// The map-bound half of the playback view. It renders inside `MapProvider`, so it can use `useMap()`,
// and mounts the layers in the design order (congestion, highlight, buildings, vehicles, telemetry)
// below the first symbol layer. Everything it shows is driven by the view model of its parent.
import { useEffect, useRef, useState, type ReactElement } from 'react';
import { createPortal } from 'react-dom';
import type { EdgeMetrics } from './layers/congestion-layer';
import {
  type PedestrianPlan,
  type RoadEdge,
  type RoadIndex,
  type SimulationClock,
  type TrackWindow,
  type TelemetryDot,
  type PlaybackViewModel,
} from '@simtj/playback';
import { announce, TERRAIN_SOURCE_ID, useMap, useT, type SharedViewState } from '../../shared';
import { getEventBus } from '../../shared/events/use-bus';
import type { MlMap } from '../../shared/map/maplibre';
import type { ClientLogger } from '../../shared/logging/types';
import type { ChunkLoader } from './chunks/chunk-loader';
import type { PlaybackDeps } from './deps';
import { buildPlaybackLog } from './logging';
import { findBuildingSpec, mountBuildingLayer, type BuildingSpec } from './layers/building-layer';
import { buildFlowBuffers } from './layers/congestion-flow-data';
import {
  createCongestionFlowLayer,
  mountCongestionFlow,
  type CongestionFlowLayer,
} from './layers/congestion-flow-layer';
import { CongestionLegend } from './layers/CongestionLegend';
import { CongestionSwitch } from './layers/CongestionSwitch';
import { mountHighlightLayer, type HighlightLayer } from './layers/highlight-layer';
import { LAYER_IDS } from './layers/layer-ids';
import { tolerateRemovedMap } from './layers/map-removed';
import { mountTelemetryLayer, type TelemetryLayer } from './layers/telemetry-layer';
import {
  createVehicleLayer,
  type FrameStats,
  type ModelsState,
  type VehicleLayer,
} from './layers/vehicle-layer';
import { enterSharedView, setSelectedEdge, writeSharedView } from './session/shared-view';
import type { RoadsIndex } from './session/roads';
import { mountAtmosphere, mountHillshade } from './terrain/atmosphere';
import { createElevationSampler } from './terrain/elevation-sampler';
import { createTerrainController, type TerrainController } from './terrain/terrain-controller';
import { TerrainAttribution, TerrainToggle } from './terrain/TerrainToggle';
import { startPlaybackLoop } from './controls/playback-loop';
import type { AnnounceValues, CameraController, SelectionNotice } from './camera/camera-controller';
import { mountCamera } from './camera/camera-mount';
import { studyBoundsOf } from './camera/study-bounds';
import {
  createPedestrianLayer,
  type PedestrianLayer,
  type PedestrianModelsState,
} from './layers/pedestrian-layer';
import type { PlaybackKey } from './playback-key';
import { bindCanvasKeys } from './controls/canvas-keys';
import { keyToAction } from './controls/keymap';
import { useReplayT } from './replay/replay-catalog';
import { useBridges } from './bridges/use-bridges';

export interface SceneLayersProps {
  vm: PlaybackViewModel;
  clock: SimulationClock | null;
  loader: ChunkLoader | null;
  loaderVersion: number;
  dots: readonly TelemetryDot[];
  selected: SharedViewState['selectedFeature'] | undefined;
  roads: RoadsIndex | null;
  /**
   * Road_Guard index (Requirement 30). Until it exists no vehicle is drawn: the golden rule is
   * never traded for an earlier first frame.
   */
  roadIndex: RoadIndex | null;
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
  /** The Map_Provider's status, for the status chip: the map is not ready while its style and first tiles load. */
  onMapStatus?: (status: 'loading' | 'ready' | 'failed' | null) => void;
  onBuildingsAvailable: (available: boolean) => void;
  /** The Buildings switch of the Scene layers list (on by default); needs `vm.layers` to have 'buildings'. */
  buildingsOn: boolean;
  /** The "Bridges and overpasses" switch (on by default): decks over the basemap's bridges. */
  bridgesOn?: boolean;
  onTerrainChange: (on: boolean) => void;
  onFrameStats: (stats: FrameStats) => void;
  onShownLimit: (limit: number | null) => void;
  onLayerError: (e: unknown) => void;
  onContextLost: () => void;
  /** Effective Reduced_Motion (system or in-module toggle), read live (21.9, 21.10). */
  reducedMotion: boolean;
  /** Hands the Camera_Controller to the view for its panel and keys; `null` on unmount. */
  onCamera: (camera: CameraController | null) => void;
  /** Resolves and announces a camera message once per user action (21.7). */
  onCameraAnnounce: (key: PlaybackKey, values?: AnnounceValues) => void;
  /** Selection facts that are not camera announcements (27.14). */
  onSelectionNotice?: (n: SelectionNotice) => void;
  /** Increments on every seek, scrub or step (cut the follow, reset Pedestrian_Time). */
  seekSignal: number;
  /** Ambient pedestrians (Requirement 23): mounted only when `pedestrianPlan` is set. */
  pedestrianPlan: PedestrianPlan | null;
  onPedestriansAutoOff: () => void;
  /** Where the terrain, congestion and attribution controls render: an element of the left panel
   *  (`null` until it mounts), or `undefined` for the original absolutely positioned block. */
  controlsSlot?: HTMLElement | null;
  /** Hands the vehicle hit test to the selection picking so a vehicle click stays the camera's. */
  onVehicleProbe?: (probe: ((point: { x: number; y: number }) => boolean) | null) => void;
  /** Where the vehicle model load stands (24.11, 24.12). */
  onVehicleModels?: (state: ModelsState) => void;
  /** Where the people and dog model load stands (25.11, 25.12). */
  onPedestrianModels?: (state: PedestrianModelsState) => void;
}

/**
 * The smoothed visual heading is on (21.21). Only the test build, which the benchmark runs, reads
 * `?smoothHeading=0` to switch it off so its cost can be measured; production never reads it.
 */
function smoothHeadingDefault(): boolean {
  return !(
    import.meta.env.MODE === 'test' &&
    new URLSearchParams(window.location.search).get('smoothHeading') === '0'
  );
}

/**
 * The ADR-014 models are on. Only the test build, which the benchmark runs, reads `?models=0` to draw
 * the boxes and plain figures instead, so the models' cost can be measured; production never reads it.
 */
function modelsDefault(): boolean {
  return !(
    import.meta.env.MODE === 'test' &&
    new URLSearchParams(window.location.search).get('models') === '0'
  );
}

/** The track window with Road_Guard flags, or null (draw nothing) while there is no road index. */
function guardedWindow(
  loader: ChunkLoader | null,
  roadIndex: RoadIndex | null,
): TrackWindow | null {
  if (loader === null || roadIndex === null) return null;
  return loader.window(roadIndex);
}

export function SceneLayers(p: SceneLayersProps): ReactElement | null {
  const t = useT();
  const rt = useReplayT();
  const { map, status, terrainSourceId } = useMap();
  const ready = status === 'ready' && map !== null;
  const latest = useRef(p);
  latest.current = p;
  const vehicleRef = useRef<VehicleLayer | null>(null);
  const congestionRef = useRef<CongestionFlowLayer | null>(null);
  const statsRef = useRef({ shown: 0, total: 0 });
  const [buildingSpec, setBuildingSpec] = useState<BuildingSpec | null>(null);
  const [terrain, setTerrain] = useState<TerrainController | null>(null);
  const [terrainState, setTerrainState] = useState<'unavailable' | 'off' | 'on' | 'failed'>('off');
  const [attribution, setAttribution] = useState<string | null>(null);

  useEffect(() => {
    p.onMapStatus?.(status);
    return () => {
      latest.current.onMapStatus?.(null);
    };
  }, [status]);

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

  // `getStyle()` is undefined while a style swap is in flight; no symbol layer is known then.
  const firstSymbolId = (m: MlMap): string | undefined =>
    (m.getStyle() as ReturnType<MlMap['getStyle']> | undefined)?.layers.find(
      (l) => l.type === 'symbol',
    )?.id;

  // Buildings.
  const wantBuildings = p.vm.layers.has('buildings') && p.buildingsOn;
  useEffect(() => {
    if (!ready || buildingSpec === null || !wantBuildings) return undefined;
    let unmount = mountBuildingLayer(map, buildingSpec, p.logger);
    // A style reload drops the layer; mount it again against the new style.
    const onStyleLoad = (): void => {
      if (map.getLayer(LAYER_IDS.buildings) !== undefined) return;
      const next = findBuildingSpec(map.getStyle());
      if (next !== null) unmount = mountBuildingLayer(map, next, p.logger);
    };
    map.on('style.load', onStyleLoad);
    return () => {
      map.off('style.load', onStyleLoad);
      unmount();
    };
  }, [ready, map, buildingSpec, wantBuildings, p.logger]);

  // Bridge decks (bridges/): their own custom layer, and the heights vehicles and ribbons follow.
  const bridges = useBridges({
    ready,
    map: ready ? map : null,
    on: p.bridgesOn ?? true,
    origin: p.origin,
    roads: p.roads,
    logger: p.logger,
    onError: (e) => {
      latest.current.onLayerError(e);
    },
  });
  const bridgeField = bridges.field;
  // Sky, fog, light and haze for the pitched view (visual only, best effort).
  useEffect(() => {
    if (!ready) return undefined;
    const offAtmosphere = mountAtmosphere(map, p.logger);
    return () => {
      offAtmosphere();
    };
  }, [ready, map, p.logger]);

  // The selection ring follows the controller's selection (27.2). A function, not a hook, so the
  // vehicle layer effect and the camera effect can both call it.
  function pushSelection(camera: CameraController | null, layer: VehicleLayer | null): void {
    if (layer === null) return;
    const s = camera?.selection() ?? null;
    layer.setSelection(
      s === null || s.vehicleId === null || !s.present
        ? null
        : { vehicleId: s.vehicleId, following: camera?.state().mode === 'follow' },
    );
  }

  // Vehicles (Three.js custom layer in the map's WebGL2 context).
  const wantVehicles = p.vm.layers.has('vehicles');
  useEffect(() => {
    if (!ready || !wantVehicles || p.clock === null) return undefined;
    const clock = p.clock;
    const layer = createVehicleLayer({
      id: LAYER_IDS.vehicles,
      origin: [p.origin[0], p.origin[1]],
      clock,
      smoothHeading: smoothHeadingDefault(),
      useModels: modelsDefault(),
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
      onModelsState: (state) => {
        latest.current.onVehicleModels?.(state);
      },
      reducedMotion: () => latest.current.reducedMotion,
      bridges: bridgeField,
    });
    map.addLayer(layer, firstSymbolId(map));
    vehicleRef.current = layer;
    pushSelection(cameraRef.current, layer);
    layer.setTrackWindow(guardedWindow(p.loader, p.roadIndex));
    layer.setTerrainOn(map.getTerrain() !== null);
    map.triggerRepaint();
    return () => {
      vehicleRef.current = null;
      tolerateRemovedMap(() => {
        if (map.getLayer(LAYER_IDS.vehicles) !== undefined) map.removeLayer(LAYER_IDS.vehicles);
      });
    };
    // The loader window is pushed by the effect below.
  }, [ready, map, wantVehicles, p.clock]);

  // New decoded chunks: swap the track window (the layer rebuilds meshes as needed).
  useEffect(() => {
    vehicleRef.current?.setTrackWindow(guardedWindow(p.loader, p.roadIndex));
    if (ready) map.triggerRepaint();
  }, [p.loader, p.loaderVersion, p.roadIndex, ready, map]);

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

  // Congestion (P1): mounted only with contract-validated per-edge metrics (X-02). The flat flow
  // ribbons read the Simulation_Clock, so they need it; without one the layer stays off.
  useEffect(() => {
    if (
      !ready ||
      !p.congestionOn ||
      p.edgeMetrics === null ||
      p.roads === null ||
      p.clock === null
    ) {
      return undefined;
    }
    const layer = createCongestionFlowLayer({
      id: LAYER_IDS.congestion,
      origin: [p.origin[0], p.origin[1]],
      clock: p.clock,
      buffers: buildFlowBuffers(p.roads, p.edgeMetrics, undefined, { densify: bridges.edges }),
      bridges: bridgeField,
      reducedMotion: () => latest.current.reducedMotion,
      elevation: () => (map.getTerrain() === null ? null : createElevationSampler(map)),
      onError: (e) => {
        latest.current.onLayerError(e);
      },
    });
    const unmount = mountCongestionFlow(map, layer);
    congestionRef.current = layer;
    layer.setTerrainOn(map.getTerrain() !== null);
    map.triggerRepaint();
    return () => {
      congestionRef.current = null;
      unmount();
    };
  }, [
    ready,
    map,
    p.congestionOn,
    p.edgeMetrics,
    p.roads,
    p.clock,
    p.origin[0],
    p.origin[1],
    bridges.edges,
  ]);
  // Reduced motion is read on every frame; a change while paused still needs one repaint.
  useEffect(() => {
    if (ready) map.triggerRepaint();
  }, [ready, map, p.reducedMotion]);

  // Terrain (14).
  useEffect(() => {
    if (!ready) return undefined;
    const controller = createTerrainController(map, terrainSourceId, p.logger);
    setTerrain(controller);
    setTerrainState(controller.state());
    let unmountHillshade: (() => void) | null = null;
    const off = controller.onChange(() => {
      const on = controller.state() === 'on';
      unmountHillshade?.();
      unmountHillshade = on ? mountHillshade(map, p.logger) : null;
      setTerrainState(controller.state());
      vehicleRef.current?.setTerrainOn(on);
      pedestrianRef.current?.setTerrainOn(on);
      congestionRef.current?.setTerrainOn(on);
      bridges.invalidateGround();
      latest.current.onTerrainChange(on);
      const source = map.getSource(TERRAIN_SOURCE_ID) as { attribution?: string } | undefined;
      setAttribution(on ? (source?.attribution ?? null) : null);
      map.triggerRepaint();
    });
    // Terrain and its hillshade are on by default whenever the terrain source exists; the toggle
    // turns them off. With no source (`unavailable`) this does nothing and the toggle says so.
    controller.setOn(true);
    const onData = (e: object): void => {
      if ('sourceId' in e && e.sourceId === TERRAIN_SOURCE_ID) {
        vehicleRef.current?.invalidate();
        pedestrianRef.current?.invalidate();
        congestionRef.current?.invalidate();
        bridges.invalidateGround();
        map.triggerRepaint();
      }
    };
    map.on('data', onData);
    return () => {
      off();
      unmountHillshade?.();
      map.off('data', onData);
      controller.dispose();
      setTerrain(null);
    };
  }, [ready, map, terrainSourceId, p.logger]);

  // Camera_Controller (Requirements 21, 22): pointer mapping, click-to-follow, keys through the view.
  const cameraRef = useRef<CameraController | null>(null);
  const cameraRoads = useRef<{ source: RoadsIndex | null; edges: RoadEdge[] } | null>(null);
  useEffect(() => {
    if (!ready || p.clock === null) return undefined;
    const mounted = mountCamera({
      map,
      clock: p.clock,
      // Guarded like the drawn vehicles: the camera never follows a vehicle the guard hides.
      window: () => guardedWindow(latest.current.loader, latest.current.roadIndex),
      studyBounds: () => studyBoundsOf(latest.current.roads),
      reducedMotion: () => latest.current.reducedMotion,
      nowMs: p.deps.nowMs,
      writeView: (v) => {
        writeSharedView(getEventBus(), v);
      },
      announce: (key, values) => {
        latest.current.onCameraAnnounce(key, values);
      },
      notify: (n) => {
        latest.current.onSelectionNotice?.(n);
      },
      setSelectedFeature: (f) => {
        setSelectedEdge(getEventBus(), f === null ? null : f.id);
      },
      edgeMetrics: () => latest.current.edgeMetrics?.items ?? null,
      // The same array for the same roads index, so the controller's edge index is built once.
      roads: () => {
        const source = latest.current.roads;
        if (cameraRoads.current?.source !== source) {
          cameraRoads.current = {
            source,
            edges: (source?.features ?? []).flatMap((f) =>
              f.kind === 'edge' && f.geometry.type === 'LineString'
                ? [{ id: f.id, name: f.name, coords: f.geometry.coordinates }]
                : [],
            ),
          };
        }
        return cameraRoads.current.edges;
      },
      groundHeight: (pos) => {
        if (map.getTerrain() === null) return 0;
        return createElevationSampler(map)(pos) ?? 0;
      },
      // Hover feedback: cursor and the layer's hover id, one pick per animation frame (29.4).
      hover: {
        raf: (fn) =>
          p.deps.raf(() => {
            fn();
          }),
        caf: p.deps.caf,
        setHover: (id) => {
          vehicleRef.current?.setHover(id);
        },
      },
    });
    cameraRef.current = mounted.controller;
    latest.current.onCamera(mounted.controller);
    latest.current.onVehicleProbe?.(mounted.vehicleAt);
    pushSelection(mounted.controller, vehicleRef.current);
    const offSelection = mounted.controller.subscribe(() => {
      pushSelection(mounted.controller, vehicleRef.current);
    });
    return () => {
      offSelection();
      cameraRef.current = null;
      latest.current.onCamera(null);
      latest.current.onVehicleProbe?.(null);
      mounted.dispose();
    };
  }, [ready, map, p.clock, p.deps.nowMs]);

  // New edge metrics, roads or chunks change what "Show busiest area" can pick: recompute the ranking.
  useEffect(() => {
    cameraRef.current?.refreshRanking();
  }, [p.edgeMetrics, p.roads, p.loaderVersion, ready, p.clock]);

  // Ambient pedestrians (Requirement 23): own custom layer, drawn before the vehicles.
  const pedestrianRef = useRef<PedestrianLayer | null>(null);
  const wantPedestrians = p.vm.layers.has('vehicles') && p.pedestrianPlan !== null;
  useEffect(() => {
    if (!ready || !wantPedestrians || p.clock === null) return undefined;
    const layer = createPedestrianLayer({
      id: LAYER_IDS.pedestrians,
      origin: [p.origin[0], p.origin[1]],
      clock: p.clock,
      elevation: () => (map.getTerrain() === null ? null : createElevationSampler(map)),
      reducedMotion: () => latest.current.reducedMotion,
      useModels: modelsDefault(),
      onError: (e) => {
        latest.current.onLayerError(e);
      },
      onModelsState: (state) => {
        latest.current.onPedestrianModels?.(state);
      },
    });
    const before =
      map.getLayer(LAYER_IDS.vehicles) !== undefined ? LAYER_IDS.vehicles : firstSymbolId(map);
    map.addLayer(layer, before);
    layer.setPlan(latest.current.pedestrianPlan);
    layer.setTerrainOn(map.getTerrain() !== null);
    pedestrianRef.current = layer;
    map.triggerRepaint();
    return () => {
      pedestrianRef.current = null;
      tolerateRemovedMap(() => {
        if (map.getLayer(LAYER_IDS.pedestrians) !== undefined) {
          map.removeLayer(LAYER_IDS.pedestrians);
        }
      });
    };
  }, [ready, map, wantPedestrians, p.clock]);
  useEffect(() => {
    pedestrianRef.current?.setPlan(p.pedestrianPlan);
    if (ready) map.triggerRepaint();
  }, [p.pedestrianPlan, ready, map]);

  // A seek, scrub or step: the camera cuts and Pedestrian_Time follows the clock (22.9, 23.25).
  const lastSeek = useRef(p.seekSignal);
  useEffect(() => {
    if (lastSeek.current === p.seekSignal) return;
    lastSeek.current = p.seekSignal;
    cameraRef.current?.onSeek();
    pedestrianRef.current?.onSeek();
    if (ready) map.triggerRepaint();
  }, [p.seekSignal, ready, map]);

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
      camera: {
        onFrame: (dt, speed) => {
          cameraRef.current?.onFrame(dt, speed);
        },
        needsFrame: () => cameraRef.current?.needsFrame() === true,
      },
      pedestrians: {
        isOn: () => pedestrianRef.current !== null,
        onAutoOff: () => {
          latest.current.onPedestriansAutoOff();
        },
      },
    });
  }, [ready, map, p.clock, p.deps.raf, p.deps.caf]);

  // Keys on the map canvas container as well as on the controls (10.2, 18.7).
  useEffect(() => {
    if (!ready || p.clock === null) return undefined;
    return bindCanvasKeys(map.getCanvasContainer(), p.clock, { t, rt });
  }, [ready, map, p.clock, t, rt]);
  // A step or seek key on the canvas moved the clock: cut the camera and resync Pedestrian_Time,
  // as the controls' `onSeek` does (22.9, 23.25). Declared after the binding above, so it runs after it.
  useEffect(() => {
    if (!ready) return undefined;
    const container = map.getCanvasContainer();
    const onKeyDown = (e: KeyboardEvent): void => {
      const action = keyToAction(e);
      if (action?.kind !== 'step' && action?.kind !== 'seekBy') return;
      cameraRef.current?.onSeek();
      pedestrianRef.current?.onSeek();
    };
    container.addEventListener('keydown', onKeyDown);
    return () => {
      container.removeEventListener('keydown', onKeyDown);
    };
  }, [ready, map]);
  if (!ready) return null;
  const reduced = p.reducedMotion;
  const embedded = p.controlsSlot !== undefined;
  const controls = (
    <div
      className={
        embedded
          ? 'flex flex-col items-start gap-2'
          : 'absolute top-2 left-2 z-2 flex max-w-72 flex-col items-start gap-2'
      }
      data-reduced-motion={reduced}
    >
      <TerrainToggle
        state={terrainState}
        onSet={(on) => {
          terrain?.setOn(on);
        }}
      />
      <CongestionSwitch
        checked={p.congestionOn}
        disabled={p.edgeMetrics === null}
        onChange={p.onCongestionChange}
      />
      {p.edgeMetrics === null ? (
        <p
          className={
            embedded
              ? 'm-0 text-xs text-muted'
              : 'm-0 rounded-md border border-map-overlay-line bg-map-overlay px-2 py-1 text-xs text-muted shadow-overlay'
          }
        >
          {t('playback.congestion.unavailable')}
        </p>
      ) : null}
      {p.congestionOn && p.edgeMetrics !== null ? <CongestionLegend embedded={embedded} /> : null}
      <TerrainAttribution html={terrainState === 'on' ? attribution : null} />
    </div>
  );
  // Inside the floating panel the controls portal into the slot the view provides; `null` is a
  // slot that has not mounted yet, `undefined` keeps the original positioned block.
  if (p.controlsSlot === undefined) return controls;
  return p.controlsSlot === null ? null : createPortal(controls, p.controlsSlot);
}
