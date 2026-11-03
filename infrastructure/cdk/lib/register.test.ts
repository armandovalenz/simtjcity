import { describe, expect, it } from 'vitest';

import {
  PLATFORM,
  REGISTER_COLUMNS,
  REGISTER_STATUSES,
  RegisterFormatError,
  checkRegisterLinks,
  parseRegister,
  renderRegister,
  type RegisterRow,
} from './register.js';

const ir001: RegisterRow = {
  requestId: 'IR-001',
  requestingSpec: 'geospatial-persistence',
  resources: 'Pre_Token_Trigger function',
  permissions: 'own logs only',
  status: 'ACCEPTED',
  pr: '—',
};

const ir002: RegisterRow = {
  requestId: 'IR-002',
  requestingSpec: 'simulation-lifecycle',
  resources: 'Run machine, run routes',
  permissions: 'per permission table',
  status: 'IMPLEMENTED',
  pr: '#42',
};

const sampleRows: RegisterRow[] = [ir001, ir002];

/** Build a register with a header/separator plus the given raw body lines. */
function withBody(...bodyLines: string[]): string {
  const header = `| ${REGISTER_COLUMNS.join(' | ')} |`;
  const separator = '|---|---|---|---|---|---|';
  return [header, separator, ...bodyLines, ''].join('\n');
}

/** Parse and capture the thrown error, asserting it is a RegisterFormatError. */
function catchParse(markdown: string): RegisterFormatError {
  try {
    parseRegister(markdown);
  } catch (e) {
    if (e instanceof RegisterFormatError) return e;
    throw e;
  }
  throw new Error('expected parseRegister to throw');
}

describe('parseRegister', () => {
  it('parses a well-formed table into typed rows (happy path)', () => {
    expect(parseRegister(renderRegister(sampleRows))).toEqual(sampleRows);
  });

  it('skips prose and headings before the header row', () => {
    const md = `# Request_Register\n\nSome intro prose.\n\n${renderRegister(sampleRows)}`;
    expect(parseRegister(md)).toEqual(sampleRows);
  });

  it('stops at a blank line after the body', () => {
    const md = `${renderRegister(sampleRows)}\nTrailing prose after a blank line.\n`;
    expect(parseRegister(md)).toEqual(sampleRows);
  });

  it('accepts an empty body (header and separator only)', () => {
    expect(parseRegister(renderRegister([]))).toEqual([]);
  });

  it('throws when there is no table header', () => {
    expect(() => parseRegister('just prose, no table\n')).toThrow(RegisterFormatError);
  });

  it('throws when the header columns are wrong', () => {
    const md = '| id | spec | x | y | status | pr |\n|---|---|---|---|---|---|\n';
    expect(catchParse(md).reason).toMatch(/header must be exactly/);
  });

  it('throws when the separator row is missing', () => {
    const md = `| ${REGISTER_COLUMNS.join(' | ')} |\n| IR-001 | a | b | c | ACCEPTED | — |\n`;
    expect(catchParse(md).reason).toMatch(/separator/);
  });

  it('throws on a row with the wrong column count', () => {
    const md = withBody('| IR-001 | a | b | ACCEPTED | — |');
    expect(catchParse(md).reason).toMatch(/must have 6 columns/);
  });

  it('throws on a malformed requestId', () => {
    const md = withBody('| IR-1 | a | b | c | ACCEPTED | — |');
    expect(catchParse(md).reason).toMatch(/IR-NNN/);
  });

  it('throws on a duplicate/out-of-sequence requestId', () => {
    const md = withBody(
      '| IR-001 | a | b | c | ACCEPTED | — |',
      '| IR-001 | a | b | c | ACCEPTED | — |',
    );
    // The second IR-001 trips the gap check (expected IR-002) first; either
    // way it is a RegisterFormatError at that line.
    expect(() => parseRegister(md)).toThrow(RegisterFormatError);
  });

  it('throws on a gap in the IR-NNN sequence', () => {
    const md = withBody(
      '| IR-001 | a | b | c | ACCEPTED | — |',
      '| IR-003 | a | b | c | ACCEPTED | — |',
    );
    expect(catchParse(md).reason).toMatch(/gap/);
  });

  it('throws when the first id is not IR-001', () => {
    const md = withBody('| IR-002 | a | b | c | ACCEPTED | — |');
    expect(catchParse(md).reason).toMatch(/gap/);
  });

  it('throws on an unknown status', () => {
    const md = withBody('| IR-001 | a | b | c | PENDING | — |');
    expect(catchParse(md).reason).toMatch(/unknown status/);
  });

  it('throws on a malformed pr cell', () => {
    const md = withBody('| IR-001 | a | b | c | ACCEPTED | 42 |');
    expect(catchParse(md).reason).toMatch(/pr must be/);
  });

  it('accepts "—" and "#<n>" as pr values', () => {
    const md = renderRegister([
      { ...ir001, pr: '—' },
      { ...ir002, pr: '#7' },
    ]);
    const parsed = parseRegister(md);
    expect(parsed.map((r) => r.pr)).toEqual(['—', '#7']);
  });

  it('accepts every status in the five-value set', () => {
    const rows: RegisterRow[] = REGISTER_STATUSES.map((status, i) => ({
      requestId: `IR-${String(i + 1).padStart(3, '0')}`,
      requestingSpec: 'spec',
      resources: 'r',
      permissions: 'p',
      status,
      pr: '—',
    }));
    expect(parseRegister(renderRegister(rows))).toEqual(rows);
  });

  it('records the offending line number in the error', () => {
    const md = withBody(
      '| IR-001 | a | b | c | ACCEPTED | — |',
      '| IR-002 | a | b | c | NOPE | — |',
    );
    // header (1), separator (2), IR-001 (3), IR-002 (4).
    expect(catchParse(md).line).toBe(4);
  });
});

