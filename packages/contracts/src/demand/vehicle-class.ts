// Vehicle classes of synthetic demand (Requirement 24.2), in contract order,
// the rendered vehicle types (12.9) and the versioned SUMO vType defaults
// table (24.23).
//
// Keep this module free of imports from constants/bounds.ts: bounds.ts imports
// it, and a cycle would leave MAX_OD_CELLS undefined at load time.

export const VEHICLE_CLASSES = [
  'passenger',
  'taxi',
  'motorcycle',
  'delivery',
  'truck',
  'trailer',
  'coach',
  'bicycle',
] as const;

export type VehicleClass = (typeof VEHICLE_CLASSES)[number];

/**
 * Vehicle types the 3D playback renders: every Vehicle_Class in enum order,
 * then `bus`. `bus` comes only from scenario transit lines and is never a
 * Vehicle_Class (12.9, 24.55). This is a constant, not a schema enum (A-24).
 */
export const RENDERED_VEHICLE_TYPES = [...VEHICLE_CLASSES, 'bus'] as const;

export type RenderedVehicleType = (typeof RENDERED_VEHICLE_TYPES)[number];

/** SUMO vType attributes fixed per Vehicle_Class. Units: m, m/s, m/s². */
export interface VTypeParams {
  /** The matching SUMO vClass. */
  readonly vClass: VehicleClass;
  readonly length: number;
  readonly maxSpeed: number;
  readonly accel: number;
  readonly decel: number;
  /** Krauss driver imperfection, 0 to 1. */
  readonly sigma: number;
}

export type VTypeDefaults = { readonly version: string } & {
  readonly [K in VehicleClass]: VTypeParams;
};

function vType(
  vClass: VehicleClass,
  length: number,
  maxSpeed: number,
  accel: number,
  decel: number,
): VTypeParams {
  return Object.freeze({ vClass, length, maxSpeed, accel, decel, sigma: 0.5 });
}

/**
 * Versioned SUMO vType defaults (24.23). Values follow SUMO's "Vehicle Type
 * Parameter Defaults" per vClass, with the Krauss `sigma` default of 0.5.
 * Changing any value requires bumping `version` and refreshing
 * `fixtures/vtype-defaults.snapshot.json` in the same PR (24.24).
 */
export const VTYPE_DEFAULTS: VTypeDefaults = Object.freeze({
  version: '1.0.0',
  passenger: vType('passenger', 5.0, 55.56, 2.6, 4.5),
  taxi: vType('taxi', 5.0, 55.56, 2.6, 4.5),
  motorcycle: vType('motorcycle', 2.2, 55.56, 6.0, 10.0),
  delivery: vType('delivery', 6.5, 55.56, 2.6, 4.5),
  truck: vType('truck', 7.1, 36.11, 1.3, 4.0),
  trailer: vType('trailer', 16.5, 36.11, 1.0, 4.0),
  coach: vType('coach', 14.0, 27.78, 2.0, 4.0),
  bicycle: vType('bicycle', 1.6, 13.89, 1.2, 3.0),
});
