// EVIDENCE.md check (task 17.2, Requirement 12.7). A target row with no measured value must be
// labeled "hypothesis"; a measured row must carry a date, an environment, a commit SHA and a
// sample count. The checker is exercised on bad documents too, so it cannot pass vacuously.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const EVIDENCE = join(dirname(fileURLToPath(import.meta.url)), '..', 'EVIDENCE.md');
const HEADER = [
  'Measurement',
  'Target',
  'Date',
  'Environment',
  'Hardware',
  'Commit SHA',
  'Samples',
  'p50',
  'p95',
  'Cold starts',
  'Status',
] as const;

function cells(line: string): string[] {
  return line
    .trim()
    .replace(/^\||\|$/g, '')
    .split('|')
    .map((c) => c.trim());
}

/** Problems found in the evidence table; an empty list means the document passes. */
export function checkEvidenceDoc(markdown: string): string[] {
  const lines = markdown.split('\n');
  const headerAt = lines.findIndex((l) => l.startsWith('| Measurement'));
  if (headerAt < 0) return ['no evidence table found'];
  const header = cells(lines[headerAt] ?? '');
  const problems: string[] = [];
  for (const name of HEADER) {
    if (!header.includes(name)) problems.push(`missing column ${name}`);
  }
  const col = (row: string[], name: (typeof HEADER)[number]): string =>
    row[header.indexOf(name)] ?? '';
  let rows = 0;
  for (const line of lines.slice(headerAt + 2)) {
    if (!line.startsWith('|')) break;
    rows += 1;
    const row = cells(line);
    const label = col(row, 'Measurement');
    const measured = /^\d+(\.\d+)?\s*ms$/.test(col(row, 'p50'));
    if (!measured) {
      if (!/hypothesis/i.test(line))
        problems.push(`${label}: unmeasured row is not labeled hypothesis`);
      continue;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(col(row, 'Date'))) problems.push(`${label}: no date`);
    if (col(row, 'Environment') === '' || /^not measured$/i.test(col(row, 'Environment'))) {
      problems.push(`${label}: no environment`);
    }
    if (!/^[0-9a-f]{7,40}\b/.test(col(row, 'Commit SHA'))) problems.push(`${label}: no commit SHA`);
    if (!/^[1-9]\d*$/.test(col(row, 'Samples'))) problems.push(`${label}: no sample count`);
  }
  if (rows === 0) problems.push('the evidence table has no rows');
  return problems;
}

const HEAD = `| ${HEADER.join(' | ')} |\n|${HEADER.map(() => '---').join('|')}|\n`;
const row = (v: Record<(typeof HEADER)[number], string>): string =>
  `| ${HEADER.map((h) => v[h]).join(' | ')} |\n`;
const measured = {
  Measurement: 'x',
  Target: '2,000 ms',
  Date: '2026-11-10',
  Environment: 'local',
  Hardware: 'laptop',
  'Commit SHA': 'e3e398d',
  Samples: '20',
  p50: '49.2 ms',
  p95: '71.4 ms',
  'Cold starts': 'n/a',
  Status: 'measured',
} as const;

describe('Feature: scenario-comparison', () => {
  describe('EVIDENCE.md (12.7)', () => {
    it('the committed document passes', () => {
      expect(checkEvidenceDoc(readFileSync(EVIDENCE, 'utf8'))).toEqual([]);
    });

    it('accepts a complete measured row and a hypothesis row', () => {
      const doc =
        HEAD + row(measured) + row({ ...measured, p50: 'not measured', Status: 'hypothesis' });
      expect(checkEvidenceDoc(doc)).toEqual([]);
    });

    it('fails a target row with no measured value that is not labeled hypothesis', () => {
      const doc = HEAD + row({ ...measured, p50: 'not measured', Status: 'planned' });
      expect(checkEvidenceDoc(doc)).toEqual(['x: unmeasured row is not labeled hypothesis']);
    });

    it.each([
      ['Date', '', 'x: no date'],
      ['Environment', '', 'x: no environment'],
      ['Commit SHA', 'unknown', 'x: no commit SHA'],
      ['Samples', '0', 'x: no sample count'],
    ] as const)('fails a measured row without %s', (column, value, problem) => {
      expect(checkEvidenceDoc(HEAD + row({ ...measured, [column]: value }))).toEqual([problem]);
    });

    it('fails a document without a table', () => {
      expect(checkEvidenceDoc('# nothing')).toEqual(['no evidence table found']);
    });
  });
});
