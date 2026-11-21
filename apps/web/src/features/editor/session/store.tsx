// EditorStoreProvider (task 9.12): the reducer, the Effect_Runner and the injected values, behind
// React hooks. `ControlAvailability` is built from `useCan`, so a role change re-renders and
// dispatches `availabilityChanged` (15.13).
import { PERMISSIONS, type Permission } from '@simtj/contracts';
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
  type ReactElement,
  type ReactNode,
} from 'react';
import { useNavigate } from 'react-router';
import {
  announce,
  getEventBus,
  newCorrelationId,
  newIdempotencyKey,
  useApiClient,
  useCan,
  useLogger,
  useT,
} from '../../../shared';
import { cameraStoreKey } from './camera-store';
import { deriveControlAvailability, type ControlAvailability } from './control-permissions';
import { initialEditorState, type EditorState } from './editor-state';
import { createEffectRunner, type EffectRunner } from './effect-runner';
import type { EditorEvent } from './events';
import { reduce, type ReducerEnv } from './reduce';
import type { EditorRoute } from './route-params';
import { setBeforeUnloadListener } from './before-unload';

/** What the map overlay lends to the runner: fitting features and restoring the camera. */
export interface MapControls {
  fitFeatures(ids: readonly string[]): void;
  restoreCamera(areaCameraKey: string | null): void;
}

interface Store {
  readonly getState: () => EditorState;
  readonly subscribe: (listener: () => void) => () => void;
  readonly dispatch: (event: EditorEvent) => void;
}

const StoreContext = createContext<Store | null>(null);
const AvailabilityContext = createContext<ControlAvailability | null>(null);
const MapControlsContext = createContext<{
  readonly register: (c: MapControls | null) => void;
} | null>(null);

function useStore(): Store {
  const store = useContext(StoreContext);
  if (store === null) throw new Error('useEditorState must be used inside EditorStoreProvider');
  return store;
}

export function useEditorState(): EditorState {
  const store = useStore();
  return useSyncExternalStore(store.subscribe, store.getState, store.getState);
}

/** Reads the state at call time, for code that must see a dispatch before React re-renders. */
export function useGetState(): () => EditorState {
  return useStore().getState;
}
export function useDispatch(): (event: EditorEvent) => void {
  return useStore().dispatch;
}

export function useAvailability(): ControlAvailability {
  const value = useContext(AvailabilityContext);
  if (value === null) throw new Error('useAvailability must be used inside EditorStoreProvider');
  return value;
}

export function useRegisterMapControls(): (c: MapControls | null) => void {
  const value = useContext(MapControlsContext);
  if (value === null)
    throw new Error('useRegisterMapControls must be used inside EditorStoreProvider');
  return value.register;
}

/** One `useCan` per Permission, in a fixed order, so the hook count never changes. */
function useAvailabilityFromRole(): ControlAvailability {
  const granted: Record<string, boolean> = {};
  for (const permission of PERMISSIONS) {
    granted[permission] = useCan(permission);
  }
  const key = PERMISSIONS.map((p) => (granted[p] === true ? '1' : '0')).join('');
  return useMemo(() => deriveControlAvailability((p: Permission) => granted[p] === true), [key]);
}

export interface EditorStoreProviderProps {
  readonly projectId: string;
  readonly route: EditorRoute;
  readonly children?: ReactNode;
}

export function EditorStoreProvider(props: EditorStoreProviderProps): ReactElement {
  const { projectId, route } = props;
  const api = useApiClient();
  const logger = useLogger();
  const t = useT();
  const navigate = useNavigate();
  const availability = useAvailabilityFromRole();
  const availabilityRef = useRef(availability);
  availabilityRef.current = availability;
  const tRef = useRef(t);
  tRef.current = t;
  const mapControls = useRef<MapControls | null>(null);
  const registry = useMemo(
    () => ({
      register: (c: MapControls | null) => {
        mapControls.current = c;
      },
    }),
    [],
  );

  const created = useRef<{ store: Store; runner: EffectRunner } | null>(null);
  if (created.current === null) {
    let state = initialEditorState(projectId, route);
    const listeners = new Set<() => void>();
    const env = (): ReducerEnv => ({
      newAttemptKey: newIdempotencyKey,
      nextOpId: () => `op-${newIdempotencyKey()}`,
      random: Math.random,
      now: Date.now,
      newCorrelationId,
      availability: availabilityRef.current,
    });
    const runner = createEffectRunner({
      send: (endpoint, args) => api.send(endpoint, args),
      fetchFn: (input, init) => fetch(input, init),
      translate: (key, params) => tRef.current(key, params),
      announce,
      log: (entry) => {
        logger.log(entry);
      },
      setRunGate: (gate) => {
        getEventBus().set('editor.runGate', gate);
      },
      setMapView: (view) => {
        getEventBus().set('map.view', view);
      },
      storage: typeof localStorage === 'undefined' ? null : localStorage,
      cameraKey: () =>
        state.area === null ? null : cameraStoreKey(state.projectId, state.area.area.areaId),
      now: Date.now,
      currentToken: () => state.loadToken,
      navigate: (search) => {
        void navigate({ search }, { replace: true });
      },
      setBeforeUnload: setBeforeUnloadListener,
      fitFeatures: (ids) => {
        mapControls.current?.fitFeatures(ids);
      },
      restoreCamera: () => {
        mapControls.current?.restoreCamera(
          state.area === null ? null : cameraStoreKey(state.projectId, state.area.area.areaId),
        );
      },
      schedule: (fn, ms) => {
        const id = setTimeout(fn, ms);
        return () => {
          clearTimeout(id);
        };
      },
      newCorrelationId,
    });
    const store: Store = {
      getState: () => state,
      subscribe: (listener) => {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
      dispatch: (event) => {
        const result = reduce(state, event, env());
        state = result.state;
        for (const listener of listeners) listener();
        runner.run(result.effects, store.dispatch);
      },
    };
    created.current = { store, runner };
  }
  const { store, runner } = created.current;

  useEffect(() => {
    const current = store.getState();
    // A save rewrites `versionId` in the URL to the version the state already holds: no reload.
    if (
      route.versionId !== undefined &&
      current.version?.version.versionId === route.versionId &&
      current.version.scenario.scenarioId === route.scenarioId
    ) {
      return;
    }
    store.dispatch({ type: 'loadRequested', route, projectId });
  }, [store, projectId, route.mode, route.scenarioId, route.areaId, route.versionId]);

  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    store.dispatch({ type: 'availabilityChanged' });
  }, [store, availability]);

  useEffect(
    () => () => {
      runner.dispose();
      setBeforeUnloadListener(false);
    },
    [runner],
  );

  return (
    <StoreContext.Provider value={store}>
      <AvailabilityContext.Provider value={availability}>
        <MapControlsContext.Provider value={registry}>{props.children}</MapControlsContext.Provider>
      </AvailabilityContext.Provider>
    </StoreContext.Provider>
  );
}
