// Pure: which of the routes the AI Helper named can be shown. Unknown IDs are dropped, never
// guessed. View-only: the result never reaches the patch set.
import { MAX_HELPER_ID_LIST, HelperUiActionSchema } from '@simtj/contracts';

/** Requested IDs that exist in `known`, unique, in request order, at most `MAX_HELPER_ID_LIST`. */
export function resolveRouteHighlight(
  requested: readonly string[],
  known: ReadonlySet<string>,
): string[] {
  const out: string[] = [];
  for (const id of requested) {
    if (out.length >= MAX_HELPER_ID_LIST) break;
    if (known.has(id) && !out.includes(id)) out.push(id);
  }
  return out;
}

/** The route IDs of a `highlightTransitRoutes` action, or null for anything else (unknown type, bad shape). */
export function routeIdsOfAction(action: unknown): readonly string[] | null {
  const parsed = HelperUiActionSchema.safeParse(action);
  return parsed.success && parsed.data.type === 'highlightTransitRoutes'
    ? parsed.data.routeIds
    : null;
}

/** Bounds `[west, south, east, north]` of the named line features, or null when none has points. */
export function boundsOfRouteLines(
  features: ReadonlyArray<{
    readonly id?: string | number;
    readonly geometry: { readonly coordinates: unknown };
  }>,
  ids: ReadonlySet<string>,
): readonly [[number, number], [number, number]] | null {
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  for (const f of features) {
    if (typeof f.id !== 'string' || !ids.has(f.id)) continue;
    for (const p of f.geometry.coordinates as ReadonlyArray<readonly number[]>) {
      const lon = p[0] as number;
      const lat = p[1] as number;
      west = Math.min(west, lon);
      east = Math.max(east, lon);
      south = Math.min(south, lat);
      north = Math.max(north, lat);
    }
  }
  if (!Number.isFinite(west)) return null;
  return [
    [west, south],
    [east, north],
  ];
}
