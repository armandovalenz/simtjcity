// Vehicle models (Requirement 24, ADR-014). Renderer-free rules for drawing vehicles from glTF
// models: which models exist for a class, how a model is turned and scaled to the SUMO vType
// length, and which model and body colour a vehicle gets. Everything here is a pure function of
// the shipped catalogue (`vehicle-models-data.ts`, generated from the GLB files) and of the vehicle ID.
import { GENERIC_GROUP, type GroupKey } from './grouper.js';
import { VEHICLE_MODEL_DATA } from './vehicle-models-data.js';
import { VEHICLE_MESH_SPECS } from './vehicle-meshes.js';

/** The horizontal glTF axis a model's nose points along. */
export type ModelForward = '+x' | '-x' | '+z' | '-z';
/** Classes that have models. The generic group never does and keeps its box. */
export type ModelVehicleClass =
  | 'passenger'
  | 'taxi'
  | 'motorcycle'
  | 'delivery'
  | 'truck'
  | 'trailer'
  | 'coach'
  | 'bus'
  | 'bicycle';

export interface VehicleModelData {
  id: string;
  /** File name under `assets/vehicles/`. */
  file: string;
  vehicleClass: ModelVehicleClass;
  forward: ModelForward;
  /** Native extents after the forward axis is applied, in model units. */
  width: number;
  height: number;
  length: number;
  /** Names of the flat-colour materials that take the body colour. Empty: authored colours stay. */
  paintMaterials: readonly string[];
  /** For a textured model: the authored paint texel (sRGB hex) and the node holding it. */
  paintKey: string | null;
  paintNode: string | null;
}

export const VEHICLE_MODELS: readonly VehicleModelData[] = VEHICLE_MODEL_DATA;

/** Target body width per class in metres (the request of ADR-014 follow-up). */
export const VEHICLE_TARGET_WIDTH_METERS: Readonly<Record<ModelVehicleClass, number>> = {
  passenger: 1.85,
  taxi: 1.8,
  delivery: 2.0,
  truck: 2.4,
  trailer: 2.55,
  coach: 2.55,
  bus: 2.55,
  motorcycle: 0.8,
  bicycle: 0.6,
};

/** Plausible height range per class in metres; a model's own proportions are clamped into it. */
export const VEHICLE_HEIGHT_RANGE_METERS: Readonly<
  Record<ModelVehicleClass, readonly [min: number, max: number]>
> = {
  passenger: [1.35, 1.95],
  taxi: [1.4, 1.95],
  delivery: [2.0, 2.9],
  truck: [2.5, 3.6],
  trailer: [3.6, 4.1],
  coach: [3.0, 3.7],
  bus: [2.9, 3.3],
  motorcycle: [1.0, 1.3],
  bicycle: [0.95, 1.2],
};

/** Width may differ from the uniform scale by this factor, so a thin model is not drawn absurdly wide. */
export const WIDTH_SCALE_BOUNDS = [0.6, 1.6] as const;

export function isModelClass(key: GroupKey): key is ModelVehicleClass {
  return key !== GENERIC_GROUP;
}

/** The models of one class in catalogue order. Empty for the generic group. */
export function modelsForGroup(key: GroupKey): readonly VehicleModelData[] {
  return isModelClass(key) ? VEHICLE_MODELS.filter((m) => m.vehicleClass === key) : [];
}

/** The SUMO vType length the class is drawn at (2.8). */
export function modelLengthMeters(key: ModelVehicleClass): number {
  return VEHICLE_MESH_SPECS[key].lengthMeters;
}

/**
 * Row-major 3x3 turning glTF axes (x, y up, z) into the scene axes: x across the heading to the
 * right, y along the heading (the nose), z up. A proper rotation (determinant +1), so it never
 * mirrors a model. For `+z` the right-hand side is glTF -x.
 */
export function forwardBasis(forward: ModelForward): readonly number[] {
  // f: unit forward vector in glTF axes. right = f x up(0, 1, 0).
  const f: readonly [number, number, number] =
    forward === '+z'
      ? [0, 0, 1]
      : forward === '-z'
        ? [0, 0, -1]
        : forward === '+x'
          ? [1, 0, 0]
          : [-1, 0, 0];
  const right: readonly [number, number, number] = [-f[2], 0, f[0]];
  return [right[0], right[1], right[2], f[0], f[1], f[2], 0, 1, 0];
}

export function applyForwardBasis(
  forward: ModelForward,
  v: readonly [number, number, number],
): [number, number, number] {
  const m = forwardBasis(forward);
  const dot = (o: number): number =>
    (m[o] as number) * v[0] + (m[o + 1] as number) * v[1] + (m[o + 2] as number) * v[2];
  return [dot(0), dot(3), dot(6)];
}

export interface ModelScale {
  /** Across the heading. */
  sx: number;
  /** Along the heading. */
  sy: number;
  /** Up. */
  sz: number;
}

