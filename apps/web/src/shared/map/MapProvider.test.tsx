// Map_Provider unit tests with the maplibre wrapper mocked (task 13.3).
// Requirements: 8.1, 8.4, 8.5, 8.6
import { render, screen } from '@testing-library/react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RuntimeConfigProvider, type RuntimeConfig } from '../config/runtime-config';
import { I18nProvider, type LocaleEnvironment } from '../i18n/i18n';
import type { Locale } from '../i18n/locale';
import { createRecordingLogger } from '../logging/testing';
import { LoggerProvider } from '../logging/use-logger';
import { MapProvider, useMap } from './MapProvider';

type Handler = (event: unknown) => void;

class FakeMap {
  static instances: FakeMap[] = [];
  handlers = new Map<string, Handler[]>();
  sources = new Map<string, unknown>();
  removed = false;
  constructor(public options: Record<string, unknown>) {
    FakeMap.instances.push(this);
  }
  on(name: string, fn: Handler): void {
    this.handlers.set(name, [...(this.handlers.get(name) ?? []), fn]);
  }
  once(name: string, fn: Handler): void {
    this.on(name, fn);
  }
  emit(name: string, event: unknown = {}): void {
    for (const fn of this.handlers.get(name) ?? []) fn(event);
  }
  getSource(id: string): unknown {
    return this.sources.get(id);
  }
  addSource(id: string, spec: unknown): void {
    this.sources.set(id, spec);
  }
  remove(): void {
    this.removed = true;
  }
}

const webgl = vi.hoisted(() => ({ available: true }));
vi.mock('./maplibre', () => ({
  createMap: (options: Record<string, unknown>) => new FakeMap(options),
  hasWebGl2: () => webgl.available,
}));

const KEY = 'FAKEKEY1234';
const STYLE = 'https://api.maptiler.com/maps/streets/style.json';

function config(overrides: Partial<RuntimeConfig> = {}): RuntimeConfig {
  return {
    envName: 'dev',
    apiBaseUrl: 'https://api.example.invalid',
    cognitoRegion: 'xx-example-1',
    cognitoUserPoolId: 'xx-example-1_Example0',
    cognitoClientId: 'examplefakeclient',
    cognitoDomain: 'https://auth.example.invalid/',
    iotEndpoint: 'example.iot.xx-example-1.amazonaws.com',
    tileStyleUrl: STYLE,
    tileApiKey: KEY,
    tileAttribution: '© MapTiler © OpenStreetMap contributors',
    fallbackMode: 'off',
    emailSandbox: true,
    ...overrides,
  };
}

function env(locale: Locale): LocaleEnvironment {
  return {
    storage: null,
    languages: [locale],
    document: { documentElement: { lang: '' } as HTMLElement },
  };
}

function Probe(): null {
  return null;
}

function renderProvider(
  cfg: RuntimeConfig,
  locale: Locale = 'en-US',
  initialView?: { center: [number, number]; zoom: number },
) {
  const logger = createRecordingLogger();
  const utils = render(
    <I18nProvider environment={env(locale)}>
      <RuntimeConfigProvider config={cfg}>
        <LoggerProvider logger={logger}>
          <MapProvider {...(initialView ? { initialView } : {})}>
            <Probe />
          </MapProvider>
        </LoggerProvider>
      </RuntimeConfigProvider>
    </I18nProvider>,
  );
  return { logger, ...utils };
}

function current(): FakeMap {
  const map = FakeMap.instances.at(-1);
  if (map === undefined) throw new Error('no map was created');
  return map;
}

