// Map attribution, no service worker and no Cache Storage (task 18.5).
// Requirements: 8.3, 8.4
import { cleanup, screen, waitFor } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { OSM_COPYRIGHT_URL } from '../../src/shared/map/attribution';
import { MapProvider, useMap } from '../../src/shared/map/MapProvider';
import { SUPPORTED_LOCALES, renderBrowserScreen, text } from './harness';

afterEach(() => {
  cleanup();
});

// A local style: no sources and no layers, so loading it needs no network at all.
const LOCAL_STYLE_URL = `data:application/json,${encodeURIComponent(
  JSON.stringify({ version: 8, sources: {}, layers: [] }),
)}`;
const TILE_ATTRIBUTION = 'Fixture tile credit';

function MapStatus(): ReactElement {
  const { status } = useMap();
  return <p data-testid="map-status">{status}</p>;
}

describe.each(SUPPORTED_LOCALES)('MapProvider, %s', (locale) => {
  it('shows the attribution overlay with the OSM link and tileAttribution (8.4)', async () => {
    renderBrowserScreen(
      <div style={{ width: 640, height: 400 }}>
        <MapProvider initialView={{ center: [-117.03, 32.52], zoom: 11 }}>
          <MapStatus />
        </MapProvider>
      </div>,
      {
        locale,
        path: '/projects/prj-zona/playback',
        config: { tileStyleUrl: LOCAL_STYLE_URL, tileAttribution: TILE_ATTRIBUTION },
      },
    );
    const overlay = await screen.findByRole('group', {
      name: text(locale, 'map.attributionLabel'),
    });
    const link = overlay.querySelector('a');
    expect(link?.getAttribute('href')).toBe(OSM_COPYRIGHT_URL);
    expect(link?.textContent).toBe(text(locale, 'map.osmCredit'));
    expect(overlay.textContent).toContain(TILE_ATTRIBUTION);
  });

  it('registers no service worker and opens no Cache Storage entry (8.3, 8.4)', async () => {
    renderBrowserScreen(
      <div style={{ width: 640, height: 400 }}>
        <MapProvider initialView={{ center: [-117.03, 32.52], zoom: 11 }}>
          <MapStatus />
        </MapProvider>
      </div>,
      {
        locale,
        path: '/projects/prj-zona/playback',
        config: { tileStyleUrl: LOCAL_STYLE_URL, tileAttribution: TILE_ATTRIBUTION },
      },
    );
    await waitFor(
      () => {
        expect(screen.getByTestId('map-status').textContent).toBe('ready');
      },
      { timeout: 15_000 },
    );
    expect(await navigator.serviceWorker.getRegistrations()).toEqual([]);
    expect(await caches.keys()).toEqual([]);
  });
});
