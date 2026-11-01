import { describe, expect, it } from 'vitest';
import { CONTRACTS, CONTRACT_NAMES } from './registry.js';
import { parseContract, type ContractName } from './validate.js';

const CORRELATION_ID = '0b6f1c3e-6a4e-4d2b-9f1a-2c3d4e5f6a7b';

const envelope = {
  code: 'VALIDATION_ERROR',
  message: 'The request failed validation.',
  correlationId: CORRELATION_ID,
  retryable: false,
  fieldErrors: [{ path: '/name', code: 'REQUIRED', message: 'This field is required.' }],
};

describe('CONTRACTS registry', () => {
  it('registers ErrorEnvelope first, as a view with no schemaVersion', () => {
    expect(CONTRACT_NAMES[0]).toBe('ErrorEnvelope');
    expect(CONTRACTS.ErrorEnvelope.kind).toBe('view');
    expect(CONTRACTS.ErrorEnvelope.currentVersion).toBeNull();
  });
});

describe('parseContract', () => {
  it('returns the parsed value of a valid envelope', () => {
    expect(parseContract('ErrorEnvelope', envelope)).toEqual({ ok: true, value: envelope });
  });

  it('rejects stack and cause at their paths with VALIDATION_ERROR (6.5)', () => {
    const result = parseContract('ErrorEnvelope', { ...envelope, stack: 'at x', cause: 'y' });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues.code).toBe('VALIDATION_ERROR');
    expect(result.issues.fieldErrors.map((fe) => [fe.path, fe.code])).toEqual([
      ['/cause', 'UNDECLARED_PROPERTY'],
      ['/stack', 'UNDECLARED_PROPERTY'],
    ]);
  });

  it('rejects a missing correlationId and a retryable mismatch (6.3, 6.7)', () => {
    const rest: Record<string, unknown> = { ...envelope };
    delete rest['correlationId'];
    const missing = parseContract('ErrorEnvelope', rest);
    expect(missing.ok ? [] : missing.issues.fieldErrors.map((fe) => [fe.path, fe.code])).toEqual([
      ['/correlationId', 'REQUIRED'],
    ]);

    const mismatch = parseContract('ErrorEnvelope', { ...envelope, retryable: true });
    expect(mismatch.ok ? [] : mismatch.issues.fieldErrors.map((fe) => [fe.path, fe.code])).toEqual([
      ['/retryable', 'INVARIANT_VIOLATED'],
    ]);
  });

  it('never throws for non-object input', () => {
    for (const input of [null, 42, 'x', [], undefined]) {
      const result = parseContract('ErrorEnvelope', input);
      expect(result.ok).toBe(false);
    }
  });

  it('throws TypeError for an unregistered contract name', () => {
    expect(() => parseContract('Nope' as ContractName, {})).toThrow(TypeError);
  });
});