beforeEach(() => {
  FakeMap.instances = [];
  webgl.available = true;
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('MapProvider', () => {
  it('creates one map with the keyed style, no attribution control and [lng, lat] center', () => {
    renderProvider(config(), 'en-US', { center: [-117.03, 32.52], zoom: 11 });
    expect(FakeMap.instances).toHaveLength(1);
    const { options } = current();
    expect(options['style']).toBe(`${STYLE}?key=${KEY}`);
    expect(options['attributionControl']).toBe(false);
    expect(options['center']).toEqual([-117.03, 32.52]);
    expect(options['zoom']).toBe(11);
  });

  it('adds the key to MapTiler requests only', () => {
    renderProvider(config());
    const transform = current().options['transformRequest'] as (url: string) => { url: string };
    expect(transform('https://api.maptiler.com/tiles/1.pbf').url).toContain(`key=${KEY}`);
    const other = 'https://tiles.example.invalid/1.pbf';
    expect(transform(other).url).toBe(other);
  });

  it('removes the map on unmount', () => {
    const { unmount } = renderProvider(config());
    const map = current();
    unmount();
    expect(map.removed).toBe(true);
  });

  it('shows the 8.6 text with a reference and logs no key or URL on a style error before load', () => {
    const { logger } = renderProvider(config());
    act(() => {
      current().emit('error', { error: { status: 401, url: `${STYLE}?key=${KEY}` } });
    });
    expect(screen.getByText('Map tiles could not be loaded.')).toBeTruthy();
    expect(screen.getByText(/^Reference: /)).toBeTruthy();
    expect(logger.entries).toHaveLength(1);
    const serialized = JSON.stringify(logger.entries);
    expect(serialized).not.toContain(KEY);
    expect(serialized).not.toContain('maptiler');
    expect(logger.entries[0]).toMatchObject({
      event: 'map.style.failed',
      failureCategory: 'MAP_STYLE_FAILED',
      httpStatus: 401,
    });
  });

  it('ignores an error after load', () => {
    const { logger } = renderProvider(config());
    act(() => {
      current().emit('load');
      current().emit('error', { error: { status: 500, url: STYLE } });
    });
    expect(screen.queryByText('Map tiles could not be loaded.')).toBeNull();
    expect(logger.entries).toHaveLength(0);
  });

  it('shows the WebGL2 message and creates no map without WebGL2', () => {
    webgl.available = false;
    renderProvider(config());
    expect(FakeMap.instances).toHaveLength(0);
    expect(
      screen.getByText('This browser cannot show the map. Use a browser with WebGL 2 support.'),
    ).toBeTruthy();
  });

  it('registers terrain only when terrainSourceUrl is present', () => {
    renderProvider(config());
    act(() => {
      current().emit('load');
    });
    expect(current().sources.size).toBe(0);

    renderProvider(
      config({ terrainSourceUrl: 'https://api.maptiler.com/tiles/terrain-rgb/tiles.json' }),
    );
    act(() => {
      current().emit('load');
    });
    expect(current().sources.get('simtj-terrain')).toEqual({
      type: 'raster-dem',
      url: `https://api.maptiler.com/tiles/terrain-rgb/tiles.json?key=${KEY}`,
      encoding: 'mapbox',
      tileSize: 512,
    });
  });

  it('exposes the status through useMap', () => {
    let seen = '';
    function Status(): null {
      seen = useMap().status;
      return null;
    }
    render(
      <I18nProvider environment={env('en-US')}>
        <RuntimeConfigProvider config={config()}>
          <LoggerProvider logger={createRecordingLogger()}>
            <MapProvider>
              <Status />
            </MapProvider>
          </LoggerProvider>
        </RuntimeConfigProvider>
      </I18nProvider>,
    );
    expect(seen).toBe('loading');
    act(() => {
      current().emit('load');
    });
    expect(seen).toBe('ready');
  });

  it.each([
    ['en-US', '© OpenStreetMap contributors', 'Map attribution'],
    ['es-MX', '© OpenStreetMap contributors', 'Atribución del mapa'],
  ] as const)('renders the attribution overlay in %s', (locale, credit, label) => {
    renderProvider(config(), locale);
    const group = screen.getByRole('group', { name: label });
    expect(group).toBeTruthy();
    const link = screen.getByRole('link', { name: credit });
    expect(link.getAttribute('href')).toBe('https://www.openstreetmap.org/copyright');
    expect(group.textContent).toContain('MapTiler');
    expect(group.textContent.match(/OpenStreetMap/g)).toHaveLength(1);
  });
});
