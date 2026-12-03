// Helper bridge: how Feature_Modules talk to the AI Helper without the shell importing them.
// - A feature registers what the user is looking at with `useHelperContext`.
// - A feature reacts to the Helper's `uiActions` with `useHelperUiActions`.
// The bridge is a plain object behind a React context. Without a provider both hooks do nothing,
// so a feature renders the same in isolation and in tests.
import { createContext, useContext, useEffect, useMemo, useRef, type ReactNode } from 'react';
import {
  MAX_HELPER_MESSAGE_LENGTH,
  type ErrorCode,
  type HelperMapFocus,
  type HelperPlaybackContext,
  type RecommendationTarget,
} from '@simtj/contracts';
import type { MessageKey } from '../i18n/i18n';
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
  /** Zone IDs of `zoneSetRevisionId`, internal or surrounding (DC-58). Needs `zoneSetRevisionId`; the request drops them otherwise. */
  selectedZoneIds?: readonly string[] | undefined;
  /**
   * Selected trip lines (Desire_Lines, DC-58) as ordered zone pairs of `zoneSetRevisionId`. Needs
   * `zoneSetRevisionId`; the request drops them otherwise, and drops a pair whose two IDs are equal.
   */
  selectedDesireLines?: readonly { originZoneId: string; destinationZoneId: string }[] | undefined;
  /** The editor's active zone set (DC-58), the one the selected zones and trip lines belong to. */
  zoneSetRevisionId?: string | undefined;
  /**
   * Where the map camera looks (DC-53), 2D or 3D. It changes on every camera move, so like
   * `playback` it is NOT part of the content comparison: the bridge reads the latest value only
   * when a request is built and never re-renders a consumer. Needs `networkRevisionId`.
   */
  focus?: HelperMapFocus | undefined;
  activeTool?: HelperActiveTool | undefined;
}

export type HelperUiActionListener = (action: HelperUiAction) => void;

/** The `reviewScenarioProposal` action (DC-55): what a Proposal_Card shows. Never built client-side. */
export type HelperReviewAction = Extract<HelperUiAction, { type: 'reviewScenarioProposal' }>;

/**
 * What the editor says about a card right now. `NOT_ALLOWED` means the caller lacks
 * `proposal.approve`; `STALE` means the displayed head is not `sourceScenarioVersionId`.
 * "No editor" is not an availability: it is the absence of a registered port.
 */
export type HelperProposalAvailability = 'READY' | 'STALE' | 'NOT_ALLOWED';

/** How `accept` or `reject` ended. `CANCELLED` (the user declined a confirmation) changes nothing. */
export type HelperProposalOutcome =
  | { readonly kind: 'ACCEPTED'; readonly scenarioVersionId: string; readonly href: string }
  | { readonly kind: 'REJECTED' }
  | { readonly kind: 'CANCELLED' }
  | { readonly kind: 'STALE' }
  | {
      readonly kind: 'FAILED';
      readonly code: ErrorCode;
      /** True: the card offers a retry (the port reuses the same Idempotency-Key). False: terminal. */
      readonly retryable: boolean;
      /** A catalog key of plain-language text; the card shows it as the reason. */
      readonly messageKey: MessageKey;
    };

/**
 * What the editor implements (task 19) and registers with `useHelperProposalPort`. The shell
 * calls it and never calls an API itself. `accept` and `reject` must not throw; the card still
 * treats a rejected promise as a retryable failure.
 */
export interface HelperProposalPort {
  availability(card: HelperReviewAction): HelperProposalAvailability;
  /** Show the candidate operations on the map as a layer apart from the saved network. */
  preview(card: HelperReviewAction): void;
  clearPreview(proposalId: string): void;
  accept(card: HelperReviewAction): Promise<HelperProposalOutcome>;
  reject(card: HelperReviewAction): Promise<HelperProposalOutcome>;
  /** Calls `listener` whenever `availability` may have changed (head version, role, unsaved state). */
  subscribe(listener: () => void): () => void;
}

