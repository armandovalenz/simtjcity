// @vitest-environment node
import { VEHICLE_CLASSES } from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { SHIPPED_CATALOGS } from '../../../shared/i18n/i18n';
import { anyComparisonResult, demandResult } from '../testing/arbitraries';
import { LOCALES, translatorFor } from '../testing/i18n';
import { buildDemandTotalsTable } from './demand-totals';

describe('Feature: scenario-comparison', () => {
  // Feature: scenario-comparison, Property 33: The Demand_Totals_Table copies stored totals
  it('Property 33: The Demand_Totals_Table copies stored totals (Validates: Requirements 16.18, 16.20)', () => {
    fc.assert(
      fc.property(demandResult, fc.constantFrom(...LOCALES), (result, locale) => {
        const t = translatorFor(locale);
        const model = buildDemandTotalsTable(result, t, locale);
        if (model === null) throw new Error('a DEMAND result has a demand totals table');
        const entries = result.provenance.map((p) =>
          result.demandTotals?.find((e) => e.runId === p.runId),
        );
        expect(model.columns.map((c) => c.runId)).toEqual(result.provenance.map((p) => p.runId));
        expect(model.columns.map((c) => c.demandRevisionId)).toEqual(
          entries.map((e) => e?.demandRevisionId),
        );
        const expectedClasses = VEHICLE_CLASSES.filter((c) =>
          entries.some((e) => (e?.odTotalsByVehicleClass[c] ?? 0) !== 0),
        );
        expect(model.rows.map((r) => r.vehicleClass)).toEqual(expectedClasses);
        const catalog = SHIPPED_CATALOGS[locale]['comparison'] ?? {};
        for (const row of model.rows) {
          row.cells.forEach((cell, i) => {
            const n = entries[i]?.odTotalsByVehicleClass[row.vehicleClass] ?? 0;
            const reference =
              n === 0
                ? (catalog['demandTotals.notInRevision'] ?? '')
                : (catalog['demandTotals.trips'] ?? '').replace(
                    '{n}',
                    new Intl.NumberFormat(locale).format(n),
                  );
            expect(cell).toBe(reference);
          });
        }
        model.columns.forEach((c, i) => {
          expect(c.source.manifestS3Key).toBe(entries[i]?.manifestS3Key);
          expect(c.source.manifestChecksum).toBe(entries[i]?.manifestChecksum);
          expect(c.source.zoneSetRevisionId).toBe(entries[i]?.zoneSetRevisionId);
        });
      }),
    );
    fc.assert(
      fc.property(anyComparisonResult, (result) => {
        if (result.comparisonKind === 'STREET_CHANGE') {
          expect(buildDemandTotalsTable(result, translatorFor('en-US'), 'en-US')).toBeNull();
        }
      }),
    );
  });
});
