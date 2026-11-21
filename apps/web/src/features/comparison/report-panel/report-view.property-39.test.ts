// @vitest-environment node
import { evaluationReportListArbitrary } from '@simtj/contracts/testing';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { SHIPPED_CATALOGS } from '../../../shared/i18n/i18n';
import { LOCALES, translatorFor } from '../testing/i18n';
import {
  INITIAL_PANEL_DATA,
  deriveReportPanelState,
  panelReducer,
  type PanelAction,
  type PanelData,
} from './panel-state';
import { buildSummaryRows } from './report-view';

describe('Feature: scenario-comparison', () => {
  // Feature: scenario-comparison, Property 39: Summaries keep their order and select the first
  it('Property 39: Summaries keep their order and select the first (Validates: Requirements 17.3, 17.4)', () => {
    fc.assert(
      fc.property(
        evaluationReportListArbitrary,
        fc.array(fc.nat(), { maxLength: 6 }),
        fc.constantFrom(...LOCALES),
        (list, picks, locale) => {
          const t = translatorFor(locale);
          const catalog = SHIPPED_CATALOGS[locale]['evaluation'] ?? {};
          const rows = buildSummaryRows(list.items, t, locale);
          expect(rows.map((r) => r.requestId)).toEqual(list.items.map((i) => i.requestId));
          rows.forEach((row, i) => {
            const item = list.items[i];
            expect(row.goalLabel).toBe(
              item?.goal === null || item === undefined
                ? catalog['noGoal']
                : catalog[`goals.${item.goal}`],
            );
            expect(row.localeLabel).toBe(catalog[`locales.${item?.locale ?? 'en-US'}`]);
            expect(row.createdAt).toBe(
              new Intl.DateTimeFormat(locale, {
                year: 'numeric',
                month: 'short',
                day: 'numeric',
                hour: '2-digit',
                minute: '2-digit',
                timeZoneName: 'short',
                timeZone: 'America/Tijuana',
              }).format(new Date(item?.createdAt ?? '')),
            );
          });
          // Selection: the first item until a selection, then the last one selected.
          const loaded: PanelData = panelReducer(INITIAL_PANEL_DATA, {
            type: 'summariesLoaded',
            list: list.items,
          });
          const displayed = (data: PanelData): string | null =>
            deriveReportPanelState(
              { canRequest: true, comparison: { comparisonId: 'cmp-001' }, ...data },
              locale,
              t,
            ).displayedRequestId;
          expect(displayed(loaded)).toBe(list.items[0]?.requestId ?? null);
          let data = loaded;
          let last: string | null = null;
          if (list.items.length > 0) {
            for (const pick of picks) {
              const requestId = list.items[pick % list.items.length]?.requestId ?? '';
              const action: PanelAction = { type: 'select', requestId };
              data = panelReducer(data, action);
              last = requestId;
              expect(displayed(data)).toBe(last);
            }
          }
        },
      ),
    );
  });
});
