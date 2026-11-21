// Requirement 30: the Simulate control's enable rules, the exact request body and the error mapping.
import {
  CreateRunRequestSchema,
  DEFAULT_RUN_DURATION_SECONDS,
  DEFAULT_RUN_SEED,
} from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { ClientError } from '../../../shared';
import {
  buildCreateRunRequest,
  deriveSimulateControl,
  liveRunPath,
  simulateErrorView,
  type SimulateInputs,
} from './simulate-rules';

const BASE: SimulateInputs = {
  mode: 'version',
  loadReady: true,
  version: { versionId: 'v000001', demandRevisionId: 'demand-test0001' },
  gate: { visible: true, enabled: true, scenarioVersionId: 'v000001' },
  canRun: true,
  canSave: true,
  previewOpen: false,
  validationErrors: 0,
  saveInFlight: false,
  runInFlight: false,
};
const derive = (over: Partial<SimulateInputs>) => deriveSimulateControl({ ...BASE, ...over });
const UNSAVED = { visible: true, enabled: false, reason: 'UNSAVED_CHANGES' } as const;

const clientError = (code: string, message = '', fieldErrors?: unknown[]): ClientError => ({
  envelope: {
    code,
    message,
    correlationId: '3f1c8a52-7d0e-4b6a-9c1f-0a2b3c4d5e6f',
    retryable: code === 'RATE_LIMITED' || code === 'SERVICE_UNAVAILABLE',
    ...(fieldErrors === undefined ? {} : { fieldErrors }),
  } as never,
  status: 409,
  source: 'server',
});

