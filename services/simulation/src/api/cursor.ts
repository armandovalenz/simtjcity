// Continuation tokens for the run list (Requirement 14.6): base64url of the DynamoDB cursor,
// bound to the scenario and signed with HMAC-SHA256, so a client cannot forge a position or
// replay one against another scenario.
import { createHmac, timingSafeEqual } from 'node:crypto';

function sign(secret: string, payload: string): Buffer {
  return createHmac('sha256', secret).update(payload).digest();
}

export function encodeCursor(secret: string, scenarioId: string, dbCursor: string): string {
  const payload = Buffer.from(JSON.stringify({ s: scenarioId, c: dbCursor }), 'utf8').toString(
    'base64url',
  );
  return `${payload}.${sign(secret, payload).toString('base64url')}`;
}

/** The DynamoDB cursor, or `null` for a malformed, forged or foreign token. */
export function decodeCursor(secret: string, scenarioId: string, token: string): string | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, signature] = parts as [string, string];
  const expected = sign(secret, payload);
  const given = Buffer.from(signature, 'base64url');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const parsed: unknown = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (typeof parsed !== 'object' || parsed === null) return null;
    const { s, c } = parsed as { s?: unknown; c?: unknown };
    return s === scenarioId && typeof c === 'string' ? c : null;
  } catch {
    return null;
  }
}
