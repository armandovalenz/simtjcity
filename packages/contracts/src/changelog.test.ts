// CHANGELOG coverage test (task 17.4; Requirement 18.7). Every document Contract
// carries a `CURRENT_SCHEMA_VERSION` value, and 18.7 requires every version
// change recorded in CHANGELOG.md with its reason. This test asserts that the
// changelog has an entry for every current version: it must contain the `1.0.0`
// heading those versions start at, and it must name every document Contract that
// carries a `schemaVersion`. A new document Contract (or a bumped version) then
// cannot land without a line here.
//
// It reads only the committed CHANGELOG.md and the registry; nothing is mocked.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  CURRENT_SCHEMA_VERSION,
  DOCUMENT_CONTRACT_NAMES,
  type DocumentContractName,
} from './primitives/schema-version.js';
import { CONTRACTS } from './registry.js';

const CHANGELOG_PATH = fileURLToPath(new URL('../CHANGELOG.md', import.meta.url));
const CHANGELOG = readFileSync(CHANGELOG_PATH, 'utf8');

/** Document contracts are exactly the keys of `CURRENT_SCHEMA_VERSION`. */
const DOCUMENT_CONTRACTS: readonly DocumentContractName[] = DOCUMENT_CONTRACT_NAMES;

/** Every distinct version value that `CURRENT_SCHEMA_VERSION` holds. */
const CURRENT_VERSIONS = [...new Set(Object.values(CURRENT_SCHEMA_VERSION))];

describe('Feature: data-contracts, CHANGELOG coverage (Requirement 18.7)', () => {
  it('the registry and CURRENT_SCHEMA_VERSION agree on which contracts are documents', () => {
    const registryDocuments = Object.entries(CONTRACTS)
      .filter(([, entry]) => entry.kind === 'document')
      .map(([name]) => name)
      .sort();
    expect([...DOCUMENT_CONTRACTS].sort()).toEqual(registryDocuments);
  });

  it('CHANGELOG has a heading for every current schema version', () => {
    for (const version of CURRENT_VERSIONS) {
      // The version appears as its own section heading, e.g. "## 1.0.0".
      const hasHeading = new RegExp(`^##\\s+${version.replace(/\./g, '\\.')}\\s*$`, 'm').test(
        CHANGELOG,
      );
      expect(hasHeading, `CHANGELOG.md is missing a heading for version ${version}`).toBe(true);
    }
  });

  it('CHANGELOG names every document Contract', () => {
    const missing = DOCUMENT_CONTRACTS.filter(
      (name) => !new RegExp(`\\b${name}\\b`).test(CHANGELOG),
    );
    expect(missing, `CHANGELOG.md is missing entries for: ${missing.join(', ')}`).toEqual([]);
  });

  it('every CURRENT_SCHEMA_VERSION value has an entry (name + version reachable)', () => {
    // The whole point of 18.7: for each document Contract, its current version's
    // heading exists and the Contract is named in the file. Both parts above
    // together give "every value has an entry"; this asserts the pairing holds
    // for each contract explicitly so a failure names the offending contract.
    for (const name of DOCUMENT_CONTRACTS) {
      const version = CURRENT_SCHEMA_VERSION[name];
      const headingPresent = new RegExp(`^##\\s+${version.replace(/\./g, '\\.')}\\s*$`, 'm').test(
        CHANGELOG,
      );
      const namePresent = new RegExp(`\\b${name}\\b`).test(CHANGELOG);
      expect(
        headingPresent && namePresent,
        `CHANGELOG.md has no entry for ${name}@${version}`,
      ).toBe(true);
    }
  });
});
