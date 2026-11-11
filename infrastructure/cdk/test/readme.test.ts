// `test/readme.test.ts` — infrastructure README structure audit, task 27.3.
//
// Pure file-read audit of `infrastructure/cdk/README.md`: required `##`
// sections, the Bedrock access command with a confirmation date field, and a
// Measured section that records nothing as measured until a human-approved
// deploy. Deterministic, no AWS credentials. Does not edit the README.
//
// _Requirements: 13.9, 14.28, 20.12_

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const README_PATH = join(TEST_DIR, '..', 'README.md');
const readme = readFileSync(README_PATH, 'utf8');

const REQUIRED_SECTIONS = [
  'Overview',
  'Commands',
  'Deploy prerequisites',
  'First-deploy sequence',
  'Measured',
] as const;

/** Body of a `##` section, up to the next `##` heading or end of file. */
function sectionBody(md: string, title: string): string {
  const lines = md.split('\n');
  const start = lines.findIndex((l) => l.trim() === `## ${title}`);
  if (start === -1) return '';
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => /^## /.test(l));
  return (end === -1 ? rest : rest.slice(0, end)).join('\n');
}

describe('infrastructure README', () => {
  it.each(REQUIRED_SECTIONS)('has a "## %s" section', (title) => {
    const headings = [...readme.matchAll(/^## (.+)$/gm)].map((m) => (m[1] ?? '').trim());
    expect(headings).toContain(title);
  });

  it('documents the Bedrock access check command', () => {
    expect(readme).toContain('aws bedrock list-inference-profiles');
  });

  it('has a "Confirmed on:" date field', () => {
    expect(readme).toContain('Confirmed on:');
  });

  describe('Measured section', () => {
    const measured = sectionBody(readme, 'Measured');
    const rows = measured
      .split('\n')
      .filter((l) => l.startsWith('|'))
      .slice(2) // header + separator
      .map((l) =>
        l
          .split('|')
          .slice(1, -1)
          .map((c) => c.trim()),
      );

    const targets = [
      { name: 'Pre_Token_Trigger p95', match: /Pre_Token_Trigger p95/i },
      { name: 'synth duration', match: /synth.*duration|duration.*synth/i },
      { name: 'first-month cost', match: /first-month cost/i },
    ];

    it.each(targets)('marks $name as "not measured"', ({ match }) => {
      const row = rows.find((cells) => match.test(cells[0] ?? ''));
      expect(row, 'row present').toBeDefined();
      expect(row?.at(-1) ?? '').toMatch(/not measured/i);
    });

    it('records no concrete value, date or environment in any row', () => {
      expect(rows.length).toBeGreaterThanOrEqual(3);
      for (const cells of rows) {
        // Value, Date, Environment columns stay placeholders.
        for (const cell of cells.slice(1, 4)) {
          expect(cell).toBe('—');
        }
      }
    });

    it('contains no currency amounts', () => {
      expect(measured).not.toMatch(/\$\s?\d|\bUSD\s?\d|\d\s?USD\b/i);
    });
  });
});
