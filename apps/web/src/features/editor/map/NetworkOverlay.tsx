// NetworkOverlay (task 10.5): connects the OverlayController to the shell's map and to the editor
// store. It renders nothing. Base sources are set once per load, the derived ones (changes, routes)
// on every change of the Working_Patch_Set, and feature state follows selection and highlight.
import { applyPatchSet } from '@simtj/scenario-engine';
import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { useLogger, useMap, useT } from '../../../shared';
import { useEditorT } from '../i18n/editor-messages';
import { editorLog } from '../session/editor-log';
import { browserClock, perfEntry } from '../session/perf';
import { cameraStoreKey, parseCameraEntry, type CameraView } from '../session/camera-store';
import { useDispatch, useEditorState, useRegisterMapControls } from '../session/store';
import { desiredFeatureState } from './feature-state';
import { clickToEvent, hitToleranceMeters, nearestEdge } from './interactions';
import { SRC } from './layer-ids';
import { useAuxLanesVisible } from './lane-visibility';
import { LaneTooltip } from './LaneTooltip';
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
  const area = state.area;
  const projectId = state.projectId;
  const aiSuggested = t('editor.overlay.aiSuggested');
  const busLane = te('editor.map.busLane');
  const geometry = area?.geometry ?? null;
  const geometryIndex = useMemo(
    () => (geometry === null ? null : indexGeometry(geometry)),
    [geometry],
  );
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
    overlay.setData({
      [SRC.changes]: changes,
      [SRC.routes]: routeSourceData(area.roads, eff),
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
      desiredFeatureState(area.context, state.selection, state.highlight, geometryIndex, hovered),
    );
    if (clickAt.current !== null) {
      logger.log(
        editorLog(perfEntry('editor.perf.clickToHighlight', clickAt.current, browserClock)),
      );
      clickAt.current = null;
    }
  }, [port, area, geometryIndex, state.selection, state.highlight, hovered]);

  // Clicks and camera movement.
  useEffect(() => {
    if (port === null || area === null) return undefined;
    const onClick = (event: MapClickEvent): void => {
      // While the Zone_Drawing_Tool draws, a click adds a vertex instead of selecting (20.4).
      if (drawingRef.current) {
        dispatch({ type: 'zoneVertexClicked', position: [event.lngLat.lng, event.lngLat.lat] });
        return;
      }
      clickAt.current = browserClock.now();
      const next = clickToEvent(
        area.featureIndex,
        area.context.networkRevisionId,
        event.lngLat,
        tolerance(),
      );
      if (next !== null) dispatch(next);
    };
    const tolerance = (): number => hitToleranceMeters(port.getZoom(), port.getCenter().lat);
    const canvas = port.getCanvasContainer();
    const onHover = (event: MapPointerEvent): void => {
      if (drawingRef.current) return;
      const id = nearestEdge(area.featureIndex, [event.lngLat.lng, event.lngLat.lat], tolerance());
      canvas.style.cursor = id === null ? '' : 'pointer';
      setHovered((prev) => (prev === id ? prev : id));
    };
    const onLeave = (): void => {
      canvas.style.cursor = '';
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
    port.on('click', onClick);
    port.on('move', onMove);
    port.on('mousemove', onHover);
    port.on('mouseout', onLeave);
    return () => {
      port.off('click', onClick);
      port.off('move', onMove);
      port.off('mousemove', onHover);
      port.off('mouseout', onLeave);
      canvas.style.cursor = '';
    };
  }, [port, area, dispatch]);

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

  return port !== null && geometry !== null ? <LaneTooltip port={port} /> : null;
}
