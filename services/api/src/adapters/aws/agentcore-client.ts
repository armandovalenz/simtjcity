// Production binding of `AgentRuntimeClient` to `@aws-sdk/client-bedrock-agentcore`.
//
// The SDK is imported statically (the module loads no environment and opens no connection
// until `invoke` runs). Callers depend on the structural `AgentRuntimeClient` port, so
// tests use fakes and never reach AgentCore.
import {
  BedrockAgentCoreClient,
  InvokeAgentRuntimeCommand,
} from '@aws-sdk/client-bedrock-agentcore';
import type { AgentRuntimeClient, AgentRuntimeInvocation } from './helper-agent.js';
/** The one request shape the build-step middleware touches. */
interface HeaderCarrier {
  headers: Record<string, string>;
}
/** Creates the client lazily: one SDK client, built on first `invoke`. */
export function createAgentCoreRuntimeClient(): AgentRuntimeClient {
  return {
    async invoke(input: AgentRuntimeInvocation): Promise<Uint8Array> {
      const client = new BedrockAgentCoreClient({ maxAttempts: 1 });
      client.middlewareStack.add(
        (next) => (args) => {
          const request = args.request as HeaderCarrier;
          for (const [name, value] of Object.entries(input.headers)) request.headers[name] = value;
          return next(args);
        },
        { step: 'build', name: 'simtjHelperAccessToken' },
      );
      const out = await client.send(
        new InvokeAgentRuntimeCommand({
          agentRuntimeArn: input.agentRuntimeArn,
          runtimeSessionId: input.runtimeSessionId,
          contentType: 'application/json',
          accept: 'application/json',
          payload: input.payload,
        }),
        { abortSignal: input.abortSignal },
      );
      if (out.response === undefined) return new Uint8Array(0);
      return out.response.transformToByteArray();
    },
  };
}
