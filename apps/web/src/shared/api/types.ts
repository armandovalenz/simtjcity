// Api_Client result and request types (design "Api_Client").
import type { ErrorEnvelope } from '@simtj/contracts';

/** A server body that is not a known ErrorEnvelope code (Requirement 6.5). */
export interface UnknownEnvelope {
  code: 'UNKNOWN';
  correlationId: string;
  retryable: false;
}

export interface ClientError {
  envelope: ErrorEnvelope | UnknownEnvelope;
  status: number | null;
  source: 'server' | 'gateway' | 'network' | 'client';
}

export type ApiResult<T> =
  | { ok: true; status: number; data: T; correlationId: string }
  | { ok: false; error: ClientError };

export interface SendArgs<Req> {
  params?: Record<string, string>;
  query?: Record<string, string | number>;
  body?: Req;
  correlationId?: string;
  /** Reused by every attempt of one logical action (Requirement 21.5). */
  idempotencyKey?: string;
  signal?: AbortSignal;
}
