// Vehicle mesh specs (Requirements 2.8, 2.9, 2.10, 10.10). Renderer-free
// descriptions of each vehicle silhouette in metres; the feature turns them into
// Three.js geometry. Origin is the front bumper, nose along +y (the body extends
// backward, parts lie in y in [-length, 0]), base at z = 0. SUMO fcd-output x/y is the
// front-bumper reference point, so the sample point must be the vehicle's front. Lengths come from the contract
// (VTYPE_DEFAULTS, TRANSIT_BUS_LENGTH_METERS); widths, heights and layouts are
// fixed here (A-16). Colors follow the Okabe-Ito palette, but every spec also
// differs in part count or dimensions, so color is never the only cue (2.9).
// Every silhouette has a part whose base is at z = 0: the meshes have no wheels, so a raised
// body would read as a vehicle hovering over the road.
import { TRANSIT_BUS_LENGTH_METERS, VTYPE_DEFAULTS } from '@simtj/contracts';
import { GENERIC_GROUP, type GroupKey } from './grouper.js';

export interface MeshPart {
  /** Extent along the heading, metres. */
  length: number;
  /** Extent across the heading, metres. */
  width: number;
  height: number;
  /** Center of the part along +y, relative to the front bumper (so <= 0 for the body), metres. */
  offsetForward: number;
  /** Height of the part's base above the ground, metres. */
  offsetUp: number;
}

export interface VehicleMeshSpec {
  key: GroupKey;
  lengthMeters: number;
  parts: readonly MeshPart[];
  color: `#${string}`;
  /** Message_Catalog key of the Scene_Summary label (10.10). */
  labelKey: `playback.vehicleType.${GroupKey}`;
}

/** A part sized as a fraction of the vehicle length, so parts scale along it. */
function part(
  lengthMeters: number,
  lengthFraction: number,
  width: number,
  height: number,
  centerFraction: number,
  offsetUp: number,
): MeshPart {
  return {
    length: lengthMeters * lengthFraction,
    width,
    height,
    // `centerFraction` is relative to the vehicle centre; shift back by half the length
    // so the origin is the front bumper.
    offsetForward: lengthMeters * (centerFraction - 0.5),
    offsetUp,
  };
}

function spec(
  key: GroupKey,
  lengthMeters: number,
  color: `#${string}`,
  parts: (length: number) => MeshPart[],
): VehicleMeshSpec {
  return {
    key,
    lengthMeters,
    parts: parts(lengthMeters),
    color,
    labelKey: `playback.vehicleType.${key}`,
  };
}

const passengerLength = VTYPE_DEFAULTS.passenger.length;
const taxiLength = VTYPE_DEFAULTS.taxi.length;
const motorcycleLength = VTYPE_DEFAULTS.motorcycle.length;
const deliveryLength = VTYPE_DEFAULTS.delivery.length;
const truckLength = VTYPE_DEFAULTS.truck.length;
const trailerLength = VTYPE_DEFAULTS.trailer.length;
const coachLength = VTYPE_DEFAULTS.coach.length;
const bicycleLength = VTYPE_DEFAULTS.bicycle.length;

export const VEHICLE_MESH_SPECS: Readonly<Record<GroupKey, VehicleMeshSpec>> = Object.freeze({
  passenger: spec('passenger', passengerLength, '#0072B2', (l) => [
    part(l, 1.0, 1.8, 1.2, 0, 0),
    part(l, 0.5, 1.6, 0.5, -0.05, 1.0),
  ]),
  taxi: spec('taxi', taxiLength, '#F0E442', (l) => [
    part(l, 1.0, 1.8, 1.2, 0, 0),
    part(l, 0.5, 1.6, 0.5, -0.05, 1.0),
    part(l, 0.12, 0.6, 0.25, -0.05, 1.5),
  ]),
  motorcycle: spec('motorcycle', motorcycleLength, '#CC79A7', (l) => [
    part(l, 1.0, 0.8, 1.4, 0, 0),
  ]),
  delivery: spec('delivery', deliveryLength, '#E69F00', (l) => [
    part(l, 0.3, 2.0, 2.1, 0.35, 0),
    part(l, 0.65, 2.0, 2.6, -0.17, 0),
  ]),
  truck: spec('truck', truckLength, '#D55E00', (l) => [
    part(l, 0.28, 2.4, 2.5, 0.36, 0),
    part(l, 0.62, 2.4, 3.2, -0.17, 0),
  ]),
  trailer: spec('trailer', trailerLength, '#8B4513', (l) => [
    part(l, 0.22, 2.55, 3.0, 0.39, 0),
    part(l, 0.72, 2.55, 4.0, -0.14, 0),
  ]),
  coach: spec('coach', coachLength, '#009E73', (l) => [part(l, 1.0, 2.55, 3.6, 0, 0)]),
  // A body plus a roof unit, so a bus differs from a truck in outline and not only in color
  // (3d-sumo-scene Requirement 11.1, 11.2). The length still comes from the contract.
  bus: spec('bus', TRANSIT_BUS_LENGTH_METERS, '#56B4E9', (l) => [
    part(l, 1.0, 2.55, 3.0, 0, 0),
    part(l, 0.5, 1.8, 0.35, -0.1, 3.0),
  ]),
  bicycle: spec('bicycle', bicycleLength, '#999933', (l) => [part(l, 1.0, 0.6, 1.7, 0, 0)]),
  [GENERIC_GROUP]: spec(GENERIC_GROUP, 4.0, '#BBBBBB', (l) => [part(l, 1.0, 2.0, 2.0, 0, 0)]),
});

const round3 = (n: number): string => (Math.round(n * 1000) / 1000).toFixed(3);

/** Canonical string of the sorted part dimensions: equal only for equal silhouettes (2.9). */
export function meshSignature(s: VehicleMeshSpec): string {
  return s.parts
    .map((p) => [p.length, p.width, p.height, p.offsetForward, p.offsetUp].map(round3).join('x'))
    .sort()
    .join('|');
}
