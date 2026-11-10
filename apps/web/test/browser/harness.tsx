// Browser test harness (task 18.1). Renders a screen with injected fakes: a fake `fetch` over
// recorded fixtures instead of MSW (MSW in the browser registers a service worker, which would
// break the 8.3 check), the fixture Runtime_Config, a chosen Locale and Role, at 1,280 x 800.
import axe from 'axe-core';
import type { ReactElement } from 'react';
import { jsonResponse } from '../../src/shared/api/testing';
import { SHIPPED_CATALOGS, translate, type MessageKey } from '../../src/shared/i18n/i18n';
import type { Locale } from '../../src/shared/i18n/locale';
import {
  USER_A,
  USER_B,
  USER_C,
  createRouter,
  memberFixture,
  page,
  projectFixture,
  renderScreen,
  userFixture,
  type Screen,
  type ScreenOptions,
} from '../../src/app/testing';
import '../../src/shared/a11y/tokens.css';
import '../../src/shared/a11y/base.css';

export const VIEWPORT = { width: 1280, height: 800 } as const;
export const SUPPORTED_LOCALES: readonly Locale[] = ['en-US', 'es-MX'];
export const PROJECT_ID = 'prj-zona';
export const PROJECT_NAME = 'Zona Rio';
export { USER_A, USER_B, USER_C };

/** The catalog text of `key` in `locale`, so tests find controls without hard-coding either language. */
export function text(locale: Locale, key: MessageKey, params?: Record<string, string>): string {
  return translate(SHIPPED_CATALOGS[locale], key, params);
}

/** Recorded responses for every endpoint the shell screens call. */
export function recordedResponder() {
  return createRouter({
    'GET /projects': () => page([projectFixture(PROJECT_ID, PROJECT_NAME)]),
    'GET /projects/:projectId': () => jsonResponse(200, projectFixture(PROJECT_ID, PROJECT_NAME)),
    'GET /projects/:projectId/members': () =>
      page([
        memberFixture(USER_B, {
          email: 'ana@example.invalid',
          displayName: 'Ana',
          role: 'simtj-player',
        }),
        memberFixture(USER_C, { email: null, displayName: null, role: null }),
      ]),
    'GET /admin/users': () =>
      page([
        userFixture(USER_A, 'admin@example.invalid', { role: 'simtj-admin' }),
        userFixture(USER_B, 'sam@example.invalid', { role: 'simtj-player' }),
      ]),
  });
}

export type BrowserScreenOptions = Omit<ScreenOptions, 'responder'> & {
  readonly responder?: ScreenOptions['responder'];
};

/** `renderScreen` with the recorded fixtures as the default fake API. */
export function renderBrowserScreen(ui: ReactElement, options: BrowserScreenOptions = {}): Screen {
  return renderScreen(ui, { responder: recordedResponder(), ...options });
}

const WCAG_22_AA_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

/** axe-core with the WCAG 2.2 AA tags; returns the violations (an empty array is a pass). */
export async function runAxe(container: Element = document.body): Promise<axe.Result[]> {
  const results = await axe.run(container, {
    runOnly: { type: 'tag', values: WCAG_22_AA_TAGS },
  });
  return results.violations;
}

/** A readable failure message: the rule, the impact and the first failing nodes. */
export function describeViolations(violations: readonly axe.Result[]): string {
  return violations
    .map(
      (v) =>
        `${v.id} (${v.impact ?? 'n/a'}): ${v.nodes
          .slice(0, 3)
          .map((n) => `${n.target.join(' ')} — ${n.failureSummary ?? ''}`)
          .join(' | ')}`,
    )
    .join('\n');
}
