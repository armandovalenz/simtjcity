// PERFORMANCE.md check (task 22.5, requirements 6.3, 6.4, 14.19): the required sections exist and no
// hypothesis is marked "met" or "not met" without a recorded number, or on a software renderer.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const document = readFileSync(join(here, 'PERFORMANCE.md'), 'utf8');

const REQUIRED_HEADINGS = [
  '## Benchmark_Machine',
  '## Commands',
  '## Results: synthetic fixture',
  '## Results: committed real SUMO baseline',
  '## Hypotheses',
];
const MACHINE_FIELDS = ['CPU', 'GPU', 'RAM', 'OS', 'Browser', 'WebGL renderer', 'Viewport'];

function section(markdown: string, heading: string): string {
  const start = markdown.indexOf(heading);
  if (start < 0) return '';
  const rest = markdown.slice(start + heading.length);
  const next = rest.search(/\n## /);
  return next < 0 ? rest : rest.slice(0, next);
}

/** Rows of the hypotheses table whose status is a verdict. */
function verdictRows(markdown: string): Array<{ status: string; evidence: string }> {
  return section(markdown, '## Hypotheses')
    .split('\n')
    .filter((line) => line.startsWith('|') && !line.startsWith('|---'))
    .map((line) => line.split('|').map((cell) => cell.trim()))
    .filter((cells) => cells[2] === 'met' || cells[2] === 'not met')
    .map((cells) => ({ status: cells[2] as string, evidence: cells[3] ?? '' }));
}

const hasNumber = (text: string): boolean => /\d/.test(text);

describe('Feature: 3d-playback, PERFORMANCE.md', () => {
  it.each(REQUIRED_HEADINGS)('has the section %s (6.3)', (heading) => {
    expect(document).toContain(heading);
  });

  it('defines the Benchmark_Machine fields, the commit and the date (6.3)', () => {
    const machine = section(document, '## Benchmark_Machine');
    for (const field of MACHINE_FIELDS) expect(machine, field).toContain(field);
    expect(machine).toMatch(/Commit: `[0-9a-f]{7,40}`/);
    expect(machine).toMatch(/Date: \d{4}-\d{2}-\d{2}/);
    expect(machine).toContain('1,920 × 1,080 at device pixel ratio 1');
  });

  it('lists every hypothesis of the spec with a status (6.4)', () => {
    const table = section(document, '## Hypotheses');
    for (const name of [
      'fps p50 ≥ 30 at 300 vehicles',
      'fps p5 ≥ 20 at 300 vehicles',
      'with pedestrians on (A-33)',
      'First chunk ≤ 3 s',
      'Chunk decode ≤ 200 ms (A-07)',
      'PREFETCH_WINDOW_SECONDS',
      'CHUNK_CACHE_CAPACITY',
      'ENTRY_PITCH_DEGREES',
      'FPS_FALLBACK_THRESHOLD',
    ]) {
      expect(table, name).toContain(name);
    }
  });

  it('marks no hypothesis met or not met without a number (6.4)', () => {
    for (const row of verdictRows(document)) expect(hasNumber(row.evidence)).toBe(true);
  });

  it('marks no verdict while the recorded renderer is software (6.4)', () => {
    const software = /SwiftShader|llvmpipe|\*\*software\*\*/i.test(
      section(document, '## Benchmark_Machine'),
    );
    if (software) expect(verdictRows(document)).toEqual([]);
  });

  it('labels the synthetic fixture synthetic and the numbers as non-GPU (truthfulness)', () => {
    expect(section(document, '## Results: synthetic fixture')).toContain('SYNTHETIC');
    expect(document).toContain('not GPU numbers');
  });

  it('detects a verdict row without a number (invalid input)', () => {
    const sample = [
      '## Hypotheses',
      '',
      '| Hypothesis | Status | Evidence |',
      '|---|---|---|',
      '| fps p50 ≥ 30 | met | looked fine |',
    ].join('\n');
    const rows = verdictRows(sample);
    expect(rows).toHaveLength(1);
    expect(hasNumber(rows[0]?.evidence ?? '')).toBe(false);
  });

  it('has a pedestrian section and a lighting row, both marked not measured (23.18, 21.23)', () => {
    expect(document).toContain('### Ambient pedestrians (Requirement 23, A-33): not measured');
    expect(document).toContain('## Lighting and shadows (P2, not started)');
    const lighting = section(document, '## Lighting and shadows (P2, not started)');
    expect(lighting).toContain('not measured');
    expect(lighting).not.toMatch(/\| (met|not met) \|/);
  });

  it('has the Replay 2D section with its hypotheses and no verdict without a number (20.3, 20.5)', () => {
    const replay = section(document, '## Replay 2D');
    expect(replay).toContain('--view 2d');
    expect(replay).toContain('SYNTHETIC');
    for (const name of [
      'fps p50 ≥ 30 at 1,000 vehicles, icon mode',
      'fps p5 ≥ 20 at 1,000 vehicles, icon mode',
      'fps p50 ≥ 30 at 5,000 vehicles, circle mode',
    ]) {
      expect(replay, name).toContain(name);
    }
    const verdicts = replay
      .split('\n')
      .filter((line) => line.startsWith('|'))
      .map((line) => line.split('|').map((cell) => cell.trim()))
      .filter((cells) => cells[2] === 'met' || cells[2] === 'not met');
    for (const cells of verdicts) expect(hasNumber(cells[3] ?? '')).toBe(true);
    // No capacity claim without a recorded number.
    if (verdicts.length === 0) expect(replay).toContain('states no vehicle capacity');
  });
});
