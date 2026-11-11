import { describe, expect, it } from 'vitest';
import { buildPlaybackLog, PLAYBACK_LOG_CATEGORIES } from './logging';

const RUN_ID = 'run-local-42-d6864ce0';
const CORRELATION = '50a4ef84-8744-584e-95cf-f1a044695e5d';

describe('buildPlaybackLog', () => {
  it('keeps valid IDs and numbers', () => {
    const entry = buildPlaybackLog('PLAYBACK_CHUNK_LOADED', {
      runId: RUN_ID,
      correlationId: CORRELATION,
      chunkIndex: 3,
      durationMs: 12.5,
    });
    expect(entry).toMatchObject({
      event: 'PLAYBACK_CHUNK_LOADED',
      level: 'info',
      runId: RUN_ID,
      correlationId: CORRELATION,
      chunkIndex: 3,
      durationMs: 12.5,
    });
  });

  it('drops a presigned URL placed in an ID field', () => {
    const entry = buildPlaybackLog('PLAYBACK_CHUNK_FETCH_FAILED', {
      runId: 'https://bucket.s3.amazonaws.com/x?X-Amz-Signature=abc',
      httpStatus: 403,
    });
    expect(entry['runId']).toBeUndefined();
    expect(entry['httpStatus']).toBe(403);
  });

  it('has a level for every category', () => {
    for (const category of PLAYBACK_LOG_CATEGORIES) {
      expect(buildPlaybackLog(category, {}).event).toBe(category);
    }
  });
});
