import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { BOUNDS } from '../constants/bounds.js';
import { GenerationError } from './json-schema.js';
import {
  PYTHON_CONSTANTS,
  PYTHON_CONSTANTS_FILE,
  PYTHON_GENERATED_INIT_FILE,
  generatePythonConstants,
  type PythonConstant,
} from './python-constants.js';

const PACKAGE_ROOT = fileURLToPath(new URL('../../', import.meta.url));

function constantsPy(constants?: readonly PythonConstant[]): string {
  const file = generatePythonConstants(constants).find((f) => f.path === PYTHON_CONSTANTS_FILE);
  if (file === undefined) throw new Error(`missing ${PYTHON_CONSTANTS_FILE}`);
  return file.content;
}

/** Body lines after the docstring and import block. */
function body(content: string): string[] {
  const lines = content.split('\n');
  const start = lines.findIndex((line) => /^[A-Z][A-Z0-9_]* = /.test(line));
  return lines.slice(start, -1);
}

function generationError(constants: readonly PythonConstant[]): GenerationError {
  try {
    generatePythonConstants(constants);
  } catch (err) {
    if (err instanceof GenerationError) return err;
    throw err;
  }
  throw new Error('expected generation to fail');
}

describe('generatePythonConstants', () => {
  it('returns the package marker and constants.py, deterministically', () => {
    const first = generatePythonConstants();
    expect(first.map((f) => f.path)).toEqual([PYTHON_GENERATED_INIT_FILE, PYTHON_CONSTANTS_FILE]);
    expect(generatePythonConstants()).toEqual(first);
    for (const file of first) {
      expect(file.content.endsWith('\n')).toBe(true);
      expect(file.content).not.toContain('\r');
    }
  });

  it('emits every name once, BOUNDS first, in declaration order', () => {
    const names = constantsPy()
      .split('\n')
      .map((line) => /^([A-Z][A-Z0-9_]*) = /.exec(line)?.[1])
      .filter((name): name is string => name !== undefined);
    expect(names).toEqual(PYTHON_CONSTANTS.map((c) => c.name));
    expect(names.slice(0, Object.keys(BOUNDS).length)).toEqual(Object.keys(BOUNDS));
    expect(new Set(names).size).toBe(names.length);
  });

  it('writes the bounds as Python numbers, including the skipped non-field bounds', () => {
    const content = constantsPy();
    expect(content).toContain('\nMAX_OPERATIONS_PER_PATCH_SET = 200\n');
    expect(content).toContain('\nMIN_SIGNAL_CYCLE_SECONDS = 30\n');
    expect(content).toContain('\nPROJECT_DELETION_RECORD_RETENTION_SECONDS = 2592000\n');
    expect(content).toContain('\nMIN_LONGITUDE = -180\n');
    expect(content).toContain('\nMAX_LATITUDE = 90\n');
    expect(content).toContain('\nMAX_EVENT_SEQUENCE = 9007199254740991\n');
    expect(content).toContain('\nDELTA_RELATIVE_TOLERANCE = 1e-9\n');
  });

  it('writes arrays as tuples, objects as MappingProxyType and RegExps as their source', () => {
    const lines = body(
      constantsPy([
        { name: 'ONE', value: ['a'] },
        { name: 'PAIR', value: [1, 2.5] },
        { name: 'EMPTY', value: [] },
        { name: 'MAP', value: { a: true, b: null } },
        { name: 'RE', value: /^a-[0-9]{1,2}$/ },
        { name: 'TEXT', value: 'say "hi"\n' },
      ]),
    );
    expect(lines).toEqual([
      'ONE = ("a",)',
      'PAIR = (1, 2.5)',
      'EMPTY = ()',
      'MAP = MappingProxyType({"a": True, "b": None})',
      'RE = "^a-[0-9]{1,2}$"',
      'TEXT = "say \\"hi\\"\\n"',
    ]);
  });

  it('explodes a collection that does not fit in 100 columns, one item per line', () => {
    const long = Array.from({ length: 12 }, (_, i) => `ITEM_NUMBER_${String(i)}`);
    const lines = body(constantsPy([{ name: 'LONG', value: { k: long, short: [1] } }]));
    expect(lines[0]).toBe('LONG = MappingProxyType(');
    expect(lines[1]).toBe('    {');
    expect(lines[2]).toBe('        "k": (');
    expect(lines[3]).toBe('            "ITEM_NUMBER_0",');
    expect(lines.slice(-4)).toEqual(['        ),', '        "short": (1,),', '    }', ')']);
    for (const line of lines) expect(line.length).toBeLessThanOrEqual(100);
  });

  it('imports MappingProxyType only when a value needs it', () => {
    expect(constantsPy([{ name: 'A', value: [1, 2] }])).not.toContain('from types');
    expect(constantsPy([{ name: 'A', value: [{ b: 1 }] }])).toContain(
      'from types import MappingProxyType\n',
    );
  });

  it('fails with GEN-PYCONST for values and names Python cannot hold', () => {
    expect(generationError([{ name: 'X', value: Number.NaN }]).lines).toEqual([
      'GEN-PYCONST X: non-finite number',
    ]);
    expect(generationError([{ name: 'X', value: { y: [/a/i] } }]).lines).toEqual([
      'GEN-PYCONST X.y[0]: regex flags',
    ]);
    expect(generationError([{ name: 'X', value: new Map() }]).code).toBe('GEN-PYCONST');
    expect(generationError([{ name: 'lower', value: 1 }]).lines).toEqual([
      'GEN-PYCONST lower: name is not UPPER_SNAKE_CASE',
    ]);
    expect(
      generationError([
        { name: 'X', value: 1 },
        { name: 'X', value: 2 },
      ]).lines,
    ).toEqual(['GEN-PYCONST X: duplicate name']);
  });

  it('matches the committed _generated files byte for byte', () => {
    for (const file of generatePythonConstants()) {
      expect(readFileSync(`${PACKAGE_ROOT}${file.path}`, 'utf8'), file.path).toBe(file.content);
    }
  });
});
