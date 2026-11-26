// Test support: validates raw runtime response bytes with the REAL TypeScript contracts
// (packages/contracts/dist), exactly as services/api does: JSON.parse of the UTF-8 bytes, then
// ErrorEnvelopeSchema (strict) and HelperChatResponseSchema / HelperMemory*ResponseSchema.
// Not product code; never deployed.
// Request on stdin: { contractsUrl, cases: [{ name, bodyBase64 }] }.
// Output: [{ name, kind, valid, issues }] where kind is "envelope", "response" or "neither".
import { readFileSync } from 'node:fs';

const request = JSON.parse(readFileSync(0, 'utf8'));
const c = await import(request.contractsUrl);

const results = request.cases.map(({ name, bodyBase64 }) => {
  let value;
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from(bodyBase64, 'base64'));
    value = JSON.parse(text);
  } catch {
    return { name, kind: 'neither', valid: false, issues: ['not a single JSON document'] };
  }
  const envelope = c.ErrorEnvelopeSchema.safeParse(value);
  if (envelope.success) return { name, kind: 'envelope', valid: true, issues: [], code: value.code };
  const schemas = [
    ['HelperChatResponse', c.HelperChatResponseSchema],
    ['HelperMemoryListResponse', c.HelperMemoryListResponseSchema],
    ['HelperMemoryClearResponse', c.HelperMemoryClearResponseSchema],
  ];
  const issues = [];
  for (const [label, schema] of schemas) {
    const parsed = schema.safeParse(value);
    if (parsed.success) return { name, kind: 'response', valid: true, issues: [], schema: label };
    issues.push(
      `${label}: ` + parsed.error.issues.map((i) => `${i.path.join('/')}:${i.code}`).join(','),
    );
  }
  return { name, kind: 'neither', valid: false, issues };
});
process.stdout.write(JSON.stringify(results));
