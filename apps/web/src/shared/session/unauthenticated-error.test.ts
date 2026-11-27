import { afterEach, describe, expect, it } from 'vitest';
import {
  getAccessToken,
  getEventBus,
  UnauthenticatedError,
  isUnauthenticatedError,
} from '../index';
import { installAccessTokenSource } from './access-token';
import { createEventBus } from '../events/event-bus';
import { createRecordingLogger } from '../logging/testing';
import { installEventBus } from '../events/use-bus';

describe('UnauthenticatedError', () => {
  afterEach(() => {
    installAccessTokenSource(null);
    installEventBus(null);
  });
  it('has code UNAUTHENTICATED and keeps the NO_SESSION message', () => {
    const e = new UnauthenticatedError();
    expect(e).toBeInstanceOf(Error);
    expect(e.code).toBe('UNAUTHENTICATED');
    expect(e.message).toBe('NO_SESSION');
    expect(isUnauthenticatedError(e)).toBe(true);
  });
  it('isUnauthenticatedError rejects other values', () => {
    expect(isUnauthenticatedError(new Error('NO_SESSION'))).toBe(false);
    expect(isUnauthenticatedError(null)).toBe(false);
    expect(isUnauthenticatedError({ code: 'UNAUTHENTICATED' })).toBe(true);
  });
  it('getAccessToken passes through the typed rejection from the source', async () => {
    installAccessTokenSource(() => Promise.reject(new UnauthenticatedError()));
    const err = await getAccessToken().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(UnauthenticatedError);
    expect((err as Error).message).toBe('NO_SESSION');
  });
  it('getEventBus returns the installed bus and throws when none is installed', () => {
    expect(() => getEventBus()).toThrow();
    const bus = createEventBus(createRecordingLogger());
    installEventBus(bus);
    expect(getEventBus()).toBe(bus);
  });
});
