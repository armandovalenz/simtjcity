// `EdgeMetrics` (3d-playback A-01, X-02; DC-31): per-edge figures for the playback
// Congestion_Layer, keyed by network revision. The design names exactly four fields
// per edge: `edgeId`, `meanSpeedMps`, `meanWaitingTimeSeconds`, `occupancyPercent`.
// This package only defines the shape. Producing the document (from SUMO `edgeData`
// output), listing it in the result manifest and presigning it in `RunResultsView` are
// `simulation-agent` work (X-02) and are NOT part of this contract change.
//
// Refinement:
// - `items[].edgeId` is unique, reported as `DUPLICATE` at the second occurrence.
import { z } from 'zod';
import { boundedArray, boundedNumber } from '../primitives/bounded.js';
import { ID_SCHEMAS, SumoIdSchema } from '../primitives/ids.js';
import { addRefinementIssue } from '../primitives/refinement.js';
import { schemaVersionField } from '../primitives/schema-version.js';

/** One edge's figures. All are finite and non-negative; `occupancyPercent` is in [0, 100]. */
export const EdgeMetricItemSchema = z.strictObject({
  edgeId: SumoIdSchema,
  meanSpeedMps: boundedNumber(0, 'MAX_SPEED_MPS'),
  meanWaitingTimeSeconds: boundedNumber(0, 'MAX_METRIC_VALUE'),
  occupancyPercent: boundedNumber(0, 'MAX_OCCUPANCY_PERCENT'),
});
export type EdgeMetricItem = z.infer<typeof EdgeMetricItemSchema>;

export const EdgeMetricsSchema = z
  .strictObject({
    schemaVersion: schemaVersionField('EdgeMetrics'),
    networkRevisionId: ID_SCHEMAS.net,
    items: boundedArray(EdgeMetricItemSchema, 'MAX_INDEX_EDGES'),
  })
  .superRefine((value, ctx) => {
    const seen = new Set<string>();
    value.items.forEach((item, index) => {
      if (seen.has(item.edgeId)) {
        addRefinementIssue(
          ctx,
          ['items', index, 'edgeId'],
          { fieldCode: 'DUPLICATE' },
          'This edge ID duplicates an earlier item.',
        );
      } else {
        seen.add(item.edgeId);
      }
    });
  });
export type EdgeMetrics = z.infer<typeof EdgeMetricsSchema>;
