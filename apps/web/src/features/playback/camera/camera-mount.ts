// Binds the Camera_Controller to a real MapLibre map: the port adapter, click-to-follow and the
// pointer mapping. Kept apart from the controller so the controller is tested over a spy map.
import type { BboxWgs84 } from '@simtj/contracts';
import {
  VEHICLE_PICK_RADIUS_PIXELS,
  createInterpolator,
  nearestByScreen,
  type CameraView,
  type ClockSnapshot,
  type EdgeMetricRow,
  type RoadEdge,
  type TrackWindow,
  type VehicleState,
} from '@simtj/playback';
import type { MlMap } from '../../../shared/map/maplibre';
import type { PlaybackKey } from '../playback-key';
import {
  createCameraController,
  type AnnounceValues,
  type CameraController,
  type CameraMapPort,
  type SelectionNotice,
} from './camera-controller';
import { installPointerControls, type PointerLike, type PointerTarget } from './pointer-controls';
import { installVehicleHover, type HoverPointer } from './vehicle-hover';
import { installVehiclePick } from './vehicle-pick';

export interface MountCameraOptions {
  map: MlMap;
  clock: { snapshot(): ClockSnapshot };
  window: () => TrackWindow | null;
  studyBounds: () => BboxWgs84;
  reducedMotion: () => boolean;
  nowMs: () => number;
  writeView: (v: CameraView) => void;
  announce: (key: PlaybackKey, values?: AnnounceValues) => void;
  notify?: (n: SelectionNotice) => void;
  setSelectedFeature: (f: { kind: 'edge'; id: string } | null) => void;
  edgeMetrics: () => readonly EdgeMetricRow[] | null;
  roads: () => readonly RoadEdge[];
  groundHeight: (p: readonly [number, number]) => number;
  /** Hover feedback (Requirement 29.4). Omitted: no hover cursor and no hover highlight. */
  hover?: {
    raf: (fn: () => void) => number;
    caf: (id: number) => void;
    /** The hovered vehicle id for the layer, or `null`. */
    setHover: (id: string | null) => void;
  };
}

export interface MountedCamera {
  controller: CameraController;
  /** True when a click at this canvas point would pick a vehicle (the same test as the pick). */
  vehicleAt: (point: { x: number; y: number }) => boolean;
  dispose: () => void;
}

export function toMapPort(map: MlMap): CameraMapPort {
  return {
    jumpTo: (o) => {
      map.jumpTo({
        ...(o.center === undefined
          ? {}
          : { center: [o.center[0], o.center[1]] as [number, number] }),
        ...(o.zoom === undefined ? {} : { zoom: o.zoom }),
        ...(o.bearing === undefined ? {} : { bearing: o.bearing }),
        ...(o.pitch === undefined ? {} : { pitch: o.pitch }),
      });
    },
    easeTo: (o) => {
      map.easeTo({
        ...(o.center === undefined
          ? {}
          : { center: [o.center[0], o.center[1]] as [number, number] }),
        ...(o.zoom === undefined ? {} : { zoom: o.zoom }),
        ...(o.bearing === undefined ? {} : { bearing: o.bearing }),
        ...(o.pitch === undefined ? {} : { pitch: o.pitch }),
        duration: o.duration,
      });
    },
    panBy: (offset, o) => {
      map.panBy([offset[0], offset[1]], { animate: o.animate });
    },
    getCenter: () => map.getCenter(),
    getZoom: () => map.getZoom(),
    getBearing: () => map.getBearing(),
    getPitch: () => map.getPitch(),
    project: (p) => map.project([p[0], p[1]]),
    cameraForBounds: (b, o) => {
      const fit = map.cameraForBounds(
        [
          [b[0], b[1]],
          [b[2], b[3]],
        ],
        { bearing: o.bearing, pitch: o.pitch },
      );
      const c = fit?.center;
      if (fit === undefined || c === undefined) return undefined;
      const center: [number, number] = Array.isArray(c)
        ? [c[0], c[1]]
        : 'lng' in c
          ? [c.lng, c.lat]
          : [c.lon, c.lat];
      return { center, zoom: fit.zoom ?? map.getZoom() };
    },
    setMinPitch: (n) => {
      map.setMinPitch(n);
    },
    setMaxPitch: (n) => {
      map.setMaxPitch(n);
    },
    on: (type, fn) => {
      map.on(type, fn);
    },
    off: (type, fn) => {
      map.off(type, fn);
    },
  };
}

function canvasTarget(canvas: HTMLCanvasElement): PointerTarget {
  type Listener = (e: PointerLike) => void;
  const wrapped = new Map<Listener, EventListener>();
  return {
    addEventListener: (type, fn) => {
      const l: EventListener = (e) => {
        fn(e as unknown as PointerLike);
      };
      wrapped.set(fn, l);
      canvas.addEventListener(type, l);
    },
    removeEventListener: (type, fn) => {
      const l = wrapped.get(fn);
      if (l !== undefined) canvas.removeEventListener(type, l);
      wrapped.delete(fn);
    },
  };
}

