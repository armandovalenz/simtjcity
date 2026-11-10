// A feature chunk that fails once and then loads after "Retry" (task 18.5).
// Requirements: 4.6 (R-04)
import { cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { FeatureBoundary } from '../../src/app/features/FeatureBoundary';
import { retryableLazy } from '../../src/app/features/retryable-lazy';
import { LayoutShell } from '../../src/app/layout/LayoutShell';
import { SUPPORTED_LOCALES, renderBrowserScreen, text } from './harness';

afterEach(() => {
  cleanup();
});

describe.each(SUPPORTED_LOCALES)('Feature_Boundary retry, %s', (locale) => {
  it('shows the load failure, then loads the chunk after Retry', async () => {
    let attempts = 0;
    const entry = retryableLazy(() => {
      attempts += 1;
      if (attempts === 1) {
        return Promise.reject(new TypeError('Failed to fetch dynamically imported module'));
      }
      return Promise.resolve({ default: () => <p data-testid="feature-loaded">loaded</p> });
    });
    renderBrowserScreen(
      <LayoutShell routeId="editor" fallbackMode="off" onSignOut={() => undefined}>
        <FeatureBoundary feature="editor" entry={entry} projectId="prj-zona" />
      </LayoutShell>,
      { locale, path: '/projects/prj-zona/editor' },
    );
    expect(await screen.findByText(text(locale, 'common.viewFailedToLoad'))).toBeTruthy();
    // The shell around the feature stays mounted (4.6).
    expect(screen.getByRole('banner')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: text(locale, 'common.retry') }));
    expect(await screen.findByTestId('feature-loaded')).toBeTruthy();
    expect(attempts).toBe(2);
  });
});
