// Click-to-select (Requirements 22.2, 27.1 to 27.4). On a MapLibre `click`, projects the visible
// vehicles at click time only and picks the nearest one inside the pick radius, in every camera mode.
// What a pick means (select, switch the follow target, or "cannot be selected") is decided in one
// place, `CameraController.selectVehicle`. A click on empty map does nothing, so a selection is never
// lost by accident. A drag does not produce a `click`, so a pan never picks.
import { VEHICLE_PICK_RADIUS_PIXELS, nearestByScreen, type VehicleState } from '@simtj/playback';
export interface PickMapPort {
  project(p: readonly [number, number]): { x: number; y: number };
  on(type: 'click', fn: (e: { point: { x: number; y: number } }) => void): void;
  off(type: 'click', fn: (e: { point: { x: number; y: number } }) => void): void;
}
export interface VehiclePickDeps {
  map: PickMapPort;
  /** The visible vehicles at the clock time. */
  visible: () => readonly VehicleState[];
  /** The nearest vehicle inside the pick radius, of any type. */
  pick: (vehicleId: string) => void;
}
/** Returns the unsubscribe function. */
export function installVehiclePick(d: VehiclePickDeps): () => void {
  const onClick = (e: { point: { x: number; y: number } }): void => {
    const points = d.visible().map((v) => {
      const p = d.map.project([v.lon, v.lat]);
      return { id: v.vehicleId, x: p.x, y: p.y };
    });
    const id = nearestByScreen(points, e.point, VEHICLE_PICK_RADIUS_PIXELS);
    if (id !== null) d.pick(id);
  };
  d.map.on('click', onClick);
  return () => {
    d.map.off('click', onClick);
  };
}
