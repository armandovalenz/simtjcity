import type {
  HelperChatRequest,
  HelperMemoryClearRequest,
  HelperMemoryListRequest,
} from '@simtj/contracts';
import {
  HelperAgentError,
  type HelperAgent,
  type HelperAgentCall,
  type HelperMemoryWriteRequest,
} from '../../ports/helper-agent.js';

export interface RecordedHelperCall {
  readonly operation: 'chat' | 'listMemory' | 'clearMemory' | 'writeMemory';
  readonly call: HelperAgentCall;
  readonly request: unknown;
}

/** A scripted Helper agent for tests. It is a fake: it never reaches AgentCore. */
export class FakeHelperAgent implements HelperAgent {
  readonly calls: RecordedHelperCall[] = [];
  /** What each operation returns, as the runtime's parsed JSON. A function sees the call. */
  reply: (rec: RecordedHelperCall) => unknown = () => ({});
  /** When set, every call throws `HelperAgentError(failure)`. */
  failure: 'THROTTLED' | 'TIMEOUT' | 'UNAVAILABLE' | 'INVALID_RESPONSE' | undefined;

  chat(call: HelperAgentCall, request: HelperChatRequest): Promise<unknown> {
    return this.record({ operation: 'chat', call, request });
  }
  listMemory(call: HelperAgentCall, request: HelperMemoryListRequest): Promise<unknown> {
    return this.record({ operation: 'listMemory', call, request });
  }
  clearMemory(call: HelperAgentCall, request: HelperMemoryClearRequest): Promise<unknown> {
    return this.record({ operation: 'clearMemory', call, request });
  }
  writeMemory(call: HelperAgentCall, request: HelperMemoryWriteRequest): Promise<unknown> {
    return this.record({ operation: 'writeMemory', call, request });
  }
  private record(rec: RecordedHelperCall): Promise<unknown> {
    this.calls.push(rec);
    if (this.failure !== undefined) return Promise.reject(new HelperAgentError(this.failure));
    return Promise.resolve(this.reply(rec));
  }
}
