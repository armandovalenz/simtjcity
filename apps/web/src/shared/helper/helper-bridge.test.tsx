// Unit tests for the Helper bridge and the request builder.
import { parseContract } from '@simtj/contracts';
import { act, cleanup, render } from '@testing-library/react';
import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  HelperBridgeProvider,
  createHelperBridge,
  useHelperContext,
  useHelperProposalPort,
  useHelperUiActions,
  type HelperContextValue,
  type HelperProposalPort,
} from './helper-bridge';
import { buildMemoryListQuery } from './helper-endpoints';
import { buildChatRequest } from './use-helper-chat';

afterEach(cleanup);

const base = {
  projectId: 'prj-1',
  sessionId: 'session-helper-test-one',
  idempotencyKey: 'idem-helper-test-one',
  message: 'What is a lane?',
  locale: 'en-US' as const,
};

function Register({ value }: { value: HelperContextValue }): null {
  useHelperContext(value);
  return null;
}

describe('createHelperBridge', () => {
  it('merges registrations with a later defined field winning, and unregisters', () => {
    const bridge = createHelperBridge();
    const a = Symbol('a');
    const b = Symbol('b');
    bridge.register(a, { networkRevisionId: 'net-1', activeTool: 'SELECT' });
    bridge.register(b, { activeTool: 'TRANSIT', selectedTransitRouteIds: ['r1'] });
    expect(bridge.snapshot()).toEqual({
      networkRevisionId: 'net-1',
      activeTool: 'TRANSIT',
      selectedTransitRouteIds: ['r1'],
    });
    bridge.unregister(b);
    expect(bridge.snapshot()).toEqual({ networkRevisionId: 'net-1', activeTool: 'SELECT' });
  });

  it('delivers each action to every subscriber until it unsubscribes', () => {
    const bridge = createHelperBridge();
    const one = vi.fn();
    const off = bridge.subscribeUiActions(one);
    bridge.dispatchUiActions([{ type: 'highlightTransitRoutes', routeIds: ['r1'] }]);
    off();
    bridge.dispatchUiActions([{ type: 'highlightTransitRoutes', routeIds: ['r2'] }]);
    expect(one).toHaveBeenCalledTimes(1);
  });
});

describe('useHelperContext and useHelperUiActions', () => {
  it('registers while mounted and drops the registration on unmount', () => {
    const bridge = createHelperBridge();
    const view = render(
      <HelperBridgeProvider bridge={bridge}>
        <Register value={{ areaId: 'area-1', selectedEdgeIds: ['e1'] }} />
      </HelperBridgeProvider>,
    );
    expect(bridge.snapshot()).toEqual({ areaId: 'area-1', selectedEdgeIds: ['e1'] });
    view.rerender(
      <HelperBridgeProvider bridge={bridge}>
        <Register value={{ areaId: 'area-1', selectedEdgeIds: ['e1', 'e2'] }} />
      </HelperBridgeProvider>,
    );
    expect(bridge.snapshot().selectedEdgeIds).toEqual(['e1', 'e2']);
    view.unmount();
    expect(bridge.snapshot()).toEqual({});
  });

  it('does nothing outside a provider', () => {
    expect(() => render(<Register value={{ areaId: 'area-1' }} />)).not.toThrow();
  });

  it('calls the latest handler for a dispatched action', () => {
    const bridge = createHelperBridge();
    const seen: string[] = [];
    function Listener({ tag }: { tag: string }): null {
      useHelperUiActions((a) => {
        if (a.type === 'highlightTransitRoutes') seen.push(`${tag}:${a.routeIds.join(',')}`);
      });
      return null;
    }
    const view = render(
      <HelperBridgeProvider bridge={bridge}>
        <Listener tag="old" />
      </HelperBridgeProvider>,
    );
    view.rerender(
      <HelperBridgeProvider bridge={bridge}>
        <Listener tag="new" />
      </HelperBridgeProvider>,
    );
    act(() => {
      bridge.dispatchUiActions([{ type: 'highlightTransitRoutes', routeIds: ['r1', 'r2'] }]);
    });
    expect(seen).toEqual(['new:r1,r2']);
  });
});

