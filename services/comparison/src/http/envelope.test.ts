import { ERROR_CODE_TABLE } from '@simtj/contracts';
import { describe, expect, it } from 'vitest';
import { httpResponse, toErrorEnvelope } from './envelope.js';

const CID = '4b0e8c1a-0000-4000-8000-000000000001';

describe('toErrorEnvelope', () => {
  it('happy path: NOT_FOUND is always "Not found." with status 404, not retryable', () => {
    const body = toErrorEnvelope('NOT_FOUND', 'prj-123 missing in table Projects', CID);
    expect(body).toEqual({
      code: 'NOT_FOUND',
      message: 'Not found.',
      correlationId: CID,
      retryable: false,
    });
    expect(ERROR_CODE_TABLE.NOT_FOUND.http).toBe(404);
  });
  it('invalid input: a leaky message is replaced by the fixed message', () => {
    const body = toErrorEnvelope(
      'INTERNAL_ERROR',
      'arn:aws:s3:::bucket threw ECONNRESET\n at x.js:1',
      CID,
    );
    expect(body.message).toBe('An internal error occurred.');
    expect(JSON.stringify(body)).not.toContain('arn:aws');
  });
  it('keeps the Run status template and field errors', () => {
    const body = toErrorEnvelope('VALIDATION_ERROR', undefined, CID, [
      { path: '/comparisonRunIds/0', code: 'RUN_NOT_SUCCEEDED', message: 'Run status is FAILED.' },
    ]);
    expect(body.fieldErrors).toEqual([
      { path: '/comparisonRunIds/0', code: 'RUN_NOT_SUCCEEDED', message: 'Run status is FAILED.' },
    ]);
    expect(body.retryable).toBe(false);
  });
  it('SERVICE_UNAVAILABLE is retryable', () => {
    expect(toErrorEnvelope('SERVICE_UNAVAILABLE', undefined, CID).retryable).toBe(true);
  });
});

describe('httpResponse', () => {
  it('sets the X-Correlation-Id header and a JSON body', () => {
    const r = httpResponse(200, { a: 1 }, CID);
    expect(r.statusCode).toBe(200);
    expect(r.headers['X-Correlation-Id']).toBe(CID);
    expect(JSON.parse(r.body)).toEqual({ a: 1 });
  });
});
