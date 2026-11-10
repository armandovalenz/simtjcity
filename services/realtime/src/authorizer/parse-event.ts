// parseConnectionParams (Requirement 1.8): only protocolData.http.queryString is read.
// Headers, the MQTT username/password and the client ID are ignored on purpose.

export interface ConnectionParams {
  readonly token: string | null;
  readonly runId: string | null;
}

export const MAX_PARAM_LENGTH = 8192;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

function single(params: URLSearchParams, name: string): string | null {
  const values = params.getAll(name);
  if (values.length !== 1) return null;
  const value = values[0];
  if (value === undefined || value.length === 0 || value.length > MAX_PARAM_LENGTH) return null;
  return value;
}

/** Pure. A repeated, missing, empty or oversized parameter is `null`. */
export function parseConnectionParams(event: unknown): ConnectionParams {
  const none: ConnectionParams = { token: null, runId: null };
  if (!isRecord(event)) return none;
  const protocolData = event['protocolData'];
  if (!isRecord(protocolData)) return none;
  const http = protocolData['http'];
  if (!isRecord(http)) return none;
  const qs = http['queryString'];
  if (typeof qs !== 'string') return none;
  const params = new URLSearchParams(qs.startsWith('?') ? qs.slice(1) : qs);
  return { token: single(params, 'token'), runId: single(params, 'runId') };
}

/** The IoT Core connection ID of the invocation, for logs only. */
export function readConnectionId(event: unknown): string | undefined {
  if (!isRecord(event)) return undefined;
  const meta = event['connectionMetadata'];
  if (!isRecord(meta)) return undefined;
  const id = meta['id'];
  return typeof id === 'string' ? id : undefined;
}
