// CSP behavior in a real browser (ADR-012). The deployed policy has `style-src 'self'` and
// `font-src 'self'` (infrastructure/cdk/lib/csp.ts). A <meta> CSP carrying those two directives
// is added to the page, and `securitypolicyviolation` events are recorded, to answer:
//  (a) do the built stylesheet and the self-hosted fonts load, and
//  (b) is a React `style={}` prop applied or blocked?
import { cleanup, render } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

const violations: { directive: string; blocked: string }[] = [];
let meta: HTMLMetaElement;

function onViolation(event: SecurityPolicyViolationEvent): void {
  violations.push({ directive: event.effectiveDirective, blocked: event.blockedURI });
}

beforeAll(() => {
  document.addEventListener('securitypolicyviolation', onViolation);
  meta = document.createElement('meta');
  meta.httpEquiv = 'Content-Security-Policy';
  meta.content = "style-src 'self'; font-src 'self'";
  document.head.append(meta);
});
afterAll(() => {
  document.removeEventListener('securitypolicyviolation', onViolation);
  meta.remove();
});
afterEach(() => {
  cleanup();
  violations.length = 0;
});

/** Violation events are queued tasks; wait for them before asserting. */
function settle(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 100);
  });
}

function loadStylesheet(href: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    link.addEventListener('load', () => {
      resolve();
    });
    link.addEventListener('error', () => {
      reject(new Error(`stylesheet failed: ${href}`));
    });
    document.head.append(link);
  });
}

describe('under style-src self and font-src self', () => {
  it('loads the same-origin Tailwind stylesheet and self-hosted fonts without a violation', async () => {
    // `?direct` serves the compiled CSS (Tailwind + @font-face) instead of a JS module.
    await loadStylesheet('/src/shared/theme/theme.css?direct');
    const loaded = await document.fonts.load('400 16px Inter');
    expect(loaded.length).toBeGreaterThan(0);
    const headline = await document.fonts.load('600 16px "Space Grotesk"');
    expect(headline.length).toBeGreaterThan(0);
    expect(getComputedStyle(document.body).backgroundColor).toBe('rgb(255, 255, 255)');
    await settle();
    expect(violations).toEqual([]);
  });

  it('applies React style props, because React writes them through the CSSOM', async () => {
    const { getByTestId } = render(
      <div data-testid="react-style" style={{ color: 'rgb(1, 2, 3)', paddingLeft: '7px' }} />,
    );
    const el = getByTestId('react-style');
    expect(getComputedStyle(el).color).toBe('rgb(1, 2, 3)');
    expect(getComputedStyle(el).paddingLeft).toBe('7px');
    await settle();
    expect(violations).toEqual([]);
  });

  it('blocks a style attribute parsed from markup and an injected <style> element (policy is active)', async () => {
    const host = document.createElement('div');
    document.body.append(host);
    host.innerHTML = '<p id="parsed" style="color: rgb(4, 5, 6)">x</p>';
    const parsed = host.querySelector('#parsed');
    expect(parsed).not.toBeNull();
    expect(getComputedStyle(parsed as Element).color).not.toBe('rgb(4, 5, 6)');

    const attr = document.createElement('p');
    attr.setAttribute('style', 'color: rgb(7, 8, 9)');
    host.append(attr);
    expect(getComputedStyle(attr).color).not.toBe('rgb(7, 8, 9)');

    const style = document.createElement('style');
    style.textContent = '#parsed { padding-top: 33px; }';
    document.head.append(style);
    expect(getComputedStyle(parsed as Element).paddingTop).not.toBe('33px');
    await settle();
    expect(violations.some((v) => v.directive.startsWith('style-src'))).toBe(true);
    style.remove();
    host.remove();
  });
});
