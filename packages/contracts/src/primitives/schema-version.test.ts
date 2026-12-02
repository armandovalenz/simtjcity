import { describe, expect, it } from 'vitest';
import {
  CURRENT_SCHEMA_VERSION,
  DOCUMENT_CONTRACT_NAMES,
  isReadable,
  readerVersionPattern,
  schemaVersionField,
} from './schema-version.js';

describe('schemaVersion', () => {
  it('starts every document contract at 1.0.0, except the ones a CHANGELOG entry raised', () => {
    expect(Object.keys(CURRENT_SCHEMA_VERSION)).toEqual([...DOCUMENT_CONTRACT_NAMES]);
    const raised = Object.entries(CURRENT_SCHEMA_VERSION).filter(([, v]) => v !== '1.0.0');
    // NetworkRevisionManifest 1.1.0 adds the optional `sidewalks` artifact role (DC-46);
    // ConversionSettings and IdMapping 1.1.0 add the transit stop catalog provenance (DC-48).
    // PlanningProposal 1.1.0 adds `origin` and makes `goal` optional for Helper proposals (DC-55).
    // PatchSet 1.1.0 adds the ADD_TRAFFIC_SIGNAL and REMOVE_TRAFFIC_SIGNAL operation types (DC-56).
    // PlanningProposal 1.2.0 adds candidate `targets` and EvaluationReport 1.1.0 adds
    // `recommendationTargets` (DC-57).
    expect(raised).toEqual([
      ['NetworkRevisionManifest', '1.1.0'],
      ['PatchSet', '1.1.0'],
      ['PlanningProposal', '1.2.0'],
      ['EvaluationReport', '1.1.0'],
      ['ConversionSettings', '1.1.0'],
      ['IdMapping', '1.1.0'],
    ]);
  });
  it('NetworkRevisionManifest reads 1.0.x and 1.1.x and rejects 1.2.0', () => {
    const field = schemaVersionField('NetworkRevisionManifest');
    for (const good of ['1.0.0', '1.0.7', '1.1.0', '1.1.3']) {
      expect(field.safeParse(good).success, good).toBe(true);
    }
    for (const bad of ['1.2.0', '2.0.0']) expect(field.safeParse(bad).success, bad).toBe(false);
  });

  it('PlanningProposal reads 1.0.x to 1.2.x and rejects 1.3.0 (DC-55, DC-57)', () => {
    const field = schemaVersionField('PlanningProposal');
    for (const good of ['1.0.0', '1.0.7', '1.1.0', '1.1.3', '1.2.0', '1.2.4']) {
      expect(field.safeParse(good).success, good).toBe(true);
    }
    for (const bad of ['1.3.0', '2.0.0']) expect(field.safeParse(bad).success, bad).toBe(false);
  });

  it('EvaluationReport reads 1.0.x and 1.1.x and rejects 1.2.0 (DC-57)', () => {
    const field = schemaVersionField('EvaluationReport');
    for (const good of ['1.0.0', '1.0.7', '1.1.0', '1.1.3']) {
      expect(field.safeParse(good).success, good).toBe(true);
    }
    for (const bad of ['1.2.0', '2.0.0']) expect(field.safeParse(bad).success, bad).toBe(false);
  });
  it('builds the reader pattern from the reader version', () => {
    expect(readerVersionPattern('1.0.0').source).toBe('^1\\.0\\.(0|[1-9][0-9]*)$');
    expect(readerVersionPattern('1.2.3').source).toBe('^1\\.(0|1|2)\\.(0|[1-9][0-9]*)$');
  });

  it('schemaVersionField accepts readable versions only', () => {
    const field = schemaVersionField('PatchSet');
    expect(field.safeParse('1.0.0').success).toBe(true);
    expect(field.safeParse('1.1.0').success).toBe(true);
    for (const bad of ['1.2.0', '2.0.0', '1.0', '1.0.01', '01.0.0']) {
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