/**
 * Scale factors that draw `model` at the SUMO length of its class (2.8): the length is exact; the
 * width goes to the class target within `WIDTH_SCALE_BOUNDS` of the uniform scale; the height keeps the
 * model's own proportions (uniform scale) clamped into the class height range.
 */
export function modelScale(model: VehicleModelData, lengthMeters: number): ModelScale {
  const sy = lengthMeters / model.length;
  const target = VEHICLE_TARGET_WIDTH_METERS[model.vehicleClass];
  const sx = Math.min(
    WIDTH_SCALE_BOUNDS[1] * sy,
    Math.max(WIDTH_SCALE_BOUNDS[0] * sy, target / model.width),
  );
  const [lo, hi] = VEHICLE_HEIGHT_RANGE_METERS[model.vehicleClass];
  const sz = Math.min(hi, Math.max(lo, model.height * sy)) / model.height;
  return { sx, sy, sz };
}

export interface ScaledSize {
  width: number;
  height: number;
  length: number;
}

export function scaledSize(model: VehicleModelData, lengthMeters: number): ScaledSize {
  const s = modelScale(model, lengthMeters);
  return { width: model.width * s.sx, height: model.height * s.sz, length: model.length * s.sy };
}

/** Canonical string of what a class looks like in size: equal only for equal footprints and height ranges. */
export function classSizeSignature(key: ModelVehicleClass): string {
  const [lo, hi] = VEHICLE_HEIGHT_RANGE_METERS[key];
  return [modelLengthMeters(key), VEHICLE_TARGET_WIDTH_METERS[key], lo, hi]
    .map((n) => n.toFixed(2))
    .join('x');
}

// --- deterministic variant and colour --------------------------------------------------------

/** 32-bit FNV-1a over the UTF-8 bytes of `text`, then a finaliser so near IDs spread. */
export function hashString(text: string, salt = 0): number {
  let h = (0x811c9dc5 ^ Math.imul(salt, 0x9e3779b1)) >>> 0;
  for (const byte of new TextEncoder().encode(text)) {
    h ^= byte;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}

const VARIANT_SALT = 11;
const COLOUR_SALT = 23;

/** The model a vehicle is drawn with: a function of the vehicle ID and the variant count only. */
export function variantIndexFor(vehicleId: string, variantCount: number): number {
  if (!(variantCount > 0)) return 0;
  return hashString(vehicleId, VARIANT_SALT) % Math.floor(variantCount);
}

export interface PaintColour {
  /** sRGB `#rrggbb`. */
  hex: `#${string}`;
  weight: number;
}

const c = (hex: `#${string}`, weight: number): PaintColour => ({ hex, weight });

/** Body colours per class. Classes with an empty list keep the authored colours. */
export const PAINT_PALETTES: Readonly<Record<ModelVehicleClass, readonly PaintColour[]>> = {
  passenger: [
    c('#f1f1ee', 20),
    c('#c4c8cc', 17),
    c('#2b2d31', 15),
    c('#767b82', 13),
    c('#b3322b', 8),
    c('#2f5d9e', 8),
    c('#245c3f', 4),
    c('#c9b48a', 4),
    c('#d9822b', 3),
    c('#5b2f55', 2),
  ],
  taxi: [],
  motorcycle: [c('#b3322b', 3), c('#2b2d31', 3), c('#2f5d9e', 2), c('#d9822b', 1), c('#f1f1ee', 2)],
  delivery: [c('#f1f1ee', 6), c('#c4c8cc', 3), c('#2f5d9e', 2), c('#b3322b', 1), c('#d9822b', 1)],
  truck: [
    c('#f1f1ee', 4),
    c('#c4c8cc', 3),
    c('#2f5d9e', 2),
    c('#b3322b', 2),
    c('#d9822b', 2),
    c('#245c3f', 2),
  ],
  trailer: [c('#f1f1ee', 4), c('#2f5d9e', 3), c('#b3322b', 2), c('#245c3f', 2), c('#d9822b', 1)],
  coach: [c('#f1f1ee', 4), c('#2f5d9e', 3), c('#b3322b', 2), c('#245c3f', 1)],
  bus: [c('#2f5d9e', 4), c('#245c3f', 3), c('#b3322b', 2), c('#d9822b', 2), c('#f1f1ee', 1)],
  bicycle: [c('#b3322b', 2), c('#2f5d9e', 2), c('#245c3f', 1), c('#d9822b', 1), c('#2b2d31', 1)],
};

/** The body colour of a vehicle, or `null` when its class keeps the authored colours. */
export function bodyColourFor(vehicleId: string, key: ModelVehicleClass): `#${string}` | null {
  const palette = PAINT_PALETTES[key];
  if (palette.length === 0) return null;
  const total = palette.reduce((sum, p) => sum + p.weight, 0);
  let pick = (hashString(vehicleId, COLOUR_SALT) / 4294967296) * total;
  for (const p of palette) {
    pick -= p.weight;
    if (pick < 0) return p.hex;
  }
  return (palette[palette.length - 1] as PaintColour).hex;
}
