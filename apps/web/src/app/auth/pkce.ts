// PKCE (RFC 7636) and OAuth state for the Managed_Login redirect (Requirements 1.2, 1.12).
import { base64UrlEncode } from './base64url';

export interface PkcePair {
  verifier: string;
  challenge: string;
}

/** 48 random bytes encode to exactly 64 base64url characters (the RFC allows 43 to 128). */
const VERIFIER_BYTES = 48;
/** 32 random bytes encode to 43 characters and carry 256 bits. */
const STATE_BYTES = 32;

/** S256: base64url(SHA-256(verifier)) without padding. */
export async function challengeFromVerifier(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return base64UrlEncode(new Uint8Array(digest));
}

export async function createPkcePair(random: (n: number) => Uint8Array): Promise<PkcePair> {
  const verifier = base64UrlEncode(random(VERIFIER_BYTES));
  return { verifier, challenge: await challengeFromVerifier(verifier) };
}

export function createState(random: (n: number) => Uint8Array): string {
  return base64UrlEncode(random(STATE_BYTES));
}

/** `crypto.getRandomValues` as the default byte source. */
export function secureRandom(n: number): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(n));
}
