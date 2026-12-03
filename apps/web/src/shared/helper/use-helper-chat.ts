// Chat state for the AI Helper widget: the transcript, one pending turn, and retry with the same
// idempotency key. History lives in memory only; nothing is written to storage.
import {
  MAX_HELPER_FOCUS_BEARING,
  MAX_HELPER_FOCUS_PITCH,
  MAX_HELPER_FOCUS_SPAN_DEGREES,
  MAX_HELPER_FOCUS_ZOOM,
  MAX_HELPER_ID_LIST,
  MAX_HELPER_PLAYBACK_LAYERS,
  type HelperMapFocus,
  type HelperPlaybackContext,
} from '@simtj/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ApiClient } from '../api/api-client';
import type { ClientError } from '../api/types';
import type { Locale } from '../i18n/locale';
import { newIdempotencyKey } from '../ids';
import type {
  HelperBridge,
  HelperContextValue,
  HelperProposalAvailability,
  HelperProposalOutcome,
  HelperReviewAction,
} from './helper-bridge';
import {
  helperChat,
  type HelperChatRequest,
  type HelperChatResponse,
  type HelperCitation,
  type HelperUiAction,
} from './helper-endpoints';

export interface HelperMessage {
  readonly id: string;
  readonly role: 'user' | 'assistant';
  readonly text: string;
  readonly citations?: readonly HelperCitation[];
  readonly uiActions?: readonly HelperUiAction[];
  /** The Delegation card payload (spin-agent-delegation). Present only when the API sent one. */
  readonly delegation?: HelperChatResponse['delegation'];
}

interface Turn {
  readonly text: string;
  readonly idempotencyKey: string;
}

// ---- Proposal_Card state (Requirement 17, decided 2026-11-28) -------------------------------

/** The states of a Proposal_Card (17.19). UI-only: not part of the contracts. */
export const PROPOSAL_CARD_STATES = [
  'PROPOSED',
  'STALE',
  'NOT_ALLOWED',
  'NO_EDITOR',
  'ACCEPTING',
  'ACCEPTED',
  'REJECTING',
  'REJECTED',
  'FAILED',
] as const;
export type ProposalCardState = (typeof PROPOSAL_CARD_STATES)[number];

/** What the user asked for: `ACCEPT` or `REJECT`. */
export type ProposalIntent = 'ACCEPT' | 'REJECT';

/** What the editor reports for a card; `NO_EDITOR` is the absence of a registered port. */
export type ProposalCardAvailability = HelperProposalAvailability | 'NO_EDITOR';

/** One settled decision attempt: what was asked and how the port answered. */
export interface ProposalAttempt {
  readonly intent: ProposalIntent;
  readonly outcome: HelperProposalOutcome;
}

/** Everything the chat remembers about one card, in memory only. */
export interface ProposalRecord {
  /** The attempt in flight, or `null`. */
  readonly pending: ProposalIntent | null;
  /** Settled attempts, oldest first. */
  readonly history: readonly ProposalAttempt[];
}
export const EMPTY_PROPOSAL_RECORD: ProposalRecord = Object.freeze({ pending: null, history: [] });

/** The key a card is stored under: both IDs, because a proposal could one day hold more candidates. */
export const proposalKey = (
  action: Pick<HelperReviewAction, 'proposalId' | 'candidateId'>,
): string => `${action.proposalId}:${action.candidateId}`;

/** The review action of a reply, or `undefined`. The contract allows at most one per reply. */
export function reviewActionOf(
  uiActions: readonly HelperUiAction[] | undefined,
): HelperReviewAction | undefined {
  for (const action of uiActions ?? []) {
    if (action.type === 'reviewScenarioProposal') return action;
  }
  return undefined;
}

/** The last attempt that decided something: a cancelled attempt leaves the card as it was. */
function lastDecisive(history: readonly ProposalAttempt[]): ProposalAttempt | undefined {
  for (let i = history.length - 1; i >= 0; i -= 1) {
    const attempt = history[i];
    if (attempt !== undefined && attempt.outcome.kind !== 'CANCELLED') return attempt;
  }
  return undefined;
}

