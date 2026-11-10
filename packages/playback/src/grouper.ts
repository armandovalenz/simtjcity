// Vehicle_Grouper (Requirements 2.4, 2.7, 2.10, 2.11, 10.9). Partitions vehicles by
// rendered type; a type outside RENDERED_VEHICLE_TYPES goes to the Generic_Mesh group.
import { RENDERED_VEHICLE_TYPES } from '@simtj/contracts';

/** Cannot collide with a real `vehicleType`, which must start with [a-z]. */
export const GENERIC_GROUP = '__generic' as const;
export type RenderedVehicleType = (typeof RENDERED_VEHICLE_TYPES)[number];
export type GroupKey = RenderedVehicleType | typeof GENERIC_GROUP;

export interface VehicleGroups {
  /** RENDERED_VEHICLE_TYPES order, `__generic` last; only keys with members. */
  readonly order: readonly GroupKey[];
  /** Indexes into the input array. */
  readonly members: ReadonlyMap<GroupKey, readonly number[]>;
  readonly counts: ReadonlyMap<GroupKey, number>;
  /** Distinct `vehicleType` values that fell into the generic group. */
  readonly unknownTypes: ReadonlySet<string>;
}

const RENDERED = new Set<string>(RENDERED_VEHICLE_TYPES);

export function groupKeyFor(vehicleType: string): GroupKey {
  return RENDERED.has(vehicleType) ? (vehicleType as RenderedVehicleType) : GENERIC_GROUP;
}

export function groupVehicles(vehicles: readonly { vehicleType: string }[]): VehicleGroups {
  const members = new Map<GroupKey, number[]>();
  const unknownTypes = new Set<string>();
  vehicles.forEach((vehicle, index) => {
    const key = groupKeyFor(vehicle.vehicleType);
    if (key === GENERIC_GROUP) unknownTypes.add(vehicle.vehicleType);
    const list = members.get(key);
    if (list === undefined) members.set(key, [index]);
    else list.push(index);
  });
  const order: GroupKey[] = [...RENDERED_VEHICLE_TYPES, GENERIC_GROUP].filter((k) =>
    members.has(k),
  );
  const counts = new Map<GroupKey, number>();
  for (const key of order) counts.set(key, (members.get(key) as number[]).length);
  return { order, members, counts, unknownTypes };
}
