// Integration: the editor under the shell's real HelperBridgeProvider (an in-memory bridge from
// `createHelperBridge`; no network). Selection and tool changes reach the registered context, and a
// dispatched highlightTransitRoutes action highlights routes without dirtying the editor.
import { act, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHelperBridge, type HelperBridge } from '../../../shared/helper';
import type { HelperContextValue } from '../../../shared';
import { hasUnsavedChanges } from '../session/editor-state';
import { useEditorState } from '../session/store';
import { captureAnnouncements, renderEditor } from '../testing/render';
import { runHelperUiAction, toShellContext } from './shell-adapter';
import { useRouteHighlight, type RouteHighlight } from './route-highlight-store';
import { deriveHelperContext } from './helper-context';
import { useSelectRoute } from '../context-menu/select-route';
let capture: ReturnType<typeof captureAnnouncements>;
beforeEach(() => {
  capture = captureAnnouncements();
});
afterEach(() => {
  capture.restore();
});
let handle: RouteHighlight | null = null;
let chooseRoute: ((routeId: string) => void) | null = null;
let dirty = (): boolean => true;
function Probe(): null {
  handle = useRouteHighlight();
  chooseRoute = useSelectRoute();
  const state = useEditorState();
  dirty = () => hasUnsavedChanges(state);
  return null;
}
describe('Feature: 2d-editor shell Helper adapter (pure)', () => {
  it('maps the editor context to the shell value', () => {
    const value = toShellContext({
      networkRevisionId: 'net-1',
      areaId: 'area-1',
      scenarioId: 'scn-1',
      scenarioVersionId: 'v000001',
      context: {
        selectedEdgeIds: ['e1'],
        selectedJunctionIds: [],
        selectedTransitRouteIds: ['r1'],
        activeTool: 'SIGNAL',
      },
    });
    expect(value).toEqual({
      networkRevisionId: 'net-1',
      areaId: 'area-1',
      scenarioId: 'scn-1',
      scenarioVersionId: 'v000001',
      selectedEdgeIds: ['e1'],
      selectedJunctionIds: [],
      selectedTransitRouteIds: ['r1'],
      activeTool: 'SIGNAL',
    });
  });
  it('never registers a scenario version without its scenarioId', () => {
    const value = toShellContext({
      scenarioVersionId: 'v000001',
      context: {
        selectedEdgeIds: [],
        selectedJunctionIds: [],
        selectedTransitRouteIds: [],
        activeTool: 'SELECT',
      },
    });
    expect(value.scenarioVersionId).toBeUndefined();
    expect('scenarioId' in value && value.scenarioId !== undefined).toBe(false);
  });
  it('maps the zone set, selected zones and trip lines (DC-58)', () => {
    const base = {
      selectedEdgeIds: [],
      selectedJunctionIds: [],
      selectedTransitRouteIds: ['r1'],
      selectedZoneIds: ['zone-a'],
      selectedDesireLines: [{ originZoneId: 'zone-a', destinationZoneId: 'zone-b' }],
      activeTool: 'SELECT' as const,
    };
    expect(toShellContext({ zoneSetRevisionId: 'zones-1', context: base })).toMatchObject({
      zoneSetRevisionId: 'zones-1',
      selectedZoneIds: ['zone-a'],
      selectedDesireLines: [{ originZoneId: 'zone-a', destinationZoneId: 'zone-b' }],
      selectedTransitRouteIds: ['r1'],
    });
    // Never a zone or trip line without the zone set it belongs to.
    const orphan: Record<string, unknown> = { ...toShellContext({ context: base }) };
    expect(orphan['zoneSetRevisionId']).toBeUndefined();
    expect(orphan['selectedZoneIds']).toBeUndefined();
    expect(orphan['selectedDesireLines']).toBeUndefined();
    expect(orphan['selectedTransitRouteIds']).toEqual(['r1']);
  });
  it('maps null to an empty registration', () => {
    expect(toShellContext(null)).toEqual({});
  });
  it('keeps the editor schema validation: malformed actions are ignored', () => {
    const show = vi.fn(() => 0);
    runHelperUiAction({ type: 'deleteEverything', routeIds: ['r1'] }, show);
    runHelperUiAction({ type: 'highlightTransitRoutes', routeIds: 'r1' }, show);
    expect(show).not.toHaveBeenCalled();
    runHelperUiAction({ type: 'highlightTransitRoutes', routeIds: ['r1'] }, show);
    expect(show).toHaveBeenCalledWith(['r1']);
  });
  it('derives the same context the shell registers for an empty editor', () => {
    const derived = deriveHelperContext({
      state: { area: null, version: null, selection: null },
      tool: 'pointer',
      activeRouteId: null,
    });
    expect(toShellContext(derived).activeTool).toBe('SELECT');
  });
});
describe('Feature: 2d-editor under the shell HelperBridgeProvider', () => {
  it('registers selection and tool, and clears the registration on unmount', async () => {
    const user = userEvent.setup();
    const inner = createHelperBridge();
    // Record what the editor registers: the shell merge may not carry `scenarioId` yet.
    const registrations: HelperContextValue[] = [];
    const bridge: HelperBridge = {
      ...inner,
      register(token, value) {
        registrations.push(value);
        inner.register(token, value);
      },
    };
    const view = renderEditor({ helperBridge: bridge, mapChildren: <Probe /> }, capture.spoken);
    await screen.findByRole('listbox');
    await vi.waitFor(() => {
      expect(bridge.snapshot().activeTool).toBe('SELECT');
    });
    expect(bridge.snapshot().networkRevisionId).toBeTruthy();
    await vi.waitFor(() => {
      // The map-focus registration (empty until the map is ready) is a separate, later entry.
      const last = registrations.findLast((r) => (r as { scenarioId?: string }).scenarioId) as {
        scenarioId?: string;
        scenarioVersionId?: string;
      };
      expect(last.scenarioId).toMatch(/^scn-/);
      expect(last.scenarioVersionId).toMatch(/^v\d{6}$/);
    });
    // Every registration that carries a version also carries its scenario.
    for (const r of registrations as { scenarioId?: string; scenarioVersionId?: string }[]) {
      if (r.scenarioVersionId !== undefined) expect(r.scenarioId).toBeDefined();
    }
    expect(bridge.snapshot().selectedEdgeIds).toEqual([]);
    const edge = screen.getAllByRole('option').find((o) => /Road segment/.test(o.textContent));
    await user.click(edge ?? screen.getByRole('listbox'));
    await vi.waitFor(() => {
      expect(bridge.snapshot().selectedEdgeIds?.length).toBe(1);
    });
    await user.click(document.querySelector<HTMLElement>('[data-tool="signals"]') as HTMLElement);
    await vi.waitFor(() => {
      expect(bridge.snapshot().activeTool).toBe('SIGNAL');
    });
    view.unmount();
    expect(bridge.snapshot()).toEqual({});
  });
  it('highlights routes for a dispatched action and leaves the editor clean', async () => {
    const bridge = createHelperBridge();
    renderEditor({ helperBridge: bridge, mapChildren: <Probe /> }, capture.spoken);
    await screen.findByRole('listbox');
    act(() => {
      bridge.dispatchUiActions([
        { type: 'highlightTransitRoutes', routeIds: ['osm-route-1', 'does-not-exist'] },
      ]);
    });
    expect(handle?.routeIds).toEqual(['osm-route-1']);
    expect(screen.getByTestId('route-highlight-notice').textContent).toMatch(/highlighting/i);
    expect(dirty()).toBe(false);
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  });
  it('a bus route chosen on the map is in Spín context as selectedTransitRouteIds (#308)', async () => {
    const bridge = createHelperBridge();
    renderEditor({ helperBridge: bridge, mapChildren: <Probe /> }, capture.spoken);
    await screen.findByRole('listbox');
    expect(bridge.snapshot().selectedTransitRouteIds ?? []).toEqual([]);
    act(() => {
      chooseRoute?.('osm-route-1');
    });
    await vi.waitFor(() => {
      expect(bridge.snapshot().selectedTransitRouteIds).toEqual(['osm-route-1']);
    });
    await vi.waitFor(() => {
      expect(capture.spoken).toContain('Bus route osm-route-1 selected.');
    });
    expect(dirty()).toBe(false);
  });
});
