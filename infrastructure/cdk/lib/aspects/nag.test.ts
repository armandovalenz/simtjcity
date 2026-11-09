// Full unit tests for the cdk-nag aspect wiring (task 7.7): applyNagChecks. The
// registry itself (applyNagSuppressions, the A-11 CFR1/2/3 entries) is pinned by
// the colocated nag-suppressions.test.ts; this file covers only the aspect
// side — that applyNagChecks adds the AwsSolutionsChecks rule pack across the
// app and drives the registry onto each child stack. Task 23.2 adds the
// whole-app "zero unsuppressed findings" synth assertion once the stacks exist.

import { App, Aspects, Stack } from 'aws-cdk-lib';
import { AwsSolutionsChecks, NagSuppressions } from 'cdk-nag';
import { describe, expect, it, vi } from 'vitest';

import { applyNagChecks } from './nag.js';

describe('applyNagChecks', () => {
  it('adds the AwsSolutionsChecks rule pack to the app', () => {
    const app = new App();
    new Stack(app, 'SimTJ-Dev-Network');

    applyNagChecks(app);

    const aspects = Aspects.of(app).all;
    const hasSolutionsChecks = aspects.some((a) => a instanceof AwsSolutionsChecks);
    expect(hasSolutionsChecks).toBe(true);
  });

  it('drives the registry suppressions onto each child stack that has them', () => {
    const app = new App();
    const web = new Stack(app, 'SimTJ-Dev-Web');
    const network = new Stack(app, 'SimTJ-Dev-Network');

    const spy = vi.spyOn(NagSuppressions, 'addStackSuppressions');
    applyNagChecks(app);

    // The Web stack picks up the CloudFront suppression set; the Network stack
    // has none registered, so it receives no stack-level suppressions.
    const suppressedStacks = spy.mock.calls.map((call) => call[0]);
    expect(suppressedStacks).toContain(web);
    expect(suppressedStacks).not.toContain(network);
    spy.mockRestore();
  });

  it('applies the rule pack without failing when there are no stacks', () => {
    const app = new App();
    expect(() => {
      applyNagChecks(app);
    }).not.toThrow();
  });
});
