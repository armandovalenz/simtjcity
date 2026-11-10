// Demand manifest verification over bytes (Requirements 16.11, 16.12). Checks run in
// the order of `DemandCheckName`, stopping at the first failure.
import {
  demandManifestKey,
  parseContract,
  sha256Hex,
  type DemandPointer,
  type DemandRevisionManifest,
} from '@simtj/contracts';
import type { DemandRevisionId, NetworkRevisionId, ProjectId } from '../ids.js';
import { parseJsonBytes } from './run-artifacts.js';

export type DemandCheckName =
  | 'POINTER_MISSING'
  | 'POINTER_NOT_READY'
  | 'MANIFEST_MISSING'
  | 'MANIFEST_CHECKSUM'
  | 'MANIFEST_CONTRACT'
  | 'MANIFEST_IDS';

export const DEMAND_CHECK_ORDER: readonly DemandCheckName[] = Object.freeze([
  'POINTER_MISSING',
  'POINTER_NOT_READY',
  'MANIFEST_MISSING',
  'MANIFEST_CHECKSUM',
  'MANIFEST_CONTRACT',
  'MANIFEST_IDS',
] as const);

export interface DemandSnapshot {
  manifest: DemandRevisionManifest;
  manifestS3Key: string;
  manifestChecksum: string;
}

export function verifyDemandManifest(i: {
  projectId: ProjectId;
  demandRevisionId: DemandRevisionId;
  networkRevisionId: NetworkRevisionId;
  pointer: DemandPointer | null;
  bytes: Uint8Array | null;
}): { ok: true; snapshot: DemandSnapshot } | { ok: false; failedCheck: DemandCheckName } {
  const fail = (failedCheck: DemandCheckName): { ok: false; failedCheck: DemandCheckName } => ({
    ok: false,
    failedCheck,
  });
  if (i.pointer === null) return fail('POINTER_MISSING');
  const expectedKey = demandManifestKey({
    projectId: i.projectId,
    demandRevisionId: i.demandRevisionId,
  });
  const { manifestS3Key, manifestChecksum } = i.pointer;
  if (
    i.pointer.status !== 'READY' ||
    manifestS3Key !== expectedKey ||
    manifestChecksum === undefined
  ) {
    return fail('POINTER_NOT_READY');
  }
  if (i.bytes === null) return fail('MANIFEST_MISSING');
  if (`sha256:${sha256Hex(i.bytes)}` !== manifestChecksum) return fail('MANIFEST_CHECKSUM');
  const parsed = parseContract('DemandRevisionManifest', parseJsonBytes(i.bytes));
  if (!parsed.ok) return fail('MANIFEST_CONTRACT');
  if (
    parsed.value.demandRevisionId !== i.demandRevisionId ||
    parsed.value.networkRevisionId !== i.networkRevisionId
  ) {
    return fail('MANIFEST_IDS');
  }
  return { ok: true, snapshot: { manifest: parsed.value, manifestS3Key, manifestChecksum } };
}
