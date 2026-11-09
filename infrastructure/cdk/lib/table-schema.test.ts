import { describe, expect, it } from 'vitest';
import {
  GSI1_INDEX_NAME,
  GSI1_PK_ATTRIBUTE,
  GSI1_SK_ATTRIBUTE,
  MEMBER_INDEX_INCLUDED_ATTRIBUTES,
  MEMBER_INDEX_NAME,
  MEMBER_PK_ATTRIBUTE,
  MEMBER_SK_ATTRIBUTE,
  PROJECT_ITEMS_INDEX_NAME,
  PROJECT_ITEMS_PK_ATTRIBUTE,
  PROJECT_ITEMS_PROJECTION,
  PROJECT_LEADING_KEYS_CONDITION,
  TTL_ATTRIBUTE,
  projectsTableName,
  simulationsTableName,
} from './table-schema.js';

describe('table logical names', () => {
  it('prefixes table names with the Env_Prefix', () => {
    expect(projectsTableName('dev')).toBe('SimTJ-Dev-Projects');
    expect(simulationsTableName('demo')).toBe('SimTJ-Demo-Simulations');
  });
});

describe('index names and attributes', () => {
  it('names GSI1 and its keys (9.2, 9.4)', () => {
    expect(GSI1_INDEX_NAME).toBe('GSI1');
    expect(GSI1_PK_ATTRIBUTE).toBe('GSI1PK');
    expect(GSI1_SK_ATTRIBUTE).toBe('GSI1SK');
  });

  it('names MemberIndex, its keys, and its included attribute (9.11)', () => {
    expect(MEMBER_INDEX_NAME).toBe('MemberIndex');
    expect(MEMBER_PK_ATTRIBUTE).toBe('MemberPK');
    expect(MEMBER_SK_ATTRIBUTE).toBe('MemberSK');
    expect(MEMBER_INDEX_INCLUDED_ATTRIBUTES).toEqual(['addedAt']);
  });

  it('names ProjectItemsIndex and its partition attribute (9.12)', () => {
    expect(PROJECT_ITEMS_INDEX_NAME).toBe('ProjectItemsIndex');
    expect(PROJECT_ITEMS_PK_ATTRIBUTE).toBe('ProjectItemsPK');
  });
});

describe('ProjectItemsIndex projections (9.12, A-48)', () => {
  it('projects KEYS_ONLY on the Projects_Table', () => {
    expect(PROJECT_ITEMS_PROJECTION.projects).toEqual({ projectionType: 'KEYS_ONLY' });
  });

  it('projects INCLUDE [status] on the Simulations_Table', () => {
    expect(PROJECT_ITEMS_PROJECTION.simulations).toEqual({
      projectionType: 'INCLUDE',
      nonKeyAttributes: ['status'],
    });
  });
});

describe('PROJECT_LEADING_KEYS_CONDITION (3.15)', () => {
  it('scopes LeadingKeys to the project partition', () => {
    expect(PROJECT_LEADING_KEYS_CONDITION).toEqual({
      'ForAllValues:StringLike': { 'dynamodb:LeadingKeys': ['PROJECT#*'] },
    });
  });
});

describe('TTL attribute (9.8)', () => {
  it('is expiresAt', () => {
    expect(TTL_ATTRIBUTE).toBe('expiresAt');
  });
});
