// Full unit tests for the nag-suppression registry (task 7.7). Task 23.2
// finalizes the registry and writes the whole-app "zero unsuppressed errors"
// assertion across every real stack; these tests pin the registry structure and
// the A-11 CloudFront suppressions (CFR1/CFR2/CFR3), and that
// applyNagSuppressions registers exactly those entries on a Web stack and is a
// no-op for a stack with no registered entries.

import { App, Stack } from 'aws-cdk-lib';
import { NagSuppressions } from 'cdk-nag';
import { describe, expect, it, vi } from 'vitest';

import {
  NAG_SUPPRESSIONS,
  WEB_DISTRIBUTION_SUPPRESSIONS,
  applyNagSuppressions,
} from './nag-suppressions.js';

describe('NAG_SUPPRESSIONS registry', () => {
  it('carries a rule ID and a reason of at least 10 characters for every entry', () => {
    for (const set of Object.values(NAG_SUPPRESSIONS)) {
      for (const entry of set.stack ?? []) {
        expect(entry.id).toMatch(/^AwsSolutions-/);
        expect(entry.reason.length).toBeGreaterThanOrEqual(10);
      }
      for (const entry of set.paths ?? []) {
        expect(entry.id).toMatch(/^AwsSolutions-/);
        expect(entry.reason.length).toBeGreaterThanOrEqual(10);
        expect(entry.path.length).toBeGreaterThan(0);
      }
    }
  });

  it('includes exactly the A-11 CloudFront trio for the Web stack', () => {
    const ids = WEB_DISTRIBUTION_SUPPRESSIONS.map((s) => s.id);
    expect(ids).toEqual(['AwsSolutions-CFR1', 'AwsSolutions-CFR2', 'AwsSolutions-CFR3']);
    expect(NAG_SUPPRESSIONS['Web']?.stack).toEqual(WEB_DISTRIBUTION_SUPPRESSIONS);
  });
});

describe('applyNagSuppressions', () => {
  it('registers the CFR1/CFR2/CFR3 suppressions with reasons on a Web stack', () => {
    const app = new App();
    const web = new Stack(app, 'SimTJ-Dev-Web');

    const spy = vi.spyOn(NagSuppressions, 'addStackSuppressions');
    applyNagSuppressions(web);

    expect(spy).toHaveBeenCalledTimes(1);
    const entries = spy.mock.calls[0]?.[1] as { id: string; reason: string }[];
    const ids = entries.map((e) => e.id).sort();
    expect(ids).toEqual(['AwsSolutions-CFR1', 'AwsSolutions-CFR2', 'AwsSolutions-CFR3']);
    for (const entry of entries) {
      expect(entry.reason.length).toBeGreaterThanOrEqual(10);
    }
    spy.mockRestore();
  });

  it('applies the Web suppressions to both the dev and demo Web stacks (prefix-stripped key)', () => {
    for (const name of ['SimTJ-Dev-Web', 'SimTJ-Demo-Web'] as const) {
      const app = new App();
      const web = new Stack(app, name);
      const spy = vi.spyOn(NagSuppressions, 'addStackSuppressions');
      expect(() => {
        applyNagSuppressions(web);
      }).not.toThrow();
      expect(spy).toHaveBeenCalledTimes(1);
      spy.mockRestore();
    }
  });

  it('is a no-op for a stack with no registered suppressions', () => {
    const app = new App();
    const network = new Stack(app, 'SimTJ-Dev-Network');

    const spy = vi.spyOn(NagSuppressions, 'addStackSuppressions');
    expect(() => {
      applyNagSuppressions(network);
    }).not.toThrow();
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});