describe('buildChatRequest', () => {
  it('builds a request the contract accepts and carries no user ID', () => {
    const request = buildChatRequest({
      ...base,
      context: {
        networkRevisionId: 'net-1',
        areaId: 'area-1',
        scenarioId: 'scn-1',
        scenarioVersionId: 'v000001',
        selectedEdgeIds: ['e1'],
        selectedJunctionIds: ['j1'],
        selectedTransitRouteIds: ['r1'],
        activeTool: 'TRANSIT',
      },
    });
    expect(parseContract('HelperChatRequest', request).ok).toBe(true);
    expect(Object.keys(request)).not.toContain('userId');
  });

  it('drops edge and junction selections that have no network revision', () => {
    const request = buildChatRequest({
      ...base,
      context: {
        selectedEdgeIds: ['e1'],
        selectedJunctionIds: ['j1'],
        selectedTransitRouteIds: ['r1'],
      },
    });
    expect(request.context.selectedEdgeIds).toEqual([]);
    expect(request.context.selectedJunctionIds).toEqual([]);
    expect(request.context.selectedTransitRouteIds).toEqual(['r1']);
    expect(parseContract('HelperChatRequest', request).ok).toBe(true);
  });

  it('sends scenarioId with scenarioVersionId, and drops the version when scenarioId is missing', () => {
    const both = buildChatRequest({
      ...base,
      context: { scenarioId: 'scn-1', scenarioVersionId: 'v000001' },
    });
    expect(both.scenarioId).toBe('scn-1');
    expect(both.scenarioVersionId).toBe('v000001');
    const orphan = buildChatRequest({
      ...base,
      context: { areaId: 'area-1', scenarioVersionId: 'v000001', selectedTransitRouteIds: ['r1'] },
    });
    expect(orphan).not.toHaveProperty('scenarioVersionId');
    expect(orphan).not.toHaveProperty('scenarioId');
    expect(orphan.areaId).toBe('area-1');
    expect(orphan.context.selectedTransitRouteIds).toEqual(['r1']);
    expect(parseContract('HelperChatRequest', orphan).ok).toBe(true);
    const scenarioOnly = buildChatRequest({ ...base, context: { scenarioId: 'scn-1' } });
    expect(scenarioOnly.scenarioId).toBe('scn-1');
    expect(parseContract('HelperChatRequest', scenarioOnly).ok).toBe(true);
  });
  it('merges scenarioId through the bridge', () => {
    const bridge = createHelperBridge();
    bridge.register(Symbol('a'), { scenarioId: 'scn-1', scenarioVersionId: 'v000002' });
    expect(bridge.snapshot()).toEqual({ scenarioId: 'scn-1', scenarioVersionId: 'v000002' });
  });
  it('Property: any context yields a contract-valid request (Validates: DC-49 request invariant)', () => {
    const ids = fc.array(fc.stringMatching(/^[A-Za-z0-9_#:-]{1,20}$/), { maxLength: 80 });
    fc.assert(
      fc.property(
        fc.option(fc.constant('net-1'), { nil: undefined }),
        ids,
        ids,
        ids,
        fc.option(fc.constantFrom('SELECT', 'DIRECTION', 'SIGNAL', 'TRANSIT' as const), {
          nil: undefined,
        }),
        fc.option(fc.constant('scn-1'), { nil: undefined }),
        fc.option(fc.constantFrom('v000001', 'v000042'), { nil: undefined }),
        (
          networkRevisionId,
          edges,
          junctions,
          routes,
          activeTool,
          scenarioId,
          scenarioVersionId,
        ) => {
          const request = buildChatRequest({
            ...base,
            context: {
              networkRevisionId,
              scenarioId,
              scenarioVersionId,
              selectedEdgeIds: edges,
              selectedJunctionIds: junctions,
              selectedTransitRouteIds: routes,
              activeTool: activeTool,
            },
          });
          expect(parseContract('HelperChatRequest', request).ok).toBe(true);
          // A version is never sent without its scenario.
          if (request.scenarioVersionId !== undefined) expect(request.scenarioId).toBeDefined();
        },
      ),
    );
  });
});

describe('buildMemoryListQuery', () => {
  it('puts only the optional parameters on the query', () => {
    expect(buildMemoryListQuery({ projectId: 'prj-1', cursor: 'abc' })).toEqual({
      ok: true,
      query: { cursor: 'abc' },
    });
  });
  it('rejects an invalid project ID', () => {
    expect(buildMemoryListQuery({ projectId: 'nope' }).ok).toBe(false);
  });
});

describe('the proposal port (Requirement 17.25, 17.27)', () => {
  const makePort = (): HelperProposalPort & { fire: () => void } => {
    const listeners = new Set<() => void>();
    return {
      availability: () => 'READY',
      preview: () => undefined,
      clearPreview: () => undefined,
      accept: () => Promise.resolve({ kind: 'REJECTED' }),
      reject: () => Promise.resolve({ kind: 'REJECTED' }),
      subscribe: (l) => {
        listeners.add(l);
        return () => listeners.delete(l);
      },
      fire: () => {
        for (const l of [...listeners]) l();
      },
    };
  };
  it('has no port until one registers, the latest wins, and dropping it restores the earlier one', () => {
    const bridge = createHelperBridge();
    expect(bridge.proposalPort()).toBeNull();
    const a = makePort();
    const b = makePort();
    const offA = bridge.registerProposalPort(a);
    const offB = bridge.registerProposalPort(b);
    expect(bridge.proposalPort()).toBe(b);
    offB();
    expect(bridge.proposalPort()).toBe(a);
    offA();
    expect(bridge.proposalPort()).toBeNull();
    offA();
    expect(bridge.proposalPort()).toBeNull();
  });
  it('notifies on register, on drop and when the current port says its availability changed', () => {
    const bridge = createHelperBridge();
    const seen = vi.fn();
    const stop = bridge.subscribeProposalPort(seen);
    const a = makePort();
    const off = bridge.registerProposalPort(a);
    expect(seen).toHaveBeenCalledTimes(1);
    a.fire();
    expect(seen).toHaveBeenCalledTimes(2);
    off();
    expect(seen).toHaveBeenCalledTimes(3);
    a.fire();
    expect(seen).toHaveBeenCalledTimes(3);
    stop();
  });
  it('useHelperProposalPort registers while mounted, ignores null, and does nothing without a provider', () => {
    const bridge = createHelperBridge();
    const port = makePort();
    function Host({ p }: { p: HelperProposalPort | null }): null {
      useHelperProposalPort(p);
      return null;
    }
    const view = render(
      <HelperBridgeProvider bridge={bridge}>
        <Host p={port} />
      </HelperBridgeProvider>,
    );
    expect(bridge.proposalPort()).toBe(port);
    view.unmount();
    expect(bridge.proposalPort()).toBeNull();
    render(
      <HelperBridgeProvider bridge={bridge}>
        <Host p={null} />
      </HelperBridgeProvider>,
    );
    expect(bridge.proposalPort()).toBeNull();
    expect(() => render(<Host p={port} />)).not.toThrow();
  });
});
