// Pure helpers behind the Routes and Stops map tools.
import type { NetworkContext } from '@simtj/scenario-engine';
import { describe, expect, it } from 'vitest';
import { stopsOnEdge, stopsToAdd } from './use-route-actions';
const ctx = {
  edges: new Map([
    ['e1', { twinEdgeId: 'e1-twin' }],
    ['e1-twin', { twinEdgeId: 'e1' }],
    ['e2', { twinEdgeId: null }],
  ]),
  stops: new Map([
    ['s2', { stopId: 's2', edgeId: 'e1' }],
    ['s1', { stopId: 's1', edgeId: 'e1-twin' }],
    ['s3', { stopId: 's3', edgeId: 'e2' }],
  ]),
} as unknown as NetworkContext;
describe('Routes and Stops tools', () => {
  it('finds the stops of a road segment and its twin, sorted', () => {
    expect(stopsOnEdge(ctx, 'e1')).toEqual(['s1', 's2']);
    expect(stopsOnEdge(ctx, 'e2')).toEqual(['s3']);
    expect(stopsOnEdge(ctx, 'nope')).toEqual([]);
  });
  it('Routes adds every unused stop of the segment, Stops adds one, neither repeats a stop', () => {
    expect(stopsToAdd(ctx, [], 'e1', 'routes')).toEqual(['s1', 's2']);
    expect(stopsToAdd(ctx, [], 'e1', 'stops')).toEqual(['s1']);
    expect(stopsToAdd(ctx, ['s1'], 'e1', 'routes')).toEqual(['s2']);
    expect(stopsToAdd(ctx, ['s3'], 'e2', 'stops')).toEqual([]);
  });
});
