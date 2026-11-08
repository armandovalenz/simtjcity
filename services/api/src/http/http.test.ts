import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  ERROR_CODES,
  ERROR_CODE_TABLE,
  ErrorEnvelopeSchema,
  parseContract,
  type ErrorCode,
} from '@simtj/contracts';
import { resolveCorrelationId } from './correlation.js';
import { DomainError, ERROR_MESSAGES, httpStatus, toErrorEnvelope } from './errors.js';
import { emptyResponse, errorResponse, jsonResponse } from './response.js';

const ID_A = '11111111-1111-4111-8111-111111111111';
const ID_B = '22222222-2222-4222-8222-222222222222';

describe('resolveCorrelationId (Requirement 18.1)', () => {
  it('uses a valid inbound header, whatever its case', () => {
    expect(resolveCorrelationId({ 'X-Correlation-Id': ID_A }, () => ID_B)).toBe(ID_A);
    expect(resolveCorrelationId({ 'x-correlation-id': ID_A }, () => ID_B)).toBe(ID_A);
  });

  it('replaces a missing, empty, malformed or uppercase header', () => {
    for (const headers of [
      undefined,
      {},
      { 'x-correlation-id': '' },
      { 'x-correlation-id': 'not-a-uuid' },
      { 'x-correlation-id': 'AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA' },
      { 'x-correlation-id': `${ID_A}\n` },
      { 'x-other': ID_A },
    ]) {
      expect(resolveCorrelationId(headers, () => ID_B)).toBe(ID_B);
    }
  });

  it('generates a lowercase UUID by default', () => {
    expect(resolveCorrelationId({})).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );
  });

  it('property: the result always satisfies the correlationId format and echoes a valid input', () => {
    fc.assert(
      fc.property(fc.option(fc.string(), { nil: undefined }), (value) => {
        const id = resolveCorrelationId(value === undefined ? {} : { 'x-correlation-id': value });
        expect(ErrorEnvelopeSchema.shape.correlationId.safeParse(id).success).toBe(true);
        if (value === id) expect(value).toMatch(/^[0-9a-f-]{36}$/);
      }),
    );
  });
});

describe('error catalogue (Requirement 16.5)', () => {
  it('has a message and a table status for every error code', () => {
    for (const code of ERROR_CODES) {
      expect(ERROR_MESSAGES[code].length).toBeGreaterThan(0);
      expect(httpStatus(code)).toBe(ERROR_CODE_TABLE[code].http);
    }
  });

  it('uses the single NOT_FOUND message', () => {
    expect(ERROR_MESSAGES.NOT_FOUND).toBe('The requested resource was not found.');
    expect(toErrorEnvelope('NOT_FOUND', ID_A).message).toBe(ERROR_MESSAGES.NOT_FOUND);
  });

  it('keeps internals out of every message', () => {
    for (const message of Object.values(ERROR_MESSAGES)) {
      expect(message).not.toMatch(/Error:|\bat \S+:\d+|projects\/|Exception|dynamodb|table/i);
    }
  });

  it('builds an envelope with retryable from the table', () => {
    const envelope = toErrorEnvelope('RATE_LIMITED', ID_A);
    expect(envelope).toEqual({
      code: 'RATE_LIMITED',
      message: ERROR_MESSAGES.RATE_LIMITED,
      correlationId: ID_A,
      retryable: true,
    });
    expect(toErrorEnvelope('FORBIDDEN', ID_A).retryable).toBe(false);
  });

  it('property: every code gives an envelope that validates and matches the table', () => {
    fc.assert(
      fc.property(fc.constantFrom(...ERROR_CODES), (code: ErrorCode) => {
        const envelope = toErrorEnvelope(code, ID_A);
        expect(ErrorEnvelopeSchema.safeParse(envelope).success).toBe(true);
        expect(envelope.retryable).toBe(ERROR_CODE_TABLE[code].retryable);
      }),
    );
  });

  it('Requirement 16.6: any invalid CreateProjectRequest body gives a valid envelope', () => {
    fc.assert(
      fc.property(fc.anything(), (body) => {
        const result = parseContract('CreateProjectRequest', body);
        fc.pre(!result.ok);
        const envelope = toErrorEnvelope(result.issues, ID_A);
        expect(ErrorEnvelopeSchema.safeParse(envelope).success).toBe(true);
        expect(envelope.message).toBe(ERROR_MESSAGES[envelope.code]);
        expect(JSON.stringify(envelope)).not.toMatch(/Error:|\bat \S+:\d+/);
      }),
    );
  });

  it('DomainError carries its code, catalogue message and field errors', () => {
    const err = new DomainError('VALIDATION_ERROR', [
      { path: '/name', code: 'REQUIRED', message: 'A value is required.' },
    ]);
    expect(err.message).toBe(ERROR_MESSAGES.VALIDATION_ERROR);
    expect(toErrorEnvelope(err.issues, ID_A).fieldErrors).toEqual([
      { path: '/name', code: 'REQUIRED', message: 'A value is required.' },
    ]);
  });
});

describe('response helpers (Requirement 18.2)', () => {
  it('puts X-Correlation-Id on success, empty and error responses', () => {
    expect(jsonResponse(201, { a: 1 }, ID_A).headers['X-Correlation-Id']).toBe(ID_A);
    expect(emptyResponse(204, ID_A).headers['X-Correlation-Id']).toBe(ID_A);
    expect(errorResponse('NOT_FOUND', ID_A).headers['X-Correlation-Id']).toBe(ID_A);
  });

  it('serializes the body and no body for 204', () => {
    expect(jsonResponse(200, { a: 1 }, ID_A)).toMatchObject({ statusCode: 200, body: '{"a":1}' });
    expect(emptyResponse(204, ID_A).body).toBeUndefined();
  });

  it('error responses take status from the table and echo the correlation ID in the body', () => {
    const res = errorResponse('PAYLOAD_TOO_LARGE', ID_A);
    expect(res.statusCode).toBe(413);
    const body = JSON.parse(res.body ?? '') as { correlationId: string; code: string };
    expect(body.correlationId).toBe(res.headers['X-Correlation-Id']);
    expect(body.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('property: status and header agree with the envelope for every code', () => {
    fc.assert(
      fc.property(fc.constantFrom(...ERROR_CODES), (code) => {
        const res = errorResponse(code, ID_B);
        const envelope = ErrorEnvelopeSchema.parse(JSON.parse(res.body ?? ''));
        expect(res.statusCode).toBe(ERROR_CODE_TABLE[code].http);
        expect(envelope.correlationId).toBe(res.headers['X-Correlation-Id']);
      }),
    );
  });
});
