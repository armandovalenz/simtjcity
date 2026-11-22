// Map key (scenario-setup-ux R9.7, R9.8): open on the first visit, closed afterward, plain words.
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { I18nProvider, SHIPPED_CATALOGS } from '../../../shared/i18n/i18n';
import { MAP_KEY_SEEN, MapKey, firstVisit } from './MapKey';

const view = () => (
  <I18nProvider
    environment={{ storage: null, languages: ['en-US'], document }}
    catalogs={SHIPPED_CATALOGS}
  >
    <MapKey />
  </I18nProvider>
);

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
  };
}

describe('firstVisit', () => {
  it('is true once, then false', () => {
    const s = memoryStorage();
    expect(firstVisit(s)).toBe(true);
    expect(firstVisit(s)).toBe(false);
  });
  it('treats missing or throwing storage as a first visit', () => {
    expect(firstVisit(null)).toBe(true);
    expect(
      firstVisit({
        getItem: () => {
          throw new Error('denied');
        },
        setItem: () => undefined,
      }),
    ).toBe(true);
  });
});

describe('MapKey', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('is open on the first visit and closed on the next', () => {
    const first = render(view());
    expect(screen.getByRole('button', { name: 'Map key' }).getAttribute('aria-expanded')).toBe(
      'true',
    );
    expect(localStorage.getItem(MAP_KEY_SEEN)).not.toBeNull();
    first.unmount();
    render(view());
    expect(screen.getByRole('button', { name: 'Map key' }).getAttribute('aria-expanded')).toBe(
      'false',
    );
  });

  it('explains outlines, hatching, width, arrowheads and through traffic in words, and toggles', async () => {
    const user = userEvent.setup();
    localStorage.setItem(MAP_KEY_SEEN, '1');
    render(view());
    const button = screen.getByRole('button', { name: 'Map key' });
    expect(screen.queryByText(/^Solid outline/)).toBeNull();
    await user.click(button);
    for (const text of [
      /^Solid outline: a place inside the study area\./,
      /^Dashed outline with hatching: a place outside, nearby\./,
      /^Line width: /,
      /^Arrowheads point to where trips end\./,
      /^Dashed lines: cars passing through\./,
      /^Diamond: an entrance or exit road\./,
    ]) {
      expect(screen.getByText(text)).toBeTruthy();
    }
    // The short synthetic-demand line is kept on the map by DesireLineLayer, not hidden in the key.
    expect(screen.queryByText(/^Synthetic demand:/)).toBeNull();
  });
});
