// Drift check for `fixtures/authz-model-cases.json` (Requirement 18.15). The file is
// regenerated, never edited by hand:
//   UPDATE_AUTHZ_MODEL_CASES=1 pnpm --filter @simtj/simulation test test/authz-model-cases.test.ts
import { readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  MODEL_CASES_PATH,
  buildModelCases,
  expectedOutcome,
  serializeModelCases,
} from './support/authz-model.js';

describe('authz model cases', () => {
  it('the committed file equals the model output (drift check)', () => {
    if (process.env['UPDATE_AUTHZ_MODEL_CASES'] === '1') {
      writeFileSync(MODEL_CASES_PATH, serializeModelCases());
    }
    expect(readFileSync(MODEL_CASES_PATH, 'utf8')).toBe(serializeModelCases());
  });

  it('spot checks of the model against the documented rules', () => {
    const base = {
      endpoint: 'POST /runs',
      isMember: true,
      project: 'EXISTS',
      isCreator: false,
    } as const;
    expect(expectedOutcome({ ...base, claims: 'simtj-scenario-runner' })).toBe('ALLOW');
    expect(expectedOutcome({ ...base, claims: 'simtj-player' })).toBe('403');
    expect(expectedOutcome({ ...base, claims: 'two-roles' })).toBe('403');
    expect(
      expectedOutcome({ ...base, claims: 'simtj-admin', isMember: false, project: 'DELETING' }),
    ).toBe('404');
    expect(expectedOutcome({ ...base, claims: 'simtj-admin', isMember: false })).toBe('ALLOW');
    expect(expectedOutcome({ ...base, claims: 'simtj-scenario-admin', isMember: false })).toBe(
      '404',
    );
    const cancel = { ...base, endpoint: 'POST /runs/{runId}/cancel' } as const;
    expect(expectedOutcome({ ...cancel, claims: 'simtj-scenario-runner' })).toBe('403');
    expect(expectedOutcome({ ...cancel, claims: 'simtj-scenario-runner', isCreator: true })).toBe(
      'ALLOW',
    );
    expect(buildModelCases()).toHaveLength(5 * 7 * 2 * 3 * 2);
  });
});
