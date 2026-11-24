// `lib/s3-prefixes.ts` — the IAM S3 object-ARN prefix patterns for every
// logical area of the artifact bucket (design "S3 patterns", Requirements 2.11,
// 3.4, 3.16, 22.4; design "Zone set key prefix").
//
// `toIamPattern` turns a Key_Builder template — a key with `{placeholder}`
// segments — into an IAM resource pattern by replacing every placeholder with
// `*`. `S3_PATTERNS` maps each logical area to the IAM object-ARN suffix that
// scopes the keys under it. `lib/permissions.ts` (task 4.3) builds every
// `s3:GetObject` / `s3:PutObject` / `s3:DeleteObject` resource ARN from these
// patterns, so one bucket layout drives both the key builders and the policies.
//
// The patterns are checked against the real key layout in `s3-prefixes.test.ts`
// and, universally, by Property 12 (`test/properties/p12-key-builder-coverage`):
// every key a `@simtj/contracts` Key_Builder can produce must be covered by the
// pattern of exactly the roles that own it, so a later rename in the contract
// breaks this package's tests rather than production writes.
//
// Zone sets use the `zone-sets/` segment (data-contracts Key_Builder), never a
// `zones/` segment (design "Zone set key prefix").
//
// Evaluation report key (IR-020): `@simtj/contracts` now exports
// `evaluationReportKey` and `EVALUATION_REPORT_KEY_TEMPLATE`, but not yet as an
// `S3KeyKind` and not as a flat `{placeholder}` table. `EVALUATION_REPORT_TEMPLATE`
// below stays the one flat template string; `s3-prefixes.test.ts` asserts it
// equals the rendering of the exported segment template.

/**
 * The single `{placeholder}` Key_Builder template for the evaluation report
 * (design Self_Cleanup patterns, 3.16). `@simtj/contracts` has no builder for
 * this key as a flat string, so it is stated here and asserted against the exported
 * segment template and through `toIamPattern` in the test. Every other template is derived from the exported `KEY_TEMPLATES`.
 */
export const EVALUATION_REPORT_TEMPLATE =
  'projects/{projectId}/ai/evaluations/{reportId}/report.json' as const;

/**
 * Turns a Key_Builder template into an IAM resource pattern: every
 * `{placeholder}` segment becomes a single `*`, and every other character is
 * kept literally. The result is an IAM object-ARN suffix. Only `toIamPattern`.
 */
export function toIamPattern(template: string): string {
  return template.replace(/\{[^}]+\}/g, '*');
}

/**
 * IAM object-ARN suffix patterns for every logical area of the artifact bucket.
 *
 * Each value except `project` and the three Self_Cleanup patterns is the common
 * prefix of its Key_Builder templates, truncated to end at the last wildcard
 * that scopes the area (`s3-prefixes.test.ts` asserts the exact relationship,
 * never hand maintenance). `project` is the common prefix of every template.
 * The Self_Cleanup patterns are `toIamPattern` of their single template.
 */
export const S3_PATTERNS = {
  networkRevision: 'projects/*/areas/*/revisions/*',
  zoneSet: 'projects/*/areas/*/zone-sets/*',
  scenarioVersion: 'projects/*/scenarios/*/versions/*',
  demand: 'projects/*/demand/*',
  demandBuild: 'projects/*/demand-builds/*',
  runInputs: 'projects/*/runs/*/inputs/*',
  runOutputs: 'projects/*/runs/*/outputs/*',
  ai: 'projects/*/ai/*',
  comparison: 'projects/*/comparisons/*',
  // Citywide transit catalog (DC-47): not project-scoped. Display artifacts and the manifest
  // only; the publisher is offline, so no role is granted any write.
  transitCatalogDisplay: 'transit/catalogs/*/display/*',
  transitCatalogManifest: 'transit/catalogs/*/manifest.json',
  // Network prep reads the original routes and the stop catalog (IR-044); still no writer.
  transitCatalogOriginalRoutes: 'transit/catalogs/*/original/routes.geojson',
  transitStopCatalogManifest: 'transit/stop-catalogs/*/manifest.json',
  transitStopCatalogStops: 'transit/stop-catalogs/*/stops.geojson',
  // Whole-project pattern; only the Project_Delete_Worker may delete on it (22.4, 22.6).
  project: 'projects/*',
  // Self_Cleanup patterns (3.16): each equals `toIamPattern` of its single Key_Builder template.
  comparisonResult: 'projects/*/comparisons/*/result.json', // comparisonResultKey
  planningResult: 'projects/*/ai/*/result.json', // aiResultKey (planning result)
  evaluationReport: 'projects/*/ai/evaluations/*/report.json', // evaluation report key (G-01)
} as const;

/** The name of a logical S3 area in `S3_PATTERNS`. */
export type S3PatternName = keyof typeof S3_PATTERNS;