describe('renderRegister', () => {
  it('round-trips through parseRegister', () => {
    expect(parseRegister(renderRegister(sampleRows))).toEqual(sampleRows);
  });

  it('emits the header and separator rows', () => {
    const lines = renderRegister([]).split('\n');
    expect(lines[0]).toBe(`| ${REGISTER_COLUMNS.join(' | ')} |`);
    expect(lines[1]).toBe('|---|---|---|---|---|---|');
  });

  it('rejects a cell containing a pipe', () => {
    const bad: RegisterRow = { ...ir001, resources: 'a | b' };
    expect(() => renderRegister([bad])).toThrow(/contains "\|"/);
  });

  it('rejects a cell containing a newline', () => {
    const bad: RegisterRow = { ...ir001, permissions: 'line1\nline2' };
    expect(() => renderRegister([bad])).toThrow(/newline/);
  });

  it('throws RegisterFormatError with line 0 for render defects', () => {
    const bad: RegisterRow = { ...ir001, resources: 'has | pipe' };
    let caught: RegisterFormatError | undefined;
    try {
      renderRegister([bad]);
    } catch (e) {
      if (e instanceof RegisterFormatError) caught = e;
      else throw e;
    }
    expect(caught?.line).toBe(0);
  });
});

describe('checkRegisterLinks', () => {
  it('returns an empty list when every reference links to a row', () => {
    expect(checkRegisterLinks(sampleRows, ['IR-001', 'IR-002'])).toEqual([]);
  });

  it('returns referenced ids that have no row, sorted', () => {
    expect(checkRegisterLinks(sampleRows, ['IR-005', 'IR-002', 'IR-003'])).toEqual([
      'IR-003',
      'IR-005',
    ]);
  });

  it('treats PLATFORM as always linked', () => {
    expect(checkRegisterLinks([], [PLATFORM])).toEqual([]);
    expect(checkRegisterLinks(sampleRows, ['PLATFORM', 'IR-001'])).toEqual([]);
  });

  it('de-duplicates missing ids', () => {
    expect(checkRegisterLinks(sampleRows, ['IR-009', 'IR-009'])).toEqual(['IR-009']);
  });

  it('returns an empty list for no references', () => {
    expect(checkRegisterLinks(sampleRows, [])).toEqual([]);
  });
});
