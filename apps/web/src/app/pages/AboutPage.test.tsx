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

  it.each([
    [
      'en-US',
      [
        'What you can do',
        'What you get',
        'Spín, your AI helper',
        "What results mean and don't mean",
        'Software and data credits',
      ],
    ],
    [
      'es-MX',
      [
        'Qué puedes hacer',
        'Qué obtienes',
        'Spín, tu asistente de IA',
        'Qué significan los resultados y qué no',
        'Créditos de software y datos',
      ],
    ],
  ] as const)('shows the %s section headings in order, credits last', (locale, headings) => {
    renderAbout(locale);
    const found = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    expect(found).toEqual(headings);
    for (const name of headings) {
      expect(screen.getByRole('region', { name })).toBeTruthy();
    }
  });

  it.each([
    ['en-US', ['Plan.', 'Save.', 'Simulate.', 'Replay.', 'Compare.']],
    ['es-MX', ['Planea.', 'Guarda.', 'Simula.', 'Reproduce.', 'Compara.']],
  ] as const)('lists the %s workflow in order', (locale, terms) => {
    renderAbout(locale);
    const name = locale === 'en-US' ? 'What you can do' : 'Qué puedes hacer';
    const list = within(screen.getByRole('region', { name })).getByRole('list');
    expect(list.tagName).toBe('OL');
    const items = within(list).getAllByRole('listitem');
    expect(items.map((li) => li.querySelector('strong')?.textContent)).toEqual(terms);
  });

  it('names the outcomes, the five metrics and provenance in both locales', () => {
    const { unmount } = renderAbout('en-US');
    const en = screen.getByRole('region', { name: 'What you get' }).textContent;
    expect(en).toMatch(/Immutable scenario versions that you can branch/u);
    expect(en).toMatch(/SUMO microsimulation run for each scenario version/u);
    expect(en).toMatch(/3D replay of the simulated vehicle trajectories/u);
    for (const metric of [
      'mean travel time',
      'mean waiting time',
      'total delay',
      'throughput',
      'mean stops per vehicle',
    ]) {
      expect(en).toContain(metric);
    }
    expect(en).toMatch(/Provenance for every number/u);
    unmount();
    renderAbout('es-MX');
    const es = screen.getByRole('region', { name: 'Qué obtienes' }).textContent;
    for (const metric of [
      'tiempo de viaje promedio',
      'tiempo de espera promedio',
      'demora total',
      'flujo',
      'paradas promedio por vehículo',
    ]) {
      expect(es).toContain(metric);
    }
    expect(es).toMatch(/El origen de cada número/u);
  });

  it('states what Spín can do and that nothing applies without approval, in both locales', () => {
    const { unmount } = renderAbout('en-US');
    const en = screen.getByRole('region', { name: 'Spín, your AI helper' }).textContent;
    expect(en).toMatch(/proposes changes to streets and traffic-signal cycles/u);
    expect(en).toMatch(/explains measured results by citing the computed metrics/u);
    expect(en).toMatch(/Nothing Spín proposes is applied until you review it and approve it/u);
    expect(en).toMatch(/not simulation results/u);
    unmount();
    renderAbout('es-MX');
    const es = screen.getByRole('region', { name: 'Spín, tu asistente de IA' }).textContent;
    expect(es).toMatch(/Nada de lo que Spín propone se aplica hasta que lo revisas y lo apruebas/u);
    expect(es).toMatch(/Rafael Cal y Mayor/u);
  });

  it.each([
    [
      'en-US',
      "What results mean and don't mean",
      [
        /potential effects inside a simulation\. They are not predictions/u,
        /synthetic.*always labeled SYNTHETIC DEMAND/u,
        /Simulated output is not observed congestion/u,
        /compared only when they share the same street network, demand, seed, duration and engine version/u,
        /shown as failed/u,
      ],
    ],
    [
      'es-MX',
      'Qué significan los resultados y qué no',
      [
        /efectos posibles dentro de una simulación\. No son pronósticos/u,
        /sintética.*DEMANDA SINTÉTICA/u,
        /no son congestión observada/u,
        /misma red vial, demanda, semilla, duración y versión del motor/u,
        /se muestra como fallida/u,
      ],
    ],
  ] as const)('states the %s truthfulness limits', (locale, name, patterns) => {
    renderAbout(locale);
    const items = within(screen.getByRole('region', { name }))
      .getAllByRole('listitem')
      .map((li) => li.textContent);
    expect(items).toHaveLength(patterns.length);
    patterns.forEach((pattern, i) => {
      expect(items[i]).toMatch(pattern);
    });
  });

  it('uses road-network wording in the new sections, not "edge" or "junction"', () => {
    for (const locale of ['en-US', 'es-MX'] as const) {
      const { container, unmount } = renderAbout(locale);
      expect(container.textContent).not.toMatch(/\b(edges?|junctions?)\b/iu);
      unmount();
    }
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
