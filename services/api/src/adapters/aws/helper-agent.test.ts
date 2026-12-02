// The runtime client is a FAKE here; nothing reaches AgentCore.
import { describe, expect, it } from 'vitest';
import { HelperAgentError, type HelperAgentCall } from '../../ports/helper-agent.js';
import {
  AGENT_TOKEN_HEADER,
  AgentCoreHelperAgent,
  MAX_AGENT_RESPONSE_BYTES,
  classifyRuntimeError,
  type AgentRuntimeClient,
  type AgentRuntimeInvocation,
} from './helper-agent.js';

const CALL: HelperAgentCall = {
  projectId: 'prj-01aaaa',
  callerSub: '22222222-2222-4222-8222-222222222222',
  accessToken: 'tok-1',
  correlationId: '77777777-7777-4777-8777-777777777777',
  requestId: 'req-1',
  runtimeSessionId: `helper-${'a'.repeat(64)}`,
};
const ARN = 'arn:aws:bedrock-agentcore:us-west-2:123456789012:runtime/planning-x';
const enc = (v: unknown) => new TextEncoder().encode(JSON.stringify(v));

function agentWith(invoke: (i: AgentRuntimeInvocation) => Promise<Uint8Array>) {
  const client: AgentRuntimeClient = { invoke };
  return new AgentCoreHelperAgent({ client, runtimeArn: ARN, timeoutMs: 5_000 });
}
const kindOf = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return e instanceof HelperAgentError ? e.kind : 'other';
  }
  return 'none';
};

describe('AgentCoreHelperAgent', () => {
  it('sends the operation envelope, the ARN and the session; the token is a header only', async () => {
    let seen: AgentRuntimeInvocation | undefined;
    const agent = agentWith((i) => {
      seen = i;
      return Promise.resolve(enc({ ok: true }));
    });
    const out = await agent.listMemory(CALL, { projectId: CALL.projectId, kind: 'summary' });
    expect(out).toEqual({ ok: true });
    expect(seen?.agentRuntimeArn).toBe(ARN);
    expect(seen?.runtimeSessionId).toBe(CALL.runtimeSessionId);
    expect(seen?.headers).toEqual({ [AGENT_TOKEN_HEADER]: 'tok-1' });
    const payload = JSON.parse(new TextDecoder().decode(seen?.payload)) as Record<string, unknown>;
    expect(payload).toEqual({
      operation: 'helper.memory.list',
      requestId: 'req-1',
      correlationId: CALL.correlationId,
      projectId: CALL.projectId,
      caller: { sub: CALL.callerSub },
      request: { projectId: CALL.projectId, kind: 'summary' },
    });
    expect(JSON.stringify(payload)).not.toContain('tok-1');
  });

  it('uses the chat and clear operation names', async () => {
    const ops: string[] = [];
    const agent = agentWith((i) => {
      ops.push(
        (JSON.parse(new TextDecoder().decode(i.payload)) as { operation: string }).operation,
      );
      return Promise.resolve(enc({}));
    });
    await agent.chat(CALL, {} as never);
    await agent.clearMemory(CALL, {} as never);
    expect(ops).toEqual(['helper.chat', 'helper.memory.clear']);
  });

  it.each([
    ['ThrottlingException', 'THROTTLED'],
    ['ServiceQuotaExceededException', 'THROTTLED'],
    ['TimeoutError', 'TIMEOUT'],
    ['AbortError', 'TIMEOUT'],
    ['AccessDeniedException', 'UNAVAILABLE'],
    ['Error', 'UNAVAILABLE'],
  ])('classifies %s as %s by name only', async (name, kind) => {
    const err = Object.assign(new Error('arn:aws:secret detail'), { name });
    expect(classifyRuntimeError(err)).toBe(kind);
    const agent = agentWith(() => Promise.reject(err));
    expect(await kindOf(agent.chat(CALL, {} as never))).toBe(kind);
  });

  it('reports replyKind invalid_json for a non-JSON body, with no text of the body', async () => {
    const agent = agentWith(() => Promise.resolve(new TextEncoder().encode('secret-body {')));
    const err = await agent.chat(CALL, {} as never).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HelperAgentError);
    expect((err as HelperAgentError).diagnostics).toEqual({
      replyKind: 'invalid_json',
      replyTopLevelKeys: [],
      replyIssues: [],
    });
  });

  it('rejects a non-JSON, non-UTF-8 or oversized response as INVALID_RESPONSE', async () => {
    for (const raw of [
      new TextEncoder().encode('not json'),
      new Uint8Array([0xff, 0xfe]),
      new Uint8Array(MAX_AGENT_RESPONSE_BYTES + 1),
    ]) {
      const agent = agentWith(() => Promise.resolve(raw));
      expect(await kindOf(agent.chat(CALL, {} as never))).toBe('INVALID_RESPONSE');
    }
  });

  it('aborts the call after the timeout', async () => {
    const client: AgentRuntimeClient = {
      invoke: (i) =>
        new Promise((_, reject) => {
          i.abortSignal.addEventListener('abort', () => {
            reject(Object.assign(new Error('x'), { name: 'AbortError' }));
          });
        }),
    };
    const agent = new AgentCoreHelperAgent({ client, runtimeArn: ARN, timeoutMs: 20 });
    expect(await kindOf(agent.chat(CALL, {} as never))).toBe('TIMEOUT');
  });
});

describe('AgentCoreHelperAgent.writeMemory', () => {
  it('sends helper.memory.write with the kind and text, and the token as a header only', async () => {
    let seen: AgentRuntimeInvocation | undefined;
    const agent = agentWith((i) => {
      seen = i;
      return Promise.resolve(enc({ ok: true }));
    });
    await agent.writeMemory(CALL, {
      kind: 'DELEGATION_RECOMMENDATION',
      text: 'Recommendation rec-1',
    });
    const payload = JSON.parse(new TextDecoder().decode(seen?.payload)) as Record<string, unknown>;
    expect(payload['operation']).toBe('helper.memory.write');
    expect(payload['request']).toEqual({
      kind: 'DELEGATION_RECOMMENDATION',
      text: 'Recommendation rec-1',
    });
    expect(JSON.stringify(payload)).not.toContain('tok-1');
    expect(seen?.headers).toEqual({ [AGENT_TOKEN_HEADER]: 'tok-1' });
  });
});
