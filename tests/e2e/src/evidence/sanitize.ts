import type { Evidence } from './model.js';

const JWT = /eyJ[\w-]+\.[\w-]+\.[\w-]+/g;
const PRESIGNED = /[?&]?X-Amz-(?:Signature|Credential|Security-Token)=[^\s"']*/gi;
const ARN = /arn:aws[\w-]*:[^\s"',]*/g;
const ACCOUNT_IN_URL = /(?<=[:/.])\d{12}(?=[:/.])/g;
export const REDACTED = '[REDACTED]';

function scrubString(s: string, mode: Evidence['mode'], secrets: readonly string[]): { text: string; n: number } {
  let n = 0;
  let t = s;
  const apply = (re: RegExp): void => {
    t = t.replace(re, () => {
      n++;
      return REDACTED;
    });
  };
  apply(JWT);
  // Remove the presigned query: from the first signing parameter to the end of the token.
  apply(/\?[^\s"']*X-Amz-(?:Signature|Credential|Security-Token)=[^\s"']*/gi);
  apply(PRESIGNED);
  for (const secret of secrets) {
    if (secret !== '' && t.includes(secret)) {
      const parts = t.split(secret);
      n += parts.length - 1;
      t = parts.join(REDACTED);
    }
  }
  if (mode === 'local-fixture') {
    apply(ARN);
    apply(ACCOUNT_IN_URL);
  }
  return { text: t, n };
}

/** Removes secrets and, in local mode, cloud identifiers. `redactions` counts every removal. */
export function sanitizeEvidence(e: Evidence, mode: Evidence['mode'], knownSecrets: readonly string[] = []): { evidence: Evidence; redactions: number } {
  let total = 0;
  const walk = (v: unknown): unknown => {
    if (typeof v === 'string') {
      const r = scrubString(v, mode, knownSecrets);
      total += r.n;
      return r.text;
    }
    if (Array.isArray(v)) return v.map(walk);
    if (v !== null && typeof v === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
        if (mode === 'local-fixture' && k === 'executionArn') {
          total++;
          continue;
        }
        out[k] = walk(x);
      }
      return out;
    }
    return v;
  };
  const evidence = walk(e) as Evidence;
  return { evidence: { ...evidence, redactions: e.redactions + total }, redactions: total };
}
