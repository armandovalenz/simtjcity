// Header logo: the image is drawn from the bundled asset, decorative, beside the visible name.
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import { LOGO_SMALL_URL } from '../../shared/brand';
import { Brand } from './Brand';
import { PublicShell } from './PublicShell';
import { I18nProvider } from '../../shared/i18n/i18n';

describe('Brand', () => {
  it('renders the logo image at 28 px with an empty alt, next to the name', () => {
    const { container } = render(<Brand label="SimTJ City" />);
    const img = container.querySelector('img');
    expect(img?.getAttribute('src')).toBe(LOGO_SMALL_URL);
    expect(LOGO_SMALL_URL).toMatch(/logo-64.*\.png$/);
    expect(img?.getAttribute('alt')).toBe('');
    expect(img?.getAttribute('width')).toBe('28');
    expect(screen.getByText('SimTJ City')).toBeTruthy();
  });
  it('shows the logo and an About link on the public shell', () => {
    const { container } = render(
      <I18nProvider environment={{ storage: null, languages: ['en-US'], document }}>
        <MemoryRouter>
          <PublicShell routeId="signIn" />
        </MemoryRouter>
      </I18nProvider>,
    );
    expect(container.querySelector('header img')?.getAttribute('src')).toBe(LOGO_SMALL_URL);
    expect(screen.getByRole('link', { name: 'About' }).getAttribute('href')).toBe('/about');
  });
});
