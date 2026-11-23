// Vehicle_Class_Legend model (Requirements 11.6 to 11.8). Rows come from the Vehicle_Grouper, so
// counts equal the grouper's by construction.
import type { GroupKey, VehicleGroups } from '../grouper.js';
import { VEHICLE_MESH_SPECS, type VehicleMeshSpec } from '../vehicle-meshes.js';

export interface LegendRow {
  readonly key: GroupKey;
  readonly labelKey: VehicleMeshSpec['labelKey'];
  readonly color: `#${string}`;
  readonly count: number;
}

/** `RENDERED_VEHICLE_TYPES` order, generic last, only groups with at least one vehicle. */
export function buildLegend(groups: VehicleGroups): readonly LegendRow[] {
  const rows: LegendRow[] = [];
  for (const key of groups.order) {
    const count = groups.counts.get(key) ?? 0;
    if (count < 1) continue;
    const spec = VEHICLE_MESH_SPECS[key];
    rows.push({ key, labelKey: spec.labelKey, color: spec.color, count });
  }
  return rows;
}
