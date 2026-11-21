// `lib/routes-export.ts` — the credential-free export of the route table
// (request R-INF-3 of `integrated-e2e`). `routes.generated.json` is committed;
// `test/routes-export.test.ts` fails when it drifts from `lib/routes.ts`.
import { ROUTES } from './routes.js';
/** One exposed route: a single method on a single path. */
export interface ExportedRoute {
  readonly method: string;
  readonly path: string;
  readonly component: string;
  readonly agentThrottle: boolean;
}
/** The document written to `routes.generated.json`. */
export interface RoutesDocument {
  readonly generatedFrom: 'infrastructure/cdk/lib/routes.ts';
  readonly routes: readonly ExportedRoute[];
}
/** Flattens the route table to one entry per method, sorted by path then method. */
export function buildRoutesDocument(): RoutesDocument {
  const routes = ROUTES.flatMap((route) =>
    route.methods.map((method) => ({
      method,
      path: route.path,
      component: route.component,
      agentThrottle: route.agentThrottle === true,
    })),
  ).sort((a, b) =>
    a.path === b.path ? a.method.localeCompare(b.method) : a.path.localeCompare(b.path),
  );
  return { generatedFrom: 'infrastructure/cdk/lib/routes.ts', routes };
}