/**
 * The state of a card (17.19, 17.27, 17.39 to 17.45). Pure and total. Precedence:
 * 1. a terminal outcome sticks (accepted, rejected, or a failure that is not retryable);
 * 2. a request in flight;
 * 3. a missing editor or a missing permission (no control can work);
 * 4. a stale head, or a stale answer from the last attempt (a retry on a stale base is pointless);
 * 5. a retryable failure of the last attempt;
 * 6. `PROPOSED`.
 * The literal flags are read from the action, not assumed: a card that does not carry all three
 * (`requiresUserApproval`, `validated` true; `simulated` false) is never actionable.
 */
export function proposalCardState(
  // Widened on purpose: the contract types these as literals, the function still reads them.
  action: {
    readonly requiresUserApproval: boolean;
    readonly validated: boolean;
    readonly simulated: boolean;
  },
  availability: ProposalCardAvailability,
  pending: ProposalIntent | null,
  history: readonly ProposalAttempt[],
): ProposalCardState {
  for (const { outcome } of history) {
    if (outcome.kind === 'ACCEPTED') return 'ACCEPTED';
    if (outcome.kind === 'REJECTED') return 'REJECTED';
    if (outcome.kind === 'FAILED' && !outcome.retryable) return 'FAILED';
  }
  if (pending !== null) return pending === 'ACCEPT' ? 'ACCEPTING' : 'REJECTING';
  if (!action.requiresUserApproval || !action.validated || action.simulated) return 'NOT_ALLOWED';
  if (availability === 'NO_EDITOR') return 'NO_EDITOR';
  if (availability === 'NOT_ALLOWED') return 'NOT_ALLOWED';
  const last = lastDecisive(history)?.outcome;
  if (last?.kind === 'STALE' || availability === 'STALE') return 'STALE';
  if (last?.kind === 'FAILED') return 'FAILED';
  return 'PROPOSED';
}

export interface ProposalControls {
  /** Show on map. */
  readonly preview: boolean;
  readonly accept: boolean;
  readonly reject: boolean;
  /** Retry of the failed attempt, which reuses the port's idempotency key. */
  readonly retry: boolean;
  /** Controls are drawn (disabled) so the reader sees what the editor unlocks. */
  readonly visible: boolean;
}

/**
 * Which controls work in a state (17.17, 17.19, 17.27, 17.39, 17.43, 17.44, 17.45). Accept works
 * only in `PROPOSED`; nothing works without an editor, without permission, in flight or after a
 * terminal state. A retryable failure offers retry and, after a failed accept, reject.
 */
export function proposalControls(
  state: ProposalCardState,
  history: readonly ProposalAttempt[],
): ProposalControls {
  const none = { preview: false, accept: false, reject: false, retry: false, visible: false };
  switch (state) {
    case 'PROPOSED':
      return { preview: true, accept: true, reject: true, retry: false, visible: true };
    case 'STALE':
      return { preview: false, accept: false, reject: true, retry: false, visible: true };
    case 'NO_EDITOR':
      return { ...none, visible: true };
    case 'ACCEPTING':
    case 'REJECTING':
      return { ...none, visible: true };
    case 'FAILED': {
      const last = lastDecisive(history);
      if (last?.outcome.kind !== 'FAILED' || !last.outcome.retryable) return none;
      return {
        preview: false,
        accept: false,
        reject: last.intent === 'ACCEPT',
        retry: true,
        visible: true,
      };
    }
    case 'NOT_ALLOWED':
    case 'ACCEPTED':
    case 'REJECTED':
      return none;
  }
}

/** The intent a retry repeats: the last decisive attempt, when it failed. */
export function retryIntent(history: readonly ProposalAttempt[]): ProposalIntent | null {
  const last = lastDecisive(history);
  return last?.outcome.kind === 'FAILED' && last.outcome.retryable ? last.intent : null;
}

/** The availability the card reads from the bridge at this moment. */
export function readAvailability(
  bridge: HelperBridge | null,
  action: HelperReviewAction,
): ProposalCardAvailability {
  const port = bridge?.proposalPort() ?? null;
  if (port === null) return 'NO_EDITOR';
  try {
    return port.availability(action);
  } catch {
    // An editor that cannot answer is treated as unable to act: the safe reading.
    return 'NOT_ALLOWED';
  }
}

