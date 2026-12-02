// SceneModule: the SUMO-faithful ground scene of the 3D replay (3d-sumo-scene). Rendered inside the
// `MapProvider` subtree, next to `SceneLayers`, for a Replayable_Run only (16.4). It loads the
// NetworkGeometry in a worker, mounts the `scene-*` layers below the Building_Layer (the
// Vehicle_Layer stays on top), feeds the signal heads from the Signal_Timeline, and shows the
// switches, notes and legend. The areaId comes from the run's scenario, as `use-roads` does (A-14).
import { useEffect, useMemo, useRef, useState, type ReactElement, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import {
  buildLegend,
  deriveSceneMode,
  transitInconsistent,
  transitMessage,
  type SceneMode,
  type SceneSummaryScene,
  type SimulationClock,
  type TransitMessage,
  type VehicleGroups,
} from '@simtj/playback';
import {
  announce,
  useApiClient,
  useMap,
  useT,
  type MessageKey,
  type Translated,
} from '../../../shared';
import type { ClientLogger } from '../../../shared/logging/types';
import type { MlMap } from '../../../shared/map/maplibre';
import type { ChunkLoader } from '../chunks/chunk-loader';
import type { Run, RunResultsView } from '../chunks/types';
import type { PlaybackDeps } from '../deps';
import { scenariosGet } from '../endpoints';
import { buildPlaybackLog } from '../logging';
import { loadRoads, type RoadsIndex } from '../session/roads';
import { loadSceneGeometry, type GeometryResult, type LoadedGeometry } from './geometry-loader';
import type { SignalRef } from './geometry-protocol';
import {
  mountScene,
  mountSimplifiedRoads,
  type RoadLine,
  type SceneGroup,
  type SceneHandle,
} from './scene-layers';
import { useOverlayT } from '../ui/overlay-catalog';
import {
  DEFAULT_SWITCHES,
  SceneControls,
  type SceneSwitches,
  type SceneSwitchKey,
} from './SceneControls';
import { SceneNotes, type SceneNotesModel } from './SceneNotes';
import { createSignalsController, type SignalsSnapshot } from './signals-controller';
import { editorHref } from '../editor-link';
import { VehicleClassLegend } from './VehicleClassLegend';

export interface SceneModuleProps {
  /** A Replayable_Run with the vehicle layer allowed; anything else renders nothing (16.4). */
  enabled: boolean;
  run: Run | null;
  projectId: string;
  correlationId: string;
  results: RunResultsView | null;
  clock: SimulationClock | null;
  loader: ChunkLoader | null;
  loaderVersion: number;
  deps: PlaybackDeps;
  logger: ClientLogger;
  /** The vehicle groups the Vehicle_Layer last drew (published at about 1 Hz). */
  statsRef: RefObject<{ groups: VehicleGroups; total: number }>;
  /** Called at about 1 Hz and on changes with the summary facts, `null` when there is no scene. */
  onSummary: (scene: SceneSummaryScene | null) => void;
  /** The traffic signals of the loaded geometry (`[]` while it loads or is absent), for the selection. */
  onSignals?: (signals: readonly SignalRef[]) => void;
  /** Called when a layer switch changes (and once at mount), for the Helper context. */
  onSwitchesChange?: (switches: SceneSwitches) => void;
  /** Whether the map style has building footprints; without them the Buildings switch is disabled. */
  buildingsAvailable?: boolean;
  /** Floating-panel slots (`null` until mounted). All three `undefined` keeps the original block at
   *  the top right of the map. */
  slots?: {
    /** The three layer switches, in the left panel. */
    switches: HTMLElement | null;
    /** The vehicle counts legend, in the left panel. */
    legend: HTMLElement | null;
    /** The scene notes, in the always-visible column over the map. */
    notices: HTMLElement | null;
  };
}

type GeometryState =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'ready'; geometry: LoadedGeometry }
  | { kind: 'fallback'; result: Exclude<GeometryResult, { kind: 'ready' }> };

type RoadsState = { kind: 'idle' } | { kind: 'ready'; roads: RoadsIndex } | { kind: 'unavailable' };

const SWITCH_LABEL: Readonly<Record<SceneGroup, MessageKey>> = {
  lanes: 'playback.scene.switchLanes',
  arrows: 'playback.scene.switchArrows',
  signals: 'playback.scene.switchSignals',
};

