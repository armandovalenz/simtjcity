import { describe, expect, it } from 'vitest';
import {
  CURRENT_SCHEMA_VERSION,
  DOCUMENT_CONTRACT_NAMES,
  isReadable,
  readerVersionPattern,
  schemaVersionField,
} from './schema-version.js';

describe('schemaVersion', () => {
  it('starts every document contract at 1.0.0', () => {
    expect(Object.keys(CURRENT_SCHEMA_VERSION)).toEqual([...DOCUMENT_CONTRACT_NAMES]);
    expect(new Set(Object.values(CURRENT_SCHEMA_VERSION))).toEqual(new Set(['1.0.0']));
  });

  it('builds the reader pattern from the reader version', () => {
    expect(readerVersionPattern('1.0.0').source).toBe('^1\\.0\\.(0|[1-9][0-9]*)$');
    expect(readerVersionPattern('1.2.3').source).toBe('^1\\.(0|1|2)\\.(0|[1-9][0-9]*)$');
  });

  it('schemaVersionField accepts readable versions only', () => {
    const field = schemaVersionField('PatchSet');
    expect(field.safeParse('1.0.0').success).toBe(true);
    expect(field.safeParse('1.0.7').success).toBe(true);
    for (const bad of ['1.1.0', '2.0.0', '1.0', '1.0.01', '01.0.0']) {
      expect(field.safeParse(bad).success).toBe(false);
    }
  });

  it('isReadable: same MAJOR and MINOR lower or equal', () => {
    expect(isReadable('1.0.0', '1.2.0')).toBe(true);
    expect(isReadable('1.2.9', '1.2.0')).toBe(true);
    expect(isReadable('1.3.0', '1.2.0')).toBe(false);
    expect(isReadable('2.0.0', '1.2.0')).toBe(false);
    expect(isReadable('0.9.0', '1.2.0')).toBe(false);
    expect(isReadable('1.0', '1.0.0')).toBe(false);
  });
});
