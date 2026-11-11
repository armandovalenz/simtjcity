import { describe, expect, it } from 'vitest';
import { checkPhysicalName, envPrefix, lowerPrefix, runtimePrefix, stackName } from './naming.js';

describe('naming prefixes', () => {
  it('builds the mixed-case Env_Prefix', () => {
    expect(envPrefix('dev')).toBe('SimTJ-Dev-');
    expect(envPrefix('demo')).toBe('SimTJ-Demo-');
  });

  it('builds the lowercase prefix', () => {
    expect(lowerPrefix('dev')).toBe('simtj-dev-');
    expect(lowerPrefix('demo')).toBe('simtj-demo-');
  });

  it('builds the underscore runtime prefix', () => {
    expect(runtimePrefix('dev')).toBe('simtj_dev_');
    expect(runtimePrefix('demo')).toBe('simtj_demo_');
  });

  it('builds a stack name from the Env_Prefix', () => {
    expect(stackName('dev', 'Metadata')).toBe('SimTJ-Dev-Metadata');
    expect(stackName('demo', 'Api')).toBe('SimTJ-Demo-Api');
  });
});

describe('checkPhysicalName', () => {
  it('accepts a correctly prefixed stack and mixed-case name', () => {
    expect(checkPhysicalName('stack', 'SimTJ-Dev-Metadata', 'dev')).toBe('SimTJ-Dev-Metadata');
    expect(checkPhysicalName('mixedCase', 'SimTJ-Demo-Projects', 'demo')).toBe(
      'SimTJ-Demo-Projects',
    );
  });

  it('accepts a correctly prefixed lowercase name', () => {
    expect(checkPhysicalName('lowercase', 'simtj-dev-artifacts', 'dev')).toBe(
      'simtj-dev-artifacts',
    );
  });

  it('accepts a valid AgentCore runtime name', () => {
    expect(checkPhysicalName('agentCoreRuntime', 'simtj_dev_planning', 'dev')).toBe(
      'simtj_dev_planning',
    );
  });

  it('rejects a mixed-case name with the wrong Environment prefix', () => {
    expect(() => checkPhysicalName('mixedCase', 'SimTJ-Demo-Projects', 'dev')).toThrow(RangeError);
  });

  it('rejects a lowercase name missing the lower prefix', () => {
    expect(() => checkPhysicalName('lowercase', 'SimTJ-Dev-artifacts', 'dev')).toThrow(RangeError);
  });

  it('rejects a runtime name containing a hyphen', () => {
    expect(() => checkPhysicalName('agentCoreRuntime', 'simtj_dev_planning-x', 'dev')).toThrow(
      /hyphen/,
    );
  });

  it('rejects a runtime name longer than 48 characters', () => {
    const tooLong = `simtj_dev_${'a'.repeat(48)}`;
    expect(() => checkPhysicalName('agentCoreRuntime', tooLong, 'dev')).toThrow(RangeError);
  });
});