export interface UseHelperChat {
  readonly messages: readonly HelperMessage[];
  readonly pending: boolean;
  readonly error: ClientError | null;
  readonly send: (text: string) => void;
  /** Sends the failed turn again with the same idempotency key. */
  readonly retry: () => void;
  /** What the chat remembers about each card, by `proposalKey`. */
  readonly proposals: ReadonlyMap<string, ProposalRecord>;
  /** Accept or reject through the registered port. Does nothing without a port or while in flight. */
  readonly decideProposal: (action: HelperReviewAction, intent: ProposalIntent) => void;
  /** Show on map: asks the port to preview the card. */
  readonly previewProposal: (action: HelperReviewAction) => void;
}

/** The playback context as sent: the position is rounded to 0.1 s and kept inside the run. */
function snapshotPlayback(playback: HelperPlaybackContext): HelperPlaybackContext {
  const duration = playback.durationSeconds;
  const rounded = Math.round(playback.simTimeSeconds * 10) / 10;
  const simTimeSeconds = Number.isFinite(rounded) ? Math.min(Math.max(rounded, 0), duration) : 0;
  return {
    ...playback,
    simTimeSeconds,
    layers: playback.layers.slice(0, MAX_HELPER_PLAYBACK_LAYERS),
  };
}
const inRange = (value: number, min: number, max: number): boolean =>
  Number.isFinite(value) && value >= min && value <= max;

/**
 * The map focus as sent (DC-53): center to 6 decimals, zoom, bearing and pitch to 0.1. Bounds are
 * dropped when they break the contract (order, range, span); an unusable center or zoom drops the
 * whole focus. Never throws: a bad camera must not fail a chat turn.
 */
export function snapshotFocus(focus: HelperMapFocus): HelperMapFocus | null {
  const [lng, lat] = focus.center;
  if (!inRange(lng, -180, 180) || !inRange(lat, -90, 90)) return null;
  if (!inRange(focus.zoom, 0, MAX_HELPER_FOCUS_ZOOM)) return null;
  const r6 = (n: number): number => Math.round(n * 1e6) / 1e6;
  const r1 = (n: number): number => Math.round(n * 10) / 10;
  const out: { -readonly [K in keyof HelperMapFocus]: HelperMapFocus[K] } = {
    center: [r6(lng), r6(lat)],
    zoom: Math.min(r1(focus.zoom), MAX_HELPER_FOCUS_ZOOM),
  };
  if (focus.bearing !== undefined && inRange(focus.bearing, 0, MAX_HELPER_FOCUS_BEARING)) {
    out.bearing = Math.min(r1(focus.bearing), MAX_HELPER_FOCUS_BEARING);
  }
  if (focus.pitch !== undefined && inRange(focus.pitch, 0, MAX_HELPER_FOCUS_PITCH)) {
    out.pitch = Math.min(r1(focus.pitch), MAX_HELPER_FOCUS_PITCH);
  }
  if (focus.bounds !== undefined) {
    const [w, s, e, n] = focus.bounds;
    if (
      inRange(w, -180, 180) &&
      inRange(e, -180, 180) &&
      inRange(s, -90, 90) &&
      inRange(n, -90, 90) &&
      w < e &&
      s < n &&
      e - w <= MAX_HELPER_FOCUS_SPAN_DEGREES &&
      n - s <= MAX_HELPER_FOCUS_SPAN_DEGREES
    ) {
      out.bounds = [w, s, e, n];
    }
  }
  return out;
}

