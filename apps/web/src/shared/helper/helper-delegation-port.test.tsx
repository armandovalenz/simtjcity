// The bridge's delegation ports (spin-agent-delegation 4.1): features register what they can do,
// the Delegation card asks the bridge, and a port that throws or is dropped never breaks the card.
import { renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import {
  HelperBridgeProvider,
  createHelperBridge,
  useHelperDelegationPort,
  type HelperDelegationPort,
} from './helper-bridge';
import { INTERSECTION, SEGMENT } from './delegation-testing';

describe('delegation ports', () => {
  it('has nothing to show and no link without a port', () => {
    const bridge = createHelperBridge();
    expect(bridge.canShowPlaces()).toBe(false);
    expect(bridge.showPlaces([SEGMENT])).toBe(0);
    expect(bridge.delegationResultHref({ target: 'evaluation', requestId: 'r' })).toBeNull();
  });

  it('asks every port and returns the largest count, the newest link first', () => {
    const bridge = createHelperBridge();
    bridge.registerDelegationPort({ canShowPlaces: () => true, showPlaces: () => 1 });
    bridge.registerDelegationPort({ showPlaces: () => 2, resultHref: () => '/older' });
    bridge.registerDelegationPort({ resultHref: () => '/newer' });
    expect(bridge.canShowPlaces()).toBe(true);
    expect(bridge.showPlaces([SEGMENT, INTERSECTION])).toBe(2);
    expect(bridge.delegationResultHref({ target: 'evaluation', requestId: 'r' })).toBe('/newer');
  });

  it('treats a port that throws as unable, and drops a port when its unregister runs', () => {
    const bridge = createHelperBridge();
    const bad: HelperDelegationPort = {
      canShowPlaces: () => {
        throw new Error('boom');
      },
      showPlaces: () => {
        throw new Error('boom');
      },
      resultHref: () => {
        throw new Error('boom');
      },
    };
    const off = bridge.registerDelegationPort(bad);
    expect(bridge.canShowPlaces()).toBe(false);
    expect(bridge.showPlaces([SEGMENT])).toBe(0);
    expect(bridge.delegationResultHref({ target: 'planning', requestId: 'r' })).toBeNull();
    const good = bridge.registerDelegationPort({ canShowPlaces: () => true });
    expect(bridge.canShowPlaces()).toBe(true);
    good();
    off();
    expect(bridge.canShowPlaces()).toBe(false);
  });

  it("notifies listeners when a port is registered or dropped, and forwards a port's own changes", () => {
    const bridge = createHelperBridge();
    const listener = vi.fn();
    bridge.subscribeDelegationPorts(listener);
    let fire: () => void = () => undefined;
    const off = bridge.registerDelegationPort({
      subscribe: (l) => {
        fire = l;
        return () => undefined;
      },
    });
    expect(listener).toHaveBeenCalledTimes(1);
    fire();
    expect(listener).toHaveBeenCalledTimes(2);
    off();
    expect(listener).toHaveBeenCalledTimes(3);
  });

  it('useHelperDelegationPort registers while mounted and does nothing for null or without a provider', () => {
    const bridge = createHelperBridge();
    const wrapper = ({ children }: { children?: ReactNode }) => (
      <HelperBridgeProvider bridge={bridge}>{children}</HelperBridgeProvider>
    );
    const port: HelperDelegationPort = { canShowPlaces: () => true };
    const { unmount } = renderHook(
      () => {
        useHelperDelegationPort(port);
      },
      { wrapper },
    );
    expect(bridge.canShowPlaces()).toBe(true);
    unmount();
    expect(bridge.canShowPlaces()).toBe(false);
    renderHook(
      () => {
        useHelperDelegationPort(null);
      },
      { wrapper },
    );
    expect(bridge.canShowPlaces()).toBe(false);
    expect(() =>
      renderHook(() => {
        useHelperDelegationPort(port);
      }),
    ).not.toThrow();
  });
});
