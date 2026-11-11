import { describe, expect, it, vi } from 'vitest';
import { createTestApi } from '../../../shared/api/testing';
import { createFakeFetch, jsonResponse } from '../../../shared/api/testing';
import { createRecordingLogger } from '../../../shared/logging/testing';
import { CORRELATION_ID, fakeRun, FAKE_RUN_ID } from '../testing/fixtures';
import { dispatchFailure, loadRun } from './use-run-session';

describe('loadRun', () => {
  it('dispatches runLoaded for a 200 and sends the session correlation ID (9.1)', async () => {
    const fake = createFakeFetch(() => jsonResponse(200, fakeRun()));
    const { client } = createTestApi({ fetchFn: fake.fetchFn });
    const dispatch = vi.fn();
    const logger = createRecordingLogger();
    const run = await loadRun(
      { api: client, logger, correlationId: CORRELATION_ID, canReplay: true },
      FAKE_RUN_ID,
      dispatch,
    );
    expect(run?.runId).toBe(FAKE_RUN_ID);
    expect(dispatch.mock.calls[0]?.[0]).toMatchObject({
      type: 'runLoaded',
      run: { runId: FAKE_RUN_ID },
    });
    expect(fake.calls[0]?.url).toContain(`/runs/${FAKE_RUN_ID}`);
    expect(fake.calls[0]?.headers['X-Correlation-Id']).toBe(CORRELATION_ID);
  });

  it('dispatches runFailed for a 404 (9.5)', async () => {
    const fake = createFakeFetch(() =>
      jsonResponse(404, {
        code: 'NOT_FOUND',
        message: 'x',
        correlationId: CORRELATION_ID,
        retryable: false,
      }),
    );
    const { client } = createTestApi({ fetchFn: fake.fetchFn });
    const dispatch = vi.fn();
    const run = await loadRun(
      {
        api: client,
        logger: createRecordingLogger(),
        correlationId: CORRELATION_ID,
        canReplay: true,
      },
      FAKE_RUN_ID,
      dispatch,
    );
    expect(run).toBeNull();
    expect(dispatch.mock.calls[0]?.[0]).toMatchObject({ type: 'runFailed' });
  });
});

describe('dispatchFailure', () => {
  const deps = () => ({
    api: createTestApi({ fetchFn: vi.fn() }).client,
    logger: createRecordingLogger(),
    correlationId: CORRELATION_ID,
    canReplay: true,
  });

  it('logs PLAYBACK_FORBIDDEN for a 403 while the gate grants run.replay (13.12)', () => {
    const d = deps();
    const dispatch = vi.fn();
    dispatchFailure(
      d,
      FAKE_RUN_ID,
      {
        kind: 'api',
        error: {
          envelope: {
            code: 'FORBIDDEN',
            message: 'x',
            correlationId: CORRELATION_ID,
            retryable: false,
          } as never,
          status: 403,
          source: 'server',
        },
      },
      dispatch,
    );
    expect(d.logger.entries.map((e) => e.event)).toEqual(['PLAYBACK_FORBIDDEN']);
    expect(dispatch.mock.calls[0]?.[0]).toMatchObject({ type: 'runFailed' });
  });

  it('turns a replay failure into replayInvalid with the correlation ID (8.5)', () => {
    const dispatch = vi.fn();
    dispatchFailure(
      deps(),
      FAKE_RUN_ID,
      { kind: 'replay', category: 'PLAYBACK_CHECKSUM_MISMATCH', correlationId: 'c1' },
      dispatch,
    );
    expect(dispatch).toHaveBeenCalledWith({
      type: 'replayInvalid',
      category: 'PLAYBACK_CHECKSUM_MISMATCH',
      correlationId: 'c1',
    });
  });
});
