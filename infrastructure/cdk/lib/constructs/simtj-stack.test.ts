// Full construct unit tests for the SimtjStack base class (task 7.7).
//
// SimtjStack centralizes the three things every per-Environment stack needs and
// that credential-free synth requires:
//   1. the CloudFormation `env` (resolved region, account undefined at synth),
//      with the us-east-1 override path the Web_Cert_Stack uses;
//   2. the `simtj:owner-spec` provenance metadata the TagAspect reads;
//   3. a two-AZ `availabilityZones` override built from Fn::Select / Fn::GetAZs
//      so a Vpc never triggers an AZ context lookup.
//
// These assertions cover each of those guarantees directly on the stack object
// (env, metadata, AZ tokens). The aspect-applied tags and the AZ wiring under a
// real Vpc are exercised by the aspect/stack tests; here we pin the base class.

import { App } from 'aws-cdk-lib';
import { describe, expect, it } from 'vitest';

import cdkJson from '../../cdk.json' with { type: 'json' };
import { type ContextReader, type InfraConfig, loadConfig } from '../config.js';
import { OWNER_SPEC_METADATA_KEY, SimtjStack } from './simtj-stack.js';

const COMMITTED = (cdkJson as { context: { environments: Record<string, unknown> } }).context
  .environments;

function reader(top: Record<string, unknown>): ContextReader {
  return {
    tryGetContext(key: string): unknown {
      if (key === 'environments') return COMMITTED;
      return top[key];
    },
  };
}

function configFor(env: 'dev' | 'demo'): InfraConfig {
  return loadConfig(reader({ env, region: 'us-west-2' }), {});
}

/** A trivial concrete subclass so we can instantiate the abstract base. */
class TestStack extends SimtjStack {}

describe('SimtjStack', () => {
  it('names the stack and sets the region from config, with an undefined account at synth', () => {
    const app = new App();
    const stack = new TestStack(app, 'SimTJ-Dev-Example', { config: configFor('dev') });

    expect(stack.stackName).toBe('SimTJ-Dev-Example');
    expect(stack.region).toBe('us-west-2');
    // No account resolved at synth → CDK uses the unresolved-account token, not
    // a concrete 12-digit id.
    expect(stack.account).not.toBe('123456789012');
    expect(stack.account).toMatch(/AWS::AccountId|Token/i);
  });

  it('takes the resolved region for both environments', () => {
    for (const env of ['dev', 'demo'] as const) {
      const app = new App();
      const stack = new TestStack(app, `SimTJ-${env === 'dev' ? 'Dev' : 'Demo'}-Example`, {
        config: configFor(env),
      });
      expect(stack.region).toBe('us-west-2');
    }
  });

  it('honours an explicit us-east-1 override for the Web_Cert_Stack case', () => {
    const app = new App();
    const stack = new TestStack(app, 'SimTJ-Dev-WebCert', {
      config: configFor('dev'),
      region: 'us-east-1',
    });

    // The override wins over the resolved region; every other stack takes the
    // config region (asserted above).
    expect(stack.region).toBe('us-east-1');
  });

  it('exposes exactly two AZs as Fn::Select over Fn::GetAZs (no AZ lookup)', () => {
    const app = new App();
    const stack = new TestStack(app, 'SimTJ-Dev-Network', { config: configFor('dev') });

    const zones = stack.availabilityZones;
    expect(zones).toHaveLength(2);
    zones.forEach((zone, index) => {
      expect(stack.resolve(zone)).toEqual({
        'Fn::Select': [index, { 'Fn::GetAZs': '' }],
      });
    });
  });

  it('records the owner-spec as construct metadata when given', () => {
    const app = new App();
    const stack = new TestStack(app, 'SimTJ-Dev-Simulation', {
      config: configFor('dev'),
      ownerSpec: 'simulation-lifecycle',
    });

    const entry = stack.node.metadata.find((m) => m.type === OWNER_SPEC_METADATA_KEY);
    expect(entry?.data).toBe('simulation-lifecycle');
    expect(stack.ownerSpec).toBe('simulation-lifecycle');
  });

  it('records no owner-spec metadata for a platform stack', () => {
    const app = new App();
    const stack = new TestStack(app, 'SimTJ-Dev-Storage', { config: configFor('dev') });

    const entry = stack.node.metadata.find((m) => m.type === OWNER_SPEC_METADATA_KEY);
    expect(entry).toBeUndefined();
    expect(stack.ownerSpec).toBeUndefined();
  });
});
