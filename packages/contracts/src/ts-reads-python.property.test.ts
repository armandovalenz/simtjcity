// Property 4 (design "Correctness Properties"; Requirements 12.6, 17.5, 24.53):
// TypeScript reads every Python-written document and round-trips it (parity).
//
// For any document in `fixtures/parity/py/corpus-<Contract>.jsonl.gz`,
// `parseContract(name, JSON.parse(raw))` succeeds, and `canonicalJson(value)`
// equals `canonicalJson(input)`, where `input` is `JSON.parse(raw)` and `value`
// is the parsed output. This is the Python-written half of the cross-language
// parity pair (its TS-written twin is Property 3, in Python); it proves the
// Pydantic-written valid documents are accepted by the Zod reader unchanged
// under canonical JSON, so the two languages agree on the wire form.
//
// This is a parity property: its input set is the whole committed corpus, not a
// per-run fast-check sample. The Python writer only emits a corpus for the
// contracts whose Hypothesis strategies exist (per design "Parity artifacts",
// the D-14 contracts `ProjectDeletionRecord` and `EvaluationReportList`), so the
// test iterates every `py/corpus-*.jsonl.gz` file on disk and, for each, every
// document line. A corpus file whose name does not map to a registered Contract
// fails the test rather than being skipped, so a renamed or stray artifact is
// caught. The corpus is required to be non-empty, so a silently-missing artifact
// cannot make the property vacuously pass.
//
// The artifact format matches `tools/parity.ts`: a gzipped JSON Lines file, one
// JSON document per line, LF-separated. Each line is a bare document (not a
// wrapper object), so `JSON.parse` of the line is the `input`.
//
// Validates: Requirements 12.6, 17.5, 24.53

import { gunzipSync } from 'node:zlib';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { canonicalJson } from './canonical-json.js';
import { CONTRACT_FIXTURES_DIR } from './fixtures-path.js';
import { CONTRACT_NAMES, type ContractName } from './registry.js';
import { parseContract } from './validate.js';

const PY_PARITY_DIR = join(CONTRACT_FIXTURES_DIR, 'parity', 'py');
const CORPUS_PREFIX = 'corpus-';
const CORPUS_SUFFIX = '.jsonl.gz';

const CONTRACT_NAME_SET: ReadonlySet<string> = new Set(CONTRACT_NAMES);

/** Is `name` a registered Contract? Narrows to `ContractName` for `parseContract`. */
function isContractName(name: string): name is ContractName {
  return CONTRACT_NAME_SET.has(name);
}

interface Corpus {
  /** The registered Contract the corpus documents belong to. */
  readonly contract: ContractName;
  /** The corpus file name, for assertion labels. */
  readonly file: string;
  /** One `JSON.parse`d document per line, in file order. */
  readonly documents: readonly unknown[];
}

/** The Contract name embedded in a `corpus-<Contract>.jsonl.gz` file name. */
function contractOfCorpusFile(file: string): string {
  return file.slice(CORPUS_PREFIX.length, -CORPUS_SUFFIX.length);
}

/** Every `py/corpus-*.jsonl.gz` artifact, read and split into document lines. */
function readPythonCorpora(): Corpus[] {
  if (!existsSync(PY_PARITY_DIR)) {
    throw new Error(`Python parity corpus directory is missing: ${PY_PARITY_DIR}`);
  }
  const files = readdirSync(PY_PARITY_DIR, { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isFile() &&
        entry.name.startsWith(CORPUS_PREFIX) &&
        entry.name.endsWith(CORPUS_SUFFIX),
    )
    .map((entry) => entry.name)
    .sort();
  return files.map((file) => {
    const name = contractOfCorpusFile(file);
    if (!isContractName(name)) {
      throw new Error(`corpus file ${file} does not name a registered Contract (${name})`);
    }
    const text = gunzipSync(readFileSync(join(PY_PARITY_DIR, file))).toString('utf8');
    const documents = text
      .split('\n')
      .filter((line) => line.length > 0)
      .map((line) => JSON.parse(line) as unknown);
    return { contract: name, file, documents };
  });
}

const CORPORA = readPythonCorpora();

describe('Feature: data-contracts', () => {
  it('Property 4: TypeScript reads every Python-written document and round-trips it (parity) (Validates: Requirements 12.6, 17.5, 24.53)', () => {
    // A silently-missing artifact must not make the property vacuously pass:
    // require at least one corpus, and require each corpus to carry documents.
    expect(CORPORA.length).toBeGreaterThan(0);

    for (const { contract, file, documents } of CORPORA) {
      expect(documents.length, `${file} has no documents`).toBeGreaterThan(0);

      for (const [index, input] of documents.entries()) {
        const where = `${file}[${String(index)}]`;

        // TS reads the Python-written document.
        const result = parseContract(contract, input);
        if (!result.ok) {
          throw new Error(
            `${where}: parseContract('${contract}', …) rejected a Python-written document: ` +
              JSON.stringify(result.issues),
          );
        }

        // The canonical wire form is identical: no field added, dropped, or
        // reshaped by the round-trip through the Zod reader.
        expect(canonicalJson(result.value), where).toBe(canonicalJson(input));
      }
    }
  });
});