/**
 * What a feature implements to help the Delegation card (spin-agent-delegation, task 4.1). The card
 * never imports a feature: the editor registers `showPlaces` (it owns the map) and comparison
 * registers `resultHref` for evaluation reports. Both members are optional, so a feature registers
 * only what it can do. Methods must not throw; the card treats a throw as "not available".
 */
export interface HelperDelegationPort {
  /**
   * Show road segments, intersections or traffic signals on the open map and return how many are
   * shown. Targets in another network revision than the map's, or unknown to it, are skipped. `0`
   * means nothing was shown; the card then says so and the chip still shows name and ID.
   */
  showPlaces?(places: readonly RecommendationTarget[]): number;
  /** True while the feature can draw places on a map (an editor is open). Drives chip behavior. */
  canShowPlaces?(): boolean;
  /** An in-app path that opens the full result of an evaluation request, or `null` when unknown. */
  resultHref?(ref: HelperDelegationResultRef): string | null;
  /** Calls `listener` when `canShowPlaces` may have changed. */
  subscribe?(listener: () => void): () => void;
}

/** What `resultHref` gets: the target agent and the ids the card knows. */
export interface HelperDelegationResultRef {
  readonly target: 'planning' | 'evaluation';
  readonly requestId: string;
  readonly comparisonId?: string | undefined;
}

/** A message a feature prepares for Spín. The user reads it and sends it; nothing is sent for them. */
export interface HelperComposeRequest {
  /** Trimmed and cut to `MAX_HELPER_MESSAGE_LENGTH` by the bridge; empty text is ignored. */
  readonly text: string;
}
export type HelperComposeListener = (request: HelperComposeRequest) => void;
export interface HelperBridge {
  /** Sets or replaces the registration `token` holds. Returns nothing; call `unregister` to drop it. */
  register(token: symbol, value: HelperContextValue): void;
  unregister(token: symbol): void;
  /** The merged context: registrations in order, a later defined field wins. */
  snapshot(): HelperContextValue;
  subscribeUiActions(listener: HelperUiActionListener): () => void;
  dispatchUiActions(actions: readonly HelperUiAction[]): void;
  /**
   * Ask Spín to open with `request.text` in its message box (not sent). The text is trimmed and
   * cut to `MAX_HELPER_MESSAGE_LENGTH`; empty text is ignored. Dropped when no widget is mounted.
   */
  compose(request: HelperComposeRequest): void;
  /** The widget listens here. Returns the unsubscribe function. */
  subscribeCompose(listener: HelperComposeListener): () => void;
  /** Registers the editor's proposal port. The latest registration wins; call the result to drop it. */
  registerProposalPort(port: HelperProposalPort): () => void;
  /** The registered port, or `null` when no editor is mounted (cards show `NO_EDITOR`). */
  proposalPort(): HelperProposalPort | null;
  /** Fires when a port is registered or dropped, and when the current port's availability may change. */
  subscribeProposalPort(listener: () => void): () => void;
  /** Registers a delegation port. Several features register; call the result to drop one. */
  registerDelegationPort(port: HelperDelegationPort): () => void;
  /** True when a registered port can draw places on a map right now. */
  canShowPlaces(): boolean;
  /** Asks the registered ports to show `places` on the map. Returns the largest count any shows. */
  showPlaces(places: readonly RecommendationTarget[]): number;
  /** The first path a registered port gives for the result, or `null`. */
  delegationResultHref(ref: HelperDelegationResultRef): string | null;
  /** Fires when a delegation port is registered or dropped, or may have changed what it can do. */
  subscribeDelegationPorts(listener: () => void): () => void;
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
  'selectedZoneIds',
  'selectedDesireLines',
  'zoneSetRevisionId',
  'focus',
  'activeTool',
] as const satisfies readonly (keyof HelperContextValue)[];

