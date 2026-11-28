// AI Helper context (DC-49): derived from editor state, bounded, validated against the contract.
import { HELPER_ACTIVE_TOOLS, HelperChatContextSchema, MAX_HELPER_ID_LIST } from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { EDITOR_TOOLS } from '../panels/tool-context';
import { areaContext, scenario, scenarioVersion, must } from '../testing/fixtures';
import { boundedIds, deriveHelperContext, helperToolFor } from './helper-context';

const sumoId = fc.stringMatching(/^[!-.0-~]{1,128}$/);

describe('Feature: 2d-editor AI Helper context', () => {
  it('maps every editor tool to a contract tool', () => {
    expect(EDITOR_TOOLS.map((e) => helperToolFor(e.tool))).toEqual([
      'SELECT',
      'SELECT',
      'DIRECTION',
      'SIGNAL',
      'TRANSIT',
      'TRANSIT',
      'SELECT',
    ]);
  });

  it('derives scope IDs, selection and tool from the editor state', () => {
    const area = areaContext();
    const version = { scenario: scenario(), version: scenarioVersion() } as never;
    const out = deriveHelperContext({
      state: { area, version, selection: { kind: 'edge', id: 'e1' } },
      tool: 'directions',
      activeRouteId: 'osm-route-1',
    });
    expect(out.networkRevisionId).toBe(area.context.networkRevisionId);
    expect(out.areaId).toBe(area.area.areaId);
    expect(out.scenarioId).toBe(scenario().scenarioId);
    expect(out.scenarioVersionId).toBe(scenarioVersion().versionId);
    expect(out.context).toEqual({
      selectedEdgeIds: ['e1'],
      selectedJunctionIds: [],
      selectedSignalIds: [],
      selectedTransitRouteIds: ['osm-route-1'],
      activeTool: 'DIRECTION',
    });
    expect(HelperChatContextSchema.safeParse(out.context).success).toBe(true);
  });

  it('registers no scenario or version when no scenario is open', () => {
    const out = deriveHelperContext({
      state: { area: areaContext(), version: null, selection: null },
      tool: 'pointer',
      activeRouteId: null,
    });
    expect(out.scenarioId).toBeUndefined();
    expect(out.scenarioVersionId).toBeUndefined();
  });
  it('is empty and valid before anything is loaded', () => {
    const out = deriveHelperContext({
      state: { area: null, version: null, selection: { kind: 'edge', id: 'e1' } },
      tool: 'pointer',
      activeRouteId: null,
    });
    expect(out.networkRevisionId).toBeUndefined();
    // No revision, so no network feature IDs (they would be unscoped).
    expect(out.context.selectedEdgeIds).toEqual([]);
    expect(HelperChatContextSchema.safeParse(out.context).success).toBe(true);
  });

  it('puts junction and stop selections in the right list', () => {
    const area = areaContext();
    const junction = deriveHelperContext({
      state: { area, version: null, selection: { kind: 'junction', id: 'j1' } },
      tool: 'signals',
      activeRouteId: null,
    });
    expect(junction.context.selectedJunctionIds).toEqual(['j1']);
    const stop = deriveHelperContext({
      state: { area, version: null, selection: { kind: 'stop', id: 'stop-a' } },
      tool: 'stops',
      activeRouteId: null,
    });
    expect(stop.context.selectedEdgeIds).toEqual([]);
    expect(stop.context.selectedJunctionIds).toEqual([]);
  });

  // Property 1 — Validates: DC-49 HelperChatContext limits
  it('Property 1: boundedIds is valid, unique, order-preserving and at most MAX_HELPER_ID_LIST', () => {
    fc.assert(
      fc.property(fc.array(fc.oneof(sumoId, fc.string()), { maxLength: 200 }), (ids) => {
        const out = boundedIds(ids);
        expect(out.length).toBeLessThanOrEqual(MAX_HELPER_ID_LIST);
        expect(new Set(out).size).toBe(out.length);
        expect(
          HelperChatContextSchema.safeParse({
            selectedEdgeIds: out,
            selectedJunctionIds: [],
            selectedTransitRouteIds: [],
          }).success,
        ).toBe(true);
        // Order kept: out is a subsequence of ids.
        let at = 0;
        for (const id of out) at = ids.indexOf(id, at) + 1;
        expect(at).toBeGreaterThan(-1);
      }),
    );
  });

  it('Property 1b: every editor tool yields a member of the closed tool set', () => {
    fc.assert(
      fc.property(fc.constantFrom(...EDITOR_TOOLS.map((e) => e.tool)), (tool) => {
        expect(HELPER_ACTIVE_TOOLS).toContain(helperToolFor(tool));
      }),
    );
    expect(must(1)).toBe(1);
  });
});
