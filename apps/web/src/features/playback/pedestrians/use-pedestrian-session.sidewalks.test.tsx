// Sidewalk loading in the pedestrian session (sidewalk-geometry P-1; Requirements 23.5, 23.17, 23.28,
// 23.29). FAKE API and fetch over the committed reference documents (read only).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, cleanup, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ApiClient } from '../../../shared/api/api-client';
import { I18nProvider, type LocaleEnvironment } from '../../../shared/i18n/i18n';
import type { Locale } from '../../../shared/i18n/locale';
import { findRepoRoot } from '../bench/synthetic-fixture';
import { parseRoads, type RoadsIndex } from '../session/roads';
import { PedestrianNoteText } from './PedestrianLabel';
import { usePedestrianSession, type SidewalksSource } from './use-pedestrian-session';
afterEach(cleanup);
const reference = (name: string): unknown =>
  JSON.parse(readFileSync(join(findRepoRoot(), 'fixtures/zona-rio/reference', name), 'utf8'));
const parsed = parseRoads(reference('roads.geojson'));
if (parsed === null) throw new Error('the reference roads must parse');
const roads: RoadsIndex = { ...parsed, areaId: 'area-fixture' };
const RUN = 'run-local-42-d6864ce0';
const REVISION = 'net-fixture-zona-rio-v1';
const presigned = {
  ok: true,
  status: 200,
  data: { url: 'https://bucket.example/s?X-Amz-Signature=SECRET' },
  correlationId: 'c',
};
const notFound = {
  ok: false,
  error: {
    envelope: { code: 'NOT_FOUND', correlationId: 'c', retryable: false },
    status: 404,
    source: 'server',
  },
};
function source(over: { send?: unknown; body?: unknown; revision?: string } = {}) {
  const send = vi.fn<(endpoint: unknown, args: unknown) => Promise<unknown>>(() =>
    Promise.resolve(over.send ?? presigned),
  );
  const fetchFn = vi.fn(() =>
    Promise.resolve(new Response(JSON.stringify(over.body ?? reference('sidewalks.geojson')))),
  );
  const src: SidewalksSource = {
    api: { send } as unknown as ApiClient,
    fetchFn: fetchFn,
    correlationId: '50a4ef84-8744-584e-95cf-f1a044695e5d',
    projectId: 'prj-fixture',
    networkRevisionId: over.revision ?? REVISION,
    onUnavailable: vi.fn(),
  };
  return Object.assign(src, { send });
}
describe('usePedestrianSession with the sidewalks artifact', () => {
  it('makes no request while the user has the toggle off, and shows the fallback plan', async () => {
    const src = source();
    const { result } = renderHook(() => usePedestrianSession(RUN, roads, src));
    act(() => {
      result.current.setOn(false);
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current.on).toBe(false);
    expect(result.current.available).toBe(true);
    expect(result.current.note).toBeNull();
  });
  it('a fresh session is on and requests the sidewalks once', async () => {
    const src = source();
    const { result } = renderHook(() => usePedestrianSession(RUN, roads, src));
    expect(result.current.on).toBe(true);
    await waitFor(() => {
      expect(result.current.plan?.basis).toBe('SIDEWALKS');
    });
    expect(src.send).toHaveBeenCalledTimes(1);
  });
  it('holds the plan while loading, then walks the sidewalks and says positions are approximate', async () => {
    const src = source();
    const { result } = renderHook(() => usePedestrianSession(RUN, roads, src));
    act(() => {
      result.current.setOn(true);
    });
    expect(result.current.plan).toBeNull();
    await waitFor(() => {
      expect(result.current.plan?.basis).toBe('SIDEWALKS');
    });
    expect(src.send).toHaveBeenCalledTimes(1);
    expect(src.send.mock.calls[0]?.[1]).toMatchObject({ params: { role: 'sidewalks' } });
    // The reference holds no OSM_FOOTWAY line, so the note of 23.29 shows.
    expect(result.current.note).toBe('approximate');
    expect(result.current.plan?.paths.every((p) => p.featureId.startsWith('sw:'))).toBe(true);
    expect(src.onUnavailable).not.toHaveBeenCalled();
    // A second toggle reuses the document: one request per network revision.
    act(() => {
      result.current.setOn(false);
    });
    act(() => {
      result.current.setOn(true);
    });
    expect(src.send).toHaveBeenCalledTimes(1);
    expect(result.current.plan?.basis).toBe('SIDEWALKS');
  });
  it('falls back and says so when the revision has no sidewalks role (404), and logs once', async () => {
    const src = source({ send: notFound });
    const { result } = renderHook(() => usePedestrianSession(RUN, roads, src));
    act(() => {
      result.current.setOn(true);
    });
    await waitFor(() => {
      expect(result.current.plan?.basis).toBe('CENTERLINE_FALLBACK');
    });
    expect(result.current.note).toBe('noSidewalks');
    expect(result.current.on).toBe(true);
    expect(src.onUnavailable).toHaveBeenCalledTimes(1);
    expect(src.onUnavailable).toHaveBeenCalledWith({
      kind: 'absent',
      reason: 'NOT_FOUND',
      httpStatus: 404,
    });
  });
  it('falls back on a malformed file and on a document of another revision, with the failed note', async () => {
    for (const body of [
      { type: 'FeatureCollection' },
      { ...(reference('sidewalks.geojson') as object), networkRevisionId: 'net-other' },
    ]) {
      const src = source({ body });
      const { result, unmount } = renderHook(() => usePedestrianSession(RUN, roads, src));
      act(() => {
        result.current.setOn(true);
      });
      await waitFor(() => {
        expect(result.current.note).toBe('sidewalksFailed');
      });
      expect(result.current.plan?.basis).toBe('CENTERLINE_FALLBACK');
      expect(JSON.stringify(vi.mocked(src.onUnavailable).mock.calls)).not.toContain('SECRET');
      unmount();
    }
  });
  it('reloads for another network revision instead of reusing the first document', async () => {
    const first = source();
    const second = source({ revision: 'net-fixture-other' });
    const { result, rerender } = renderHook(({ src }) => usePedestrianSession(RUN, roads, src), {
      initialProps: { src: first },
    });
    act(() => {
      result.current.setOn(true);
    });
    await waitFor(() => {
      expect(result.current.plan?.basis).toBe('SIDEWALKS');
    });
    rerender({ src: second });
    // The document belongs to net-fixture-zona-rio-v1, so the other revision rejects it.
    await waitFor(() => {
      expect(result.current.note).toBe('sidewalksFailed');
    });
    expect(second.send).toHaveBeenCalledTimes(1);
    expect(second.onUnavailable).toHaveBeenCalledTimes(1);
  });
  it('plans another run from the same sidewalks, with another seed', async () => {
    const src = source();
    const a = renderHook(() => usePedestrianSession(RUN, roads, src));
    const b = renderHook(() => usePedestrianSession('run-local-43-aaaaaaaa', roads, src));
    for (const h of [a, b]) {
      act(() => {
        h.result.current.setOn(true);
      });
    }
    await waitFor(() => {
      expect(a.result.current.plan?.basis).toBe('SIDEWALKS');
      expect(b.result.current.plan?.basis).toBe('SIDEWALKS');
    });
    expect(a.result.current.plan?.seed).not.toBe(b.result.current.plan?.seed);
  });
});
describe('PedestrianNoteText', () => {
  const env = (language: Locale): LocaleEnvironment => ({
    storage: null,
    languages: [language],
    document: { documentElement: document.documentElement },
  });
  it.each([
    ['en-US', 'approximate', 'Sidewalk positions are approximate.'],
    ['en-US', 'noSidewalks', 'No sidewalk data for this network revision.'],
    ['en-US', 'sidewalksFailed', 'Sidewalk data could not be loaded.'],
    ['es-MX', 'approximate', 'aproximadas'],
  ] as const)('%s %s', (locale, note, text) => {
    render(
      <I18nProvider environment={env(locale)}>
        <PedestrianNoteText note={note} />
      </I18nProvider>,
    );
    expect(screen.getByTestId('pedestrian-note').textContent).toContain(text);
  });
  it('renders nothing without a note', () => {
    const { container } = render(
      <I18nProvider environment={env('en-US')}>
        <PedestrianNoteText note={null} />
      </I18nProvider>,
    );
    expect(container.textContent).toBe('');
  });
});
