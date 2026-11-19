// SumoNetworkView `children` slot (3d-playback X-11, task 33.1). The maplibre wrapper, the overlay
// and the live layer are labeled fakes that record call order; no WebGL runs.
// Requirements: 16.3 (3d-playback)
import { render, screen } from '@testing-library/react';
import { act, type ReactElement, useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiClientProvider } from '../../../shared/api/use-api-client';
import type { ApiClient } from '../../../shared/api/api-client';
import { RuntimeConfigProvider } from '../../../shared/config/runtime-config';
import { I18nProvider, SHIPPED_CATALOGS } from '../../../shared/i18n/i18n';
import { createRecordingLogger } from '../../../shared/logging/testing';
import { LoggerProvider } from '../../../shared/logging/use-logger';
import { useMap } from '../../../shared';
import { smallRoads } from '../testing/fixtures';
import { okResult } from '../testing/render';
import { SumoNetworkView } from './SumoNetworkView';

const order = vi.hoisted(() => ({ events: [] as string[], map: null as object | null }));

vi.mock('../../../shared/map/maplibre', () => {
  class FakeMap {
    private readonly handlers = new Map<string, (() => void)[]>();
    constructor() {
      order.map = this;
    }
    on(name: string, fn: () => void): void {
      this.handlers.set(name, [...(this.handlers.get(name) ?? []), fn]);
    }
    once(name: string, fn: () => void): void {
      this.on(name, fn);
    }
    emit(name: string): void {
      for (const fn of this.handlers.get(name) ?? []) fn();
    }
    fitBounds(): void {}
    remove(): void {}
  }
  return { createMap: () => new FakeMap(), hasWebGl2: () => true };
});
vi.mock('../map/overlay-controller', () => ({
  createOverlay: () => ({
    setData: () => order.events.push('overlay'),
    dispose: () => order.events.push('overlay-dispose'),
  }),
}));
vi.mock('./live-layer', () => ({
  createLiveLayer: () => {
    order.events.push('live-layer');
    return { setPoints: () => undefined, dispose: () => undefined };
  },
}));

const CONFIG = {
  envName: 'dev',
  apiBaseUrl: 'https://api.example.invalid',
  cognitoRegion: 'us-east-1',
  cognitoUserPoolId: 'us-east-1_AbCdEf123',
  cognitoClientId: 'publicclient123',
  cognitoDomain: 'https://auth.example.invalid',
  iotEndpoint: 'abc123-ats.iot.us-east-1.amazonaws.com',
  tileStyleUrl: 'https://tiles.example.invalid/style.json',
  tileApiKey: 'abcdefgh'.concat('12345678'),
  tileAttribution: 'OpenStreetMap contributors',
  fallbackMode: 'off',
  emailSandbox: false,
} as const;

beforeEach(() => {
  order.events = [];
  order.map = null;
});
afterEach(() => {
  vi.unstubAllGlobals();
});

function Child(): ReactElement {
  const { map, status } = useMap();
  useEffect(() => {
    order.events.push(`child:${status}:${map === order.map ? 'same-map' : 'other-map'}`);
  }, [map, status]);
  return <p data-testid="child">child</p>;
}

function mount(withChild: boolean): void {
  const send = ((_endpoint: unknown, args?: { params?: Record<string, string> }) =>
    Promise.resolve(
      okResult({
        role: args?.params?.['role'],
        url: `https://s3.example.invalid/${args?.params?.['role'] ?? ''}`,
        expiresAt: '2030-01-01T00:00:00Z',
      }),
    )) as unknown as ApiClient['send'];
  vi.stubGlobal('fetch', (url: string) =>
    Promise.resolve(
      url.endsWith('/networkGeometry')
        ? new Response('', { status: 404 })
        : new Response(JSON.stringify(smallRoads()), { status: 200 }),
    ),
  );
  render(
    <I18nProvider
      environment={{ storage: null, languages: ['en-US'], document }}
      catalogs={SHIPPED_CATALOGS}
    >
      <RuntimeConfigProvider config={CONFIG}>
        <LoggerProvider logger={createRecordingLogger()}>
          <ApiClientProvider client={{ send } as ApiClient}>
            <SumoNetworkView
              projectId="prj-test0001"
              areaId="area-test0001"
              networkRevisionId="net-test0001"
            >
              {withChild ? <Child /> : undefined}
            </SumoNetworkView>
          </ApiClientProvider>
        </LoggerProvider>
      </RuntimeConfigProvider>
    </I18nProvider>,
  );
}

async function loadMap(): Promise<void> {
  await vi.waitFor(() => {
    expect(order.map).not.toBeNull();
  });
  await act(async () => {
    (order.map as { emit(name: string): void }).emit('load');
    await Promise.resolve();
  });
}

describe('Feature: SumoNetworkView children slot', () => {
  it('mounts a child that reads the map via useMap after the overlay and live layer exist', async () => {
    mount(true);
    expect(screen.queryByTestId('child')).toBeNull();
    await loadMap();
    await screen.findByTestId('child');
    expect(order.events).toEqual(['overlay', 'live-layer', 'child:ready:same-map']);
  });

  it('does not mount the child before the network has loaded', async () => {
    mount(true);
    await vi.waitFor(() => {
      expect(order.map).not.toBeNull();
    });
    expect(order.events).toEqual([]);
    expect(screen.queryByTestId('child')).toBeNull();
  });

  it('without children it installs the same layers and renders nothing extra', async () => {
    mount(false);
    await loadMap();
    await vi.waitFor(() => {
      expect(order.events).toEqual(['overlay', 'live-layer']);
    });
    expect(screen.queryByTestId('child')).toBeNull();
    expect(screen.getByRole('img', { name: /Live simulation network/ })).toBeTruthy();
  });
});
