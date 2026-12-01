// @vitest-environment node
// Overlay data of Requirement 31: the junction source follows the Effective_Network signals, and
// the signal-change source marks an added or removed signal, as the user's or as a proposal's
// (the Proposal_Preview draws candidate operations through the same builders).
import { applyPatchSet } from '@simtj/scenario-engine';
import { describe, expect, it } from 'vitest';
import { buildProposalPreview } from '../proposals/proposal-preview';
import { patchSetOf, proposalOf } from '../testing/proposals';
import { smallContext, smallRoads } from '../testing/fixtures';
import { junctionSourceData, signalChangeSourceData } from './sources';

const roads = smallRoads();
const ctx = smallContext(roads);
const ADD = { opId: 'op-add', type: 'ADD_TRAFFIC_SIGNAL', junctionId: 'a' } as const;
const REMOVE = { opId: 'op-rem', type: 'REMOVE_TRAFFIC_SIGNAL', junctionId: 'b' } as const;
const signalizedOf = (data: ReturnType<typeof junctionSourceData>): Record<string, unknown> =>
  Object.fromEntries(data.features.map((f) => [f.id, f.properties['signalized']]));

describe('Feature: 2d-editor signal overlay data (Requirement 31)', () => {
  it("the junction source is the network revision's without an Effective_Network", () => {
    expect(signalizedOf(junctionSourceData(roads))).toMatchObject({ a: false, b: true });
  });
  it('the junction source draws an added signal and drops a removed one', () => {
    const eff = applyPatchSet(ctx, patchSetOf([ADD, REMOVE]));
    expect(signalizedOf(junctionSourceData(roads, eff.signalized))).toMatchObject({
      a: true,
      b: false,
      c: false,
    });
  });
  it('one feature per added or removed signal, with a kind that reads without color', () => {
    const data = signalChangeSourceData(roads, patchSetOf([ADD, REMOVE]));
    const byId = Object.fromEntries(data.features.map((f) => [f.id, f.properties]));
    expect(Object.keys(byId).sort()).toEqual(['a', 'b']);
    expect(byId['a']).toMatchObject({ change: 'added', mark: '+', label: 'user', opId: 'op-add' });
    expect(byId['b']).toMatchObject({ change: 'removed', mark: '\u2212', label: 'user' });
    expect(data.features.map((f) => f.geometry.type)).toEqual(['Point', 'Point']);
  });
  it('a junction whose shared program is reset gets a reset mark, once, without an operation', () => {
    const data = signalChangeSourceData(
      roads,
      patchSetOf([REMOVE]),
      new Set(),
      new Set(['c', 'b', 'zz']),
    );
    const byId = Object.fromEntries(data.features.map((f) => [f.id, f.properties]));
    expect(Object.keys(byId).sort()).toEqual(['b', 'c']);
    expect(byId['b']).toMatchObject({ change: 'removed' });
    expect(byId['c']).toMatchObject({ change: 'reset', mark: '~', opId: null });
  });
  it('other operations draw nothing, and an unknown intersection is skipped', () => {
    const none = signalChangeSourceData(
      roads,
      patchSetOf([
        { opId: 'op-1', type: 'REVERSE_DIRECTION', edgeId: 'L' },
        { opId: 'op-2', type: 'ADD_TRAFFIC_SIGNAL', junctionId: 'zz' },
      ]),
    );
    expect(none.features).toEqual([]);
  });
  it('a Proposal_Preview with ADD and REMOVE operations renders them with the proposal label', () => {
    const loaded = patchSetOf([]);
    const proposal = proposalOf([[ADD, REMOVE]]);
    const preview = buildProposalPreview(loaded, proposal, 'c1');
    const data = signalChangeSourceData(roads, preview, new Set(['op-add', 'op-rem']));
    expect(data.features.map((f) => [f.id, f.properties['label'], f.properties['change']])).toEqual(
      [
        ['a', 'proposal', 'added'],
        ['b', 'proposal', 'removed'],
      ],
    );
    // The merged preview also changes the junction source the user sees.
    const eff = applyPatchSet(ctx, preview);
    expect(signalizedOf(junctionSourceData(roads, eff.signalized))).toMatchObject({
      a: true,
      b: false,
    });
  });
  it('a kept source operation keeps the user label next to a candidate one', () => {
    const loaded = patchSetOf([ADD]);
    const proposal = proposalOf([[REMOVE]]);
    const preview = buildProposalPreview(loaded, proposal, 'c1');
    const data = signalChangeSourceData(roads, preview, new Set(['op-rem']));
    const labels = Object.fromEntries(data.features.map((f) => [f.id, f.properties['label']]));
    expect(labels).toEqual({ a: 'user', b: 'proposal' });
  });
});
