import { describe, expect, it } from 'vitest';
import {
  networkArtifact,
  playbackEndpoints,
  runsGet,
  runsResults,
  scenariosGet,
} from './endpoints';

describe('playback endpoints', () => {
  it('declares path, method and response contract of each endpoint', () => {
    expect(runsGet).toMatchObject({ method: 'GET', path: '/runs/{runId}', response: 'Run' });
    expect(runsResults).toMatchObject({
      method: 'GET',
      path: '/runs/{runId}/results',
      response: 'RunResultsView',
    });
    expect(scenariosGet).toMatchObject({
      method: 'GET',
      path: '/projects/{projectId}/scenarios/{scenarioId}',
      response: 'Scenario',
    });
    expect(networkArtifact).toMatchObject({
      method: 'GET',
      path: '/projects/{projectId}/areas/{areaId}/revisions/{networkRevisionId}/artifacts/{role}',
      response: 'PresignedArtifact',
    });
  });

  it('declares a schema for every path parameter', () => {
    for (const endpoint of Object.values(playbackEndpoints)) {
      const names = [...endpoint.path.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
      expect(Object.keys(endpoint.params ?? {}).sort()).toEqual([...names].sort());
    }
  });

  it('sets cache on no endpoint, so presigned URLs never enter the response cache (8.12)', () => {
    for (const endpoint of Object.values(playbackEndpoints)) {
      expect(endpoint.cache).toBeUndefined();
      expect(endpoint.success).toEqual([200]);
    }
  });
});
