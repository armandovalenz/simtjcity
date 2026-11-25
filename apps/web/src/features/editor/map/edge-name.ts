// Display names of road segments (scenario-setup-ux R2.4). A segment shows its street name; one
// without a name shows "Unnamed road near {street}" or "Unnamed road segment" from `road-name.ts`,
// never its raw edge ID. The raw ID stays in Technical_Details and in logs.
import type { LonLat } from '@simtj/geospatial';
import { useMemo } from 'react';
import { useEditorT } from '../i18n/editor-messages';
import { useEditorState } from '../session/store';
import { edgeGeometries } from './sources';
import { roadName, roadNameKey, type NamedStreet } from './road-name';

type Translate = ReturnType<typeof useEditorT>;

/** Streets that have a name, as polylines, for the "near" lookup. */
export function namedStreets(
  geometries: ReadonlyMap<string, readonly (readonly number[])[]>,
  nameOf: (edgeId: string) => string | null,
): NamedStreet[] {
  const out: NamedStreet[] = [];
  for (const [id, line] of geometries) {
    const name = nameOf(id);
    if (name === null || name.trim() === '') continue;
    out.push({ name, coordinates: line.map((p) => [p[0] ?? 0, p[1] ?? 0] as LonLat) });
  }
  return out;
}

function midpoint(line: readonly (readonly number[])[]): LonLat | null {
  const p = line[Math.floor(line.length / 2)];
  return p === undefined ? null : ([p[0] ?? 0, p[1] ?? 0] as LonLat);
}

/** `edgeId -> text`. Falls back to "Unnamed road segment" when the segment has no geometry. */
export function useEdgeName(): (edgeId: string) => string {
  const t = useEditorT();
  const area = useEditorState().area;
  const model = useMemo(() => {
    if (area === null) return null;
    const geometries = edgeGeometries(area.roads);
    const streets = namedStreets(geometries, (id) => area.context.edges.get(id)?.name ?? null);
    return { geometries, streets, edges: area.context.edges };
  }, [area]);
  return (edgeId) => {
    const name = model?.edges.get(edgeId)?.name ?? undefined;
    const line = model?.geometries.get(edgeId);
    const point = line === undefined ? null : midpoint(line);
    const resolved = roadName(name, point ?? [0, 0], point === null ? [] : (model?.streets ?? []));
    return describe(t, resolved);
  };
}

export function describe(t: Translate, name: ReturnType<typeof roadName>): string {
  const k = roadNameKey(name);
  return 'name' in k ? k.name : t(k.key, k.params);
}
