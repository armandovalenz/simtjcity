// SumoNetworkView in jsdom: no WebGL, so the map itself is not drawn; the accessible name, the
// read-only contract and the load states are. A scripted Api_Client and fetch (labeled fakes).
import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiClientProvider } from '../../../shared/api/use-api-client';
import { RuntimeConfigProvider } from '../../../shared/config/runtime-config';
import { I18nProvider, SHIPPED_CATALOGS } from '../../../shared/i18n/i18n';
import { createRecordingLogger } from '../../../shared/logging/testing';
import { LoggerProvider } from '../../../shared/logging/use-logger';
import { SumoNetworkView } from '../index';
import type { LivePoints } from './live-points';
import { smallRoads } from '../testing/fixtures';
import { okResult } from '../testing/render';
import type { ApiClient } from '../../../shared/api/api-client';
import type { Locale } from '../../../shared/i18n/locale';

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

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function mount(locale: Locale, livePoints?: LivePoints) {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  const calls: string[] = [];
  const send = ((endpoint: { id: string }, args?: { params?: Record<string, string> }) => {
    calls.push(`${endpoint.id}:${args?.params?.['role'] ?? ''}`);
    return Promise.resolve(
      okResult({
        role: args?.params?.['role'],
        url: `https://s3.example.invalid/${args?.params?.['role'] ?? ''}`,
        expiresAt: '2030-01-01T00:00:00Z',
      }),
    );
  }) as unknown as ApiClient['send'];
  const fetched: string[] = [];
  vi.stubGlobal('fetch', (url: string) => {
    fetched.push(url);
    if (url.endsWith('/networkGeometry')) return Promise.resolve(new Response('', { status: 404 }));
    return Promise.resolve(new Response(JSON.stringify(smallRoads()), { status: 200 }));
  });
  render(
    <I18nProvider
      environment={{ storage: null, languages: [locale], document }}
      catalogs={SHIPPED_CATALOGS}
    >
      <RuntimeConfigProvider config={CONFIG}>
        <LoggerProvider logger={createRecordingLogger()}>
          <ApiClientProvider client={{ send } as ApiClient}>
            <SumoNetworkView
              projectId="prj-test0001"
              areaId="area-test0001"
              networkRevisionId="net-test0001"
              {...(livePoints === undefined ? {} : { livePoints })}
            />
          </ApiClientProvider>
        </LoggerProvider>
      </RuntimeConfigProvider>
    </I18nProvider>,
  );
  return { calls, fetched };
}

const two: LivePoints = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [-117, 32.5] },
      properties: { vehicleId: 'a' },
    },
    { type: 'Feature', geometry: { type: 'Point', coordinates: [-117.1, 32.5] }, properties: {} },
  ],
};

describe('Feature: SumoNetworkView', () => {
  it('names the region with the vehicle count in Spanish', () => {
    mount('es-MX', two);
    expect(
      screen.getByRole('img', { name: 'Red de la simulación en vivo, 2 vehículos' }),
    ).toBeTruthy();
  });

  it('names the region in English and counts zero without points', () => {
    mount('en-US');
    expect(screen.getByRole('img', { name: 'Live simulation network, 0 vehicles' })).toBeTruthy();
  });

  it('requests the roads and geometry artifacts of the revision and nothing else', async () => {
    const { calls, fetched } = mount('en-US');
    await vi.waitFor(() => {
      expect(fetched).toHaveLength(2);
    });
    expect(calls.sort()).toEqual(['network.artifact:networkGeometry', 'network.artifact:roads']);
  });

  it('has no editing control', () => {
    mount('en-US');
    expect(screen.queryAllByRole('button')).toEqual([]);
    expect(screen.queryAllByRole('textbox')).toEqual([]);
  });
});
