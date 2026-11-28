// Replay2DLayer (task 30.5): a child of the editor's `SumoNetworkView` that draws the replay vehicles
// on the editor's own map through `useMap()`. It renders no DOM (A-25): the wrapper of the map has
// `role="img"`, so controls, legend and disclosure render in the app layout around it. Per-frame data
// never goes through React: one rAF chain advances the clock and pushes features straight into the
// GeoJSON source (design "Loop ownership").
import { useCallback, useEffect, useRef, useState } from 'react';
import { createInterpolator, type Interpolator } from '@simtj/playback';
import {
  announce,
  claimSimulatedLabel,
  setDataModeLabel,
  useBusState,
  useLogger,
  useMap,
  useT,
} from '../../../shared';
import { getEventBus } from '../../../shared/events/use-bus';
import { bindCanvasKeys } from '../controls/canvas-keys';
import { startPlaybackLoop } from '../controls/playback-loop';
import { helperRunOf, useReplayHelperContext } from '../helper/replay-helper-context';
import { useReplayT } from '../replay/replay-catalog';
import { mountHighlightLayer, type HighlightLayer } from '../layers/highlight-layer';
import { buildPlaybackLog } from '../logging';
import { useReplaySessionInternal } from '../replay/ReplaySessionProvider';
import { selectionAnchor } from '../selection/selection-layer';
import { useClearSelectionOnUnmount } from '../selection/use-clear-on-unmount';
import { useGeometrySignals } from '../selection/use-geometry-signals';
import { useSelectionBinding } from '../selection/use-selection-binding';
import { exitSharedView } from '../session/shared-view';
import { useRoads } from '../session/use-roads';
import { dispatchFailure } from '../session/use-run-session';
import { LAYER_IDS_2D } from './layer-ids-2d';
import { createVehicleLayer2D, type VehicleLayer2D } from './vehicle-layer-2d';

