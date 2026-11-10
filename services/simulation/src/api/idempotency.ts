// Idempotency (Requirements 1.6, 1.7). `bodyHash` is the SHA-256 of the JCS form of the
// parsed body, so key order and whitespace do not change it. The lookup is a consistent read
// of `IDEMP#<sub>` / `RUNKEY#<key>`; a record past its `expiresAt` counts as absent (DynamoDB
// TTL deletion is lazy, so the clock decides).
import { canonicalJson, sha256Hex } from '@simtj/contracts';
import type { Db } from '../ports/db.js';
import { epochSeconds, idempotencyRecordKey } from '../store/items.js';

export function bodyHash(parsedBody: unknown): string {
  return `sha256:${sha256Hex(canonicalJson(parsedBody))}`;
}

export type IdempotencyLookup =
  | { readonly kind: 'NONE' }
  | { readonly kind: 'REPLAY'; readonly runId: string }
  | { readonly kind: 'CONFLICT' };

export async function lookupIdempotency(
  db: Db,
  args: { sub: string; idempotencyKey: string; bodyHash: string; nowIso: string },
): Promise<IdempotencyLookup> {
  const item = await db.getItem(idempotencyRecordKey(args.sub, args.idempotencyKey), {
    consistent: true,
  });
  if (item === undefined) return { kind: 'NONE' };
  const expiresAt = item['expiresAt'];
  if (typeof expiresAt === 'number' && expiresAt < epochSeconds(args.nowIso)) {
    return { kind: 'NONE' };
  }
  if (typeof item['runId'] !== 'string' || typeof item['bodyHash'] !== 'string') {
    return { kind: 'NONE' };
  }
  return item['bodyHash'] === args.bodyHash
    ? { kind: 'REPLAY', runId: item['runId'] }
    : { kind: 'CONFLICT' };
}
