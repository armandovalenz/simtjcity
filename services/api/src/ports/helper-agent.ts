import type {
  HelperChatRequest,
  HelperMemoryClearRequest,
  HelperMemoryListRequest,
} from '@simtj/contracts';
import type { ReplyIssue, ReplyKind } from './logger.js';

/**
 * Why a call to the planning product agent failed. The kinds are a closed set so the API
 * maps each to one error code and logs it without reading the underlying error message.
 */
export const HELPER_AGENT_FAILURES = [
  'THROTTLED',
  'TIMEOUT',
  'UNAVAILABLE',
  'INVALID_RESPONSE',
  'AGENT_ERROR',
] as const;
export type HelperAgentFailure = (typeof HELPER_AGENT_FAILURES)[number];

/** Sanitized shape of a reply the API rejected: structure only, see `ReplyIssue`. */
export interface ReplyDiagnostics {
  readonly replyKind: ReplyKind;
  readonly replyTopLevelKeys: readonly string[];
  readonly replyIssues: readonly ReplyIssue[];
}
/** Thrown by a `HelperAgent`. It carries a kind only: never the runtime's message or body. */
export class HelperAgentError extends Error {
  override readonly name = 'HelperAgentError';
  /** Set only for `AGENT_ERROR`: an allowlisted code string, never the agent's message. */
  constructor(
    readonly kind: HelperAgentFailure,
    readonly agentErrorCode?: string,
    readonly diagnostics?: ReplyDiagnostics,
  ) {
    super(kind);
  }
}

/**
 * Who is asking and for which request. `callerSub` comes from the authorizer claims and
 * `accessToken` from the Authorization header; neither comes from a request body.
 */
export interface HelperAgentCall {
  readonly projectId: string;
  readonly callerSub: string;
  readonly accessToken: string;
  readonly correlationId: string;
  readonly requestId: string;
  /** AgentCore `runtimeSessionId`: 33 to 100 characters, derived, never client supplied. */
  readonly runtimeSessionId: string;
}

/**
 * A memory entry the Helper_API asks the agent to store for the caller (spin-agent-
 * delegation 4a.2). Only the recommendation index kind is writable this way, and only the
 * Helper_API sends it, after it has stored the durable record.
 */
export interface HelperMemoryWriteRequest {
  readonly kind: 'DELEGATION_RECOMMENDATION';
  readonly text: string;
}

/**
 * The planning product agent's Helper operations (DC-49). Each method returns the agent's
 * parsed JSON, unvalidated: the API validates it against the response Contract.
 */
export interface HelperAgent {
  chat(call: HelperAgentCall, request: HelperChatRequest): Promise<unknown>;
  listMemory(call: HelperAgentCall, request: HelperMemoryListRequest): Promise<unknown>;
  clearMemory(call: HelperAgentCall, request: HelperMemoryClearRequest): Promise<unknown>;
  writeMemory(call: HelperAgentCall, request: HelperMemoryWriteRequest): Promise<unknown>;
}
