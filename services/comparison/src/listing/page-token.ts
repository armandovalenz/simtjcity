// Page tokens (Requirements 13.2, 13.5, SC-8): unsigned base64url over canonical JSON.
// A token carries only a GSI1 key; it grants nothing, because the project is authorized
// before it is decoded and a token for another project is rejected.
import { canonicalJson } from '@simtj/contracts';
import type { ProjectId } from '../ids.js';

export interface Gsi1Key {
  PK: string;
  SK: string;
  GSI1PK: string;
  GSI1SK: string;
}
export const MAX_PAGE_TOKEN_LENGTH = 2048;

export const comparisonsPartition = (projectId: ProjectId): string =>
  `PROJECT#${projectId}#COMPARISONS`;

export function encodePageToken(t: { projectId: ProjectId; lastKey: Gsi1Key }): string {
  const token = Buffer.from(
    canonicalJson({ v: 1, projectId: t.projectId, lastKey: t.lastKey }),
    'utf8',
  ).toString('base64url');
  return token;
}

const isString = (v: unknown): v is string => typeof v === 'string';

export function decodePageToken(
  token: string,
  projectId: ProjectId,
): Gsi1Key | { error: 'INVALID' } {
  const invalid = { error: 'INVALID' } as const;
  if (token.length === 0 || token.length > MAX_PAGE_TOKEN_LENGTH) return invalid;
  if (!/^[A-Za-z0-9_-]+$/.test(token)) return invalid;
  let parsed: unknown;
  try {
    parsed = JSON.parse(
      new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from(token, 'base64url')),
    );
  } catch {
    return invalid;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return invalid;
  const o = parsed as Record<string, unknown>;
  const lk = o['lastKey'];
  if (o['v'] !== 1 || o['projectId'] !== projectId) return invalid;
  if (typeof lk !== 'object' || lk === null || Array.isArray(lk)) return invalid;
  const k = lk as Record<string, unknown>;
  const { PK, SK, GSI1PK, GSI1SK } = k;
  if (!isString(PK) || !isString(SK) || !isString(GSI1PK) || !isString(GSI1SK)) return invalid;
  if (Object.keys(k).length !== 4) return invalid;
  if (GSI1PK !== comparisonsPartition(projectId)) return invalid;
  // Only the canonical encoding is accepted, so a token round-trips exactly.
  const key: Gsi1Key = { PK, SK, GSI1PK, GSI1SK };
  if (encodePageToken({ projectId, lastKey: key }) !== token) return invalid;
  return key;
}
