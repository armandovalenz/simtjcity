import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { requirementDefsArb } from '../testing-arbitraries.js';
import { parseRequirementHeadings } from './requirements.js';

describe('Feature: integrated-e2e', () => {
  it('Property 16: Requirement heading round trip (Validates: Requirements 10.1)', () => {
    // Feature: integrated-e2e, Property 16: Requirement heading round trip
    // @req REQ-INTEGRATED-E2E-10
    fc.assert(
      fc.property(requirementDefsArb, (defs) => {
        const text = defs.map((d, i) => `### Requirement ${String(i + 1)}: ${d.title} (${d.id}, ${String(d.priority)})\n\nBody.\n`).join('\n');
        const parsed = parseRequirementHeadings('s', 'f', text);
        expect(parsed.map((p) => [p.id, p.priority, p.title])).toEqual(defs.map((d) => [d.id, d.priority, d.title]));
        // non-headings never match
        expect(parseRequirementHeadings('s', 'f', defs.map((d) => `## Requirement 1: ${d.title} (${d.id}, P0)`).join('\n'))).toEqual([]);
      }),
    );
  });
});
