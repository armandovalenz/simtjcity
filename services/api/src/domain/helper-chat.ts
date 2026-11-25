// Pure logic of the AI Helper routes (DC-49): the derived runtime session, the access token
// and the check of what the planning product agent returned. No I/O.
import { createHash } from 'node:crypto';
import {
  ErrorEnvelopeSchema,
  ERROR_CODES,
  parseContract,
  type ContractName,
  type ContractOf,
  type ErrorCode,
} from '@simtj/contracts';
import { DomainError } from '../http/errors.js';
import { HelperAgentError, type HelperAgentFailure } from '../ports/helper-agent.js';

/**
 * The AgentCore `runtimeSessionId` of one user's chat session in one project: a hash of
 * project, client session and caller, so two users who pick the same `sessionId` never
 * share a runtime session. 71 characters, within AgentCore's 33 to 100.
 */
export function chatRuntimeSessionId(projectId: string, sessionId: string, sub: string): string {
  return `helper-${digest(['chat', projectId, sessionId, sub])}`;
}

/** The session of the memory operations, which have no client `sessionId`. */
export function memoryRuntimeSessionId(projectId: string, sub: string): string {
  return `helper-${digest(['memory', projectId, sub])}`;
}

function digest(parts: readonly string[]): string {
  return createHash('sha256').update(parts.join('\n')).digest('hex');
}

/**
 * The bearer token of the request. A missing or malformed header is 401: the authorizer
 * already accepted the request, so this only guards a misconfigured route.
 */
export function bearerToken(headers: Readonly<Record<string, string | undefined>>): string {
  for (const [name, value] of Object.entries(headers)) {
    if (name.toLowerCase() !== 'authorization' || value === undefined) continue;
    const match = /^Bearer ([^\s]+)$/i.exec(value.trim());
    if (match?.[1] !== undefined) return match[1];
  }
  throw new DomainError('UNAUTHENTICATED');
}

/** Error code of each agent failure kind (the table fixes status and retryability). */
export function agentFailureCode(kind: HelperAgentFailure, agentErrorCode?: string): ErrorCode {
  switch (kind) {
    case 'AGENT_ERROR':
      return agentErrorCode === undefined ? 'INTERNAL_ERROR' : mapAgentErrorCode(agentErrorCode);
    case 'THROTTLED':
      return 'RATE_LIMITED';
    case 'TIMEOUT':
    case 'UNAVAILABLE':
      return 'SERVICE_UNAVAILABLE';
    case 'INVALID_RESPONSE':
      return 'INTERNAL_ERROR';
  }
}

/** The agent codes the API may log as `agentErrorCode`: the contract codes plus `THROTTLED`. */
export const AGENT_ERROR_CODE_ALLOWLIST: ReadonlySet<string> = new Set([
  ...ERROR_CODES,
  'THROTTLED',
]);
/**
 * Our own error code for an agent error code. Only these pass through. `VALIDATION_ERROR`
 * from the agent means the API's envelope was wrong, not the user's input, so it is 500.
 * Anything else is 500 as well.
 */
export function mapAgentErrorCode(agentCode: string): ErrorCode {
  switch (agentCode) {
    case 'UNAUTHENTICATED':
    case 'FORBIDDEN':
    case 'NOT_FOUND':
    case 'IDEMPOTENCY_CONFLICT':
    case 'RATE_LIMITED':
    case 'SERVICE_UNAVAILABLE':
      return agentCode;
    case 'THROTTLED':
      return 'RATE_LIMITED';
    default:
      return 'INTERNAL_ERROR';
  }
}
/**
 * Recognizes an agent `ErrorEnvelope` returned as a normal reply. Strict: an envelope with
 * extra fields, a bad `retryable` or an unknown code is not recognized, so it fails reply
 * validation like any other malformed reply. Returns the allowlisted code only; the agent's
 * message and `fieldErrors` are dropped here and never leave this function.
 */
export function agentErrorCodeOf(raw: unknown): string | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined;
  const candidate =
    (raw as { code?: unknown }).code === 'THROTTLED' ? { ...raw, code: 'RATE_LIMITED' } : raw;
  const parsed = ErrorEnvelopeSchema.safeParse(candidate);
  if (!parsed.success) return undefined;
  return (raw as { code: string }).code;
}
/** Failure category of the log line, from the closed set in `log/failure.ts`. */
export function agentFailureCategory(
  kind: HelperAgentFailure,
): 'DEPENDENCY_THROTTLED' | 'DEPENDENCY_ERROR' | 'VALIDATION_INTERNAL' | 'AGENT_ERROR' {
  switch (kind) {
    case 'AGENT_ERROR':
      return 'AGENT_ERROR';
    case 'THROTTLED':
      return 'DEPENDENCY_THROTTLED';
    case 'TIMEOUT':
    case 'UNAVAILABLE':
      return 'DEPENDENCY_ERROR';
    case 'INVALID_RESPONSE':
      return 'VALIDATION_INTERNAL';
  }
}

/**
 * Validates the agent's reply against its response Contract and the fields the API fixes:
 * the echoed `correlationId`, the project and (for a chat reply) the session. A reply that
 * fails any check is `INVALID_RESPONSE`; it is never repaired.
 */
export function checkAgentReply<
  N extends 'HelperChatResponse' | 'HelperMemoryListResponse' | 'HelperMemoryClearResponse',
>(
  name: N,
  raw: unknown,
  expected: {
    readonly correlationId: string;
    readonly projectId: string;
    readonly sessionId?: string;
  },
): ContractOf<N> {
  const agentCode = agentErrorCodeOf(raw);
  if (agentCode !== undefined && AGENT_ERROR_CODE_ALLOWLIST.has(agentCode)) {
    throw new HelperAgentError('AGENT_ERROR', agentCode);
  }
  const parsed = parseContract(name satisfies ContractName, raw);
  if (!parsed.ok) throw new HelperAgentError('INVALID_RESPONSE');
  const value = parsed.value as {
    correlationId: string;
    projectId?: string;
    sessionId?: string;
  };
  if (value.correlationId !== expected.correlationId)
    throw new HelperAgentError('INVALID_RESPONSE');
  if (value.projectId !== undefined && value.projectId !== expected.projectId) {
    throw new HelperAgentError('INVALID_RESPONSE');
  }
  if (expected.sessionId !== undefined && value.sessionId !== expected.sessionId) {
    throw new HelperAgentError('INVALID_RESPONSE');
  }
  return parsed.value as ContractOf<N>;
}
