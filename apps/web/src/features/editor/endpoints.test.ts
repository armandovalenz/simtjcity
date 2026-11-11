// Task 8.2: the endpoint table. Only GET and POST; no update or delete route for zone sets or
// scenario versions (Requirements 11.4, 13.1, 19.15, 20.15); every contract name is registered.
import { CONTRACT_NAMES } from '@simtj/contracts';
import type { EndpointDef } from '../../shared';
import { describe, expect, it } from 'vitest';
import { PENDING_ENDPOINTS, editorEndpoints } from './endpoints';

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

  it('has a unique id per row, and none collides with a pending row', () => {
    const ids = all.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const pending of PENDING_ENDPOINTS) expect(ids).not.toContain(pending.id);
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
});
