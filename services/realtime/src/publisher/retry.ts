// Transport error classification and retry delays (Requirement 8.6).

export type TransportFailure = 'RETRYABLE' | 'NON_RETRYABLE';
export const MAX_PUBLISH_RETRIES = 2;

const RETRYABLE_NAMES = new Set([
  'ThrottlingException',
  'TimeoutError',
  'AbortError',
  'RequestTimeout',
  'RequestTimeoutException',
  'ServiceUnavailableException',
  'InternalFailureException',
]);
const RETRYABLE_CODES = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'ETIMEDOUT',
  'ECONNABORTED',
  'EPIPE',
  'ENOTFOUND',
  'EAI_AGAIN',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_SOCKET',
]);

/** Pure. Anything that is not clearly transient is NON_RETRYABLE. */
export function classifyTransportError(e: unknown): TransportFailure {
  if (!(e instanceof Error)) return 'NON_RETRYABLE';
  const rec = e as Error & {
    code?: unknown;
    $metadata?: { httpStatusCode?: unknown };
    $retryable?: unknown;
  };
  if (RETRYABLE_NAMES.has(e.name)) return 'RETRYABLE';
  if (typeof rec.code === 'string' && RETRYABLE_CODES.has(rec.code)) return 'RETRYABLE';
  const status = rec.$metadata?.httpStatusCode;
  if (typeof status === 'number' && (status === 429 || (status >= 500 && status <= 599))) {
    return 'RETRYABLE';
  }
  return 'NON_RETRYABLE';
}

/** Full jitter: `random() × 200 × 2^i` ms. `random()` is in [0, 1). */
export function publishRetryDelayMs(retryIndex: 0 | 1, random: () => number): number {
  return random() * 200 * 2 ** retryIndex;
}
