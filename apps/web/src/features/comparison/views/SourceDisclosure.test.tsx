import { fireEvent, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { PROJECT_ID, renderComparison } from '../testing/harness';
import { SourceDisclosure } from './SourceDisclosure';

const GROUPS = [
  [
    { labelKey: 'comparison.source.runId', value: 'run-baseline0' },
    { labelKey: 'comparison.source.scenarioVersionId', value: 'v000001' },
  ],
  [{ labelKey: 'comparison.source.unrounded', value: '120.123456' }],
] as const;

function show(locale: 'en-US' | 'es-MX' = 'en-US') {
  return renderComparison(<SourceDisclosure groups={GROUPS} />, {
    role: 'simtj-player',
    locale,
    path: `/projects/${PROJECT_ID}/comparisons`,
  });
}

describe('Feature: scenario-comparison', () => {
  describe('SourceDisclosure (7.3, 11.4)', () => {
    it('is a collapsed button that names the region it controls', () => {
      show();
      const button = screen.getByRole('button', { name: 'Source' });
      expect(button.getAttribute('aria-expanded')).toBe('false');
      const region = document.getElementById(button.getAttribute('aria-controls') ?? '');
      expect(region).not.toBeNull();
      expect(region?.hasAttribute('hidden')).toBe(true);
    });

    it('opens with Enter and Space and lists the provenance IDs and the unrounded value', async () => {
      const user = userEvent.setup();
      show();
      const button = screen.getByRole('button', { name: 'Source' });
      button.focus();
      await user.keyboard('{Enter}');
      expect(button.getAttribute('aria-expanded')).toBe('true');
      expect(screen.getByText('run-baseline0')).toBeTruthy();
      expect(screen.getByText('v000001')).toBeTruthy();
      expect(screen.getByText('120.123456')).toBeTruthy();
      await user.keyboard(' ');
      expect(button.getAttribute('aria-expanded')).toBe('false');
      await user.keyboard(' ');
      expect(button.getAttribute('aria-expanded')).toBe('true');
    });

    it('closes on Escape and returns focus to the button', async () => {
      const user = userEvent.setup();
      show();
      const button = screen.getByRole('button', { name: 'Source' });
      await user.click(button);
      screen.getByText('run-baseline0').focus();
      fireEvent.keyDown(screen.getByText('run-baseline0'), { key: 'Escape' });
      expect(button.getAttribute('aria-expanded')).toBe('false');
      expect(document.activeElement).toBe(button);
    });

    it('uses the es-MX labels', async () => {
      const user = userEvent.setup();
      show('es-MX');
      await user.click(screen.getByRole('button', { name: 'Fuente' }));
      expect(screen.getByText('Versión de escenario')).toBeTruthy();
      expect(screen.getByText('Valor sin redondear')).toBeTruthy();
    });
  });
});
