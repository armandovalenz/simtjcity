// @vitest-environment node
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { LOCALES, translatorFor } from '../testing/i18n';
import { buildRunLabels, parseVersionNumber, runLabelFor, type RunRef } from './run-labels';

const runId = fc.stringMatching(/^run-[a-z0-9]{4,12}$/u);
const scenarioId = fc.stringMatching(/^scn-[a-z0-9]{4,12}$/u);
const versionNumber = fc.integer({ min: 1, max: 999_999 });
const versionId = (n: number): string => `v${String(n).padStart(6, '0')}`;
const scenarioName = fc.string({ minLength: 1, maxLength: 40 });

describe('Feature: scenario-comparison', () => {
  // Feature: scenario-comparison, Property 43: Run labels name the scenario and version, or keep the runId
  it('Property 43: Run labels name the scenario and version, or keep the runId (Validates: Requirements 18.1, 18.2)', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            runId,
            scenarioId,
            version: versionNumber,
            name: fc.option(scenarioName, { nil: undefined }),
            failed: fc.boolean(),
          }),
          { minLength: 1, maxLength: 5 },
        ),
        fc.constantFrom(...LOCALES),
        (runs, locale) => {
          const t = translatorFor(locale);
          const refs: RunRef[] = runs.map((r) => ({
            runId: r.runId,
            scenarioId: r.scenarioId,
            scenarioVersionId: versionId(r.version),
          }));
          // A name that is absent is still loading; `null` is a failed read.
          const names = new Map<string, string | null>();
          for (const r of runs) {
            if (names.has(r.scenarioId)) continue;
            if (r.failed) names.set(r.scenarioId, null);
            else if (r.name !== undefined) names.set(r.scenarioId, r.name);
          }
          const labels = buildRunLabels(refs, names, t);
          for (const ref of refs) {
            const label = labels.get(ref.runId);
            const name = names.get(ref.scenarioId) ?? null;
            const n = parseVersionNumber(ref.scenarioVersionId);
            expect(label?.runId).toBe(ref.runId);
            expect(label?.scenarioName).toBe(name);
            expect(label?.versionNumber).toBe(n);
            if (name === null) {
              expect(label?.label).toBe(ref.runId);
              expect(label?.named).toBe(false);
            } else {
              expect(label?.label).toBe(
                t('comparison.runLabel', { scenarioName: name, version: String(n) }),
              );
              expect(label?.named).toBe(true);
            }
          }
        },
      ),
    );
    // The version parse inverts the zero-padded form and rejects every other string.
    fc.assert(
      fc.property(versionNumber, (n) => {
        expect(parseVersionNumber(versionId(n))).toBe(n);
      }),
    );
    fc.assert(
      fc.property(fc.string({ maxLength: 12 }), (s) => {
        fc.pre(!/^v[0-9]{6}$/u.test(s));
        expect(parseVersionNumber(s)).toBeNull();
      }),
    );
  });

  it('parses the examples and falls back to the runId for v000000 and an unknown version', () => {
    expect(parseVersionNumber('v000003')).toBe(3);
    expect(parseVersionNumber('v120000')).toBe(120000);
    expect(parseVersionNumber('v000000')).toBeNull();
    expect(parseVersionNumber('v3')).toBeNull();
    const t = translatorFor('en-US');
    expect(
      runLabelFor(
        { runId: 'run-a1b2', scenarioName: 'Zona Río baseline', scenarioVersionId: 'v000003' },
        t,
      ).label,
    ).toBe('Zona Río baseline · v3');
    expect(
      runLabelFor({ runId: 'run-a1b2', scenarioName: 'Zona Río', scenarioVersionId: 'v000000' }, t)
        .label,
    ).toBe('run-a1b2');
    expect(
      runLabelFor({ runId: 'run-a1b2', scenarioName: null, scenarioVersionId: 'v000003' }, t).label,
    ).toBe('run-a1b2');
  });
});