export function Replay2DLayer(): null {
  const t = useT();
  const logger = useLogger();
  const rt = useReplayT();
  const { map, status } = useMap();
  const ready = status === 'ready' && map !== null;
  const mapView = useBusState('map.view');
  const s = useReplaySessionInternal();
  const { clock, loader, loaderVersion, deps, runId, correlationId, run, loadDeps, dispatch } = s;
  const wantVehicles = s.view.replayable && clock !== null;
  // The AI Helper's view of the 2D replay: the run and the playback state (DC-52). The 2D map has
  // no switchable replay layers and no vehicle follow.
  useReplayHelperContext({
    run: helperRunOf(run),
    clock,
    view: '2D',
    mode: 'REPLAY',
    layers: [],
    selection: s.selection,
  });
  const selected = mapView?.selectedFeature;

  const latest = useRef({ loader, loaderVersion });
  latest.current = { loader, loaderVersion };
  const layerRef = useRef<VehicleLayer2D | null>(null);
  const interpolatorRef = useRef<Interpolator | null>(null);

  // --- Labels (7.8): REPLAY from the view model; this layer never binds a live feed ---
  const showsRun = s.session.runView.kind === 'run';
  useEffect(() => {
    setDataModeLabel('playback', s.vm.dataMode);
  }, [s.vm.dataMode]);
  useEffect(
    () => () => {
      setDataModeLabel('playback', null);
    },
    [],
  );
  useEffect(() => {
    if (!showsRun) return undefined;
    return claimSimulatedLabel('playback');
  }, [showsRun]);

  // --- Layer errors reach the Feature_Boundary through the next render (11.4) ---
  const [layerError, setLayerError] = useState<{ error: unknown } | null>(null);
  const onLayerError = (error: unknown): void => {
    logger.log(
      buildPlaybackLog('PLAYBACK_RENDER_ERROR', {
        ...(runId === null ? {} : { runId }),
        correlationId,
      }),
    );
    setLayerError((previous) => previous ?? { error });
  };
  if (layerError !== null) throw layerError.error;

  // --- Camera in (16.8) and out (19.5): the view is shared through `map.view`, flat while in 2D ---
  useEffect(() => {
    if (!ready) return undefined;
    const view = getEventBus().get('map.view');
    if (view !== null) {
      map.jumpTo({
        center: [view.center[0], view.center[1]],
        zoom: view.zoom,
        bearing: view.bearing,
        pitch: 0,
      });
    }
    // `MapProvider` is the parent of this component, so on unmount React may remove the map before
    // this cleanup runs. Writing at every `moveend` keeps `map.view` current either way (19.5).
    const write = (): void => {
      try {
        exitSharedView(getEventBus(), map);
      } catch {
        // The map may already be gone; the last written view stays.
      }
    };
    map.on('moveend', write);
    return () => {
      map.off('moveend', write);
      write();
    };
  }, [ready, map]);

  // --- The vehicle layer and its loop (16.4, 16.5, 16.9) ---
  useEffect(() => {
    if (!ready || !wantVehicles) return undefined;
    const layer = createVehicleLayer2D({
      map,
      sample: (time, out) => {
        const interpolator = interpolatorRef.current;
        return interpolator === null ? 0 : interpolator.sample(time, out);
      },
      version: () => latest.current.loaderVersion,
      onError: onLayerError,
      // The benchmark (task 34.2) installs this array; nothing else ever does, so it is a no-op in use.
      onUpdateMs: (ms) => {
        (globalThis as { __simtjReplay2dUpdateMs?: number[] }).__simtjReplay2dUpdateMs?.push(ms);
      },
    });
    layerRef.current = layer;
    const benchHooks = globalThis as {
      __simtjReplay2dUpdateMs?: number[];
      __simtjReplay2dMap?: unknown;
    };
    if (benchHooks.__simtjReplay2dUpdateMs !== undefined) benchHooks.__simtjReplay2dMap = map;
    s.statsSource.current = layer.getStats;
    const draw = (): void => {
      layer.update(clock.snapshot().timeSeconds);
    };
    const stopLoop = startPlaybackLoop({
      clock,
      map: { triggerRepaint: draw },
      raf: deps.raf,
      caf: deps.caf,
      counts: () => layer.getStats(),
      onShownLimit: (limit) => {
        layer.setShownLimit(limit);
        draw();
      },
    });
    draw();
    return () => {
      stopLoop();
      s.statsSource.current = null;
      layerRef.current = null;
      layer.dispose();
    };
  }, [ready, map, wantVehicles, clock, deps.raf, deps.caf]);

  // New decoded chunks: swap the Interpolator and redraw at the current time (16.5).
  useEffect(() => {
    const window = loader?.window() ?? null;
    interpolatorRef.current = window === null ? null : createInterpolator(window);
    if (clock !== null) layerRef.current?.update(clock.snapshot().timeSeconds);
  }, [loader, loaderVersion, clock]);

  // --- Keys on the map canvas container, the same as on the controls (10.2, 18.7) ---
  useEffect(() => {
    if (!ready || clock === null) return undefined;
    return bindCanvasKeys(map.getCanvasContainer(), clock, { t, rt });
  }, [ready, map, clock, t, rt]);

  // --- Selection carried from the editor, highlighted only (19.6, 1.7) ---
  const wantHighlight = ready && s.vm.layers.has('highlight');
  // A failed roads load ends the replay only when a carried selection needs it for the highlight;
  // the roads that the selection picks from are optional, so their failure just leaves it empty.
  const roadsRequired = useRef(false);
  roadsRequired.current = selected !== undefined && wantHighlight;
  const onRoadsFailure = useCallback(
    (failure: Parameters<typeof dispatchFailure>[2]) => {
      if (runId !== null && roadsRequired.current) {
        dispatchFailure(loadDeps, runId, failure, dispatch);
      }
    },
    [loadDeps, runId, dispatch],
  );
  // The roads are also what the selection picks from, so they load for every replayable run.
  const roads = useRoads(
    run,
    (selected !== undefined && wantHighlight) || (ready && s.view.replayable),
    deps.fetchFn,
    correlationId,
    onRoadsFailure,
  );
  // --- Selection of road segments, intersections and traffic signals (the 3D replay's twin) ---
  const signals = useGeometrySignals(
    run,
    roads?.areaId,
    ready && s.view.replayable,
    deps,
    correlationId,
  );
  useSelectionBinding({
    controller: s.selection,
    map,
    ready: ready && s.view.replayable,
    roads,
    signals,
    beforeId: (m) =>
      m.getLayer(LAYER_IDS_2D.icons) === undefined ? selectionAnchor(m) : LAYER_IDS_2D.icons,
    raf: deps.raf,
    caf: deps.caf,
    nowMs: deps.nowMs,
  });
  useClearSelectionOnUnmount(s.selection);
  const highlightRef = useRef<HighlightLayer | null>(null);
  useEffect(() => {
    if (!ready || !wantHighlight) return undefined;
    const layer = mountHighlightLayer(map, LAYER_IDS_2D.icons);
    highlightRef.current = layer;
    return () => {
      highlightRef.current = null;
      layer.remove();
    };
  }, [ready, map, wantHighlight]);
  useEffect(() => {
    const layer = highlightRef.current;
    if (layer === null) return;
    layer.setRoads(roads);
    const found = layer.setSelected(selected ?? null);
    if (!found && roads !== null) announce(t('playback.selectionNotInNetwork'));
  }, [selected, roads, wantHighlight, t]);

  return null;
}
