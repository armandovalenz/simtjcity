import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCapturingLogger } from '../log/logger.js';
import { buildPreTokenResponse } from '../domain/pre-token.js';
import { preTokenGeneration, type PreTokenGenerationEvent } from './pre-token.js';

const ADMIN = 'simtj-admin';
const PLAYER = 'simtj-player';
const SIGN_IN = 'TokenGeneration_Authentication';
const REFRESH = 'TokenGeneration_RefreshTokens';

function eventFor(triggerSource: string, groups: readonly string[] | null | undefined) {
  return {
    triggerSource,
    userName: 'user-name-that-must-not-be-logged',
    request: {
      userAttributes: {
        email: 'someone@example.test',
        sub: '11111111-1111-4111-8111-111111111111',
      },
      groupConfiguration: { groupsToOverride: groups, iamRolesToOverride: [] },
    },
    response: {},
  } as unknown as PreTokenGenerationEvent;
}

function run(event: PreTokenGenerationEvent) {
  const logger = createCapturingLogger();
  let t = 0;
  const handler = preTokenGeneration(logger, () => (t += 3));
  return { logger, result: handler(event) };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Pre_Token_Trigger (24.1 to 24.4)', () => {
  it('overrides the groups with the single highest Role', async () => {
    const { result } = run(eventFor(SIGN_IN, ['other', PLAYER, ADMIN, 'simtj-scenario-runner']));
    const out = await result;
    expect(out.response).toEqual({
      claimsAndScopeOverrideDetails: { groupOverrideDetails: { groupsToOverride: [ADMIN] } },
    });
  });

  it('ignores names that are not a Role_Group, near-misses included', async () => {
    const { result } = run(eventFor(SIGN_IN, ['SIMTJ-ADMIN', 'simtj-admin ', PLAYER]));
    const out = await result;
    expect(out.response).toMatchObject({
      claimsAndScopeOverrideDetails: { groupOverrideDetails: { groupsToOverride: [PLAYER] } },
    });
  });

  it.each([
    ['no Role_Group', ['users', 'SIMTJ-ADMIN']],
    ['an empty list', []],
    ['null', null],
    ['an absent field', undefined],
  ])('throws NO_ROLE for %s and leaves the response untouched', async (_name, groups) => {
    const event = eventFor(SIGN_IN, groups);
    const { result } = run(event);
    await expect(result).rejects.toThrow('NO_ROLE');
    expect(event.response).toEqual({});
  });

  it('throws NO_ROLE when the whole request block is missing', async () => {
    const { result } = run({ triggerSource: SIGN_IN });
    await expect(result).rejects.toThrow('NO_ROLE');
  });

  it('buildPreTokenResponse returns ok:false for no Role_Group', () => {
    expect(buildPreTokenResponse(['x'])).toEqual({ ok: false });
    expect(buildPreTokenResponse(undefined)).toEqual({ ok: false });
  });
});

describe('sign-in and refresh (24.7)', () => {
  it('give equal responses for the same groups', async () => {
    const groups = ['simtj-scenario-admin', PLAYER];
    const a = await run(eventFor(SIGN_IN, groups)).result;
    const b = await run(eventFor(REFRESH, groups)).result;
    const c = await run(eventFor('TokenGeneration_NewPasswordChallenge', groups)).result;
    expect(b.response).toEqual(a.response);
    expect(c.response).toEqual(a.response);
  });
});

describe('no outbound call (24.5)', () => {
  it('still succeeds with fetch, http, https, net and dns replaced by throwing stubs', async () => {
    const boom = (name: string) => () => {
      throw new Error(`outbound call: ${name}`);
    };
    vi.stubGlobal('fetch', boom('fetch'));
    for (const [label, mod] of [
      ['http', http],
      ['https', https],
      ['net', net],
      ['dns', dns],
    ] as const) {
      for (const fn of ['request', 'get', 'connect', 'createConnection', 'lookup', 'resolve']) {
        if (typeof (mod as unknown as Record<string, unknown>)[fn] === 'function') {
          vi.spyOn(mod as unknown as Record<string, () => unknown>, fn).mockImplementation(
            boom(`${label}.${fn}`),
          );
        }
      }
    }
    const out = await run(eventFor(SIGN_IN, [ADMIN])).result;
    expect(out.response).toBeDefined();
    await expect(run(eventFor(REFRESH, [])).result).rejects.toThrow('NO_ROLE');
    vi.unstubAllGlobals();
  });

  it('the bundle has no AWS SDK import and no process.env read (24.5, 24.6)', async () => {
    const built = await build({
      entryPoints: [new URL('./pre-token.ts', import.meta.url).pathname],
      bundle: true,
      write: false,
      platform: 'node',
      format: 'esm',
      target: 'node24',
      logLevel: 'silent',
    });
    const text = built.outputFiles[0]?.text ?? '';
    expect(text.length).toBeGreaterThan(0);
    expect(text).not.toMatch(/@aws-sdk|aws-sdk/);
    expect(text).not.toMatch(/process\.env/);
    expect(text).not.toMatch(/\bfetch\(|node:https?|node:net|node:dns/);
  });

  it('the handler and domain sources have no SDK import, env read or environment branch', () => {
    for (const file of ['./pre-token.ts', '../domain/pre-token.ts']) {
      const source = readFileSync(new URL(file, import.meta.url), 'utf8');
      expect(source).not.toMatch(/@aws-sdk/);
      expect(source).not.toMatch(/process\.env/);
    }
  });
});

describe('log line (24.8)', () => {
  it('logs triggerSource, role and durationMs, and no identity or token data', async () => {
    const { logger, result } = run(eventFor(REFRESH, [ADMIN]));
    await result;
    expect(logger.lines).toHaveLength(1);
    const line = JSON.parse(logger.lines[0] ?? '{}') as Record<string, unknown>;
    expect(line).toMatchObject({ triggerSource: REFRESH, role: ADMIN, durationMs: 3 });
    const text = logger.lines.join('\n');
    expect(text).not.toContain('someone@example.test');
    expect(text).not.toContain('user-name-that-must-not-be-logged');
    expect(text).not.toContain('11111111-1111-4111-8111-111111111111');
  });

  it('logs a failure category instead of a role when sign-in fails', async () => {
    const { logger, result } = run(eventFor(SIGN_IN, ['nope']));
    await expect(result).rejects.toThrow('NO_ROLE');
    const line = JSON.parse(logger.lines[0] ?? '{}') as Record<string, unknown>;
    expect(line).toMatchObject({ triggerSource: SIGN_IN, errorCode: 'NO_ROLE' });
    expect(line).not.toHaveProperty('role');
  });
});
