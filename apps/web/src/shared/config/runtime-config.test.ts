import { describe, expect, it } from 'vitest';
import { createRecordingLogger } from '../logging/testing';
import { loadRuntimeConfig, MAX_CONFIG_BYTES } from './runtime-config';

const VALID = {
  envName: 'dev',
  apiBaseUrl: 'https://api.example.invalid',
  cognitoRegion: 'xx-example-1',
  cognitoUserPoolId: 'xx-example-1_Example0',
  cognitoClientId: 'examplefakeclient',
  cognitoDomain: 'https://auth.example.invalid/',
  iotEndpoint: 'example.iot.xx-example-1.amazonaws.com',
  tileStyleUrl: 'https://tiles.example.invalid/style.json',
  tileApiKey: 'FAKEKEY1234',
  tileAttribution: 'Example attribution (fake)',
  fallbackMode: 'off',
  emailSandbox: true,
  terrainSourceUrl: 'https://tiles.example.invalid/terrain.json',
};

const ORIGIN = 'https://app.example.invalid';

const respond =
  (status: number, body: string): typeof fetch =>
  () =>
    Promise.resolve(new Response(body, { status }));

describe('loadRuntimeConfig', () => {
  it('parses a valid fixture and requests /config.json uncached from the same origin', async () => {
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    const fetchFn: typeof fetch = (input, init) => {
      calls.push({
        url: typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
        init,
      });
      return Promise.resolve(new Response(JSON.stringify(VALID), { status: 200 }));
    };
    const result = await loadRuntimeConfig(fetchFn, { origin: ORIGIN });
    expect(result).toEqual({ ok: true, config: VALID });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(`${ORIGIN}/config.json`);
    expect(calls[0]?.init).toMatchObject({ cache: 'no-store', credentials: 'same-origin' });
  });

  it('accepts demoPasswordLogin as an optional boolean and rejects other types', async () => {
    const parse = (extra: Record<string, unknown>) =>
      loadRuntimeConfig(respond(200, JSON.stringify({ ...VALID, ...extra })), { origin: ORIGIN });
    const on = await parse({ demoPasswordLogin: true });
    expect(on.ok && on.config.demoPasswordLogin).toBe(true);
    const absent = await parse({});
    expect(absent.ok && absent.config.demoPasswordLogin).toBeUndefined();
    expect((await parse({ demoPasswordLogin: 'true' })).ok).toBe(false);
  });
  it('accepts a config that omits terrainSourceUrl', async () => {
    const withoutTerrain = Object.fromEntries(
      Object.entries(VALID).filter(([key]) => key !== 'terrainSourceUrl'),
    );
    const result = await loadRuntimeConfig(respond(200, JSON.stringify(withoutTerrain)), {
      origin: ORIGIN,
    });
    expect(result.ok).toBe(true);
  });

  const failures: ReadonlyArray<[string, typeof fetch, number | undefined]> = [
    ['missing file (404)', respond(404, 'not found'), 404],
    ['forbidden (403)', respond(403, ''), 403],
    ['network failure', () => Promise.reject(new TypeError('offline')), undefined],
    ['non-JSON body', respond(200, '<html>not json</html>'), 200],
    [
      'a 17 KiB body',
      respond(200, JSON.stringify({ ...VALID, tileAttribution: 'x'.repeat(17 * 1024) })),
      200,
    ],
    ['an extra key', respond(200, JSON.stringify({ ...VALID, extra: 1 })), 200],
  ];

  it.each(failures)('returns CONFIG_INVALID for %s', async (_name, fetchFn, status) => {
    const logger = createRecordingLogger();
    const result = await loadRuntimeConfig(fetchFn, { origin: ORIGIN, logger });
    expect(result).toEqual({ ok: false, category: 'CONFIG_INVALID' });
    expect(logger.entries).toHaveLength(1);
    expect(logger.entries[0]?.['failureCategory']).toBe('CONFIG_INVALID');
    expect(logger.entries[0]?.['httpStatus']).toBe(status);
  });

  it('logs the category and status only, never the body or the tile key', async () => {
    const logger = createRecordingLogger();
    await loadRuntimeConfig(respond(200, JSON.stringify({ ...VALID, extra: 1 })), {
      origin: ORIGIN,
      logger,
    });
    const logged = JSON.stringify(logger.entries);
    expect(logged).not.toContain(VALID.tileApiKey);
    expect(logged).not.toContain('tiles.example.invalid');
    expect(Object.keys(logger.entries[0] ?? {}).sort()).toEqual(
      ['event', 'failureCategory', 'httpStatus', 'level'].sort(),
    );
  });

  it('keeps the limit at 16 KiB', () => {
    expect(MAX_CONFIG_BYTES).toBe(16384);
  });
});
