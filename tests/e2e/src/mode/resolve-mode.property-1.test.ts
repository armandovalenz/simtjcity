import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { resolveMode } from './resolve-mode.js';

const opt = (a: fc.Arbitrary<string>) => fc.option(a, { nil: undefined });
describe('Feature: integrated-e2e', () => {
  it('Property 1: Mode resolution and cloud gating (Validates: Requirements 1.1, 1.4, 1.7, 1.8, 1.9, 2.10)', () => {
    // Feature: integrated-e2e, Property 1: Mode resolution and cloud gating
    // @req REQ-INTEGRATED-E2E-01
    fc.assert(
      fc.property(
        opt(fc.oneof(fc.constantFrom('local', 'cloud'), fc.string())),
        opt(fc.oneof(fc.constant('dev'), fc.string())),
        opt(fc.oneof(fc.constant(''), fc.constant('  '), fc.string({ minLength: 1 }))),
        opt(fc.oneof(fc.constant('e2e-cloud'), fc.string())),
        fc.record({ AWS_ACCESS_KEY_ID: opt(fc.string()), AWS_SESSION_TOKEN: opt(fc.string()), AWS_PROFILE: opt(fc.string()) }),
        fc.dictionary(fc.constantFrom('PATH', 'HOME', 'FOO'), fc.string()),
        (mode, envName, approver, ci, creds, noise) => {
          const env = { ...noise, ...creds, SIMTJ_E2E_MODE: mode, SIMTJ_E2E_ENV: envName, SIMTJ_E2E_APPROVED_BY: approver, SIMTJ_E2E_CI_ENVIRONMENT: ci };
          const r = resolveMode(env);
          const anyCred = Object.values(creds).some((v) => (v ?? '') !== '');
          if (mode === undefined || mode === 'local') {
            expect(r.kind === 'run' ? r.mode : r.kind === 'abort' ? r.code : 'x').toBe(anyCred ? 'E2E_LOCAL_CREDENTIALS_PRESENT' : 'local-fixture');
          } else if (mode !== 'cloud') {
            expect(r).toMatchObject({ kind: 'abort', code: 'E2E_MODE_UNKNOWN' });
          } else if (envName !== 'dev') {
            expect(r).toMatchObject({ kind: 'abort', code: 'E2E_ENV_NOT_ALLOWED' });
          } else if ((approver ?? '').trim() === '' || ci !== 'e2e-cloud') {
            expect(r).toEqual({ kind: 'skip-cloud', reason: 'CLOUD_MODE_NOT_APPROVED' });
          } else {
            expect(r).toMatchObject({ kind: 'run', mode: 'cloud', env: 'dev' });
          }
        },
      ),
    );
  });
  it('local with AWS_PROFILE aborts; whitespace approver skips', () => {
    expect(resolveMode({ AWS_PROFILE: 'dev' })).toMatchObject({ code: 'E2E_LOCAL_CREDENTIALS_PRESENT' });
    expect(resolveMode({ SIMTJ_E2E_MODE: 'cloud', SIMTJ_E2E_ENV: 'dev', SIMTJ_E2E_APPROVED_BY: ' ', SIMTJ_E2E_CI_ENVIRONMENT: 'e2e-cloud' }).kind).toBe('skip-cloud');
    expect(resolveMode({ SIMTJ_E2E_MODE: 'cloud', SIMTJ_E2E_ENV: 'demo' })).toMatchObject({ code: 'E2E_ENV_NOT_ALLOWED' });
  });
});
