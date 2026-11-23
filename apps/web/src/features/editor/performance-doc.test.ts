// @vitest-environment node
// Task 20.2: PERFORMANCE.md keeps every target a hypothesis until a measured value sits beside it,
// and every measured row names its date, browser, hardware, commit SHA and feature counts
// (Requirements 14.2, 14.3).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const DOC = readFileSync(new URL('./PERFORMANCE.md', import.meta.url), 'utf8');

/** The rows of the table under a `## {heading}` section, as arrays of trimmed cells. */
export function tableRows(doc: string, heading: string): string[][] {
  const start = doc.indexOf(`## ${heading}`);
  if (start === -1) return [];
  const rest = doc.slice(start + heading.length + 3);
  const end = rest.search(/\n## /);
  const section = end === -1 ? rest : rest.slice(0, end);
  return section
    .split('\n')
    .filter((line) => line.startsWith('|'))
    .slice(2)
    .map((line) =>
      line
        .split('|')
        .slice(1, -1)
        .map((c) => c.trim()),
    );
}

const MEASURED = /\d/;

export function targetProblems(rows: string[][]): string[] {
  return rows.flatMap(([target = '', , value = '', status = '']) => {
    const measured = MEASURED.test(value) && !/not measured/i.test(value);
    return measured || /hypothesis/i.test(status)
      ? []
      : [`target "${target}" has no measured value and is not labeled hypothesis`];
  });
}

export function measuredProblems(rows: string[][]): string[] {
  const names = ['value', 'date', 'browser', 'hardware', 'commit SHA', 'feature counts'];
  return rows.flatMap((row) => {
    const [measurement = '', ...cells] = row;
    return names.flatMap((name, i) =>
      (cells[i] ?? '') === '' ? [`"${measurement}" lacks ${name}`] : [],
    );
  });
}

describe('Feature: 2d-editor PERFORMANCE.md (14.2, 14.3)', () => {
  it('labels every unmeasured target a hypothesis', () => {
    const rows = tableRows(DOC, 'Targets');
    expect(rows.length).toBeGreaterThanOrEqual(3);
    for (const target of ['1,500 ms', '100 ms', '300 ms']) {
      expect(
        rows.some(([t = '']) => t.includes(target)),
        target,
      ).toBe(true);
    }
    expect(targetProblems(rows)).toEqual([]);
  });

  it('every measured row has date, browser, hardware, commit SHA and feature counts', () => {
    const rows = tableRows(DOC, 'Measured (test environments)');
    expect(rows.length).toBeGreaterThan(0);
    expect(measuredProblems(rows)).toEqual([]);
    for (const [, , date = ''] of rows) expect(date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('the checks catch a bad row', () => {
    expect(targetProblems([['First render ≤ 1,500 ms', 'x', 'not measured', '']])).toHaveLength(1);
    expect(measuredProblems([['Parse', '18 ms', '2026-11-09', '', 'M5', 'abc', '10']])).toEqual([
      '"Parse" lacks browser',
    ]);
  });
});