/** The request body for one turn. Pure, so it can be tested without React. */
export function buildChatRequest(args: {
  projectId: string;
  sessionId: string;
  idempotencyKey: string;
  message: string;
  locale: Locale;
  context: HelperContextValue;
}): HelperChatRequest {
  const { context } = args;
  const cap = (ids: readonly string[] | undefined): string[] =>
    (ids ?? []).slice(0, MAX_HELPER_ID_LIST);
  // An edge or junction ID is meaningless without its network revision (contract invariant).
  const hasRevision = context.networkRevisionId !== undefined;
  const hasRun = context.scenarioId !== undefined && context.runId !== undefined;
  const playback =
    hasRun && context.playback !== undefined ? snapshotPlayback(context.playback) : null;
  const focus = hasRevision && context.focus !== undefined ? snapshotFocus(context.focus) : null;
  // DC-58: a zone ID is meaningless without its zone set, so without one both lists are dropped.
  // A trip line joins two different zones; a pair with equal IDs is dropped before the cap.
  const hasZoneSet = context.zoneSetRevisionId !== undefined;
  const zoneIds = hasZoneSet ? cap(context.selectedZoneIds) : [];
  const desireLines = hasZoneSet
    ? (context.selectedDesireLines ?? [])
        .filter((line) => line.originZoneId !== line.destinationZoneId)
        .slice(0, MAX_HELPER_ID_LIST)
        .map((line) => ({
          originZoneId: line.originZoneId,
          destinationZoneId: line.destinationZoneId,
        }))
    : [];
  return {
    projectId: args.projectId,
    ...(context.areaId === undefined ? {} : { areaId: context.areaId }),
    ...(context.scenarioId === undefined ? {} : { scenarioId: context.scenarioId }),
    // A version ID is meaningless without its scenario (contract invariant): drop it, keep the rest.
    ...(context.scenarioId === undefined || context.scenarioVersionId === undefined
      ? {}
      : { scenarioVersionId: context.scenarioVersionId }),
    ...(context.networkRevisionId === undefined
      ? {}
      : { networkRevisionId: context.networkRevisionId }),
    // Sent whenever known, with or without a selection, like `networkRevisionId` (DC-58).
    ...(hasZoneSet ? { zoneSetRevisionId: context.zoneSetRevisionId } : {}),
    // A run is meaningless without its scenario (contract invariant).
    ...(hasRun ? { runId: context.runId } : {}),
    sessionId: args.sessionId,
    idempotencyKey: args.idempotencyKey,
    message: args.message,
    locale: args.locale,
    context: {
      selectedEdgeIds: hasRevision ? cap(context.selectedEdgeIds) : [],
      selectedJunctionIds: hasRevision ? cap(context.selectedJunctionIds) : [],
      // Optional on the wire: omitted rather than sent empty, so an older server still parses it.
      ...(hasRevision && cap(context.selectedSignalIds).length > 0
        ? { selectedSignalIds: cap(context.selectedSignalIds) }
        : {}),
      selectedTransitRouteIds: cap(context.selectedTransitRouteIds),
      // Optional on the wire (DC-58): an empty list is omitted, so the old shape is unchanged.
      ...(zoneIds.length > 0 ? { selectedZoneIds: zoneIds } : {}),
      ...(desireLines.length > 0 ? { selectedDesireLines: desireLines } : {}),
      ...(context.activeTool === undefined ? {} : { activeTool: context.activeTool }),
      ...(playback === null ? {} : { playback }),
      ...(focus === null ? {} : { focus }),
    },
  };
}

