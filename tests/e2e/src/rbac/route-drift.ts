/** Path parameter names to `{}`, so `{projectId}` and `{id}` compare equal. */
export function normalizeRouteKey(method: string, path: string): string {
  return `${method.toUpperCase()} ${path.replace(/\{[^}]*\}/g, '{}')}`;
}

export interface RouteRef {
  readonly method: string;
  readonly pathTemplate: string;
}
export interface RouteDrift {
  readonly code: 'RBAC_ROUTE_CATALOG_DRIFT';
  readonly side: 'catalog-only' | 'exposed-only';
  readonly method: string;
  readonly pathTemplate: string;
}

/** Symmetric difference between the catalog and the exposed routes, sorted. */
export function diffRoutes(catalog: readonly RouteRef[], exposed: readonly RouteRef[]): RouteDrift[] {
  const c = new Map(catalog.map((r) => [normalizeRouteKey(r.method, r.pathTemplate), r]));
  const e = new Map(exposed.map((r) => [normalizeRouteKey(r.method, r.pathTemplate), r]));
  const out: RouteDrift[] = [];
  for (const [k, r] of c) if (!e.has(k)) out.push({ code: 'RBAC_ROUTE_CATALOG_DRIFT', side: 'catalog-only', method: r.method, pathTemplate: r.pathTemplate });
  for (const [k, r] of e) if (!c.has(k)) out.push({ code: 'RBAC_ROUTE_CATALOG_DRIFT', side: 'exposed-only', method: r.method, pathTemplate: r.pathTemplate });
  return out.sort((a, b) => normalizeRouteKey(a.method, a.pathTemplate).localeCompare(normalizeRouteKey(b.method, b.pathTemplate)) || a.side.localeCompare(b.side));
}
