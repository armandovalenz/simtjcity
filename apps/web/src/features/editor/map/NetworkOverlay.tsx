// NetworkOverlay (task 10.5): connects the OverlayController to the shell's map and to the editor
// store. It renders nothing. Base sources are set once per load, the derived ones (changes, routes)
// on every change of the Working_Patch_Set, and feature state follows selection and highlight.
import { applyPatchSet, resetSignalJunctionIds } from '@simtj/scenario-engine';
import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { useLogger, useMap, useT } from '../../../shared';
import { useTool } from '../panels/tool-context';
import { stopsToAdd, useRouteActions } from '../panels/use-route-actions';
import { useEditorT } from '../i18n/editor-messages';
import { editorLog } from '../session/editor-log';
import { browserClock, perfEntry } from '../session/perf';
import { cameraStoreKey, parseCameraEntry, type CameraView } from '../session/camera-store';
import { canEdit } from '../session/reduce';
import { studyAreaJunctions } from '../session/editor-state';
import {
  useAvailability,
  useDispatch,
  useEditorState,
  useRegisterMapControls,
} from '../session/store';
import { useEffectiveNetwork } from '../panels/use-effective';
import { setCursor } from './cursor-store';
import { desiredFeatureState } from './feature-state';
import { clickToEvent, hitToleranceMeters, junctionAt, nearestEdge } from './interactions';
import { overlayTargetAt } from '../context-menu/hit-test';
import { boundsOfRouteLines } from '../helper/route-highlight';
import { useRouteHighlight } from '../helper/route-highlight-store';
import { SRC } from './layer-ids';
import { removalBlockedJunctionIds } from './signal-sharing';
import { createCursorWriter, cursorFor, type HoverTarget } from './tool-cursor';
import { useAuxLanesVisible } from './lane-visibility';
import { LaneTooltip } from './LaneTooltip';
import { SelectionChip } from './SelectionChip';
import {
  connectionSourceData,
  geometryLatitude,
  indexGeometry,
  junctionShapeSourceData,
  laneSourceData,
} from './network-geometry';
import type { MapClickEvent, MapPointerEvent, MapPort } from './map-port';
import { createOverlay, type OverlayController } from './overlay-controller';
import {
  boundsOfFeatures,
  changeSourceData,
  edgeGeometries,
  edgeSourceData,
  junctionSourceData,
  routeSourceData,
  signalChangeSourceData,
  stopSourceData,
} from './sources';

