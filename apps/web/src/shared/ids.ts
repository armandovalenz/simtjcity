// Correlation_Id and Idempotency-Key generators (Requirements 5.4, 5.5): lowercase UUID v4.

export interface UuidSource {
  randomUUID(): string;
}

/** `crypto.randomUUID()` returns lowercase v4; the lowercasing keeps that true for any injected source. */
export function newCorrelationId(source: UuidSource = globalThis.crypto): string {
  return source.randomUUID().toLowerCase();
}

export function newIdempotencyKey(source: UuidSource = globalThis.crypto): string {
  return source.randomUUID().toLowerCase();
}
