// Icon classes and legend entries for Replay 2D (Requirement 17). Four classes only:
// the 2D view has no motorcycle icon (17.1, 17.2), so `motorcycle`, `bicycle` and any
// unknown vehicle type map to `generic`. Pure: no DOM, no map.
export const ICON_CLASSES = ['car', 'truck', 'bus', 'generic'] as const;
export type IconClass = (typeof ICON_CLASSES)[number];

const CLASS_BY_TYPE: Readonly<Record<string, IconClass>> = {
  passenger: 'car',
  taxi: 'car',
  delivery: 'truck',
  truck: 'truck',
  trailer: 'truck',
  bus: 'bus',
  coach: 'bus',
};

export function iconClassFor(vehicleType: string): IconClass {
  return Object.hasOwn(CLASS_BY_TYPE, vehicleType)
    ? (CLASS_BY_TYPE[vehicleType] as IconClass)
    : 'generic';
}

/** Counts per class; every class is present, with 0 when absent. */
export function countByIconClass(vehicleTypes: Iterable<string>): Map<IconClass, number> {
  const counts = new Map<IconClass, number>(ICON_CLASSES.map((c) => [c, 0]));
  for (const type of vehicleTypes) {
    const c = iconClassFor(type);
    counts.set(c, (counts.get(c) as number) + 1);
  }
  return counts;
}

export interface LegendEntry {
  iconClass: IconClass;
  count: number;
}

/** Entries in `ICON_CLASSES` order, only classes with at least one vehicle (17.10). */
export function legendEntries(counts: ReadonlyMap<IconClass, number>): LegendEntry[] {
  const out: LegendEntry[] = [];
  for (const iconClass of ICON_CLASSES) {
    const count = counts.get(iconClass) ?? 0;
    if (count > 0) out.push({ iconClass, count });
  }
  return out;
}
