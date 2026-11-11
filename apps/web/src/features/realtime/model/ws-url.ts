// WSS URL (RT-2, 11.4). The token, run ID and authorizer name travel as query parameters of the
// upgrade request, each URL-encoded. The URL exists only inside the transport call.
export type EnvName = 'dev' | 'demo';

export function authorizerNameFor(envName: EnvName): `simtj-${EnvName}-authorizer` {
  return `simtj-${envName}-authorizer`;
}

export function buildWsUrl(i: {
  iotEndpoint: string;
  envName: EnvName;
  runId: string;
  token: string;
}): string {
  const name = encodeURIComponent(authorizerNameFor(i.envName));
  const runId = encodeURIComponent(i.runId);
  const token = encodeURIComponent(i.token);
  return `wss://${encodeURIComponent(i.iotEndpoint)}/mqtt?x-amz-customauthorizer-name=${name}&runId=${runId}&token=${token}`;
}