export function useHelperChat(args: {
  client: ApiClient;
  projectId: string;
  locale: Locale;
  bridge: HelperBridge | null;
}): UseHelperChat {
  const { client, projectId, locale, bridge } = args;
  // The client-generated session ID: same 16 to 128 character alphabet as an idempotency key.
  const sessionId = useRef<string>(newIdempotencyKey());
  const counter = useRef(0);
  const [messages, setMessages] = useState<readonly HelperMessage[]>([]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<ClientError | null>(null);
  const [proposals, setProposals] = useState<ReadonlyMap<string, ProposalRecord>>(new Map());
  const inFlight = useRef(new Set<string>());
  const mounted = useRef(true);
  const failedTurn = useRef<Turn | null>(null);
  const busy = useRef(false);
  const abort = useRef<AbortController | null>(null);
  const latest = useRef({ locale, bridge, projectId, client });
  latest.current = { locale, bridge, projectId, client };

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      abort.current?.abort();
    };
  }, []);

  const run = useCallback(async (turn: Turn): Promise<void> => {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setError(null);
    const controller = new AbortController();
    abort.current = controller;
    const { client: api, projectId: pid, locale: loc, bridge: b } = latest.current;
    const body = buildChatRequest({
      projectId: pid,
      sessionId: sessionId.current,
      idempotencyKey: turn.idempotencyKey,
      message: turn.text,
      locale: loc,
      context: b?.snapshot() ?? {},
    });
    const result = await api.send(helperChat, {
      params: { projectId: pid },
      body,
      idempotencyKey: turn.idempotencyKey,
      signal: controller.signal,
    });
    busy.current = false;
    if (controller.signal.aborted) return;
    setPending(false);
    if (!result.ok) {
      failedTurn.current = turn;
      setError(result.error);
      return;
    }
    failedTurn.current = null;
    counter.current += 1;
    const reply = result.data;
    setMessages((prev) => [
      ...prev,
      {
        id: `a-${String(counter.current)}`,
        role: 'assistant',
        text: reply.reply,
        citations: reply.citations,
        uiActions: reply.uiActions,
        ...(reply.delegation === undefined ? {} : { delegation: reply.delegation }),
      },
    ]);
    if (reply.uiActions.length > 0) b?.dispatchUiActions(reply.uiActions);
    // A card arriving while the editor is mounted is previewed at once (17.25). The preview is
    // the editor's to draw; a failing port must not fail the chat turn.
    const card = reviewActionOf(reply.uiActions);
    const port = b?.proposalPort() ?? null;
    if (card !== undefined && port !== null) {
      try {
        if (port.availability(card) === 'READY') port.preview(card);
      } catch {
        /* the card still shows; Show on map can be tried again */
      }
    }
  }, []);

  const send = useCallback(
    (text: string): void => {
      const trimmed = text.trim();
      if (trimmed === '' || busy.current) return;
      counter.current += 1;
      setMessages((prev) => [
        ...prev,
        { id: `u-${String(counter.current)}`, role: 'user', text: trimmed },
      ]);
      void run({ text: trimmed, idempotencyKey: newIdempotencyKey() });
    },
    [run],
  );

  const retry = useCallback((): void => {
    const turn = failedTurn.current;
    if (turn !== null) void run(turn);
  }, [run]);

  const patchProposal = useCallback((key: string, patch: (r: ProposalRecord) => ProposalRecord) => {
    setProposals((prev) => {
      const next = new Map(prev);
      next.set(key, patch(prev.get(key) ?? EMPTY_PROPOSAL_RECORD));
      return next;
    });
  }, []);
  const previewProposal = useCallback((action: HelperReviewAction): void => {
    try {
      latest.current.bridge?.proposalPort()?.preview(action);
    } catch {
      /* nothing to draw; the card keeps its state */
    }
  }, []);
  const decideProposal = useCallback(
    (action: HelperReviewAction, intent: ProposalIntent): void => {
      const key = proposalKey(action);
      const bridgeNow = latest.current.bridge;
      const port = bridgeNow?.proposalPort() ?? null;
      if (port === null || inFlight.current.has(key)) return;
      inFlight.current.add(key);
      patchProposal(key, (r) => ({ ...r, pending: intent }));
      const call = intent === 'ACCEPT' ? port.accept(action) : port.reject(action);
      void Promise.resolve(call)
        .catch((): HelperProposalOutcome => ({
          kind: 'FAILED',
          code: 'SERVICE_UNAVAILABLE',
          retryable: true,
          messageKey: 'helper.proposal.failedGeneric',
        }))
        .then((outcome) => {
          inFlight.current.delete(key);
          if (!mounted.current) return;
          patchProposal(key, (r) => ({
            pending: null,
            history: [...r.history, { intent, outcome }],
          }));
          // A terminal state removes the preview (17.26).
          if (
            outcome.kind === 'ACCEPTED' ||
            outcome.kind === 'REJECTED' ||
            (outcome.kind === 'FAILED' && !outcome.retryable)
          ) {
            try {
              port.clearPreview(action.proposalId);
            } catch {
              /* the preview is the editor's; nothing else to do */
            }
          }
        });
    },
    [patchProposal],
  );
  return { messages, pending, error, send, retry, proposals, decideProposal, previewProposal };
}
