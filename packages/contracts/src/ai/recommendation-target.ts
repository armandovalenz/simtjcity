// Place references in recommendations (spin-agent-delegation, requirements 23 to 26).
// A recommendation names the road segments, intersections and traffic signals it refers
// to as structured targets next to its text, so a client can show a name with its ID and
// highlight the place on the map without parsing prose.
//
// The wire ids stay the SUMO ids of the stated network revision (`edgeId`, `junctionId`
// and `tlsId`); `kind` is the glossary term and the UI never writes "edge" or "junction".
// The Helper_API checks that each target resolves in its `networkRevisionId` and that
// `displayName` equals the network data; the schema checks shape and bounds only.
import { z } from 'zod';
import { RECOMMENDATION_TARGET_KINDS } from '../constants/planning.js';
import { boundedArray, boundedString } from '../primitives/bounded.js';
import { ID_SCHEMAS, SumoIdSchema } from '../primitives/ids.js';
import { addRefinementIssue } from '../primitives/refinement.js';

export const RecommendationTargetKindSchema = z.enum(RECOMMENDATION_TARGET_KINDS);

/**
 * One place a recommendation refers to: `kind`, the SUMO `id` and the
 * `networkRevisionId` it resolves in.
 *
 * - `displayName` is the street name, or for an intersection the names of the streets that
 *   meet there. It is absent when the network data has no name for the feature; a client
 *   then shows the ID and says it is unnamed, and nothing invents a name.
 * - `crossStreets` (1 to MAX_RECOMMENDATION_CROSS_STREETS names) are the streets at the two
 *   ends of a road segment, present only when the street name alone is ambiguous in the
 *   focus area. They apply to a `ROAD_SEGMENT` only.
 *
 * Names come from the network data and are never translated. Strict.
 */
export const RecommendationTargetSchema = z
  .strictObject({
    kind: RecommendationTargetKindSchema,
    id: SumoIdSchema,
    networkRevisionId: ID_SCHEMAS.net,
    displayName: boundedString('MAX_RECOMMENDATION_TARGET_NAME_LENGTH', { min: 1 }).optional(),
    crossStreets: boundedArray(
      boundedString('MAX_RECOMMENDATION_TARGET_NAME_LENGTH', { min: 1 }),
      'MAX_RECOMMENDATION_CROSS_STREETS',
      1,
    ).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.crossStreets !== undefined && value.kind !== 'ROAD_SEGMENT') {
      addRefinementIssue(
        ctx,
        ['crossStreets'],
        { fieldCode: 'INVARIANT_VIOLATED' },
        'Cross streets apply to a road segment only.',
      );
    }
  });
export type RecommendationTarget = z.infer<typeof RecommendationTargetSchema>;
