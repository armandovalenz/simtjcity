import { PERMISSION_MATRIX, ROLES, type Role } from '@simtj/contracts';
import { act, cleanup, screen } from '@testing-library/react';
import fc from 'fast-check';
import { afterEach, describe, expect, it } from 'vitest';
import type { RuntimeConfig } from '../../../shared';
import { makeRealtimeControllerFactory } from '../client/controller';
import type { ControllerPlatform } from '../client/controller-core';
import { createFakeClock } from '../client/testing/fake-clock';
import { createFakeTransport } from '../client/testing/fake-transport';
import { decideLiveAccess } from '../model/live-access';
import { createRecordingLogger } from '../../../shared/logging/testing';
import { SHIPPED_CATALOGS, translate } from '../../../shared/i18n/i18n';
import { RunStatusPanel } from './RunStatusPanel';
import {
  captureAnnouncements,
  makeRun,
  renderWithProviders,
  TEST_PROJECT_ID,
  TEST_RUN_ID,
} from './testing/render';

const ROLES_OR_NULL: readonly (Role | null)[] = [...ROLES, null];
const b64url = (v: unknown): string =>
  btoa(JSON.stringify(v)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
const tokenFor = (role: Role | null, exp: number): string =>
  `${b64url({ alg: 'none' })}.${b64url({
    sub: '0b1c2d3e-0000-4000-8000-000000000001',
    exp,
    'cognito:groups': role === null ? [] : [role],
  })}.sig`;
const flush = async (): Promise<void> => {
  for (let i = 0; i < 400; i += 1) await Promise.resolve();
};
const en = (key: string): string => translate(SHIPPED_CATALOGS['en-US'], key as never);

afterEach(() => {
  cleanup();
});

describe('Property 26: the browser tries a live connection exactly for roles granted run.viewLive', () => {
  // Feature: realtime-mqtt, Property 26
  // **Validates: Requirements 13.1, 13.2, 13.4, 13.10**
  it('decideLiveAccess equals the Permission_Matrix for every role and null', () => {
    fc.assert(
      fc.property(fc.constantFrom(...ROLES_OR_NULL), (role) => {
        const expected =
          role === null ? false : PERMISSION_MATRIX[role]['run.viewLive'] === 'ALLOW';
        expect(decideLiveAccess(role)).toBe(expected);
      }),
    );
  });

  it('connects exactly when the matrix allows, and the denied view says why and never shows LIVE', async () => {
    const capture = captureAnnouncements();
    try {
      await fc.assert(
        fc.asyncProperty(fc.constantFrom(...ROLES_OR_NULL), async (role) => {
          const view = renderWithProviders(
            <RunStatusPanel projectId={TEST_PROJECT_ID} runId={TEST_RUN_ID} />,
            { role, stored: makeRun('RUNNING') },
            capture.spoken,
          );
          const clock = createFakeClock(1_000);
          const transport = createFakeTransport();
          const labels: Array<'LIVE' | null> = [];
          const epoch0 = 1_900_000_000_000;
          const platform: ControllerPlatform = {
            transport,
            clock,
            epochMs: () => epoch0 + (clock.nowMs() - 1_000),
            setTimer: (atMs, fn) => clock.setTimer(atMs, fn),
            random: () => 0.5,
            randomBytes: (n) => Uint8Array.from({ length: n }, (_, i) => i % 256),
            setLiveLabel: (_bus, v) => {
              labels.push(v);
            },
          };
          const handle = makeRealtimeControllerFactory(platform)({
            projectId: TEST_PROJECT_ID,
            runId: TEST_RUN_ID,
            bus: view.bus,
            api: view.api,
            getAccessToken: () => Promise.resolve(tokenFor(role, epoch0 / 1000 + 3_600)),
            logger: createRecordingLogger(),
            config: {
              envName: 'dev',
              iotEndpoint: 'abc123-ats.iot.us-west-2.amazonaws.com',
            } as RuntimeConfig,
          });

          await act(async () => {
            await handle.start();
            await flush();
          });

          const allowed = decideLiveAccess(role);
          expect(transport.connects.length).toBe(allowed ? 1 : 0);
          if (!allowed) {
            expect(await screen.findByText(en('realtime.liveUnavailableForRole'))).toBeTruthy();
            expect(labels).not.toContain('LIVE');
            expect(view.bus.get('labels.dataMode').realtime).toBeNull();
            expect(view.bus.get('realtime.runState')).toBeNull();
          }
          await act(async () => {
            handle.stop();
            await flush();
          });
          view.unmount();
        }),
      );
    } finally {
      capture.restore();
    }
    // 100 renders plus 100 controller starts: well under 5 s alone, but the default 5 s test timeout
    // is hit when the whole monorepo's suites run in parallel (observed in `pnpm test`).
  }, 60_000);
});
