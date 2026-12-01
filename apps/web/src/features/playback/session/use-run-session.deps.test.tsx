// useRunSession returns one `deps` object per distinct input. Consumers (the roads failure
// callbacks) list it as a hook dependency, so a fresh object per render restarted their effects.
import { cleanup, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { createFakeFetch, createTestApi, jsonResponse } from '../../../shared/api/testing';
import { ApiClientProvider } from '../../../shared/api/use-api-client';
import { createRecordingLogger } from '../../../shared/logging/testing';
import { LoggerProvider } from '../../../shared/logging/use-logger';
import { CORRELATION_ID, fakeRun, FAKE_RUN_ID } from '../testing/fixtures';
import { useRunSession } from './use-run-session';
afterEach(cleanup);

describe('useRunSession deps identity', () => {
  it('keeps the same deps object across re-renders, and replaces it when an input changes', () => {
    const fake = createFakeFetch(() => jsonResponse(200, fakeRun()));
    const { client } = createTestApi({ fetchFn: fake.fetchFn });
    const logger = createRecordingLogger();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <ApiClientProvider client={client}>
        <LoggerProvider logger={logger}>{children}</LoggerProvider>
      </ApiClientProvider>
    );
    const { result, rerender } = renderHook(
      (p: { canReplay: boolean }) => useRunSession(FAKE_RUN_ID, CORRELATION_ID, p.canReplay),
      { wrapper, initialProps: { canReplay: true } },
    );
    const first = result.current.deps;
    for (let i = 0; i < 10; i += 1) rerender({ canReplay: true });
    expect(result.current.deps).toBe(first);
    rerender({ canReplay: false });
    expect(result.current.deps).not.toBe(first);
    expect(result.current.deps).toMatchObject({ correlationId: CORRELATION_ID, canReplay: false });
  });
});
