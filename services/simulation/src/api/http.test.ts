import { describe, expect, it } from 'vitest';
import { SimulationError } from '../errors/safe-error.js';
import {
  errorResponse,
  parseBody,
  readIdempotencyKey,
  resolveCorrelationId,
  type ApiEvent,
} from './http.js';

const GOOD = '11111111-2222-3333-4444-555555555555';
const BODY = { projectId: 'prj-a', scenarioId: 'scn-a', scenarioVersionId: 'v000001' };

const fieldCode = (fn: () => unknown): string | undefined => {
  try {
    fn();
  } catch (error) {
    if (error instanceof SimulationError) return error.fieldErrors?.[0]?.code;
  }
  return undefined;
};

describe('Idempotency-Key (pipeline step 3)', () => {
  it('accepts 16, 17 and 128 characters of [A-Za-z0-9_-]', () => {
    for (const length of [16, 17, 128]) {
      const key = 'a-_Z'.repeat(40).slice(0, length);
      expect(readIdempotencyKey({ 'Idempotency-Key': key })).toBe(key);
    }
  });
  it('rejects 15 and 129 characters, a missing key and a bad character (1.2)', () => {
    for (const headers of [
      { 'Idempotency-Key': 'a'.repeat(15) },
      { 'Idempotency-Key': 'a'.repeat(129) },
      { 'Idempotency-Key': `${'a'.repeat(16)}!` },
      {},
    ]) {
      expect(fieldCode(() => readIdempotencyKey(headers))).toBe('INVALID_FORMAT');
    }
  });
  it('matches the header name case-insensitively', () => {
    expect(readIdempotencyKey({ 'idempotency-key': 'a'.repeat(16) })).toBe('a'.repeat(16));
  });
});

describe('request body (pipeline step 3)', () => {
  const event = (body: unknown, extra: Partial<ApiEvent> = {}): ApiEvent => ({
    body: typeof body === 'string' ? body : JSON.stringify(body),
    ...extra,
  });
  it('parses a valid CreateRunRequest', () => {
    expect(parseBody(event(BODY), 'CreateRunRequest')).toEqual(BODY);
  });
  it('rejects status, createdBy and runId as undeclared fields (1.3)', () => {
    for (const extra of ['status', 'createdBy', 'runId']) {
      expect(fieldCode(() => parseBody(event({ ...BODY, [extra]: 'x' }), 'CreateRunRequest'))).toBe(
        'UNDECLARED_PROPERTY',
      );
    }
  });
  it('rejects a missing, empty, non-JSON and oversized body', () => {
    for (const e of [{}, event(''), event('{nope'), event(`{"a":"${'x'.repeat(20_000)}"}`)]) {
      expect(() => parseBody(e, 'CreateRunRequest')).toThrow(SimulationError);
    }
  });
  it('decodes a base64 body', () => {
    const b64 = Buffer.from(JSON.stringify(BODY)).toString('base64');
    expect(parseBody({ body: b64, isBase64Encoded: true }, 'CreateRunRequest')).toEqual(BODY);
  });
});

describe('correlation ID (step 1) and error responses (15.1, 15.4)', () => {
  it('uses a valid header and otherwise a new UUID', () => {
    expect(resolveCorrelationId({ 'X-Correlation-Id': GOOD })).toBe(GOOD);
    expect(resolveCorrelationId({ 'x-correlation-id': GOOD })).toBe(GOOD);
    expect(resolveCorrelationId({ 'X-Correlation-Id': 'nope' }, () => 'generated')).toBe(
      'generated',
    );
    expect(resolveCorrelationId(undefined, () => 'generated')).toBe('generated');
  });
  it('builds the envelope from the code table and never from error text', () => {
    const result = errorResponse(new Error('secret table name SimTJ-Simulations-prod'), GOOD);
    expect(result.statusCode).toBe(500);
    expect(JSON.parse(result.body)).toEqual({
      code: 'INTERNAL_ERROR',
      message: 'Internal error.',
      correlationId: GOOD,
      retryable: false,
    });
    expect(result.headers['X-Correlation-Id']).toBe(GOOD);
  });
  it('maps a SimulationError to its table status', () => {
    expect(errorResponse(new SimulationError('NOT_FOUND', 'NOT_FOUND'), GOOD).statusCode).toBe(404);
    expect(
      errorResponse(new SimulationError('RATE_LIMITED', 'RATE_LIMITED_ACTIVE'), GOOD).statusCode,
    ).toBe(429);
  });
});
