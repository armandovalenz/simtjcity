import { describe, expect, it } from 'vitest';
import { assertDiscriminatorsKept } from './discriminator-guard.js';
import { GenerationError } from './json-schema.js';

const BUNDLE_WITH_UNION = JSON.stringify({
  $defs: { Op: { oneOf: [], discriminator: { propertyName: 'type' } } },
});
const BUNDLE_WITHOUT_UNION = JSON.stringify({ $defs: { Name: { type: 'string' } } });

describe('assertDiscriminatorsKept (R-02)', () => {
  it('fails generation when a discriminated union comes out as a plain union', () => {
    const models = 'type Op = Annotated[OpA | OpB, Field(max_length=2)]\n';
    expect(() => {
      assertDiscriminatorsKept(BUNDLE_WITH_UNION, models);
    }).toThrow(GenerationError);
    expect(() => {
      assertDiscriminatorsKept(BUNDLE_WITH_UNION, models);
    }).toThrow(/GEN-PYMODELS .*discriminator keyword \(R-02\)/);
  });

  it('passes when the generator emits Field(discriminator=...)', () => {
    const models = 'type Op = Annotated[OpA | OpB, Field(discriminator="type")]\n';
    expect(() => {
      assertDiscriminatorsKept(BUNDLE_WITH_UNION, models);
    }).not.toThrow();
  });

  it('passes when the bundle has no discriminated union', () => {
    expect(() => {
      assertDiscriminatorsKept(BUNDLE_WITHOUT_UNION, 'class A: ...\n');
    }).not.toThrow();
  });
});
