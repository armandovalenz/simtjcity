// Pure idempotency gate (design "Idempotency", Requirement 12, GP-9). No I/O:
// `decideIdempotency` maps the stored record, the request hash and the clock to
// one decision, and `requestHash` fingerprints the request.
import { createHash } from 'node:crypto';

/** Seconds a request holds the lock of an `IN_PROGRESS` record (12.2). */
export const IDEMPOTENCY_LOCK_SECONDS = 60;
/** Seconds an Idempotency_Record lives, also its TTL (12.5). */
export const IDEMPOTENCY_TTL_SECONDS = 86_400;

/**
 * IDs the handler will create, by name (`projectId`, `areaId`, `networkRevisionId`,
 * `scenarioId`, `zoneSetRevisionId`, `demandBuildId`, `versionId`,
 * `interventionsChecksum`). A takeover reuses them (12.6).
 */
export type ReservedIds = Readonly<Record<string, string>>;

export type IdemRecord =
  | {
      readonly state: 'IN_PROGRESS';
      readonly requestHash: string;
      readonly reserved: ReservedIds;
      readonly lockExpiresAt: number;
      readonly expiresAt: number;
    }
  | {
      readonly state: 'RETRYABLE';
      readonly requestHash: string;
      readonly reserved: ReservedIds;
      readonly expiresAt: number;
    }
  | {
      readonly state: 'COMPLETED';
      readonly requestHash: string;
      readonly status: number;
      readonly body: string;
      readonly expiresAt: number;
    };

export type GateDecision =
  | { readonly kind: 'PROCEED'; readonly reserved: ReservedIds; readonly takeover: boolean }
  | { readonly kind: 'REPLAY'; readonly status: number; readonly body: string }
  /** 409 IDEMPOTENCY_CONFLICT: same key, different request. */
  | { readonly kind: 'CONFLICT' }
  /** 503 SERVICE_UNAVAILABLE, retryable (GP-9): the first request still holds the lock. */
  | { readonly kind: 'BUSY' };

/**
 * Decides what a request with an `Idempotency-Key` does, given the record
 * stored under that key. Times are Unix epoch seconds. An expired record
 * (`expiresAt < now`) counts as absent, because TTL deletion is lazy; a lock is
 * expired when `lockExpiresAt < now`.
 *
 * A fresh `PROCEED` carries an empty `reserved`: the handler fills it with the
 * IDs it will create and stores them with `saveReservedIds` before any resource
 * write.
 */
export function decideIdempotency(
  existing: IdemRecord | null,
  requestHash: string,
  nowEpochS: number,
): GateDecision {
  if (existing === null || existing.expiresAt < nowEpochS) {
    return { kind: 'PROCEED', reserved: {}, takeover: false };
  }
  if (existing.requestHash !== requestHash) return { kind: 'CONFLICT' };
  switch (existing.state) {
    case 'COMPLETED':
      return { kind: 'REPLAY', status: existing.status, body: existing.body };
    case 'RETRYABLE':
      return { kind: 'PROCEED', reserved: existing.reserved, takeover: true };
    case 'IN_PROGRESS':
      return existing.lockExpiresAt < nowEpochS
        ? { kind: 'PROCEED', reserved: existing.reserved, takeover: true }
        : { kind: 'BUSY' };
  }
}

/**
 * SHA-256 (hex) over the route key, the path parameters sorted by name, and the
 * raw body bytes. The first part is JSON, which escapes newlines, so the single
 * `\n` separator makes the encoding unambiguous.
 */
export function requestHash(
  routeKey: string,
  pathParams: Readonly<Record<string, string>>,
  rawBody: Uint8Array,
): string {
  const params = Object.entries(pathParams).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return createHash('sha256')
    .update(JSON.stringify([routeKey, params]), 'utf8')
    .update('\n')
    .update(rawBody)
    .digest('hex');
}
