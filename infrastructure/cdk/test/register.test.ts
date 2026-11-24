// `test/register.test.ts` — the Request_Register, as committed, links every
// permission grant (infrastructure-security task 26.2).
//
// The committed `REQUESTS.md` is the single Request_Register table (23 rows,
// `IR-001`..`IR-024`; IR-001..IR-020 were written in task 26.1, IR-021..IR-024 in wave 4). This suite reads it from disk,
// parses it with `parseRegister`, and proves the two promises the design and
// Requirements 19.1 / 19.5 make about it:
//
//   - the file parses as a well-formed, gap-free register (19.1); and
//   - every `requestId` that any `PERMISSIONS` entry references (every
//     `ComponentFunction`/Component_Role carries one) has a row — the
//     `REGISTERED` link check, `checkRegisterLinks`, returns `[]` (19.5). The
//     `PLATFORM` sentinel needs no row and is excluded.
//
// It also pins the four specific rows the task names, so a future edit that
// guts their prose or flips IR-014 to BLOCKED fails here. The test is pure and
// credential-free: a file read plus a parse, no AWS and no synth.
//
// _Requirements: 19.1, 19.5, 20.2, 22.10_

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { PERMISSIONS } from '../lib/permissions.js';
import { checkRegisterLinks, parseRegister, PLATFORM, type RegisterRow } from '../lib/register.js';

// `test/` sits at infrastructure/cdk/test/, so the committed register is one
// directory up at infrastructure/cdk/REQUESTS.md.
const REQUESTS_PATH = fileURLToPath(new URL('../REQUESTS.md', import.meta.url));
const REQUESTS_MD = readFileSync(REQUESTS_PATH, 'utf8');

/** The parsed register, shared by every assertion below. */
const ROWS: RegisterRow[] = parseRegister(REQUESTS_MD);

/** Find the one row with `id`, or fail loudly if the register lost it. */
function row(id: string): RegisterRow {
  const found = ROWS.find((r) => r.requestId === id);
  if (found === undefined) {
    throw new Error(`REQUESTS.md has no row ${id}`);
  }
  return found;
}

/**
 * Every distinct `requestId` any `PERMISSIONS` entry references, minus the
 * `PLATFORM` sentinel (which is always treated as linked and needs no row).
 * These are exactly the ids that must resolve to a register row for synth to
 * accept the permission table (19.5).
 */
const REFERENCED_REQUEST_IDS: string[] = [...new Set(PERMISSIONS.map((entry) => entry.requestId))]
  .filter((id) => id !== PLATFORM)
  .sort();

describe('REQUESTS.md parses as a well-formed register (19.1)', () => {
  it('parses without throwing', () => {
    expect(() => parseRegister(REQUESTS_MD)).not.toThrow();
  });

  it('is the gap-free IR-001..IR-044 sequence', () => {
    // parseRegister already enforces the gap-free IR-NNN order; pin the shape so
    // a dropped or added row is caught here too.
    expect(ROWS).toHaveLength(44);
    expect(ROWS[0]?.requestId).toBe('IR-001');
    expect(ROWS.at(-1)?.requestId).toBe('IR-044');
    expect(ROWS.map((r) => r.requestId)).toEqual(
      Array.from({ length: 44 }, (_, i) => `IR-${String(i + 1).padStart(3, '0')}`),
    );
  });
});

describe('every PERMISSIONS requestId has a register row (19.5)', () => {
  it('references at least one non-PLATFORM requestId', () => {
    // Guard the assertion below against an empty input silently passing.
    expect(REFERENCED_REQUEST_IDS.length).toBeGreaterThan(0);
  });

  it('checkRegisterLinks reports no missing ids', () => {
    // The direction that matters: every referenced requestId ∈ register ids. An
    // unreferenced row (IR-002/017/018/020 exist for the gap-free sequence) is
    // allowed; a referenced-but-unrowed id must fail.
    const missing = checkRegisterLinks(ROWS, REFERENCED_REQUEST_IDS);
    expect(missing).toEqual([]);
  });
});

describe('specific rows the task pins', () => {
  it('IR-001 is geospatial-persistence and names the Pre_Token_Trigger (20.2)', () => {
    const ir001 = row('IR-001');
    expect(ir001.requestingSpec).toBe('geospatial-persistence');
    const prose = `${ir001.resources} ${ir001.permissions}`;
    expect(prose).toMatch(/pre-token|Pre_Token_Trigger/i);
  });

  it('IR-019 is geospatial-persistence and names both deletion functions and the delete route (22.10)', () => {
    const ir019 = row('IR-019');
    expect(ir019.requestingSpec).toBe('geospatial-persistence');
    const prose = `${ir019.resources} ${ir019.permissions}`;
    expect(prose).toContain('project-delete-api');
    expect(prose).toContain('project-delete-worker');
    expect(prose).toContain('DELETE /projects/{projectId}');
  });

  it('IR-012 names SR-13 and SR-14', () => {
    const ir012 = row('IR-012');
    const prose = `${ir012.resources} ${ir012.permissions}`;
    expect(prose).toContain('SR-13');
    expect(prose).toContain('SR-14');
  });

  it('IR-014 is not BLOCKED and names GSI1', () => {
    const ir014 = row('IR-014');
    expect(ir014.status).not.toBe('BLOCKED');
    const prose = `${ir014.resources} ${ir014.permissions}`;
    expect(prose).toContain('GSI1');
  });
});
