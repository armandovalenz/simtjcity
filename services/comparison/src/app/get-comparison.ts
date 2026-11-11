// Get service (Requirements 6.9–6.11, 6.13). Access is decided by the pipeline from the
// pointer's `projectId` before this function reads any object.
import { parseContract, sha256Hex, type ComparisonResult } from '@simtj/contracts';
import { toErrorEnvelope } from '../http/envelope.js';
import { parseJsonBytes } from '../eligibility/run-artifacts.js';
import type { ServiceOutcome } from './outcome.js';
import type { BlobStore } from './ports.js';
import type { ComparisonPointerItem } from './pointer.js';

export type StoredCheck = 'MISSING' | 'CHECKSUM' | 'CONTRACT' | 'IDENTITY';

/** Pure: the bytes must exist, hash to `resultChecksum`, parse and name the pointer's IDs. */
export function checkStoredResult(i: {
  bytes: Uint8Array | null;
  pointer: ComparisonPointerItem;
}): { ok: true; result: ComparisonResult } | { ok: false; failedCheck: StoredCheck } {
  if (i.bytes === null) return { ok: false, failedCheck: 'MISSING' };
  if (`sha256:${sha256Hex(i.bytes)}` !== i.pointer.resultChecksum) {
    return { ok: false, failedCheck: 'CHECKSUM' };
  }
  const parsed = parseContract('ComparisonResult', parseJsonBytes(i.bytes));
  if (!parsed.ok) return { ok: false, failedCheck: 'CONTRACT' };
  if (
    parsed.value.comparisonId !== i.pointer.comparisonId ||
    parsed.value.projectId !== i.pointer.projectId
  ) {
    return { ok: false, failedCheck: 'IDENTITY' };
  }
  return { ok: true, result: parsed.value };
}

/** Reads and checks the object a pointer references. */
export async function readStoredResult(
  blobs: BlobStore,
  pointer: ComparisonPointerItem,
): Promise<ReturnType<typeof checkStoredResult>> {
  const bytes = await blobs.get(pointer.resultS3Key);
  return checkStoredResult({ bytes, pointer });
}

export async function getComparison(
  deps: { blobs: BlobStore },
  i: { pointer: ComparisonPointerItem; correlationId: string },
): Promise<ServiceOutcome<ComparisonResult>> {
  const checked = await readStoredResult(deps.blobs, i.pointer);
  const log = {
    comparisonId: i.pointer.comparisonId,
    comparable: i.pointer.comparable,
    comparisonKind: i.pointer.comparisonKind,
  };
  if (!checked.ok) {
    // No partial body (6.11).
    return {
      status: 500,
      envelope: toErrorEnvelope('INTERNAL_ERROR', undefined, i.correlationId),
      log: {
        ...log,
        failureCategory: 'COMPARISON_ARTIFACT_INVALID',
        failedCheck: checked.failedCheck,
      },
    };
  }
  return { status: 200, body: checked.result, log };
}