describe('Feature: 2d-editor Simulate control (Requirement 30)', () => {
  it('is enabled for a saved, valid version when the role may run (30.2)', () => {
    expect(derive({})).toEqual({ kind: 'enabled', mode: 'run' });
  });

  it('is hidden without run.create, outside a version, before load, or with a hidden gate (30.2)', () => {
    expect(derive({ canRun: false }).kind).toBe('hidden');
    expect(derive({ mode: 'area' }).kind).toBe('hidden');
    expect(derive({ loadReady: false }).kind).toBe('hidden');
    expect(derive({ version: null }).kind).toBe('hidden');
    expect(derive({ gate: null }).kind).toBe('hidden');
    expect(derive({ gate: { visible: false, enabled: false } }).kind).toBe('hidden');
  });

  it('offers "apply and simulate" for unsaved, valid changes when the role may save (30.3)', () => {
    expect(derive({ gate: UNSAVED })).toEqual({ kind: 'enabled', mode: 'applyAndRun' });
  });

  it('disables with a reason: unsaved with errors, no save permission, preview, saving, running, no demand (30.4)', () => {
    const reason = (over: Partial<SimulateInputs>): string | null => {
      const c = derive(over);
      return c.kind === 'disabled' ? c.reasonKey : null;
    };
    expect(reason({ gate: UNSAVED, validationErrors: 2 })).toBe(
      'editor.simulate.reason.validation',
    );
    expect(reason({ gate: UNSAVED, canSave: false })).toBe('editor.simulate.reason.validation');
    expect(reason({ gate: { visible: true, enabled: false, reason: 'VALIDATION_ERRORS' } })).toBe(
      'editor.simulate.reason.validation',
    );
    expect(reason({ previewOpen: true, gate: UNSAVED })).toBe('editor.simulate.reason.preview');
    expect(reason({ saveInFlight: true })).toBe('editor.simulate.reason.saving');
    expect(reason({ runInFlight: true })).toBe('editor.simulate.starting');
    expect(reason({ version: { versionId: 'v000001', demandRevisionId: '' } })).toBe(
      'editor.simulate.reason.noDemand',
    );
  });

  it('builds the exact request body with the documented defaults (30.5)', () => {
    const body = buildCreateRunRequest({
      projectId: 'prj-test0001',
      scenarioId: 'scn-test0001',
      scenarioVersionId: 'v000002',
    });
    expect(body).toEqual({
      projectId: 'prj-test0001',
      scenarioId: 'scn-test0001',
      scenarioVersionId: 'v000002',
      seed: 42,
      durationSeconds: 3600,
      telemetry: true,
    });
    expect(DEFAULT_RUN_SEED).toBe(42);
    expect(DEFAULT_RUN_DURATION_SECONDS).toBe(3600);
  });

  it('Property 57: for all version ids the body is a valid CreateRunRequest with only the defaults and telemetry', () => {
    // Validates: Requirements 30.5
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 999_999 }), (n) => {
        const scenarioVersionId = `v${String(n).padStart(6, '0')}`;
        const body = buildCreateRunRequest({
          projectId: 'prj-test0001',
          scenarioId: 'scn-test0001',
          scenarioVersionId,
        });
        expect(CreateRunRequestSchema.safeParse(body).success).toBe(true);
        expect(body.seed).toBe(DEFAULT_RUN_SEED);
        expect(body.durationSeconds).toBe(DEFAULT_RUN_DURATION_SECONDS);
        expect(Object.keys(body).sort()).toEqual(
          [
            'durationSeconds',
            'projectId',
            'scenarioId',
            'scenarioVersionId',
            'seed',
            'telemetry',
          ].sort(),
        );
      }),
    );
  });

  it('Property 58: the control is enabled only when every precondition holds', () => {
    // Validates: Requirements 30.2, 30.3, 30.4
    const gate = fc.constantFrom(
      null,
      { visible: false, enabled: false },
      { visible: true, enabled: true, scenarioVersionId: 'v000001' },
      { visible: true, enabled: false, reason: 'UNSAVED_CHANGES' },
      { visible: true, enabled: false, reason: 'VALIDATION_ERRORS' },
    ) as fc.Arbitrary<SimulateInputs['gate']>;
    const inputs = fc.record({
      mode: fc.constantFrom('picker', 'version', 'area'),
      loadReady: fc.boolean(),
      version: fc.constantFrom(
        null,
        { versionId: 'v000001', demandRevisionId: 'demand-test0001' },
        { versionId: 'v000001', demandRevisionId: '' },
      ),
      gate,
      canRun: fc.boolean(),
      canSave: fc.boolean(),
      previewOpen: fc.boolean(),
      validationErrors: fc.integer({ min: 0, max: 3 }),
      saveInFlight: fc.boolean(),
      runInFlight: fc.boolean(),
    }) as fc.Arbitrary<SimulateInputs>;
    fc.assert(
      fc.property(inputs, (i) => {
        const c = deriveSimulateControl(i);
        const shown =
          i.canRun &&
          i.mode === 'version' &&
          i.loadReady &&
          i.version !== null &&
          i.gate?.visible === true;
        expect(c.kind === 'hidden').toBe(!shown);
        if (c.kind !== 'enabled') return;
        expect(i.version?.demandRevisionId).not.toBe('');
        expect(i.previewOpen || i.saveInFlight || i.runInFlight).toBe(false);
        if (c.mode === 'run') expect(i.gate?.enabled).toBe(true);
        else {
          expect(i.gate?.reason).toBe('UNSAVED_CHANGES');
          expect(i.validationErrors).toBe(0);
          expect(i.canSave).toBe(true);
        }
      }),
    );
  });

  it('targets the live run route of the shell (30.7)', () => {
    expect(liveRunPath('prj-test0001', 'run-01abc')).toBe(
      '/projects/prj-test0001/runs/run-01abc/live',
    );
  });

  it('maps run failures to copy and retry (30.8, 30.9)', () => {
    expect(
      simulateErrorView(
        clientError('RATE_LIMITED', 'The daily run limit was reached. Try again tomorrow.'),
      ),
    ).toEqual({
      messageKey: 'editor.simulate.error.limitDaily',
      retry: false,
    });
    expect(
      simulateErrorView(
        clientError('RATE_LIMITED', 'Too many runs are active right now. Try again later.'),
      ),
    ).toEqual({
      messageKey: 'editor.simulate.error.limitActive',
      retry: true,
    });
    expect(simulateErrorView(clientError('SERVICE_UNAVAILABLE', 'x'))).toEqual({
      messageKey: 'editor.simulate.error.unavailable',
      retry: true,
    });
    expect(simulateErrorView(clientError('NETWORK_REVISION_MISMATCH')).messageKey).toBe(
      'editor.simulate.error.mismatch',
    );
    expect(
      simulateErrorView(
        clientError('VALIDATION_ERROR', '', [
          { path: '/durationSeconds', code: 'OUT_OF_RANGE', message: 'x' },
        ]),
      ).messageKey,
    ).toBe('editor.simulate.error.duration');
    expect(
      simulateErrorView(
        clientError('VALIDATION_ERROR', 'The scenario version is not ready to run.'),
      ).messageKey,
    ).toBe('editor.simulate.error.notReady');
    expect(simulateErrorView(clientError('FORBIDDEN')).messageKey).toBeNull();
  });
});
