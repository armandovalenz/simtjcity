import { describe, expect, it } from 'vitest';
import type { ClientError } from '../../../shared/api/types';
import { fakeRun, fakeResultsView } from '../testing/fixtures';
import { initialSession, playbackSessionReducer, type PlaybackSession } from './playback-session';

const notFound: ClientError = {
  envelope: {
    code: 'NOT_FOUND',
    correlationId: '11111111-2222-3333-4444-555555555555',
    retryable: false,
  } as ClientError['envelope'],
  status: 404,
  source: 'server',
};

const loaded = (): PlaybackSession =>
  playbackSessionReducer(initialSession(), { type: 'runLoaded', run: fakeRun() });

describe('playbackSessionReducer', () => {
  it('starts with no run', () => {
    expect(initialSession().runView).toEqual({ kind: 'none' });
  });

  it('runLoaded of a SUCCEEDED run with a manifest key starts loading the replay (9.1)', () => {
    const s = loaded();
    expect(s.replay).toBe('loading');
    expect(s.runView).toEqual({ kind: 'run', status: 'SUCCEEDED', hasManifestKey: true });
  });

  it('runLoaded of a RUNNING run opens no replay', () => {
    const s = playbackSessionReducer(initialSession(), {
      type: 'runLoaded',
      run: fakeRun({ status: 'RUNNING', resultManifestS3Key: undefined }),
    });
    expect(s.replay).toBe('idle');
  });

  it('resultsLoaded makes the replay ready', () => {
    const s = playbackSessionReducer(loaded(), { type: 'resultsLoaded', view: fakeResultsView() });
    expect(s.replay).toBe('ready');
    expect(s.results).not.toBeNull();
  });

  it('replayInvalid records the category and correlation ID and survives a refetch', () => {
    const invalid = playbackSessionReducer(loaded(), {
      type: 'replayInvalid',
      category: 'PLAYBACK_CHECKSUM_MISMATCH',
      correlationId: 'c',
    });
    expect(invalid.replay).toBe('invalid');
    const again = playbackSessionReducer(invalid, { type: 'runLoaded', run: fakeRun() });
    expect(again.replay).toBe('invalid');
  });

  it('a 404 clears the replay state at any point (9.5, PB-15)', () => {
    const ready = playbackSessionReducer(loaded(), {
      type: 'resultsLoaded',
      view: fakeResultsView(),
    });
    const s = playbackSessionReducer(ready, { type: 'runFailed', error: notFound });
    expect(s).toMatchObject({
      run: null,
      results: null,
      replay: 'idle',
      runView: { kind: 'error' },
    });
    expect(s.error).toBe(notFound);
  });

  it('a live session waits for Open replay after replayReady (7.5, 15.7)', () => {
    const running = playbackSessionReducer(initialSession(), {
      type: 'runLoaded',
      run: fakeRun({ status: 'RUNNING', resultManifestS3Key: undefined }),
    });
    const ready = playbackSessionReducer(running, { type: 'replayReady' });
    const succeeded = playbackSessionReducer(ready, { type: 'runLoaded', run: fakeRun() });
    expect(succeeded.replay).toBe('idle');
    const opened = playbackSessionReducer(succeeded, { type: 'openReplay' });
    expect(opened.replay).toBe('loading');
    expect(playbackSessionReducer(opened, { type: 'runLoaded', run: fakeRun() }).replay).toBe(
      'loading',
    );
  });

  it('records telemetry time and context loss', () => {
    expect(playbackSessionReducer(loaded(), { type: 'telemetry', atMs: 5 }).lastTelemetryAtMs).toBe(
      5,
    );
    expect(playbackSessionReducer(loaded(), { type: 'contextLost' }).contextLost).toBe(true);
  });
});
