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
import type { HelperBridge, HelperContextValue } from './helper-bridge';
import {
  helperChat,
  type HelperChatRequest,
  type HelperCitation,
  type HelperUiAction,
} from './helper-endpoints';

export interface HelperMessage {
  readonly id: string;
  readonly role: 'user' | 'assistant';
  readonly text: string;
  readonly citations?: readonly HelperCitation[];
  readonly uiActions?: readonly HelperUiAction[];
}

interface Turn {
  readonly text: string;
  readonly idempotencyKey: string;
}

export interface UseHelperChat {
  readonly messages: readonly HelperMessage[];
  readonly pending: boolean;
  readonly error: ClientError | null;
  readonly send: (text: string) => void;
  /** Sends the failed turn again with the same idempotency key. */
  readonly retry: () => void;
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
  const failedTurn = useRef<Turn | null>(null);
  const busy = useRef(false);
  const abort = useRef<AbortController | null>(null);
  const latest = useRef({ locale, bridge, projectId, client });
  latest.current = { locale, bridge, projectId, client };

  useEffect(
    () => () => {
      abort.current?.abort();
    },
    [],
  );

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
      },
    ]);
    if (reply.uiActions.length > 0) b?.dispatchUiActions(reply.uiActions);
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

  return { messages, pending, error, send, retry };
}
