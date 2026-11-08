// Routes one API Gateway HTTP API event to the route of its `routeKey`. A Lambda
// component (design "Function map") serves several routes with one bundle.
import { randomUUID } from 'node:crypto';
import { errorResponse } from './response.js';
import type { ApiEvent, ApiResult, Deps } from './pipeline.js';

export type RouteFn = (event: ApiEvent, deps: Deps) => Promise<ApiResult>;

/**
 * Builds a Lambda handler. `getDeps` runs on the first invocation, so importing
 * a handler module needs no environment. An unknown `routeKey` is a plain 404
 * with the single NOT_FOUND message.
 */
export function createDispatcher(
  routes: Readonly<Record<string, RouteFn>>,
  getDeps: () => Deps,
): (event: ApiEvent) => Promise<ApiResult> {
  let deps: Deps | undefined;
  const dispatch = async (event: ApiEvent): Promise<ApiResult> => {
    const route = event.routeKey === undefined ? undefined : routes[event.routeKey];
    if (route === undefined) return errorResponse('NOT_FOUND', randomUUID());
    deps ??= getDeps();
    return route(event, deps);
  };
  DISPATCH_ROUTES.set(dispatch, routes);
  return dispatch;
}

const DISPATCH_ROUTES = new WeakMap<object, Readonly<Record<string, RouteFn>>>();

/** The route map a dispatcher was built from. Read by the route registry checks (task 23.1). */
export function routesOf(dispatcher: object): Readonly<Record<string, RouteFn>> | undefined {
  return DISPATCH_ROUTES.get(dispatcher);
}
