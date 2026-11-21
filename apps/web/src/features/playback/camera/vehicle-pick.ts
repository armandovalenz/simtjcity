// Click-to-follow (Requirement 17.2). On a MapLibre `click` in `free` mode, projects the visible
// vehicles at click time only and follows the nearest one inside the pick radius. A drag does not
// produce a `click`, so a pan never starts a follow.
import {
  VEHICLE_PICK_RADIUS_PIXELS,
  nearestByScreen,
  type CameraModeState,
  type VehicleState,
} from '@simtj/playback';

export interface PickMapPort {
  project(p: readonly [number, number]): { x: number; y: number };
  on(type: 'click', fn: (e: { point: { x: number; y: number } }) => void): void;
  off(type: 'click', fn: (e: { point: { x: number; y: number } }) => void): void;
}

export interface VehiclePickDeps {
  map: PickMapPort;
  /** The visible vehicles at the clock time. */
  visible: () => readonly VehicleState[];
  mode: () => CameraModeState;
  startFollow: (vehicleId: string) => void;
}

/** Returns the unsubscribe function. */
export function installVehiclePick(d: VehiclePickDeps): () => void {
  const onClick = (e: { point: { x: number; y: number } }): void => {
    if (d.mode().mode !== 'free') return;
    const points = d.visible().map((v) => {
      const p = d.map.project([v.lon, v.lat]);
      return { id: v.vehicleId, x: p.x, y: p.y };
    });
    const id = nearestByScreen(points, e.point, VEHICLE_PICK_RADIUS_PIXELS);
    if (id !== null) d.startFollow(id);
  };
  d.map.on('click', onClick);
  return () => {
    d.map.off('click', onClick);
  };
}
