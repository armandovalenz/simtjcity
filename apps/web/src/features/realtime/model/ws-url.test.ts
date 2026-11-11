import { describe, expect, it } from 'vitest';
import { authorizerNameFor, buildWsUrl } from './ws-url';

describe('ws-url', () => {
  it('names the authorizer simtj-<env>-authorizer', () => {
    expect(authorizerNameFor('dev')).toBe('simtj-dev-authorizer');
    expect(authorizerNameFor('demo')).toBe('simtj-demo-authorizer');
  });

  it('builds the documented URL with every value encoded', () => {
    const url = buildWsUrl({
      iotEndpoint: 'abc123-ats.iot.us-west-2.amazonaws.com',
      envName: 'dev',
      runId: 'run-a',
      token: 'a.b/c+d=e&f',
    });
    expect(url).toBe(
      'wss://abc123-ats.iot.us-west-2.amazonaws.com/mqtt?x-amz-customauthorizer-name=simtj-dev-authorizer&runId=run-a&token=a.b%2Fc%2Bd%3De%26f',
    );
  });
});
