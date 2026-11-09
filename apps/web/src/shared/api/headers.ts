// Request headers (Requirements 5.3 to 5.5). Pure.
export interface HeaderInput {
  accessToken: string;
  correlationId: string;
  /** Sent as `Idempotency-Key` when not null (POST, PUT, PATCH, DELETE). */
  idempotencyKey: string | null;
  hasBody: boolean;
}

export const WRITE_METHODS: ReadonlySet<string> = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export function buildRequestHeaders(i: HeaderInput): Record<string, string> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${i.accessToken}`,
    'X-Correlation-Id': i.correlationId,
  };
  if (i.idempotencyKey !== null) headers['Idempotency-Key'] = i.idempotencyKey;
  if (i.hasBody) headers['Content-Type'] = 'application/json';
  return headers;
}
