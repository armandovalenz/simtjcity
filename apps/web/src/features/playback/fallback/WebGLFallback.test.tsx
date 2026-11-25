// The fallback links go to the project editor, and to the run's scenario version when it is known.
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import { I18nProvider } from '../../../shared/i18n/i18n';
import { ContextLostPanel, WebGLFallback } from './WebGLFallback';

afterEach(cleanup);

function wrap(ui: React.ReactElement): void {
  render(
    <I18nProvider
      environment={{
        storage: null,
        languages: ['en-US'],
        document: { documentElement: document.documentElement },
      }}
    >
      <MemoryRouter>{ui}</MemoryRouter>
    </I18nProvider>,
  );
}

const WITH_RUN = '/projects/prj-a/editor?scenarioId=scn-b&versionId=v000002';

describe('WebGL fallback links', () => {
  it('Open 2D view goes to the project editor when the run is unknown', () => {
    wrap(<WebGLFallback projectId="prj-a" />);
    expect(screen.getByRole('link', { name: 'Open 2D view' }).getAttribute('href')).toBe(
      '/projects/prj-a/editor',
    );
  });
  it('Open 2D view goes to the run scenario version when it is known', () => {
    wrap(<WebGLFallback projectId="prj-a" editorHref={WITH_RUN} />);
    expect(screen.getByRole('link', { name: 'Open 2D view' }).getAttribute('href')).toBe(WITH_RUN);
  });
  it('the lost-context panel links the same way', () => {
    wrap(<ContextLostPanel projectId="prj-a" editorHref={WITH_RUN} onReload={() => undefined} />);
    expect(screen.getByRole('link', { name: 'Open 2D view' }).getAttribute('href')).toBe(WITH_RUN);
  });
});
