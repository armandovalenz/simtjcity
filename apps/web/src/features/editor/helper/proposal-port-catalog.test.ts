// @vitest-environment node
// Task 19.3: catalog-key parity for the strings the Helper_Proposal_Port uses (Requirement 17.46 to
// 17.49), and Task 19.2: no editor source reads `proposal.goal` (it is optional for HELPER_CHAT).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import en from '../../../shared/i18n/en-US.json';
import es from '../../../shared/i18n/es-MX.json';
import { FAILED_GENERIC, MESSAGE_KEYS, UNEXPECTED_FAILURE } from './proposal-port-logic';

interface Catalog {
  readonly [key: string]: string | Catalog;
}

/** Keys are dotted, and a section may hold dotted leaf names ("proposal.title"): try every split. */
function lookup(node: string | Catalog | undefined, rest: string): string | undefined {
  if (typeof node === 'string') return rest === '' ? node : undefined;
  if (node === undefined) return undefined;
  const leaf = node[rest];
  if (typeof leaf === 'string') return leaf;
  for (let i = rest.indexOf('.'); i >= 0; i = rest.indexOf('.', i + 1)) {
    const found = lookup(node[rest.slice(0, i)], rest.slice(i + 1));
    if (found !== undefined) return found;
  }
  return undefined;
}
const placeholders = (s: string): string[] =>
  [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1] as string).sort();

const PORT_KEYS: readonly string[] = [
  // The unsaved-changes confirmation and the announcement after an accept.
  'editor.proposal.approveTitle',
  'editor.proposal.discardsUnsaved',
  'editor.proposal.approveConfirm',
  'editor.proposal.approveCancel',
  'editor.announce.approved',
  FAILED_GENERIC,
  UNEXPECTED_FAILURE.kind === 'FAILED' ? UNEXPECTED_FAILURE.messageKey : '',
  ...Object.values(MESSAGE_KEYS),
];

describe('Feature: ai-planning-agent editor strings of the Helper_Proposal_Port', () => {
  it.each([...new Set(PORT_KEYS)])(
    '%s is non-empty in en-US and es-MX with the same placeholders',
    (key) => {
      const english = lookup(en, key);
      const spanish = lookup(es, key);
      expect(english, `en-US ${key}`).toBeTruthy();
      expect(spanish, `es-MX ${key}`).toBeTruthy();
      expect(placeholders(spanish ?? '')).toEqual(placeholders(english ?? ''));
    },
  );
});

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.|[\\/]testing[\\/]/.test(path) ? [path] : [];
  });
}

describe('Feature: ai-planning-agent proposal.goal consumers in the editor (Requirement 17.55, 17.56)', () => {
  it('no editor source reads `.goal` of a proposal', () => {
    const root = join(dirname(fileURLToPath(import.meta.url)), '..');
    const offenders = sources(root).filter((file) =>
      /(?<![\w.])proposal\??\.goal\b(?!\.)/.test(readFileSync(file, 'utf8')),
    );
    expect(offenders).toEqual([]);
  });
});
