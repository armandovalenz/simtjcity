// 1,280 px layout test with the longest catalog (task 18.3).
// Requirements: 15.19
import { ERROR_CODE_TABLE, type ErrorCode } from '@simtj/contracts';
import { cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { SignInPage } from '../../src/app/auth/SignInPage';
import { LayoutShell } from '../../src/app/layout/LayoutShell';
import { PublicShell } from '../../src/app/layout/PublicShell';
import { ProjectPicker } from '../../src/app/projects/ProjectPicker';
import { createRouter, errorResponse } from '../../src/app/testing';
import { SHIPPED_CATALOGS } from '../../src/shared/i18n/i18n';
import { buildLongestCatalog } from '../../src/shared/i18n/longest-catalog';
import {
  findLayoutDefects,
  type MeasuredBox,
} from '../../src/shared/layout-check/find-layout-defects';
import { SUPPORTED_LOCALES, VIEWPORT, renderBrowserScreen } from './harness';

afterEach(() => {
  cleanup();
});

const LONGEST = buildLongestCatalog(SHIPPED_CATALOGS);
const CATALOGS = { 'en-US': LONGEST, 'es-MX': LONGEST } as const;

function isClipped(element: Element): boolean {
  const own = element.getBoundingClientRect();
  for (let node = element.parentElement; node !== null; node = node.parentElement) {
    const { overflowX, overflowY } = getComputedStyle(node);
    if (/(hidden|clip|auto|scroll)/.test(`${overflowX} ${overflowY}`)) {
      const box = node.getBoundingClientRect();
      if (
        own.left < box.left - 0.5 ||
        own.right > box.right + 0.5 ||
        own.top < box.top - 0.5 ||
        own.bottom > box.bottom + 0.5
      ) {
        return true;
      }
    }
  }
  return false;
}

function measure(id: string, element: Element): MeasuredBox {
  const rect = element.getBoundingClientRect();
  const box = element as HTMLElement;
  return {
    id,
    left: rect.left,
    top: rect.top,
    width: rect.width,
    height: rect.height,
    scrollWidth: box.scrollWidth,
    clientWidth: box.clientWidth,
    scrollHeight: box.scrollHeight,
    clientHeight: box.clientHeight,
    clipped: isClipped(element),
  };
}

function measureAll(group: string, selector: string): MeasuredBox[] {
  return [...document.querySelectorAll(selector)].map((el, i) =>
    measure(`${group}#${String(i)}`, el),
  );
}

const shell = (child: ReactElement): ReactElement => (
  <LayoutShell routeId="projects" fallbackMode="off" onSignOut={() => undefined}>
    {child}
  </LayoutShell>
);

describe('1,280 px layout with the longest catalog', () => {
  it('runs at 1,280 CSS pixels', () => {
    expect(window.innerWidth).toBe(VIEWPORT.width);
  });

  describe.each(SUPPORTED_LOCALES)('%s', (locale) => {
    it('/sign-in has no truncated, clipped or overlapping control', async () => {
      renderBrowserScreen(
        <PublicShell routeId="signIn">
          <SignInPage />
        </PublicShell>,
        { locale, userSub: null, path: '/sign-in', catalogs: CATALOGS },
      );
      await screen.findAllByRole('button');
      const boxes = [
        ...measureAll('sign-in', 'main button'),
        ...measureAll('language', 'button[aria-haspopup="listbox"]'),
      ];
      expect(boxes.length).toBeGreaterThan(1);
      expect(findLayoutDefects(boxes)).toEqual([]);
    });

    it('/projects and the Layout_Shell have no defect', async () => {
      renderBrowserScreen(shell(<ProjectPicker />), {
        locale,
        path: '/projects/prj-zona',
        catalogs: CATALOGS,
      });
      await screen.findByText('Zona Rio');
      // Open the Account_Menu so Sign out is measured too.
      await userEvent.click(document.querySelector('header button[aria-controls]:not([aria-haspopup])') as HTMLElement);
      const boxes = [
        measure(
          'sign-out',
          screen.getByRole('button', { name: LONGEST['common']?.['signOut'] ?? '' }),
        ),
        ...measureAll('account-menu', 'header button[aria-controls]:not([aria-haspopup])'),
        ...measureAll('language', 'header button[aria-haspopup="listbox"]'),
        ...measureAll('nav', 'nav a'),
        ...measureAll('picker-entry', 'main li button'),
        ...measureAll('label', '[role="region"] > *'),
      ];
      expect(boxes.length).toBeGreaterThan(3);
      expect(findLayoutDefects(boxes)).toEqual([]);
    });

    it('Error_Presenter actions have no defect', async () => {
      const retryable = (Object.keys(ERROR_CODE_TABLE) as ErrorCode[]).find(
        (code) => ERROR_CODE_TABLE[code].retryable,
      );
      expect(retryable).toBeDefined();
      renderBrowserScreen(shell(<ProjectPicker />), {
        locale,
        path: '/projects',
        catalogs: CATALOGS,
        responder: createRouter({
          'GET /projects': () => errorResponse(retryable as ErrorCode),
        }),
      });
      await screen.findByRole('alert');
      const boxes = [
        ...measureAll('error-text', '[role="alert"] p'),
        ...measureAll('error-action', '[role="alert"] button'),
      ];
      expect(boxes.length).toBeGreaterThan(0);
      expect(findLayoutDefects(boxes)).toEqual([]);
    });
  });
});
