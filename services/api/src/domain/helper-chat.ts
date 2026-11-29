// Pure logic of the AI Helper routes (DC-49): the derived runtime session, the access token
// and the check of what the planning product agent returned. No I/O.
import { createHash } from 'node:crypto';
import {
  CONTRACTS,
  ErrorEnvelopeSchema,
  ERROR_CODES,
  parseContract,
  type ContractName,
  type ContractOf,
  type ErrorCode,
} from '@simtj/contracts';
import { DomainError } from '../http/errors.js';
import {
  HelperAgentError,
  type HelperAgentFailure,
  type ReplyDiagnostics,
} from '../ports/helper-agent.js';
import type { ReplyIssue, ReplyKind } from '../ports/logger.js';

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
  N extends
    | 'HelperChatResponse'
    | 'HelperAgentChatResponse'
    | 'HelperMemoryListResponse'
    | 'HelperMemoryClearResponse',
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
  if (!parsed.ok) {
    throw new HelperAgentError('INVALID_RESPONSE', undefined, replyDiagnostics(name, raw));
  }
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

const MAX_REPLY_ISSUES = 10;
const MAX_TOP_LEVEL_KEYS = 20;
const SAFE_KEY = /^[A-Za-z0-9_]{1,40}$/;
const TYPE_NAMES: ReadonlySet<string> = new Set([
  'string',
  'number',
  'int',
  'boolean',
  'bigint',
  'symbol',
  'undefined',
  'null',
  'object',
  'array',
  'record',
  'map',
  'set',
  'date',
  'nan',
  'function',
  'unknown',
  'never',
  'void',
  'any',
]);
function kindOf(raw: unknown): ReplyKind {
  if (Array.isArray(raw)) return 'array';
  if (typeof raw === 'object' && raw !== null) return 'object';
  return typeof raw === 'string' ? 'string' : 'other';
}
/** A JS type name for a value; never the value. */
function typeNameOf(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (typeof value === 'number' && Number.isNaN(value)) return 'nan';
  return typeof value;
}
/** A key kept only when it matches the allowlist; any other key becomes `*`. */
function safeKey(key: string): string {
  return SAFE_KEY.test(key) ? key : '*';
}
function valueAt(raw: unknown, path: readonly PropertyKey[]): unknown {
  let current = raw;
  for (const segment of path) {
    if (typeof current !== 'object' || current === null) return undefined;
    if (typeof segment === 'symbol') return undefined;
    if (!Object.hasOwn(current, segment)) return undefined;
    current = (current as Record<PropertyKey, unknown>)[segment];
  }
  return current;
}
/**
 * Structure-only diagnostics of a reply that failed its response Contract: the kind of the
 * reply, its top-level key names (allowlisted, sorted, capped) and up to 10 schema issues
 * as path, issue code and type names. It never reads a value into the result, and never
 * copies a message: those can hold agent or user text.
 */
export function replyDiagnostics(
  name:
    | 'HelperChatResponse'
    | 'HelperAgentChatResponse'
    | 'HelperMemoryListResponse'
    | 'HelperMemoryClearResponse',
  raw: unknown,
): ReplyDiagnostics {
  const replyKind = kindOf(raw);
  const replyTopLevelKeys =
    replyKind === 'object'
      ? Object.keys(raw as object)
          .map(safeKey)
          .sort()
          .slice(0, MAX_TOP_LEVEL_KEYS)
      : [];
  const result = CONTRACTS[name].schema.safeParse(raw);
  const replyIssues: ReplyIssue[] = [];
  if (!result.success) {
    for (const issue of result.error.issues.slice(0, MAX_REPLY_ISSUES)) {
      const path =
        issue.path.length === 0
          ? '/'
          : issue.path
              .map((s) =>
                typeof s === 'number' ? String(s) : typeof s === 'string' ? safeKey(s) : '*',
              )
              .map((s) => `/${s}`)
              .join('');
      const expected = (issue as { expected?: unknown }).expected;
      const entry: ReplyIssue = {
        path,
        code: SAFE_KEY.test(issue.code) ? issue.code : 'unknown',
        ...(typeof expected === 'string' && TYPE_NAMES.has(expected) ? { expected } : {}),
        ...(issue.code === 'invalid_type'
          ? { received: typeNameOf(valueAt(raw, issue.path)) }
          : {}),
      };
      replyIssues.push(entry);
    }
  }
  return { replyKind, replyTopLevelKeys, replyIssues };
}
