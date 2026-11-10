// Feature: 2d-editor, task 6.1: the README documents every IssueCode (Requirement 10.8).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ISSUE_CODES, ISSUE_SEVERITY } from './issue-codes.js';

const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');

describe('Feature: 2d-editor README', () => {
  for (const code of ISSUE_CODES) {
    it(`documents ${code} with its severity`, () => {
      expect(readme).toContain(`\`${code}\``);
      const row = readme
        .split('\n')
        .find((line) => new RegExp(`^\\|\\s*\`${code}\`\\s*\\|`).test(line));
      expect(row).toContain(ISSUE_SEVERITY[code]);
    });
  }
  for (const term of [
    'validatePatchSet',
    'buildNetworkContext',
    'relatedOpIds',
    'affectedIds',
    'opId',
    './testing',
  ]) {
    it(`mentions ${term}`, () => {
      expect(readme).toContain(term);
    });
  }
});
