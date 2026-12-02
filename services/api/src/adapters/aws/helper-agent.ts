import type {
  HelperChatRequest,
  HelperMemoryClearRequest,
  HelperMemoryListRequest,
} from '@simtj/contracts';
import {
  HelperAgentError,
  type HelperAgent,
  type HelperAgentCall,
  type HelperAgentFailure,
  type HelperMemoryWriteRequest,
} from '../../ports/helper-agent.js';

/** The allowlisted runtime header that carries the caller's access token (planning IR-015e). */
export const AGENT_TOKEN_HEADER = 'X-Amzn-Bedrock-AgentCore-Runtime-Custom-Simtj-Access-Token';
/** Largest runtime response the API reads. */
export const MAX_AGENT_RESPONSE_BYTES = 262_144;

export const HELPER_OPERATIONS = {
  chat: 'helper.chat',
  listMemory: 'helper.memory.list',
  clearMemory: 'helper.memory.clear',
  writeMemory: 'helper.memory.write',
} as const;

export interface AgentRuntimeInvocation {
  readonly agentRuntimeArn: string;
  readonly runtimeSessionId: string;
  readonly payload: Uint8Array;
  readonly headers: Readonly<Record<string, string>>;
  readonly abortSignal: AbortSignal;
}
/** One `InvokeAgentRuntime` call. The production binding is `agentcore-client.ts`. */
export interface AgentRuntimeClient {
  invoke(input: AgentRuntimeInvocation): Promise<Uint8Array>;
}

export interface AgentCoreHelperAgentOptions {
  readonly client: AgentRuntimeClient;
  /** `PLANNING_RUNTIME_ARN` */
  readonly runtimeArn: string;
  /** `HELPER_AGENT_TIMEOUT_MS`. Kept below the API Gateway integration limit. */
  readonly timeoutMs: number;
}

const THROTTLE_NAMES: ReadonlySet<string> = new Set([
  'ThrottlingException',
  'ServiceQuotaExceededException',
  'TooManyRequestsException',
]);

/** Maps an SDK error to a failure kind by its name only. */
export function classifyRuntimeError(error: unknown): HelperAgentFailure {
  if (error instanceof HelperAgentError) return error.kind;
  const name = error instanceof Error ? error.name : '';
  if (THROTTLE_NAMES.has(name)) return 'THROTTLED';
  if (name === 'AbortError' || name === 'TimeoutError') return 'TIMEOUT';
  return 'UNAVAILABLE';
}

/** Calls the planning runtime for the Helper operations. */
export class AgentCoreHelperAgent implements HelperAgent {
  constructor(private readonly options: AgentCoreHelperAgentOptions) {}

  chat(call: HelperAgentCall, request: HelperChatRequest): Promise<unknown> {
    return this.send(HELPER_OPERATIONS.chat, call, request);
  }
  listMemory(call: HelperAgentCall, request: HelperMemoryListRequest): Promise<unknown> {
    return this.send(HELPER_OPERATIONS.listMemory, call, request);
  }
  clearMemory(call: HelperAgentCall, request: HelperMemoryClearRequest): Promise<unknown> {
    return this.send(HELPER_OPERATIONS.clearMemory, call, request);
  }

  writeMemory(call: HelperAgentCall, request: HelperMemoryWriteRequest): Promise<unknown> {
    return this.send(HELPER_OPERATIONS.writeMemory, call, request);
  }

  private async send(operation: string, call: HelperAgentCall, request: object): Promise<unknown> {
    // The token travels in a signed header, never in the payload (as for planning, PA-1).
    const payload = new TextEncoder().encode(
      JSON.stringify({
        operation,
        requestId: call.requestId,
        correlationId: call.correlationId,
        projectId: call.projectId,
        caller: { sub: call.callerSub },
        request,
      }),
    );
    const signal = AbortSignal.timeout(this.options.timeoutMs);
    let raw: Uint8Array;
    try {
      raw = await this.options.client.invoke({
        agentRuntimeArn: this.options.runtimeArn,
        runtimeSessionId: call.runtimeSessionId,
        payload,
        headers: { [AGENT_TOKEN_HEADER]: call.accessToken },
        abortSignal: signal,
      });
    } catch (error) {
      throw new HelperAgentError(classifyRuntimeError(error));
    }
    if (raw.byteLength > MAX_AGENT_RESPONSE_BYTES) throw new HelperAgentError('INVALID_RESPONSE');
    try {
      return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw)) as unknown;
    } catch {
      throw new HelperAgentError('INVALID_RESPONSE', undefined, {
        replyKind: 'invalid_json',
        replyTopLevelKeys: [],
        replyIssues: [],
      });
    }
  }
}
