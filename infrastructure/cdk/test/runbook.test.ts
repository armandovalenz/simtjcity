// `test/runbook.test.ts` — SES_Runbook structure and command audit, task 27.3.
//
// The SES runbook (`docs/runbooks/ses-email.md`, written by task 27.2) is the
// manual, human-only procedure that stands up Amazon SES for the Cognito
// sign-in codes. Nothing in the deploy pipeline enforces its shape, so this
// suite is the guard that keeps it complete and in order: the eight `##`
// sections must exist in the documented sequence, the read-only and mutation
// `aws` commands an operator actually runs must be present verbatim, and the
// execution log must keep the first Admin's email OUT of git.
//
// This is a pure file-read + regex audit. It is deterministic and needs no AWS
// credentials: it only reads the committed markdown. It does NOT edit the doc —
// a missing section or command is a failing assertion the author must fix in
// the doc, not here.
//
// _Requirements: 13.9, 14.28, 20.12_

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

// From infrastructure/cdk/test/ the repo-root docs/ dir is three levels up:
// test/ → cdk/ → infrastructure/ → repo root, then docs/runbooks/ses-email.md.
const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const RUNBOOK_PATH = join(TEST_DIR, '..', '..', '..', 'docs', 'runbooks', 'ses-email.md');
const runbook = readFileSync(RUNBOOK_PATH, 'utf8');

/** The `##` headings (level-2 only) in document order, heading text trimmed. */
function sectionHeadings(md: string): string[] {
  const headings: string[] = [];
  const re = /^## (.+)$/gm;
  let m: RegExpExecArray | null;
  while ((m = re.exec(md)) !== null) {
    headings.push((m[1] ?? '').trim());
  }
  return headings;
}

describe('SES runbook (docs/runbooks/ses-email.md) exists and is readable', () => {
  it('resolves and has content', () => {
    expect(runbook.length).toBeGreaterThan(0);
    expect(runbook).toMatch(/SES email runbook/);
  });
});

describe('SES runbook has exactly eight `##` sections in the documented order', () => {
  // One stable keyword per section, in the required order (1→8). Matching on a
  // keyword rather than the full heading keeps the test robust to small wording
  // tweaks while still pinning the section identity and its position.
  const EXPECTED_ORDER: ReadonlyArray<[string, RegExp]> = [
    ['1. Pre-checks — before deploy', /Pre-checks/],
    ['2. Per-Environment cdk.json keys', /cdk\.json keys/],
    ['3. Post-deploy verification and DKIM SUCCESS', /DKIM SUCCESS/],
    ['4. Tester_Identity verification in the sandbox', /Tester_Identity/],
    ['5. First Admin', /First Admin/],
    ['6. Email-address fallback', /Email-address fallback/],
    ['7. P1 production access', /production access/],
    ['8. Execution log', /Execution log/],
  ];

  const headings = sectionHeadings(runbook);

  it('has exactly eight level-2 sections', () => {
    expect(headings).toHaveLength(8);
  });

  it('each expected section is present and the sections are in ascending order', () => {
    // The index of each expected section in document order must be strictly
    // ascending, which proves both presence and order in one pass.
    let previousIndex = -1;
    for (const [label, keyword] of EXPECTED_ORDER) {
      const index = headings.findIndex((h) => keyword.test(h));
      expect(index, `section not found: ${label} (/${keyword.source}/)`).toBeGreaterThanOrEqual(0);
      expect(index, `section out of order: ${label}`).toBeGreaterThan(previousIndex);
      previousIndex = index;
    }
  });

  it('no expected section keyword matches more than one heading', () => {
    for (const [label, keyword] of EXPECTED_ORDER) {
      const matches = headings.filter((h) => keyword.test(h));
      expect(matches.length, `ambiguous section: ${label}`).toBe(1);
    }
  });
});

describe('SES runbook contains the required operator commands verbatim', () => {
  const REQUIRED_COMMANDS: ReadonlyArray<string> = [
    'aws sesv2 get-email-identity --email-identity forkork.com',
    'aws route53 get-hosted-zone --id',
    'aws sesv2 create-email-identity',
    'scripts/create-first-admin.sh',
    'aws sesv2 get-account',
  ];

  it.each(REQUIRED_COMMANDS)('contains: %s', (command) => {
    expect(runbook).toContain(command);
  });
});

describe('SES runbook execution log keeps the first-admin email out of git', () => {
  it('instructs that the first Admin email is kept out of git', () => {
    // The author may write "out of git" in any case; match case-insensitively.
    expect(runbook).toMatch(/out of git/i);
  });

  it('the out-of-git instruction lives in the Execution log section', () => {
    const headings = sectionHeadings(runbook);
    const logHeading = headings.find((h) => /Execution log/.test(h));
    expect(logHeading).toBeDefined();
    if (logHeading === undefined) return;
    // Slice from the Execution log heading to end of document and assert the
    // out-of-git rule is stated there, not only somewhere earlier.
    const logStart = runbook.indexOf(`## ${logHeading}`);
    expect(logStart).toBeGreaterThanOrEqual(0);
    const logSection = runbook.slice(logStart);
    expect(logSection).toMatch(/out of git/i);
  });
});
