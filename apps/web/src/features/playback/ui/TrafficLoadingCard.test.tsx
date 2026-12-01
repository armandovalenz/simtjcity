// The centered "Loading simulated traffic…" card: always-mounted polite status, real byte progress
// or none at all, labeled simulated, no pointer input, and a still spinner under reduced motion.
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { I18nProvider } from '../../../shared/i18n/i18n';
import type { Locale } from '../../../shared/i18n/locale';
import type { ChunkProgress } from '../chunks/chunk-loader';
import type { TrafficLoading } from './scene-status';
import { TrafficLoadingCard } from './TrafficLoadingCard';

afterEach(cleanup);

function mount(
  state: TrafficLoading,
  progress: ChunkProgress | null = null,
  reducedMotion = false,
  locale: Locale = 'en-US',
) {
  return render(
    <I18nProvider
      environment={{
        storage: null,
        languages: [locale],
        document: { documentElement: document.documentElement },
      }}
    >
      <TrafficLoadingCard state={state} progress={progress} reducedMotion={reducedMotion} />
    </I18nProvider>,
  );
}
const region = (): HTMLElement => screen.getByTestId('traffic-loading');
const cardEl = (): HTMLElement | null => screen.queryByTestId('traffic-loading-card');
const detail = (): HTMLElement | null => screen.queryByTestId('traffic-loading-detail');

describe('traffic loading card', () => {
  it('keeps an empty polite status region mounted while nothing loads', () => {
    mount('none', { loadedBytes: 10, totalBytes: 20 });
    expect(region().getAttribute('role')).toBe('status');
    expect(region().getAttribute('aria-live')).toBe('polite');
    expect(region().textContent).toBe('');
    expect(cardEl()).toBeNull();
  });

  it('says it is loading simulated traffic, with the real downloaded bytes', () => {
    mount('trajectories', { loadedBytes: 1_250_000, totalBytes: 4_000_000 });
    expect(cardEl()?.textContent).toContain('Loading simulated traffic…');
    expect(detail()?.textContent).toBe('1.3 of 4.0 MB of trajectories downloaded');
    // Byte steps are not read out on every change; the region still announces the card.
    expect(detail()?.getAttribute('aria-hidden')).toBe('true');
    expect(cardEl()?.textContent).toContain(
      'Simulated vehicles over synthetic demand, not observed traffic.',
    );
  });

  it('shows no progress line at all when the loader reports nothing yet, and never a percentage', () => {
    mount('trajectories', null);
    expect(detail()).toBeNull();
    expect(region().textContent).not.toMatch(/%/);
    cleanup();
    mount('trajectories', { loadedBytes: 0, totalBytes: null });
    expect(detail()).toBeNull();
    cleanup();
    mount('trajectories', { loadedBytes: 2_000_000, totalBytes: null });
    expect(detail()?.textContent).toBe('2.0 MB of trajectories downloaded');
    cleanup();
    mount('trajectories', { loadedBytes: 3_000_000, totalBytes: 3_000_000 });
    expect(detail()?.textContent).toBe('Trajectories downloaded (3.0 MB), decoding…');
  });

  it('names the road network step, and says it to screen readers', () => {
    mount('roads', { loadedBytes: 5, totalBytes: 5 });
    expect(detail()?.textContent).toBe('Preparing the road network for the vehicles…');
    expect(detail()?.getAttribute('aria-hidden')).toBeNull();
  });

  it('never takes pointer input and sits in the middle of the map', () => {
    mount('trajectories');
    const cls = region().className;
    expect(cls).toContain('pointer-events-none');
    expect(cls).toContain('top-1/2');
    expect(cls).toContain('left-1/2');
    expect(cardEl()?.querySelector('button, a, input, [tabindex]')).toBeNull();
  });

  it('turns the spinner off under reduced motion', () => {
    mount('trajectories', null, true);
    const spinner = screen.getByTestId('traffic-loading-spinner');
    expect(spinner.getAttribute('data-animated')).toBe('false');
    expect(spinner.getAttribute('class')).toContain('animate-none');
    cleanup();
    mount('trajectories', null, false);
    expect(screen.getByTestId('traffic-loading-spinner').getAttribute('class')).toContain(
      'motion-safe:animate-spin',
    );
  });

  it('speaks Spanish in es-MX', () => {
    mount('trajectories', { loadedBytes: 1_000_000, totalBytes: 2_000_000 }, false, 'es-MX');
    expect(cardEl()?.textContent).toContain('Cargando el tráfico simulado…');
    expect(detail()?.textContent).toBe('1.0 de 2.0 MB de trayectorias descargados');
  });
});
