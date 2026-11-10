// Registry tolerance for missing Feature_Module entries (WS-16, 4.1, 12.1). Uses loader doubles,
// never a real src/features/<name> directory.
import { screen } from '@testing-library/react';
import { Suspense } from 'react';
import { describe, expect, it } from 'vitest';
import { createRouter, renderScreen } from '../testing';
import { FeatureRoute } from './FeatureRoute';
import { createFeatureRegistry } from './registry';

const NOT_AVAILABLE = 'This view is not available in this build.';
const responder = createRouter({});
const Double = () => <p data-testid="double-editor">editor double</p>;

function Host(props: {
  readonly entry: ReturnType<typeof createFeatureRegistry>['FEATURES']['editor'];
}) {
  const C = props.entry.Component;
  return (
    <Suspense fallback={<p>loading</p>}>
      <C projectId="prj-p1" />
    </Suspense>
  );
}

describe('createFeatureRegistry', () => {
  it('with no entries, every feature renders an accessible not-available status', async () => {
    const { FEATURES } = createFeatureRegistry({});
    for (const name of ['editor', 'playback', 'realtime', 'comparison'] as const) {
      const view = renderScreen(<Host entry={FEATURES[name]} />, { responder });
      const text = await screen.findByText(NOT_AVAILABLE);
      expect(text.closest('[role="status"]')).not.toBeNull();
      view.unmount();
    }
  });

  it('with no entries, loadRealtimeController rejects', async () => {
    const { loadRealtimeController } = createFeatureRegistry({});
    await expect(loadRealtimeController()).rejects.toThrow(/createRealtimeController/);
  });

  it('picks up an existing entry and keeps the others not-available', async () => {
    const { FEATURES } = createFeatureRegistry({
      '../../features/editor/index.tsx': () => Promise.resolve({ default: Double }),
    });
    renderScreen(<Host entry={FEATURES.editor} />, { responder });
    expect(await screen.findByTestId('double-editor')).toBeDefined();
    renderScreen(<Host entry={FEATURES.playback} />, { responder });
    expect(await screen.findByText(NOT_AVAILABLE)).toBeDefined();
  });

  it('returns the realtime factory when the entry exports it', async () => {
    const factory = () => ({ start: () => undefined, stop: () => undefined });
    const { loadRealtimeController } = createFeatureRegistry({
      '../../features/realtime/index.tsx': () =>
        Promise.resolve({ default: Double, createRealtimeController: factory }),
    });
    await expect(loadRealtimeController()).resolves.toBe(factory);
  });

  it('the real registry (no feature entries in this tree) routes to the not-available state', async () => {
    renderScreen(<FeatureRoute feature="editor" />, {
      responder,
      path: '/projects/prj-p1/editor',
      routePath: '/projects/:projectId/editor',
    });
    expect(await screen.findByText(NOT_AVAILABLE)).toBeDefined();
  });
});
