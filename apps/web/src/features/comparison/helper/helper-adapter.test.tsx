// The comparison feature's Spín adapter (spin-agent-delegation 4.2): the Helper context a comparison
// registers, and the link an evaluation result opens, under the shell's real HelperBridge.
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { HelperBridgeProvider, createHelperBridge } from '../../../shared/helper';
import { comparableFixture } from '../testing/fixtures';
import { ComparisonHelperAdapter } from './helper-adapter';
import { comparisonPath, deriveComparisonHelperContext } from './helper-adapter-logic';

describe('deriveComparisonHelperContext', () => {
  it('uses the candidate run with its scenario, version and network revision from provenance', () => {
    const result = comparableFixture();
    const candidate = result.provenance.find((p) => p.runId === result.comparisonRunIds[0]);
    expect(candidate?.role).toBe('CANDIDATE');
    expect(deriveComparisonHelperContext(result)).toEqual({
      scenarioId: candidate?.scenarioId,
      scenarioVersionId: candidate?.scenarioVersionId,
      runId: candidate?.runId,
      networkRevisionId: candidate?.networkRevisionId,
    });
  });

  it('is null when provenance has no candidate', () => {
    const result = comparableFixture();
    expect(
      deriveComparisonHelperContext({
        ...result,
        provenance: result.provenance.filter((p) => p.role === 'BASELINE'),
      }),
    ).toBeNull();
  });
});

describe('comparisonPath', () => {
  it('builds the detail route and encodes both ids', () => {
    expect(comparisonPath('prj-1', 'cmp-1')).toBe('/projects/prj-1/comparisons/cmp-1');
    expect(comparisonPath('a/b', 'c d')).toBe('/projects/a%2Fb/comparisons/c%20d');
  });
});

describe('ComparisonHelperAdapter', () => {
  it('registers the comparison context and the evaluation link, and drops both on unmount', () => {
    const result = comparableFixture();
    const bridge = createHelperBridge();
    const { unmount } = render(
      <HelperBridgeProvider bridge={bridge}>
        <ComparisonHelperAdapter projectId="prj-1" result={result} />
      </HelperBridgeProvider>,
    );
    const expected = deriveComparisonHelperContext(result);
    expect(bridge.snapshot()).toMatchObject(expected ?? {});
    expect(
      bridge.delegationResultHref({
        target: 'evaluation',
        requestId: 'req-1',
        comparisonId: result.comparisonId,
      }),
    ).toBe(`/projects/prj-1/comparisons/${result.comparisonId}`);
    // A planning result is the editor's, and an unknown comparison has no link.
    expect(bridge.delegationResultHref({ target: 'planning', requestId: 'req-1' })).toBeNull();
    expect(bridge.delegationResultHref({ target: 'evaluation', requestId: 'req-1' })).toBeNull();
    unmount();
    expect(bridge.snapshot()).toEqual({});
    expect(
      bridge.delegationResultHref({ target: 'evaluation', requestId: 'r', comparisonId: 'c' }),
    ).toBeNull();
  });

  it('renders and registers nothing without a bridge', () => {
    const { container } = render(
      <ComparisonHelperAdapter projectId="prj-1" result={comparableFixture()} />,
    );
    expect(container.innerHTML).toBe('');
  });
});