export function NetworkOverlay(): ReactElement | null {
  const { map, status } = useMap();
  const t = useT();
  const te = useEditorT();
  const auxVisible = useAuxLanesVisible();
  const state = useEditorState();
  const dispatch = useDispatch();
  const register = useRegisterMapControls();
  const controller = useRef<OverlayController | null>(null);
  const logger = useLogger();
  // Network artifacts in state to the first overlay render, and map click to highlight (14.1).
  const readyAt = useRef<number | null>(null);
  const clickAt = useRef<number | null>(null);
  if (state.area !== null && readyAt.current === null) readyAt.current = browserClock.now();
  const [hovered, setHovered] = useState<string | null>(null);
  const drawingRef = useRef(false);
  drawingRef.current = state.zones.drawing;
  // The active tool decides what a click or hover targets; refs keep the map listeners stable.
  const { tool, setNotice } = useTool();
  const routeActions = useRouteActions();
  const toolRef = useRef(tool);
  toolRef.current = tool;
  const actionsRef = useRef(routeActions);
  actionsRef.current = routeActions;
  const noticeRef = useRef(setNotice);
  noticeRef.current = setNotice;
  const messagesRef = useRef({ noStop: '', added: (stop: string): string => stop });
  messagesRef.current = {
    noStop: te('editor.v2.transit.noStopOnEdge'),
    added: (stops: string) => te('editor.v2.transit.stopAdded', { stop: stops }),
  };
  const signalMessagesRef = useRef({
    added: (id: string): string => id,
    cannotAdd: '',
    outside: '',
  });
  signalMessagesRef.current = {
    added: (id: string) => te('editor.signal.addedNotice', { id }),
    cannotAdd: te('editor.signal.cannotAddNotice'),
    outside: t('editor.inspector.outsideStudyArea'),
  };
  const availability = useAvailability();
  const effective = useEffectiveNetwork();
  const helperRoutes = useRouteHighlight();
  const routeLines = useRef<ReturnType<typeof routeSourceData>['features']>([]);
  const area = state.area;
  const projectId = state.projectId;
  const aiSuggested = t('editor.overlay.aiSuggested');
  const busLane = te('editor.map.busLane');
  const geometry = area?.geometry ?? null;
  const geometryIndex = useMemo(
    () => (geometry === null ? null : indexGeometry(geometry)),
    [geometry],
  );
  const blockedRemovals = useMemo(
    () =>
      area === null || state.working === null
        ? new Set<string>()
        : removalBlockedJunctionIds(area.context, state.working),
    [area, state.working],
  );
  const studyJunctions = useMemo(
    () => (area === null ? new Set<string>() : studyAreaJunctions(area.context)),
    [area],
  );
  const editing = canEdit(state);
  // What the pointer handlers read: refs, so the map listeners stay registered across edits.
  const hoverEnv = useRef({
    signalized: effective?.signalized ?? null,
    blockedRemovals,
    studyJunctions,
    canAddSignal: false,
    canEditTransit: false,
    routeStops: [] as readonly string[],
  });
  hoverEnv.current = {
    signalized: effective?.signalized ?? null,
    blockedRemovals,
    studyJunctions,
    canAddSignal: editing && availability['signal.add'],
    canEditTransit:
      editing &&
      (availability['transit.edit'] || availability['transit.new']) &&
      !drawingRef.current,
    routeStops: routeActions.active?.stopIds ?? [],
  };
  const reevaluateHover = useRef<(() => void) | null>(null);
  const port = map === null || status !== 'ready' ? null : (map as unknown as MapPort);

  const geometries = useMemo(() => (area === null ? null : edgeGeometries(area.roads)), [area]);

  // Install and remove the overlay with the map and the loaded network.
  useEffect(() => {
    if (port === null || area === null) return undefined;
    const overlay = createOverlay(port, {
      labels: { aiSuggested, busLane },
      geometry: geometry === null ? null : { latitude: geometryLatitude(geometry) },
    });
    overlay.setData({
      [SRC.edges]: edgeSourceData(area.roads, area.context),
      [SRC.junctions]: junctionSourceData(area.roads),
      [SRC.stops]: stopSourceData(area.roads),
      ...(geometry === null
        ? {}
        : {
            [SRC.lanes]: laneSourceData(geometry, area.roads),
            [SRC.connections]: connectionSourceData(geometry),
            [SRC.junctionShapes]: junctionShapeSourceData(geometry),
          }),
    });
    overlay.setAuxLanesVisible(auxRef.current);
    controller.current = overlay;
    if (readyAt.current !== null && Number.isFinite(readyAt.current)) {
      logger.log(editorLog(perfEntry('editor.perf.firstOverlay', readyAt.current, browserClock)));
      readyAt.current = Number.POSITIVE_INFINITY;
    }
    return () => {
      overlay.dispose();
      controller.current = null;
    };
    // `aiSuggested` is a label; a language change re-installs the overlay with the new text.
  }, [port, area, geometry, aiSuggested, busLane]);
  const auxRef = useRef(auxVisible);
  auxRef.current = auxVisible;
  useEffect(() => {
    controller.current?.setAuxLanesVisible(auxVisible);
  }, [auxVisible, port, area, geometry]);

  // Derived sources follow the Working_Patch_Set, or the merged Proposal_Preview while one is open
  // (17.7): candidate operations carry the AI label in `ed-preview`, kept source operations look
  // like the user's saved ones in `ed-changes`.
  const preview = state.preview;
  useEffect(() => {
    const overlay = controller.current;
    if (overlay === null || area === null || geometries === null || state.working === null) return;
    const shown = preview === null ? state.working : preview.patchSet;
    const eff = applyPatchSet(area.context, shown);
    const changes = changeSourceData(
      geometries,
      area.context,
      eff,
      shown,
      preview === null ? new Set<string>() : preview.candidateOpIds,
    );
    const routes = routeSourceData(area.roads, eff);
    routeLines.current = routes.features;
    overlay.setData({
      // Signals follow the shown patch set: an added one is drawn, a removed one is not.
      [SRC.junctions]: junctionSourceData(area.roads, eff.signalized),
      [SRC.signalChanges]: signalChangeSourceData(
        area.roads,
        shown,
        preview === null ? new Set<string>() : preview.candidateOpIds,
        resetSignalJunctionIds(area.context, shown),
      ),
      [SRC.changes]: changes,
      [SRC.routes]: routes,
      [SRC.preview]: {
        ...changes,
        features: changes.features.filter((f) => f.properties.label === 'proposal'),
      },
    });
  }, [port, area, geometries, state.working, preview]);
  // Selection and issue highlight.
  useEffect(() => {
    const overlay = controller.current;
    if (overlay === null || area === null) return;
    overlay.setFeatureState(
      desiredFeatureState(
        area.context,
        state.selection,
        state.highlight,
        geometryIndex,
        hovered,
        helperRoutes.routeIds,
      ),
    );
    if (clickAt.current !== null) {
      logger.log(
        editorLog(perfEntry('editor.perf.clickToHighlight', clickAt.current, browserClock)),
      );
      clickAt.current = null;
    }
  }, [port, area, geometryIndex, state.selection, state.highlight, hovered, helperRoutes.routeIds]);
  // Bring the highlighted routes into view once per accepted request (view only, no state change).
  useEffect(() => {
    if (port === null || helperRoutes.routeIds.length === 0) return;
    const bounds = boundsOfRouteLines(routeLines.current, new Set(helperRoutes.routeIds));
    if (bounds !== null) port.fitBounds(bounds, { padding: 64, maxZoom: 17 });
    // Keyed on the request, not on the IDs: a second request for the same routes re-fits.
  }, [port, helperRoutes.requestId]);

  // Clicks and camera movement.
  useEffect(() => {
    if (port === null || area === null) return undefined;
    const onClick = (event: MapClickEvent): void => {
      // While the Zone_Drawing_Tool draws, a click adds a vertex instead of selecting (20.4).
      if (drawingRef.current) {
        dispatch({ type: 'zoneVertexClicked', position: [event.lngLat.lng, event.lngLat.lat] });
        return;
      }
      const point: [number, number] = [event.lngLat.lng, event.lngLat.lat];
      const activeTool = toolRef.current;
      if (activeTool === 'routes' || activeTool === 'stops') {
        // Transit editing: a click on a road segment adds its bus stops to the active route.
        const edgeId = nearestEdge(area.featureIndex, point, tolerance());
        if (edgeId === null) return;
        const before = actionsRef.current.active?.stopIds ?? [];
        const result = actionsRef.current.addFromEdge(edgeId, activeTool);
        noticeRef.current(
          result === 'noStop'
            ? messagesRef.current.noStop
            : result === 'added'
              ? messagesRef.current.added(
                  stopsToAdd(area.context, before, edgeId, activeTool).join(', '),
                )
              : null,
        );
        return;
      }
      if (activeTool === 'signals') {
        onSignalsClick(point);
        return;
      }
      // Pointer tool on a stop, bus route, trip line or zone: ContextMenuHost selects it (#308).
      if (
        activeTool === 'pointer' &&
        event.point !== undefined &&
        overlayTargetAt({
          featureIndex: area.featureIndex,
          networkRevisionId: area.context.networkRevisionId,
          lngLat: event.lngLat,
          point: event.point,
          toleranceMeters: tolerance(),
          port,
        }) !== null
      ) {
        noticeRef.current(null);
        return;
      }
      clickAt.current = browserClock.now();
      const next = clickToEvent(
        area.featureIndex,
        area.context.networkRevisionId,
        event.lngLat,
        tolerance(),
      );
      if (next === null) return;
      // Sentidos selects road segments only.
      if (next.type === 'select' && activeTool === 'directions' && next.selection.kind !== 'edge') {
        return;
      }
      noticeRef.current(null);
      dispatch(next);
    };
    // Signals tool: an intersection without a signal gets one, one with a signal is selected so
    // the Inspector can change its timing or remove it (Requirement 31).
    const onSignalsClick = (point: [number, number]): void => {
      if (area.featureIndex.networkRevisionId !== area.context.networkRevisionId) {
        dispatch({ type: 'networkMismatchOnClick' });
        return;
      }
      const junctionId = junctionAt(area.featureIndex, point, tolerance());
      if (junctionId === null) {
        const next = clickToEvent(
          area.featureIndex,
          area.context.networkRevisionId,
          { lng: point[0], lat: point[1] },
          tolerance(),
        );
        if (next?.type === 'selectionCleared') {
          noticeRef.current(null);
          dispatch(next);
        }
        return;
      }
      clickAt.current = browserClock.now();
      dispatch({ type: 'select', selection: { kind: 'junction', id: junctionId } });
      const env = hoverEnv.current;
      const messages = signalMessagesRef.current;
      if (!env.studyJunctions.has(junctionId)) {
        noticeRef.current(messages.outside);
        return;
      }
      const info = area.context.junctions.get(junctionId);
      if (info === undefined || (env.signalized?.has(junctionId) ?? info.signalized)) {
        noticeRef.current(null);
        return;
      }
      if (!env.canAddSignal) {
        noticeRef.current(messages.cannotAdd);
        return;
      }
      dispatch({ type: 'edit', action: { kind: 'addSignal', junctionId } });
      noticeRef.current(messages.added(junctionId));
    };
    const tolerance = (): number => hitToleranceMeters(port.getZoom(), port.getCenter().lat);
    const writer = createCursorWriter(port.getCanvasContainer());
    let lastAt: [number, number] | null = null;
    // The cursor and hover highlight for what is under the pointer, from the active tool.
    const evaluateHover = (): void => {
      if (lastAt === null || drawingRef.current) {
        writer.set('');
        setHovered((prev) => (prev === null ? prev : null));
        return;
      }
      const tool = toolRef.current;
      const env = hoverEnv.current;
      let target: HoverTarget = { kind: 'none' };
      let id: string | null = null;
      if (tool === 'signals') {
        const junctionId = junctionAt(area.featureIndex, lastAt, tolerance());
        const info = junctionId === null ? undefined : area.context.junctions.get(junctionId);
        if (junctionId !== null && info !== undefined) {
          const signalized = env.signalized?.has(junctionId) ?? info.signalized;
          id = junctionId;
          target = {
            kind: 'junction',
            signalized,
            inStudyArea: env.studyJunctions.has(junctionId),
            removalBlocked: signalized && info.signalized && env.blockedRemovals.has(junctionId),
          };
        }
      } else {
        const edgeId = nearestEdge(area.featureIndex, lastAt, tolerance());
        if (edgeId !== null) {
          id = edgeId;
          target = {
            kind: 'edge',
            inStudyArea: area.context.edges.get(edgeId)?.inStudyArea ?? true,
            addsStop:
              (tool === 'routes' || tool === 'stops') &&
              stopsToAdd(area.context, env.routeStops, edgeId, tool).length > 0,
          };
        }
      }
      writer.set(
        cursorFor(tool, target, { addSignal: env.canAddSignal, editTransit: env.canEditTransit }),
      );
      setHovered((prev) => (prev === id ? prev : id));
    };
    reevaluateHover.current = evaluateHover;
    const onHover = (event: MapPointerEvent): void => {
      setCursor({ lng: event.lngLat.lng, lat: event.lngLat.lat });
      lastAt = [event.lngLat.lng, event.lngLat.lat];
      evaluateHover();
    };
    const onLeave = (): void => {
      setCursor(null);
      lastAt = null;
      writer.reset();
      setHovered(null);
    };
    const onMove = (): void => {
      const c = port.getCenter();
      dispatch({
        type: 'cameraMoved',
        view: {
          center: [c.lng, c.lat],
          zoom: port.getZoom(),
          bearing: port.getBearing(),
          pitch: port.getPitch(),
        },
      });
    };
    const onDoubleClick = (): void => {
      // The two clicks of a double-click each added a vertex at the same place: keep one, finish.
      if (!drawingRef.current) return;
      dispatch({ type: 'zonePendingVertexRemoved' });
      dispatch({ type: 'zoneDrawFinished' });
    };
    port.on('click', onClick);
    port.on('dblclick', onDoubleClick);
    port.on('move', onMove);
    port.on('mousemove', onHover);
    port.on('mouseout', onLeave);
    return () => {
      port.off('click', onClick);
      port.off('dblclick', onDoubleClick);
      port.off('move', onMove);
      port.off('mousemove', onHover);
      port.off('mouseout', onLeave);
      reevaluateHover.current = null;
      writer.reset();
      setCursor(null);
    };
  }, [port, area, dispatch]);
  // A tool change, an edit or a permission change moves what a click would do under a pointer
  // that has not moved: recompute the cursor, and reset it when no pointer is over the map.
  useEffect(() => {
    reevaluateHover.current?.();
  }, [tool, effective, editing, availability, routeActions.active, blockedRemovals]);

  // "Show on map" and the first camera (1.6, 1.7).
  useEffect(() => {
    if (port === null || area === null) return undefined;
    const restoreCamera = (key: string | null): void => {
      let stored: CameraView | null = null;
      if (key !== null) {
        try {
          stored = parseCameraEntry(localStorage.getItem(key));
        } catch {
          stored = null;
        }
      }
      if (stored !== null) {
        port.jumpTo({
          center: [stored.center[0], stored.center[1]],
          zoom: stored.zoom,
          bearing: stored.bearing,
          pitch: stored.pitch,
        });
        return;
      }
      const [west, south, east, north] = area.area.bboxWgs84;
      port.fitBounds(
        [
          [west, south],
          [east, north],
        ],
        { padding: 32 },
      );
    };
    register({
      restoreCamera,
      fitFeatures: (ids) => {
        const bounds = boundsOfFeatures(area.roads, ids);
        if (bounds !== null) port.fitBounds(bounds, { padding: 64, maxZoom: 18 });
      },
      fitBounds: (bounds) => {
        port.fitBounds(bounds, { padding: 64, maxZoom: 18 });
      },
    });
    // The overlay mounts after the load finished, so the first camera is set here (1.6, 1.7).
    restoreCamera(cameraStoreKey(projectId, area.area.areaId));
    return () => {
      register(null);
    };
  }, [port, area, register, projectId]);

  return port === null ? null : (
    <>
      {geometry !== null ? <LaneTooltip port={port} /> : null}
      <SelectionChip port={port} />
    </>
  );
}
