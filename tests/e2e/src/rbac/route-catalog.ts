import { PERMISSIONS, type Permission } from '@simtj/contracts';
import { z } from 'zod';

export const ROUTE_TARGETS = ['throwawayMember', 'throwawayProject', 'deletingProject'] as const;

const RouteEntrySchema = z
  .object({
    method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']),
    pathTemplate: z.string().regex(/^\//),
    permission: z.string().min(1),
    projectScoped: z.boolean(),
    usesRunCreator: z.boolean(),
    destructive: z.boolean(),
    body: z.string().min(1).optional(),
    target: z.enum(ROUTE_TARGETS).optional(),
  })
  .strict();
export type RouteEntry = Omit<z.infer<typeof RouteEntrySchema>, 'permission'> & { readonly permission: Permission };

const CatalogSchema = z.object({ catalogVersion: z.literal(1), routes: z.array(RouteEntrySchema).min(1) }).strict();

export interface LoadedCatalog {
  readonly routes: readonly RouteEntry[];
  readonly unknownPermissions: readonly string[];
}

/** Parses the catalog. Unknown permissions are collected; callers fail with `RBAC_UNKNOWN_PERMISSION`. */
export function loadRouteCatalog(json: unknown): LoadedCatalog {
  const c = CatalogSchema.parse(json);
  const known = new Set<string>(PERMISSIONS);
  const unknown = [...new Set(c.routes.map((r) => r.permission).filter((p) => !known.has(p)))].sort();
  return {
    routes: c.routes.filter((r) => known.has(r.permission)).map((r) => ({ ...r, permission: r.permission as Permission })),
    unknownPermissions: unknown,
  };
}

export const unknownPermissionFailure = (p: readonly string[]): string => `RBAC_UNKNOWN_PERMISSION: ${p.join(',')}`;
