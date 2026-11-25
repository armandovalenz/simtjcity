import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { HelperMascot } from './HelperMascot';

afterEach(cleanup);

describe('HelperMascot', () => {
  it('is an image with an accessible name when a label is given', () => {
    render(<HelperMascot label="AI Helper robot with a hard hat" />);
    expect(screen.getByRole('img', { name: 'AI Helper robot with a hard hat' })).toBeTruthy();
  });
  it('is hidden from assistive technology without a label', () => {
    render(<HelperMascot />);
    expect(screen.queryByRole('img')).toBeNull();
    expect(screen.getByTestId('helper-mascot').getAttribute('aria-hidden')).toBe('true');
  });
  it('draws a yellow hard hat from the theme token, with no hard-coded colors', () => {
    render(<HelperMascot />);
    const html = screen.getByTestId('helper-mascot').outerHTML.toLowerCase();
    expect(html).toContain('var(--mascot-hat)');
    expect(html).not.toMatch(/#[0-9a-f]{3,8}\b/);
  });
});
