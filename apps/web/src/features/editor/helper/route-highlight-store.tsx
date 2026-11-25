// View-only state for "show these bus routes" (AI Helper uiAction). It lives outside the session
// reducer on purpose: it never touches the patch set, the edit history or the unsaved-changes flag.
// It clears itself when the network revision changes, and it only ever exposes routes that exist
// in the current effective network.
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react';
import { useEffectiveNetwork } from '../panels/use-effective';
import { useEditorState } from '../session/store';
import { resolveRouteHighlight } from './route-highlight';

export interface RouteHighlight {
  /** Routes to draw highlighted: requested, known, still present. */
  readonly routeIds: readonly string[];
  /** Display names for the notice, same order as `routeIds`. */
  readonly names: readonly string[];
  /** Increments on each accepted request so the map re-fits even for the same routes. */
  readonly requestId: number;
  /** Returns how many requested routes were recognized (0 means nothing changed). */
  readonly show: (requested: readonly string[]) => number;
  readonly clear: () => void;
}

const EMPTY: RouteHighlight = {
  routeIds: [],
  names: [],
  requestId: 0,
  show: () => 0,
  clear: () => undefined,
};

const Context = createContext<RouteHighlight>(EMPTY);

export function RouteHighlightProvider(props: { readonly children: ReactNode }): ReactElement {
  const state = useEditorState();
  const effective = useEffectiveNetwork();
  const revisionId = state.area?.context.networkRevisionId ?? null;
  const [requested, setRequested] = useState<{ ids: readonly string[]; requestId: number }>({
    ids: [],
    requestId: 0,
  });
  const routes = effective?.transitRoutes;

  const show = useCallback(
    (ids: readonly string[]): number => {
      const known = new Set(routes === undefined ? [] : routes.keys());
      const accepted = resolveRouteHighlight(ids, known);
      if (accepted.length === 0) return 0;
      setRequested((prev) => ({ ids: accepted, requestId: prev.requestId + 1 }));
      return accepted.length;
    },
    [routes],
  );
  const clear = useCallback((): void => {
    setRequested((prev) => (prev.ids.length === 0 ? prev : { ids: [], requestId: prev.requestId }));
  }, []);

  // A highlight belongs to one network revision.
  useEffect(() => {
    clear();
  }, [revisionId, clear]);

  const value = useMemo<RouteHighlight>(() => {
    const present = routes === undefined ? [] : requested.ids.filter((id) => routes.has(id));
    return {
      routeIds: present,
      names: present.map((id) => routes?.get(id)?.name ?? id),
      requestId: requested.requestId,
      show,
      clear,
    };
  }, [requested, routes, show, clear]);

  return <Context.Provider value={value}>{props.children}</Context.Provider>;
}

export function useRouteHighlight(): RouteHighlight {
  return useContext(Context);
}