export function createHelperBridge(): HelperBridge {
  const registrations = new Map<symbol, HelperContextValue>();
  const listeners = new Set<HelperUiActionListener>();
  const composeListeners = new Set<HelperComposeListener>();
  const ports: HelperProposalPort[] = [];
  const portListeners = new Set<() => void>();
  let portUnsubscribe: (() => void) | null = null;
  const notifyPort = (): void => {
    for (const listener of [...portListeners]) listener();
  };
  // Follows the newest registered port: its availability changes reach the card listeners.
  const attachCurrent = (): void => {
    portUnsubscribe?.();
    portUnsubscribe = null;
    const current = ports.at(-1);
    if (current !== undefined) portUnsubscribe = current.subscribe(notifyPort);
    notifyPort();
  };
  const delegationPorts: HelperDelegationPort[] = [];
  const delegationListeners = new Set<() => void>();
  const delegationUnsubscribes = new Map<HelperDelegationPort, () => void>();
  const notifyDelegation = (): void => {
    for (const listener of [...delegationListeners]) listener();
  };
  // A port is a feature's code: one that throws counts as "cannot".
  const attempt = <T,>(run: () => T, fallback: T): T => {
    try {
      return run();
    } catch {
      return fallback;
    }
  };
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
    compose(request) {
      const text = request.text.trim().slice(0, MAX_HELPER_MESSAGE_LENGTH).trimEnd();
      if (text === '') return;
      for (const listener of [...composeListeners]) listener({ text });
    },
    subscribeCompose(listener) {
      composeListeners.add(listener);
      return () => {
        composeListeners.delete(listener);
      };
    },
    registerProposalPort(port) {
      ports.push(port);
      attachCurrent();
      return () => {
        const at = ports.lastIndexOf(port);
        if (at < 0) return;
        ports.splice(at, 1);
        attachCurrent();
      };
    },
    proposalPort() {
      return ports.at(-1) ?? null;
    },
    subscribeProposalPort(listener) {
      portListeners.add(listener);
      return () => {
        portListeners.delete(listener);
      };
    },
    registerDelegationPort(port) {
      delegationPorts.push(port);
      const off = port.subscribe?.(notifyDelegation);
      if (off !== undefined) delegationUnsubscribes.set(port, off);
      notifyDelegation();
      return () => {
        const at = delegationPorts.lastIndexOf(port);
        if (at < 0) return;
        delegationPorts.splice(at, 1);
        delegationUnsubscribes.get(port)?.();
        delegationUnsubscribes.delete(port);
        notifyDelegation();
      };
    },
    canShowPlaces() {
      return delegationPorts.some((p) => attempt(() => p.canShowPlaces?.() ?? false, false));
    },
    showPlaces(places) {
      let most = 0;
      for (const port of [...delegationPorts]) {
        most = Math.max(
          most,
          attempt(() => port.showPlaces?.(places) ?? 0, 0),
        );
      }
      return most;
    },
    delegationResultHref(ref) {
      for (const port of [...delegationPorts].reverse()) {
        const href = attempt(() => port.resultHref?.(ref) ?? null, null);
        if (href !== null) return href;
      }
      return null;
    },
    subscribeDelegationPorts(listener) {
      delegationListeners.add(listener);
      return () => {
        delegationListeners.delete(listener);
      };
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

/**
 * A function that prepares a message in Spín (opens the panel, fills the message box, does not
 * send), or `null` outside a `HelperBridgeProvider`. Render the menu item only when it is not null.
 */
export function useHelperCompose(): ((request: HelperComposeRequest) => void) | null {
  const bridge = useOptionalHelperBridge();
  return useMemo(
    () =>
      bridge === null
        ? null
        : (request: HelperComposeRequest): void => {
            bridge.compose(request);
          },
    [bridge],
  );
}
/**
 * Register the editor's proposal port while the component is mounted. `null` registers nothing,
 * and without a provider nothing happens. Memoize the port: a new object re-registers.
 */
export function useHelperProposalPort(port: HelperProposalPort | null): void {
  const bridge = useOptionalHelperBridge();
  useEffect(() => {
    if (bridge === null || port === null) return;
    return bridge.registerProposalPort(port);
  }, [bridge, port]);
}

/**
 * Register a delegation port while the component is mounted. `null` registers nothing, and without
 * a provider nothing happens. Memoize the port: a new object re-registers.
 */
export function useHelperDelegationPort(port: HelperDelegationPort | null): void {
  const bridge = useOptionalHelperBridge();
  useEffect(() => {
    if (bridge === null || port === null) return;
    return bridge.registerDelegationPort(port);
  }, [bridge, port]);
}
