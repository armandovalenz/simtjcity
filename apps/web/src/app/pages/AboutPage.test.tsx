// About page (public route `/about`): title, creator, credits, external links, OSM attribution.
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import { CREDITS, OSM_ATTRIBUTION, OSM_COPYRIGHT_URL } from '../../shared/about/credits';
import { I18nProvider, SHIPPED_CATALOGS, translate } from '../../shared/i18n/i18n';
import type { Locale } from '../../shared/i18n/locale';
import { AboutPage } from './AboutPage';

function renderAbout(locale: Locale) {
  return render(
    <I18nProvider environment={{ storage: null, languages: [locale], document }}>
      <MemoryRouter initialEntries={['/about']}>
        <AboutPage />
      </MemoryRouter>
    </I18nProvider>,
  );
}

describe('AboutPage', () => {
  it.each([
    ['en-US', 'About SimTJCity'],
    ['es-MX', 'Acerca de SimTJCity'],
  ] as const)('shows the %s title as the page heading', (locale, title) => {
    renderAbout(locale);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(title);
  });

  it('names the creator in both locales', () => {
    const { unmount } = renderAbout('en-US');
    expect(screen.getByText('Created by Armando Valenzuela.')).toBeTruthy();
    unmount();
    renderAbout('es-MX');
    expect(screen.getByText('Creado por Armando Valenzuela.')).toBeTruthy();
  });

  it('states the synthetic and simulated disclosure and does not claim to predict', () => {
    renderAbout('en-US');
    expect(screen.getByText(/synthetic and every result is simulated/)).toBeTruthy();
    expect(screen.getByText(/does not predict outcomes/)).toBeTruthy();
  });

  it('renders every credit with its role, licence and an https link that opens safely', () => {
    renderAbout('en-US');
    for (const credit of CREDITS) {
      const link = screen.getByRole('link', { name: new RegExp(`^${escape(credit.name)}`) });
      expect(link.getAttribute('href')).toBe(credit.url);
      expect(credit.url.startsWith('https://')).toBe(true);
      expect(link.getAttribute('target')).toBe('_blank');
      expect(link.getAttribute('rel')).toBe('noopener noreferrer');
      const item = link.closest('li');
      expect(item).not.toBeNull();
      const role = translate(SHIPPED_CATALOGS['en-US'], `about.role_${credit.id}`);
      expect(within(item as HTMLElement).getByText(role)).toBeTruthy();
      expect(within(item as HTMLElement).getByText(`License: ${credit.licence}`)).toBeTruthy();
    }
  });

  it('opens every external link in a new tab with rel="noopener noreferrer"', () => {
    const { container } = renderAbout('es-MX');
    const external = Array.from(container.querySelectorAll<HTMLAnchorElement>('a[href^="http"]'));
    expect(external.length).toBeGreaterThan(CREDITS.length);
    for (const a of external) {
      expect(a.target).toBe('_blank');
      expect(a.getAttribute('rel')).toBe('noopener noreferrer');
    }
  });

  it('shows the OpenStreetMap attribution text exactly, linked to the copyright page', () => {
    renderAbout('en-US');
    expect(OSM_ATTRIBUTION).toBe('© OpenStreetMap contributors');
    const link = screen.getByText('© OpenStreetMap contributors').closest('a');
    expect(link?.getAttribute('href')).toBe(OSM_COPYRIGHT_URL);
    expect(OSM_COPYRIGHT_URL).toBe('https://www.openstreetmap.org/copyright');
  });

  it('draws the logo as a decorative image next to the title', () => {
    const { container } = renderAbout('en-US');
    const img = container.querySelector('img');
    expect(img?.getAttribute('alt')).toBe('');
    expect(img?.getAttribute('src')).toMatch(/logo-192/);
  });

  it('labels each credit group with a heading', () => {
    renderAbout('en-US');
    for (const name of ['Software', 'Map data', 'Cloud services and AI', '3D models']) {
      expect(screen.getByRole('heading', { level: 3, name })).toBeTruthy();
    }
  });
});

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