function hoverTarget(
  canvas: HTMLCanvasElement,
): Parameters<typeof installVehicleHover>[0]['canvas'] {
  type Listener = (e: HoverPointer) => void;
  // Keyed by type and listener: one listener may serve two event types.
  const wrapped = new Map<string, Map<Listener, EventListener>>();
  return {
    addEventListener: (type, fn) => {
      const l: EventListener = (e) => {
        fn(e as unknown as HoverPointer);
      };
      const byType = wrapped.get(type) ?? new Map<Listener, EventListener>();
      byType.set(fn, l);
      wrapped.set(type, byType);
      canvas.addEventListener(type, l);
    },
    removeEventListener: (type, fn) => {
      const l = wrapped.get(type)?.get(fn);
      if (l !== undefined) canvas.removeEventListener(type, l);
      wrapped.get(type)?.delete(fn);
    },
  };
}
export function mountCamera(o: MountCameraOptions): MountedCamera {
  const port = toMapPort(o.map);
  let interpolator = createInterpolator({
    tracks: [],
    startSimTimeSeconds: 0,
    endSimTimeSeconds: 0,
    chunkIndexes: [],
  });
  let interpolatedWindow: TrackWindow | null = null;
  const currentInterpolator = (): ReturnType<typeof createInterpolator> => {
    const w = o.window();
    if (w !== interpolatedWindow) {
      interpolatedWindow = w;
      interpolator = createInterpolator(
        w ?? { tracks: [], startSimTimeSeconds: 0, endSimTimeSeconds: 0, chunkIndexes: [] },
      );
    }
    return interpolator;
  };
  const controller = createCameraController({
    map: port,
    clock: o.clock,
    interpolator: { sample: (t, out) => currentInterpolator().sample(t, out) },
    window: o.window,
    limits: () => ({
      minZoom: o.map.getMinZoom(),
      maxZoom: o.map.getMaxZoom(),
      pitchMin: 0,
      pitchMax: 70,
      bounds: o.studyBounds(),
    }),
    viewport: () => {
      const c = o.map.getCanvas();
      return { w: c.clientWidth || 1, h: c.clientHeight || 1 };
    },
    reducedMotion: o.reducedMotion,
    nowMs: o.nowMs,
    writeView: o.writeView,
    announce: o.announce,
    ...(o.notify === undefined ? {} : { notify: o.notify }),
    setSelectedFeature: o.setSelectedFeature,
    edgeMetrics: o.edgeMetrics,
    roads: o.roads,
    groundHeight: o.groundHeight,
  });
  const scratch: VehicleState[] = [];
  const offPick = installVehiclePick({
    map: {
      project: (p) => o.map.project([p[0], p[1]]),
      on: (type, fn) => {
        o.map.on(type, fn as never);
      },
      off: (type, fn) => {
        o.map.off(type, fn as never);
      },
    },
    visible: () => {
      const n = currentInterpolator().sample(o.clock.snapshot().timeSeconds, scratch);
      return scratch.slice(0, n).map((s) => ({ ...s }));
    },
    pick: controller.selectVehicle,
  });
  const canvas = o.map.getCanvas();
  const offPointer = installPointerControls({
    map: {
      dragPan: o.map.dragPan,
      dragRotate: o.map.dragRotate,
      doubleClickZoom: o.map.doubleClickZoom,
      unproject: (p) => o.map.unproject([p.x, p.y]),
    },
    canvas: canvasTarget(canvas),
    toCanvas: (x, y) => {
      const r = canvas.getBoundingClientRect();
      return { x: x - r.left, y: y - r.top };
    },
    controller,
  });
  const hover = o.hover;
  const offHover =
    hover === undefined
      ? null
      : installVehicleHover({
          canvas: hoverTarget(canvas),
          toCanvas: (x, y) => {
            const r = canvas.getBoundingClientRect();
            return { x: x - r.left, y: y - r.top };
          },
          project: (p) => o.map.project([p[0], p[1]]),
          visible: () => {
            const n = currentInterpolator().sample(o.clock.snapshot().timeSeconds, scratch);
            return scratch.slice(0, n);
          },
          selectedId: () => controller.selection().vehicleId,
          raf: hover.raf,
          caf: hover.caf,
          setCursor: (cursor) => {
            canvas.style.cursor = cursor;
          },
          setHover: hover.setHover,
          onFrame: (fn) => {
            o.map.on('render', fn);
            return () => {
              o.map.off('render', fn);
            };
          },
        });
  const vehicleAt = (point: { x: number; y: number }): boolean => {
    const n = currentInterpolator().sample(o.clock.snapshot().timeSeconds, scratch);
    const points = scratch.slice(0, n).map((v) => {
      const p = o.map.project([v.lon, v.lat]);
      return { id: v.vehicleId, x: p.x, y: p.y };
    });
    return nearestByScreen(points, point, VEHICLE_PICK_RADIUS_PIXELS) !== null;
  };
  return {
    controller,
    vehicleAt,
    dispose: () => {
      offHover?.();
      offPointer();
      offPick();
      controller.dispose();
    },
  };
}
