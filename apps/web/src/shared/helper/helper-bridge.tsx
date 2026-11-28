// Helper bridge: how Feature_Modules talk to the AI Helper without the shell importing them.
// - A feature registers what the user is looking at with `useHelperContext`.
// - A feature reacts to the Helper's `uiActions` with `useHelperUiActions`.
// The bridge is a plain object behind a React context. Without a provider both hooks do nothing,
// so a feature renders the same in isolation and in tests.
import { createContext, useContext, useEffect, useMemo, useRef, type ReactNode } from 'react';
import type { HelperMapFocus, HelperPlaybackContext } from '@simtj/contracts';
import type { HelperUiAction } from './helper-endpoints';

export type HelperActiveTool = 'SELECT' | 'DIRECTION' | 'SIGNAL' | 'TRANSIT';

/** What the editor tells the Helper. Every field is optional; IDs are SUMO IDs of `networkRevisionId`. */
export interface HelperContextValue {
  networkRevisionId?: string | undefined;
  areaId?: string | undefined;
  /** The scenario that `scenarioVersionId` belongs to. Register both together. */
  scenarioId?: string | undefined;
  scenarioVersionId?: string | undefined;
  /** The run on the playback page. Needs `scenarioId`; the request drops it otherwise. */
  runId?: string | undefined;
  /**
   * What the playback page shows (DC-52). It changes with every simulation tick, so it is NOT part
   * of the content comparison: the bridge reads the latest value only when a request is built, and
   * it never re-renders a consumer. Needs `runId`; the request drops it otherwise.
   */
  playback?: HelperPlaybackContext | undefined;
  selectedEdgeIds?: readonly string[] | undefined;
  selectedJunctionIds?: readonly string[] | undefined;
  /** SUMO traffic-light (`tlLogic`) IDs (DC-53). Needs `networkRevisionId`; the request drops them otherwise. */
  selectedSignalIds?: readonly string[] | undefined;
  selectedTransitRouteIds?: readonly string[] | undefined;
  /**
   * Where the map camera looks (DC-53), 2D or 3D. It changes on every camera move, so like
   * `playback` it is NOT part of the content comparison: the bridge reads the latest value only
   * when a request is built and never re-renders a consumer. Needs `networkRevisionId`.
   */
  focus?: HelperMapFocus | undefined;
  activeTool?: HelperActiveTool | undefined;
}

export type HelperUiActionListener = (action: HelperUiAction) => void;

export interface HelperBridge {
  /** Sets or replaces the registration `token` holds. Returns nothing; call `unregister` to drop it. */
  register(token: symbol, value: HelperContextValue): void;
  unregister(token: symbol): void;
  /** The merged context: registrations in order, a later defined field wins. */
  snapshot(): HelperContextValue;
  subscribeUiActions(listener: HelperUiActionListener): () => void;
  dispatchUiActions(actions: readonly HelperUiAction[]): void;
}

const FIELDS = [
  'networkRevisionId',
  'areaId',
  'scenarioId',
  'scenarioVersionId',
  'runId',
  'playback',
  'selectedEdgeIds',
  'selectedJunctionIds',
  'selectedSignalIds',
  'selectedTransitRouteIds',
  'focus',
  'activeTool',
] as const satisfies readonly (keyof HelperContextValue)[];

export function createHelperBridge(): HelperBridge {
  const registrations = new Map<symbol, HelperContextValue>();
  const listeners = new Set<HelperUiActionListener>();
  return {
    register(token, value) {
      registrations.delete(token);
      registrations.set(token, value);
    },
    unregister(token) {
      registrations.delete(token);
    },
    snapshot() {
      let merged: HelperContextValue = {};
      for (const value of registrations.values()) {
        for (const field of FIELDS) {
          if (value[field] !== undefined) merged = { ...merged, [field]: value[field] };
        }
      }
      return merged;
    },
    subscribeUiActions(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    dispatchUiActions(actions) {
      for (const action of actions) {
        for (const listener of [...listeners]) listener(action);
      }
    },
  };
}

const HelperBridgeContext = createContext<HelperBridge | null>(null);

export function HelperBridgeProvider(props: {
  readonly bridge?: HelperBridge;
  readonly children?: ReactNode;
}): ReactNode {
  const own = useMemo(() => props.bridge ?? createHelperBridge(), [props.bridge]);
  return <HelperBridgeContext.Provider value={own}>{props.children}</HelperBridgeContext.Provider>;
}

/** The bridge, or `null` outside a provider. */
export function useOptionalHelperBridge(): HelperBridge | null {
  return useContext(HelperBridgeContext);
}

/**
 * Register what the user is looking at. Call it from the feature that owns the selection; the
 * registration is dropped when the component unmounts. The value may change on every render:
 * it is compared by content, so a fresh object or array with the same IDs does not re-register.
 */
export function useHelperContext(value: HelperContextValue): void {
  const bridge = useOptionalHelperBridge();
  const token = useRef<symbol>(Symbol('helper-context'));
  // `playback` and `focus` change constantly: only whether each is present goes into the key.
  const key = JSON.stringify(
    FIELDS.map((field) =>
      field === 'playback' || field === 'focus'
        ? value[field] !== undefined
        : (value[field] ?? null),
    ),
  );
  const latest = useRef(value);
  latest.current = value;
  useEffect(() => {
    if (bridge === null) return;
    const current = token.current;
    // The registration reads `playback` from the ref when the snapshot is taken (send time or the
    // chip's 1 s poll), so a tick needs neither a re-registration nor a re-render.
    bridge.register(current, {
      ...latest.current,
      get playback() {
        return latest.current.playback;
      },
      get focus() {
        return latest.current.focus;
      },
    });
    return () => {
      bridge.unregister(current);
    };
  }, [bridge, key]);
}

/** Run `handler` for every UI action a Helper reply returns. Only `highlightTransitRoutes` exists in slice 1. */
export function useHelperUiActions(handler: HelperUiActionListener): void {
  const bridge = useOptionalHelperBridge();
  const latest = useRef(handler);
  latest.current = handler;
  useEffect(() => {
    if (bridge === null) return;
    return bridge.subscribeUiActions((action) => {
      latest.current(action);
    });
  }, [bridge]);
}
