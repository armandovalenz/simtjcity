// The shared read surface exports no write-side handle (Requirements 4.4, 17.4; design principle 4).
import { describe, expect, it, vi } from 'vitest';
import * as shared from './index';

// maplibre-gl needs a real browser; the barrel only has to load.
vi.mock('./map/maplibre', () => ({ createMap: vi.fn(), hasWebGl2: () => true }));

describe('src/shared/index.ts', () => {
  it('exports the documented read surface', () => {
    const expected = [
      'useRuntimeConfig',
      'useT',
      'useLocale',
      'formatNumber',
      'findBannedWording',
      'BANNED_WORDING',
      'defineEndpoint',
      'useApiClient',
      'useAction',
      'ErrorMessage',
      'useBusState',
      'useBusEvent',
      'claimSimulatedLabel',
      'setDataModeLabel',
      'useCurrentRole',
      'useSessionClaims',
      'can',
      'useCan',
      'getAccessToken',
      'getEventBus',
      'UnauthenticatedError',
      'isUnauthenticatedError',
      'LabelBar',
      'deriveLabels',
      'announce',
      'ConfirmDialog',
      'newCorrelationId',
      'newIdempotencyKey',
      'useLogger',
      'MapProvider',
      'useMap',
      'TERRAIN_SOURCE_ID',
      'Icon',
      'ICON_NAMES',
      'Flag',
      'Tooltip',
      'IconButton',
    ];
    for (const name of expected) expect(shared, name).toHaveProperty(name);
  });

  it.each([
    'TokenStore',
    'createTokenStore',
    'SessionWriter',
    'createSessionStore',
    'installSessionReader',
    'BusAdmin',
    'createEventBus',
    'installEventBus',
    'setProjectActive',
    'reset',
  ])('does not export %s', (name) => {
    expect(Object.keys(shared)).not.toContain(name);
  });
});
