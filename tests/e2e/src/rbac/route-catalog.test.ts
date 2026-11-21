import { describe, expect, it } from 'vitest';
import { loadRouteCatalog } from './route-catalog.js';

const entry = (permission: string) => ({ method: 'GET', pathTemplate: '/x/{a}', permission, projectScoped: false, usesRunCreator: false, destructive: false });

// @req REQ-INTEGRATED-E2E-13
describe('loadRouteCatalog', () => {
  it('flags an unknown permission and keeps the known ones', () => {
    const c = loadRouteCatalog({ catalogVersion: 1, routes: [entry('project.view'), entry('nope.nothing')] });
    expect(c.unknownPermissions).toEqual(['nope.nothing']);
    expect(c.routes).toHaveLength(1);
  });
  it('rejects a malformed catalog', () => {
    expect(() => loadRouteCatalog({ catalogVersion: 2, routes: [] })).toThrow();
  });
});
