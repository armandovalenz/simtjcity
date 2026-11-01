// Canonical JSON (RFC 8785, JCS) and SHA-256 hex digests (17.5, 21.2).
// Every "canonical JSON equal" comparison and computeRunFingerprint use this one
// JCS implementation, so key order and number formatting match the Python twin
// (`simtj_contracts.canonical_json`, which uses `rfc8785`).

import { createHash } from 'node:crypto';
import canonicalize from 'canonicalize';

/**
 * JCS serialization of a JSON value. Throws `TypeError` for a value that has no
 * JSON representation (for example `undefined` or a function); `canonicalize`
 * itself throws for NaN, Infinity, lone surrogates and cycles.
 */
export function canonicalJson(value: unknown): string {
  const text = canonicalize(value);
  if (text === undefined) {
    throw new TypeError('value has no JSON representation');
  }
  return text;
}

/** Lowercase hex SHA-256 of a UTF-8 string or of raw bytes. */
export function sha256Hex(data: string | Uint8Array): string {
  return createHash('sha256').update(data).digest('hex');
}
