// The issue shape and its constructor. Messages are stable en-US developer text, capped at
// MAX_MESSAGE_LENGTH (ED-14); the editor shows `editor.issue.<CODE>` from the catalog instead.
import { MAX_MESSAGE_LENGTH } from '@simtj/contracts';
import { ISSUE_SEVERITY, type IssueCode } from '../issue-codes.js';

export interface ValidationIssue {
  code: IssueCode;
  severity: 'ERROR' | 'WARNING';
  message: string;
  opId?: string;
  /** Set only on `CONFLICTING_OPERATIONS` (ED-18). */
  relatedOpIds?: readonly string[];
  affectedIds: readonly string[];
}

export interface ValidationResult {
  valid: boolean;
  issues: readonly ValidationIssue[];
  truncated: boolean;
}

export interface IssueInit {
  opId?: string | undefined;
  relatedOpIds?: readonly string[] | undefined;
  affectedIds?: readonly string[];
}

export function makeIssue(code: IssueCode, message: string, init: IssueInit = {}): ValidationIssue {
  const issue: ValidationIssue = {
    code,
    severity: ISSUE_SEVERITY[code],
    message: message.slice(0, MAX_MESSAGE_LENGTH),
    affectedIds: init.affectedIds ?? [],
  };
  if (init.opId !== undefined) issue.opId = init.opId;
  if (init.relatedOpIds !== undefined) issue.relatedOpIds = init.relatedOpIds;
  return issue;
}
