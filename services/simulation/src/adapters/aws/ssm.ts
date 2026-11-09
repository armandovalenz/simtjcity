// SSM adapter: reads one parameter. A parameter that does not exist resolves `undefined`;
// every other failure propagates, so the caller can fail closed (never default a limit).
import { GetParameterCommand, type SSMClient } from '@aws-sdk/client-ssm';
import type { Ssm } from '../../ports/ssm.js';

export class AwsSsm implements Ssm {
  constructor(private readonly client: SSMClient) {}

  async getParameter(name: string): Promise<string | undefined> {
    try {
      const out = await this.client.send(new GetParameterCommand({ Name: name }));
      return out.Parameter?.Value;
    } catch (error) {
      if (error instanceof Error && error.name === 'ParameterNotFound') return undefined;
      throw error;
    }
  }
}