const roadLines = (roads: RoadsIndex): RoadLine[] =>
  roads.features.flatMap((f) =>
    f.kind === 'edge' && f.geometry.type === 'LineString'
      ? [
          {
            id: f.id,
            coordinates: f.geometry.coordinates.map((p): [number, number] => [p[0], p[1]]),
          },
        ]
      : [],
  );

export function SceneModule(p: SceneModuleProps): ReactElement | null {
  const t = useT();
  const ot = useOverlayT();
  const api = useApiClient();
  const { map, status } = useMap();
  const ready = status === 'ready' && map !== null;
  const latest = useRef(p);
  latest.current = p;
  const run = p.run;
  const runKey = run === null ? null : `${run.runId}/${run.networkRevisionId}`;

  const [areaId, setAreaId] = useState<string | null>(null);
  const [geometry, setGeometry] = useState<GeometryState>({ kind: 'idle' });
  const [roads, setRoads] = useState<RoadsState>({ kind: 'idle' });
  const [handle, setHandle] = useState<SceneHandle | null>(null);
  const [signals, setSignals] = useState<SignalsSnapshot | null>(null);
  const [switches, setSwitches] = useState<SceneSwitches>(DEFAULT_SWITCHES);
  const [tick, setTick] = useState(0);
  const busSeen = useRef(false);
  const inconsistentLogged = useRef(false);

  // The areaId: a run does not carry one, its scenario does (A-14).
  useEffect(() => {
    if (!p.enabled || run === null) return undefined;
    const controller = new AbortController();
    void api
      .send(scenariosGet, {
        params: { projectId: run.projectId, scenarioId: run.scenarioId },
        correlationId: p.correlationId,
        signal: controller.signal,
      })
      .then((r) => {
        if (!controller.signal.aborted && r.ok) setAreaId(r.data.areaId);
      });
    return () => {
      controller.abort();
    };
  }, [p.enabled, runKey, api, p.correlationId]);

  // The geometry, in a worker (4.1 to 4.4).
  useEffect(() => {
    if (!p.enabled || run === null || areaId === null) return undefined;
    const port = p.deps.createGeometryWorker?.();
    if (port === undefined) return undefined;
    const controller = new AbortController();
    setGeometry({ kind: 'loading' });
    void loadSceneGeometry(
      { api, fetchFn: p.deps.fetchFn, worker: port, logger: p.logger },
      {
        projectId: run.projectId,
        areaId,
        runId: run.runId,
        networkRevisionId: run.networkRevisionId,
        correlationId: p.correlationId,
      },
      controller.signal,
    ).then((result) => {
      if (controller.signal.aborted) return;
      setGeometry(
        result.kind === 'ready'
          ? { kind: 'ready', geometry: result.geometry }
          : { kind: 'fallback', result },
      );
    });
    return () => {
      controller.abort();
      port.terminate();
      setGeometry({ kind: 'idle' });
    };
  }, [p.enabled, runKey, areaId, api, p.correlationId]);

  // The simplified roads, only when the SUMO geometry is absent, invalid or failed (3.1, 3.5).
  const fallbackActive = geometry.kind === 'fallback';
  useEffect(() => {
    if (!fallbackActive || run === null || areaId === null) return undefined;
    const controller = new AbortController();
    void loadRoads(
      api,
      p.deps.fetchFn,
      {
        projectId: run.projectId,
        areaId,
        networkRevisionId: run.networkRevisionId,
        correlationId: p.correlationId,
      },
      controller.signal,
    ).then((r) => {
      if (controller.signal.aborted) return;
      setRoads(r.ok ? { kind: 'ready', roads: r.roads } : { kind: 'unavailable' });
    });
    return () => {
      controller.abort();
      setRoads({ kind: 'idle' });
    };
  }, [fallbackActive, runKey, areaId, api, p.correlationId]);

  const onAnchorMissing = (): void => {
    const l = latest.current;
    l.logger.log(
      buildPlaybackLog('PLAYBACK_SCENE_LAYER_ANCHOR_MISSING', {
        ...(l.run === null ? {} : { runId: l.run.runId }),
        correlationId: l.correlationId,
      }),
    );
  };

  // The SUMO layers (12). `signalStateKeys` empty means no heads at all (10.2).
  const signalKeys = p.results?.manifest.signalStateKeys;
  const readyGeometry = geometry.kind === 'ready' ? geometry.geometry : null;
  useEffect(() => {
    latest.current.onSignals?.(readyGeometry?.signals ?? []);
  }, [readyGeometry]);
  useEffect(() => {
    if (!ready || readyGeometry === null) return undefined;
    const mounted = mountScene(
      map,
      {
        surfaces: JSON.parse(readyGeometry.surfaces) as unknown,
        markings: JSON.parse(readyGeometry.markings) as unknown,
        arrows: JSON.parse(readyGeometry.arrows) as unknown,
        heads: JSON.parse(readyGeometry.heads) as unknown,
      },
      {
        latitude: map.getCenter().lat,
        headsEnabled: signalKeys === undefined || signalKeys.length > 0,
        onAnchorMissing,
      },
    );
    setHandle(mounted);
    return () => {
      mounted.remove();
      setHandle(null);
    };
  }, [ready, map, readyGeometry]);

  // The Simplified_Roads_Layer, never without the Fallback_Note (3.6).
  useEffect(() => {
    if (!ready || roads.kind !== 'ready') return undefined;
    return mountSimplifiedRoads(map, roadLines(roads.roads), {
      onAnchorMissing,
    });
  }, [ready, map, roads]);

  // Signals: planned, verified and decoded through the shared chunk worker (8).
  useEffect(() => {
    const results = p.results;
    if (handle === null || readyGeometry === null || results === null || run === null) {
      return undefined;
    }
    const worker = p.deps.createWorker();
    const clock = p.clock;
    const controller = createSignalsController({
      api,
      fetchFn: p.deps.fetchFn,
      worker,
      logger: p.logger,
      runId: run.runId,
      networkRevisionId: run.networkRevisionId,
      correlationId: p.correlationId,
      view: results,
      heads: readyGeometry.headRefs,
      knownTlsIds: readyGeometry.knownTlsIds,
      onChanges: (changes) => {
        handle.setHeadAppearances(changes);
      },
    });
    setSignals(controller.snapshot());
    const off = controller.onChange(() => {
      setSignals(controller.snapshot());
    });
    const frame = (): void => {
      if (clock !== null) controller.update(clock.snapshot().timeSeconds);
    };
    const offClock = clock?.subscribe(frame);
    map?.on('render', frame);
    frame();
    return () => {
      map?.off('render', frame);
      offClock?.();
      off();
      controller.dispose();
      worker.terminate();
      setSignals(null);
    };
  }, [handle, readyGeometry, p.results, p.clock, runKey, api, p.correlationId]);

  // About 1 Hz: the legend counts and the summary facts follow the vehicles on screen.
  useEffect(() => {
    if (!p.enabled) return undefined;
    return p.deps.every(() => {
      setTick((n) => n + 1);
    }, 1000);
  }, [p.enabled, p.deps]);

  const manifest = p.results?.manifest;
  const mode: SceneMode =
    geometry.kind === 'ready'
      ? (signals?.mode ??
        deriveSceneMode({
          geometry: 'present',
          signalStateKeys: manifest?.signalStateKeys,
          signalsVerified: true,
        }))
      : 'ABSENT';
  const groups = p.statsRef.current.groups;
  const legend = useMemo(
    () => buildLegend(groups),
    // `tick` is the 1 Hz refresh of the ref'd stats.
    [groups, tick],
  );
  const loaderWindow = p.loader?.window();
  if (!busSeen.current && loaderWindow?.tracks.some((t) => t.vehicleType === 'bus') === true) {
    busSeen.current = true;
  }
  if (!busSeen.current && legend.some((r) => r.key === 'bus')) busSeen.current = true;
  const transitInput = {
    transitRouteCount: manifest?.inputSummary?.transitRouteCount,
    busVehiclesSeen: busSeen.current,
  };
  const transit: TransitMessage = transitMessage(transitInput);
  useEffect(() => {
    if (!inconsistentLogged.current && transitInconsistent(transitInput)) {
      inconsistentLogged.current = true;
      p.logger.log(
        buildPlaybackLog('PLAYBACK_TRANSIT_INCONSISTENT', {
          ...(run === null ? {} : { runId: run.runId }),
          correlationId: p.correlationId,
        }),
      );
    }
  });

  const fallbackResult = geometry.kind === 'fallback' ? geometry.result : null;
  const hasScene = geometry.kind === 'ready';
  const showFallbackNote = fallbackResult !== null && roads.kind === 'ready';
  const notes: SceneNotesModel = {
    fallback: showFallbackNote,
    geometryInvalid: fallbackResult?.kind === 'invalid',
    failed: fallbackResult?.kind === 'failed' ? { error: fallbackResult.error } : null,
    roadsUnavailable: fallbackResult !== null && roads.kind === 'unavailable',
    // The Signals_Unavailable_Note: Poles_Only_Mode with the geometry present (10.1, 10.4).
    signalsUnavailable:
      hasScene &&
      mode === 'POLES_ONLY' &&
      signals?.failure !== 'checksum' &&
      signals?.failure !== 'invalid',
    signalFailure:
      signals?.failure === 'checksum' || signals?.failure === 'invalid' ? signals.failure : null,
    signalsLoading: hasScene && mode === 'STATES' && signals?.loading === true,
    correlationId: p.correlationId,
  };

  // Announcements: once per cause, never per clock tick (17.3).
  const announced = useRef(new Set<string>());
  const announceOnce = (key: string, text: Translated): void => {
    if (announced.current.has(key)) return;
    announced.current.add(key);
    announce(text);
  };
  useEffect(() => {
    if (notes.fallback) announceOnce('fallback', t('playback.scene.fallbackNote'));
    if (notes.signalsUnavailable)
      announceOnce('unavailable', t('playback.scene.signalsUnavailable'));
    if (notes.signalFailure === 'checksum')
      announceOnce('checksum', t('playback.scene.signalChecksum'));
    if (notes.signalFailure === 'invalid')
      announceOnce('invalid', t('playback.scene.signalInvalid'));
  });

  // The summary facts for `SceneSummary` (17.1).
  const counts = readyGeometry?.counts;
  const summary = useMemo<SceneSummaryScene | null>(() => {
    if (!p.enabled || geometry.kind === 'idle' || geometry.kind === 'loading') return null;
    return {
      mode,
      lanes: counts?.lanes ?? 0,
      junctions: counts?.junctions ?? 0,
      signalizedJunctions: counts?.signalizedJunctions ?? 0,
      signalCounts: mode === 'STATES' && signals !== null ? signals.counts : null,
      transit,
    };
  }, [p.enabled, geometry.kind, mode, counts, signals, transit, tick]);
  useEffect(() => {
    p.onSummary(summary);
  }, [summary]);
  useEffect(() => {
    p.onSwitchesChange?.(switches);
  }, [switches]);

  const onSwitch = (group: SceneSwitchKey, on: boolean): void => {
    setSwitches((s) => ({ ...s, [group]: on }));
    // Buildings and bridges are map layers owned by SceneLayers: they follow the switch through
    // `onSwitchesChange`.
    if (group !== 'buildings' && group !== 'bridges') handle?.setGroupVisible(group, on);
    announce(
      t(on ? 'playback.scene.layerShown' : 'playback.scene.layerHidden', {
        layer:
          group === 'buildings'
            ? ot('ui.scene.switchBuildings')
            : group === 'bridges'
              ? ot('ui.scene.switchBridges')
              : t(SWITCH_LABEL[group]),
      }),
    );
  };

  if (!p.enabled || run === null || !ready) return null;
  if (geometry.kind === 'idle' || geometry.kind === 'loading') return null;
  const noSignals = mode === 'NO_SIGNALS' || mode === 'ABSENT';
  // Without a ground scene (no geometry artifact) the Buildings switch is still useful.
  const buildingsOnly = p.buildingsAvailable !== false;
  const onlyKeys = hasScene ? undefined : (['buildings', 'bridges'] as const);
  const switchesDisabled = { signals: noSignals, buildings: p.buildingsAvailable === false };
  const editorLink = editorHref(p.projectId, run);
  const slots = p.slots;
  if (slots === undefined) {
    return (
      <div className="absolute top-2 right-2 z-2 flex max-w-72 flex-col items-stretch gap-2">
        {hasScene || buildingsOnly ? (
          <SceneControls
            only={onlyKeys}
            switches={switches}
            disabled={switchesDisabled}
            onChange={onSwitch}
          />
        ) : null}
        <SceneNotes model={notes} />
        <VehicleClassLegend rows={legend} transit={transit} editorHref={editorLink} />
      </div>
    );
  }
  return (
    <>
      {slots.switches !== null && (hasScene || buildingsOnly)
        ? createPortal(
            <SceneControls
              only={onlyKeys}
              embedded
              switches={switches}
              disabled={switchesDisabled}
              onChange={onSwitch}
            />,
            slots.switches,
          )
        : null}
      {slots.notices === null ? null : createPortal(<SceneNotes model={notes} />, slots.notices)}
      {slots.legend === null
        ? null
        : createPortal(
            <VehicleClassLegend embedded rows={legend} transit={transit} editorHref={editorLink} />,
            slots.legend,
          )}
    </>
  );
}
export type { MlMap };
