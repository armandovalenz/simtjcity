import { tagAwsErrors } from '../../log/failure.js';
import { GetParameterCommand, type SSMClient } from '@aws-sdk/client-ssm';
import type { Params } from '../../ports/services.js';
import type { LimitName } from '../../ports/types.js';

export interface AwsParamsOptions {
  readonly client: SSMClient;
  /** Parameter path per limit, from the `*_PARAM` environment variables. */
  readonly parameterNames: Readonly<Partial<Record<LimitName, string>>>;
}

/** SSM Parameter Store adapter. No cache: every call reads the current value (1.3, 1.14). */
export class AwsParams implements Params {
  private readonly client: SSMClient;
  private readonly names: Readonly<Partial<Record<LimitName, string>>>;

  constructor(options: AwsParamsOptions) {
    this.client = options.client;
    tagAwsErrors(options.client);
    this.names = options.parameterNames;
  }

  async getNumber(name: LimitName): Promise<number> {
    const parameterName = this.names[name];
    if (parameterName === undefined) throw new Error(`ParameterNotConfigured: ${name}`);
    let raw: string | undefined;
    try {
      const out = await this.client.send(new GetParameterCommand({ Name: parameterName }));
      raw = out.Parameter?.Value;
    } catch (error) {
      if (error instanceof Error && error.name === 'ParameterNotFound') {
        throw new Error(`ParameterNotFound: ${name}`);
      }
      throw error;
    }
    const value = raw === undefined || raw.trim() === '' ? Number.NaN : Number(raw);
    if (!Number.isFinite(value)) throw new Error(`InvalidParameter: ${name} is not a number`);
    return value;
  }
}
