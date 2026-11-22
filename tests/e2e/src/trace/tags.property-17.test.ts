import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { reqIdArb } from '../testing-arbitraries.js';
import { extractReqTags } from './tags.js';

const nameArb = fc.array(fc.constantFrom('opens', 'saves', 'blocks', 'shows'), { minLength: 1, maxLength: 3 }).map((w) => w.join(' '));

describe('Feature: integrated-e2e', () => {
  it('Property 17: Req_Tag extraction round trip (Validates: Requirements 10.2)', () => {
    // Feature: integrated-e2e, Property 17: Req_Tag extraction round trip
    // @req REQ-INTEGRATED-E2E-10
    fc.assert(
      fc.property(reqIdArb, nameArb, fc.constantFrom('comment', 'title', 'annotation', 'python'), (id, name, form) => {
        const text =
          form === 'comment' ? `// @req ${id}\nit('${name}', () => {});\n`
          : form === 'title' ? `test('${name} @req ${id}', async () => {});\n`
          : form === 'annotation' ? `test('${name}', { annotation: { type: 'req', description: '${id}' } }, async () => {});\n`
          : `# @req ${id}\ndef test_${name.replace(/ /g, '_')}():\n    pass\n`;
        const tags = extractReqTags('f.ts', text);
        expect(tags.map((t) => t.reqId)).toEqual([id]);
        expect(tags[0]?.testName).toBe(form === 'title' ? `${name} @req ${id}` : form === 'python' ? `test_${name.replace(/ /g, '_')}` : name);
      }),
    );
  });
  it('a tag with no following test has a null testName', () => {
    expect(extractReqTags('f.ts', '// @req REQ-X-01\n')[0]?.testName).toBeNull();
  });
});
