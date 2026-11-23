// Toggle, legend, disclosure and details of the transit panel (fake controller, no map).
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { I18nProvider, type LocaleEnvironment } from '../i18n/i18n';
import type { Locale } from '../i18n/locale';
import { parseTransitRoutes, parseTransitTerminals } from './transit-data';
import { collection, routeFeature, terminalFeature } from './transit-fixtures';
import { INITIAL_TRANSIT_UI_STATE, type TransitUiState } from './transit-visibility';
import { TransitRoutesPanel } from './TransitRoutesPanel';
import type { TransitCatalogData, UseTransitCatalog } from './use-transit-catalog';
import type { TransitRoutesController } from './use-transit-routes';

function env(locale: Locale): LocaleEnvironment {
  return {
    storage: null,
    languages: [locale],
    document: { documentElement: { lang: '' } as HTMLElement },
  };
}

function catalogData(): TransitCatalogData {
  const routes = parseTransitRoutes(
    JSON.stringify(
      collection([
        routeFeature('r1', 'Op A', { tier: 'review', matchedRatio: 0.62, fareText: null }),
        routeFeature('r2', 'Op B'),
      ]),
    ),
  );
  const terminals = parseTransitTerminals(
    JSON.stringify(collection([terminalFeature('t1', 'Op A')])),
  );
  if (!routes.ok || !terminals.ok) throw new Error('fixture');
  return {
    catalogVersion: routes.value.catalogVersion,
    attribution: routes.value.attribution,
    license: null,
    routes: routes.value.collection,
    terminals: terminals.value.collection,
    operators: ['Op A', 'Op B'],
    skippedRoutes: 0,
    skippedTerminals: 0,
  };
}

function controller(
  ui: Partial<TransitUiState>,
  catalog: Partial<UseTransitCatalog>,
): TransitRoutesController {
  return {
    ui: { ...INITIAL_TRANSIT_UI_STATE, ...ui },
    catalog: { status: 'idle', data: null, retry: vi.fn(), ...catalog },
    setEnabled: vi.fn(),
    setOperatorVisible: vi.fn(),
    showAllOperators: vi.fn(),
    select: vi.fn(),
  };
}

function renderPanel(c: TransitRoutesController, locale: Locale = 'en-US') {
  return render(
    <I18nProvider environment={env(locale)}>
      <TransitRoutesPanel controller={c} />
    </I18nProvider>,
  );
}

describe('TransitRoutesPanel', () => {
  it('is off by default: pressed false, no legend, no disclosure', () => {
    renderPanel(controller({}, {}));
    const button = screen.getByRole('button', { name: 'Transit routes' });
    expect(button.getAttribute('aria-pressed')).toBe('false');
    expect(screen.queryByText(/Not official information/)).toBeNull();
    expect(screen.queryByRole('group', { name: 'Operators' })).toBeNull();
  });

  it('toggles from the keyboard', async () => {
    const c = controller({}, {});
    renderPanel(c);
    const button = screen.getByRole('button', { name: 'Transit routes' });
    button.focus();
    await userEvent.keyboard('{Enter}');
    expect(c.setEnabled).toHaveBeenCalledWith(true);
    await userEvent.keyboard(' ');
    expect(c.setEnabled).toHaveBeenCalledTimes(2);
  });

  it('shows the legend, per-operator checkboxes and the Spanish disclosure when on', async () => {
    const c = controller(
      { enabled: true, hiddenOperators: ['Op B'] },
      { status: 'ready', data: catalogData() },
    );
    renderPanel(c, 'es-MX');
    expect(
      screen.getByRole('button', { name: 'Rutas de transporte' }).getAttribute('aria-pressed'),
    ).toBe('true');
    expect(
      screen.getByText(
        'Rutas de referencia de Ruta 664 (sin licencia publicada, posiblemente desactualizadas). Ajuste a calles © OpenStreetMap. No es información oficial.',
      ),
    ).toBeTruthy();
    const a = screen.getByRole<HTMLInputElement>('checkbox', { name: /Op A \(1\)/ });
    const b = screen.getByRole<HTMLInputElement>('checkbox', { name: /Op B \(1\)/ });
    expect(a.checked).toBe(true);
    expect(b.checked).toBe(false);
    b.focus();
    await userEvent.keyboard(' ');
    expect(c.setOperatorVisible).toHaveBeenCalledWith('Op B', true);
    expect(screen.getByText('Buen ajuste a las calles')).toBeTruthy();
  });

  it('lists only routes of visible operators in the picker and selects by keyboard', async () => {
    const c = controller(
      { enabled: true, hiddenOperators: ['Op B'] },
      { status: 'ready', data: catalogData() },
    );
    renderPanel(c);
    const select = screen.getByRole('combobox', { name: /Inspect a route or terminal/ });
    expect(within(select).queryByRole('option', { name: 'Route r2' })).toBeNull();
    await userEvent.selectOptions(select, 'route:r1');
    expect(c.select).toHaveBeenCalledWith(
      { kind: 'route', id: 'r1', operator: 'Op A' },
      'Route r1',
    );
  });

  it('shows match quality and "Not provided" for missing fare text', () => {
    const c = controller(
      { enabled: true, selection: { kind: 'route', id: 'r1', operator: 'Op A' } },
      { status: 'ready', data: catalogData() },
    );
    renderPanel(c);
    const details = screen.getByRole('region', { name: 'Transit route details' });
    expect(
      within(details).getByText('Partial match, needs review, 62% of the route matched'),
    ).toBeTruthy();
    expect(within(details).getByText('Not provided')).toBeTruthy();
    expect(within(details).getByText('05:00-22:00')).toBeTruthy();
    expect(within(details).getByText('Bus')).toBeTruthy();
  });

  it('shows terminal details', () => {
    const c = controller(
      { enabled: true, selection: { kind: 'terminal', id: 't1', operator: 'Op A' } },
      { status: 'ready', data: catalogData() },
    );
    renderPanel(c);
    const details = screen.getByRole('region', { name: 'Transit route details' });
    expect(within(details).getByText('Terminal t1')).toBeTruthy();
  });

  it('reports unavailable as a status, not an alert', () => {
    renderPanel(controller({ enabled: true }, { status: 'unavailable' }));
    expect(screen.getByRole('status').textContent).toBe(
      'Transit routes are not available right now.',
    );
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('offers a retry after an error', async () => {
    const retry = vi.fn();
    renderPanel(controller({ enabled: true }, { status: 'error', retry }));
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it('discloses skipped features', () => {
    const data = { ...catalogData(), skippedRoutes: 2, skippedTerminals: 1 };
    renderPanel(controller({ enabled: true }, { status: 'ready', data }));
    expect(
      screen.getByText('3 features were skipped because their data was not valid.'),
    ).toBeTruthy();
  });
});
