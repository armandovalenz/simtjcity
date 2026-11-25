// Task 8.2: the endpoint table. Only GET and POST; no update or delete route for zone sets or
// scenario versions (Requirements 11.4, 13.1, 19.15, 20.15); every contract name is registered.
import { CONTRACT_NAMES } from '@simtj/contracts';
import type { EndpointDef } from '../../shared';
import { describe, expect, it } from 'vitest';
import { editorEndpoints } from './endpoints';

const all: ReadonlyArray<EndpointDef<unknown, unknown>> = Object.values(editorEndpoints).flatMap(
  (group): Array<EndpointDef<unknown, unknown>> =>
    Object.values(group as Record<string, EndpointDef<unknown, unknown>>),
);

describe('Feature: 2d-editor endpoints', () => {
  it('uses only GET and POST', () => {
    for (const endpoint of all) expect(['GET', 'POST']).toContain(endpoint.method);
  });

  it('declares no update or delete route for versions or zone sets', () => {
    const writes = all.filter((e) => e.path.includes('/versions') || e.path.includes('/zone-sets'));
    expect(writes.length).toBeGreaterThan(0);
    for (const endpoint of writes)
      expect(endpoint.method === 'GET' || endpoint.method === 'POST').toBe(true);
  });

  it('names only registered contracts', () => {
    for (const endpoint of all) {
      if (endpoint.request !== undefined) expect(CONTRACT_NAMES).toContain(endpoint.request);
      if (endpoint.response !== null) expect(CONTRACT_NAMES).toContain(endpoint.response);
    }
  });

  it('has a unique id per row, and declares every row of the design table (G-03 closed)', () => {
    const ids = all.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of [
      'scenarios.create',
      'areas.list',
      'zoneSets.list',
      'zoneSets.get',
      'zoneSets.artifact',
      'demandRevisions.list',
      'demandRevisions.artifact',
    ]) {
      expect(ids, id).toContain(id);
    }
  });
  it('scenarios.create posts to the project scenarios route with 201 and the G-03 contracts', () => {
    const create = editorEndpoints.scenarios.create;
    expect(create.method).toBe('POST');
    expect(create.path).toBe('/projects/{projectId}/scenarios');
    expect(create.success).toEqual([201]);
    expect(create.request).toBe('CreateScenarioRequest');
    expect(create.response).toBe('CreateScenarioResponse');
  });
  it('the list routes answer with the page contracts', () => {
    expect(editorEndpoints.areas.list.response).toBe('StudyAreaPage');
    expect(editorEndpoints.zoneSets.list.response).toBe('ZoneSetPage');
    expect(editorEndpoints.zoneSets.get.response).toBe('ZoneSetWithManifest');
    expect(editorEndpoints.demandRevisions.list.response).toBe('DemandRevisionPage');
  });

  it('versions.create posts to the scenario versions route with 201', () => {
    const create = editorEndpoints.versions.create;
    expect(create.method).toBe('POST');
    expect(create.path).toBe('/projects/{projectId}/scenarios/{scenarioId}/versions');
    expect(create.success).toEqual([201]);
  });

  it('every path parameter has an ID schema', () => {
    for (const endpoint of all) {
      const names = [...endpoint.path.matchAll(/\{(\w+)\}/g)].map((m) => m[1] as string);
      for (const name of names)
        expect(endpoint.params, `${endpoint.id} ${name}`).toHaveProperty(name);
    }
  });

  it('runs.create posts to /runs with the run contracts and 202 or 200 (Requirement 30.6)', () => {
    const create = editorEndpoints.runs.create;
    expect(create.method).toBe('POST');
    expect(create.path).toBe('/runs');
    expect(create.request).toBe('CreateRunRequest');
    expect(create.response).toBe('Run');
    expect(create.success).toEqual([202, 200]);
  });
});
