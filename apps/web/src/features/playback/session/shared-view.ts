// Shared view (Requirement 1). Entering 3D keeps the place and raises a flat pitch; the Map_Provider
// may clamp what was requested, and a clamped value is written back. Leaving writes the current view
// before the layers are removed. `scenarioVersionId`, `runId` and `selectedFeature` are kept.
import { deriveEntryCamera, reconcileCamera, type CameraView } from '@simtj/playback';
import type { SharedViewState } from '../../../shared';
import { defaultView } from './route-run';

export interface ViewMap {
  jumpTo(options: {
    center: [number, number];
    zoom: number;
    bearing: number;
    pitch: number;
  }): unknown;
  getCenter(): { lng: number; lat: number };
  getZoom(): number;
  getBearing(): number;
  getPitch(): number;
  once(type: 'idle', listener: () => void): unknown;
  off?(type: 'idle', listener: () => void): unknown;
}

export interface ViewBus {
  get(name: 'map.view'): SharedViewState | null;
  set(name: 'map.view', value: SharedViewState | null): boolean;
}

const toCamera = (v: SharedViewState): CameraView => ({
  center: [v.center[0], v.center[1]],
  zoom: v.zoom,
  bearing: v.bearing,
  pitch: v.pitch,
});

function readCamera(map: ViewMap): CameraView {
  const c = map.getCenter();
  return {
    center: [c.lng, c.lat],
    zoom: map.getZoom(),
    bearing: map.getBearing(),
    pitch: map.getPitch(),
  };
}

const clamp = (n: number, min: number, max: number): number => Math.min(max, Math.max(min, n));

function toView(camera: CameraView, kept: SharedViewState | null): SharedViewState {
  return {
    center: [camera.center[0], camera.center[1]],
    zoom: clamp(camera.zoom, 0, 24),
    bearing: clamp(camera.bearing, -180, 180),
    pitch: clamp(camera.pitch, 0, 85),
    ...(kept?.scenarioVersionId === undefined ? {} : { scenarioVersionId: kept.scenarioVersionId }),
    ...(kept?.runId === undefined ? {} : { runId: kept.runId }),
    ...(kept?.selectedFeature === undefined ? {} : { selectedFeature: kept.selectedFeature }),
  };
}

/** Entry (1.1 to 1.4). Returns the camera that was requested. */
export function enterSharedView(bus: ViewBus, map: ViewMap): CameraView {
  const view = bus.get('map.view');
  const requested = deriveEntryCamera(toCamera(view ?? defaultView()));
  map.jumpTo({
    center: [requested.center[0], requested.center[1]],
    zoom: requested.zoom,
    bearing: requested.bearing,
    pitch: requested.pitch,
  });
  map.once('idle', () => {
    const writeBack = reconcileCamera(requested, readCamera(map));
    if (writeBack !== null) bus.set('map.view', toView(writeBack, bus.get('map.view')));
  });
  return requested;
}

/** Exit (1.5): runs in the cleanup before `MapProvider` unmounts. */
export function exitSharedView(bus: ViewBus, map: ViewMap): void {
  bus.set('map.view', toView(readCamera(map), bus.get('map.view')));
}
/** Writes a given camera view (21.12): on `moveend` and before unmount, never on every frame. */
export function writeSharedView(bus: ViewBus, camera: CameraView): void {
  bus.set('map.view', toView(camera, bus.get('map.view')));
}
/**
 * Sets the selected road segment from "Show busiest area" (22.19), so the highlight, the
 * Scene_Summary and the 2D view show the same segment. Other view fields are kept.
 */
export function setSelectedEdge(bus: ViewBus, edgeId: string | null): void {
  const next: SharedViewState = { ...(bus.get('map.view') ?? defaultView()) };
  delete next.selectedFeature;
  bus.set(
    'map.view',
    edgeId === null ? next : { ...next, selectedFeature: { kind: 'edge', id: edgeId } },
  );
}
