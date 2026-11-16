// `lib/stacks/images-stack.test.ts` — Template.fromStack suite for the
// Images_Stack (`SimTJ-<Env>-Images`, IS-6): the three ECR repositories.
import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import cdkJson from '../../cdk.json' with { type: 'json' };
import { loadConfig, type ContextReader, type InfraConfig } from '../config.js';
import { ImagesStack } from './images-stack.js';

type Env = 'dev' | 'demo';
const ENVS = ['dev', 'demo'] as const;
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
function configFor(env: Env): InfraConfig {
  return loadConfig(reader({ env, region: 'us-west-2' }), {});
}
function stackFor(env: Env): ImagesStack {
  const config = configFor(env);
  return new ImagesStack(new App(), `${config.envPrefix}Images`, { config });
}
function templateFor(env: Env): Template {
  return Template.fromStack(stackFor(env));
}

describe('Feature: infrastructure-security — Images_Stack (IS-6)', () => {
  it('names the stack SimTJ-Dev-Images / SimTJ-Demo-Images', () => {
    expect(stackFor('dev').stackName).toBe('SimTJ-Dev-Images');
    expect(stackFor('demo').stackName).toBe('SimTJ-Demo-Images');
  });
  it.each(ENVS)('creates exactly the three repositories with the existing names in %s', (env) => {
    const template = templateFor(env);
    template.resourceCountIs('AWS::ECR::Repository', 3);
    const names = Object.values(template.findResources('AWS::ECR::Repository'))
      .map((r) => (r as { Properties: { RepositoryName: string } }).Properties.RepositoryName)
      .sort();
    expect(names).toEqual([
      `simtj-${env}-evaluation`,
      `simtj-${env}-planning`,
      `simtj-${env}-sumo-runner`,
    ]);
  });
  it.each(ENVS)('makes every repository IMMUTABLE, scan on push, keep 10 in %s', (env) => {
    for (const repo of Object.values(templateFor(env).findResources('AWS::ECR::Repository'))) {
      const props = (repo as { Properties: Record<string, unknown> }).Properties;
      expect(props['ImageTagMutability']).toBe('IMMUTABLE');
      expect((props['ImageScanningConfiguration'] as { ScanOnPush?: boolean }).ScanOnPush).toBe(
        true,
      );
      const text = (props['LifecyclePolicy'] as { LifecyclePolicyText?: string })
        .LifecyclePolicyText;
      expect(text).toContain('"countNumber":10');
      expect(text).toContain('"countType":"imageCountMoreThan"');
    }
  });
  it.each(ENVS)('retains every repository and never empties it on delete in %s', (env) => {
    for (const repo of Object.values(templateFor(env).findResources('AWS::ECR::Repository'))) {
      const r = repo as {
        DeletionPolicy?: string;
        UpdateReplacePolicy?: string;
        Properties: { EmptyOnDelete?: boolean };
      };
      expect(r.DeletionPolicy).toBe('Retain');
      expect(r.UpdateReplacePolicy).toBe('Retain');
      expect(r.Properties.EmptyOnDelete).not.toBe(true);
    }
  });
  it.each(ENVS)('creates no IAM resource in %s', (env) => {
    const template = templateFor(env);
    template.resourceCountIs('AWS::IAM::Role', 0);
    template.resourceCountIs('AWS::IAM::Policy', 0);
  });
});
