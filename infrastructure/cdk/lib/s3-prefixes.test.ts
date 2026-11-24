import { EVALUATION_REPORT_KEY_TEMPLATE, KEY_TEMPLATES, type S3KeyKind } from '@simtj/contracts';
import { describe, expect, it } from 'vitest';

import {
  EVALUATION_REPORT_TEMPLATE,
  S3_PATTERNS,
  type S3PatternName,
  toIamPattern,
} from './s3-prefixes.js';

// --- Deriving `{placeholder}` templates from the exported segment table ------
//
// `@simtj/contracts` exports the Key_Builder template table as a structured
// segment table (`KEY_TEMPLATES`), not as a flat `{placeholder}`-string table
// (Cross-spec gap G-01). This test renders each segment template back to the
// `{placeholder}` form `toIamPattern` consumes, so `S3_PATTERNS` stays tied to
// the real key layout rather than hand maintenance: a rename in the contract
// changes the derived prefix and fails the assertion below.

type Segment = (typeof KEY_TEMPLATES)[S3KeyKind][number];

function renderTemplate(segments: readonly Segment[]): string {
  let out = '';
  for (const segment of segments) {
    out += 'literal' in segment ? segment.literal : `{${segment.param}}`;
  }
  return out;
}

/** The `{placeholder}` template for every exported S3 key kind. */
const TEMPLATES: Readonly<Record<S3KeyKind, string>> = Object.fromEntries(
  (Object.keys(KEY_TEMPLATES) as S3KeyKind[]).map((kind) => [
    kind,
    renderTemplate(KEY_TEMPLATES[kind]),
  ]),
) as Record<S3KeyKind, string>;

/** The IAM pattern (`{placeholder}` → `*`) for every exported S3 key kind. */
const IAM: Readonly<Record<S3KeyKind, string>> = Object.fromEntries(
  (Object.keys(TEMPLATES) as S3KeyKind[]).map((kind) => [kind, toIamPattern(TEMPLATES[kind])]),
) as Record<S3KeyKind, string>;

/** The longest common string prefix of a non-empty list of patterns. */
function commonPrefix(patterns: readonly string[]): string {
  const [first, ...rest] = patterns;
  if (first === undefined) throw new Error('commonPrefix needs at least one pattern');
  let prefix = first;
  for (const pattern of rest) {
    let i = 0;
    while (i < prefix.length && i < pattern.length && prefix[i] === pattern[i]) i += 1;
    prefix = prefix.slice(0, i);
  }
  return prefix;
}

/** The common prefix cut to end at the last wildcard that scopes the area. */
function areaPattern(patterns: readonly string[]): string {
  const prefix = commonPrefix(patterns);
  const lastStar = prefix.lastIndexOf('*');
  if (lastStar === -1) throw new Error(`no wildcard in common prefix: ${prefix}`);
  return prefix.slice(0, lastStar + 1);
}

/** The exported key kinds whose keys fall under each logical S3 area. */
const AREA_KINDS: Record<
  Exclude<
    S3PatternName,
    | 'project'
    | 'comparisonResult'
    | 'planningResult'
    | 'evaluationReport'
    | 'transitCatalogDisplay'
    | 'transitCatalogManifest'
    | 'transitCatalogOriginalRoutes'
    | 'transitStopCatalogManifest'
    | 'transitStopCatalogStops'
  >,
  readonly S3KeyKind[]
> = {
  networkRevision: [
    'networkBoundary',
    'networkSourceOsm',
    'networkRoads',
    'networkNetXml',
    'networkManifest',
    'networkConversionSettings',
    'networkIdMapping',
    'networkIdIndex',
    'networkFeatureIndex',
    'networkGeometry',
  ],
  zoneSet: ['zoneSetGeojson', 'zoneSetTaz', 'zoneSetManifest'],
  scenarioVersion: ['scenarioInterventions', 'scenarioManifest'],
  demand: ['demandManifest', 'demandOdInputs', 'demandVtypes', 'demandTrips', 'demandRoutes'],
  demandBuild: ['demandBuildInputs'],
  runInputs: ['runInput'],
  runOutputs: ['runMetrics', 'runResultManifest', 'runTrajectory'],
  ai: ['aiResult', 'evaluationReport'],
  comparison: ['comparisonResult'],
};

/** Citywide (not project-scoped) transit catalog key kinds (DC-47). */
const TRANSIT_KINDS: readonly S3KeyKind[] = [
  'transitCatalogManifest',
  'transitCatalogRoutesDisplay',
  'transitCatalogTerminalsDisplay',
  'transitCatalogOriginalRoutes',
  'transitStopCatalogManifest',
  'transitStopCatalogStops',
];
describe('toIamPattern', () => {
  it('replaces each placeholder with a single *', () => {
    expect(toIamPattern('projects/{projectId}/runs/{runId}/outputs/metrics.json')).toBe(
      'projects/*/runs/*/outputs/metrics.json',
    );
  });

  it('keeps every non-placeholder character literal', () => {
    expect(toIamPattern('projects/{projectId}/demand-builds/{demandBuildId}/inputs.json')).toBe(
      'projects/*/demand-builds/*/inputs.json',
    );
  });

  it('returns a literal template unchanged', () => {
    expect(toIamPattern('projects/')).toBe('projects/');
  });

  it('collapses adjacent placeholders into separate wildcards', () => {
    expect(toIamPattern('{a}{b}')).toBe('**');
  });
});

describe('S3_PATTERNS area prefixes (derived from @simtj/contracts KEY_TEMPLATES)', () => {
  // Each area pattern except `runOutputs` is the common prefix of its templates
  // cut to the last scoping wildcard.
  for (const [name, kinds] of Object.entries(AREA_KINDS) as [
    keyof typeof AREA_KINDS,
    readonly S3KeyKind[],
  ][]) {
    if (name === 'runOutputs') continue;
    it(`${name} equals the common prefix of its Key_Builder templates`, () => {
      const patterns = kinds.map((kind) => IAM[kind]);
      // `ai` holds two templates (result.json, evaluations/*/report.json) whose
      // common prefix is the literal `projects/*/ai/`; the area pattern is that
      // prefix plus one wildcard.
      const expected = name === 'ai' ? `${commonPrefix(patterns)}*` : areaPattern(patterns);
      expect(S3_PATTERNS[name]).toBe(expected);
    });
  }

  // `runOutputs` scopes the whole run `outputs/` directory: the common prefix of
  // its templates (`.../outputs/`) followed by `*`. Its templates share no
  // wildcard after `outputs/`, so the directory itself is the prefix.
  it('runOutputs scopes the run outputs directory', () => {
    const prefix = commonPrefix(AREA_KINDS.runOutputs.map((kind) => IAM[kind]));
    expect(prefix).toBe('projects/*/runs/*/outputs/');
    expect(S3_PATTERNS.runOutputs).toBe(`${prefix}*`);
  });

  it('project equals the common prefix of every template, cut to the project wildcard', () => {
    const allKinds = (Object.keys(KEY_TEMPLATES) as S3KeyKind[]).filter(
      (kind) => !TRANSIT_KINDS.includes(kind),
    );
    expect(S3_PATTERNS.project).toBe(areaPattern(allKinds.map((kind) => IAM[kind])));
    expect(S3_PATTERNS.project).toBe('projects/*');
  });
});

describe('S3_PATTERNS zone sets', () => {
  it('uses the zone-sets/ segment, never zones/', () => {
    expect(S3_PATTERNS.zoneSet).toBe('projects/*/areas/*/zone-sets/*');
    expect(S3_PATTERNS.zoneSet).not.toContain('/zones/');
  });

  it('matches every zone-set Key_Builder template', () => {
    for (const kind of AREA_KINDS.zoneSet) {
      expect(IAM[kind].startsWith('projects/*/areas/*/zone-sets/*/')).toBe(true);
    }
  });

  it('exports no pattern containing a zones/ segment', () => {
    for (const pattern of Object.values(S3_PATTERNS)) {
      expect(pattern).not.toContain('/zones/');
    }
  });
});

describe('S3_PATTERNS Self_Cleanup patterns (3.16)', () => {
  it('comparisonResult equals toIamPattern of its single template', () => {
    expect(S3_PATTERNS.comparisonResult).toBe(toIamPattern(TEMPLATES.comparisonResult));
    expect(S3_PATTERNS.comparisonResult).toBe('projects/*/comparisons/*/result.json');
  });

  it('planningResult equals toIamPattern of the aiResult template', () => {
    expect(S3_PATTERNS.planningResult).toBe(toIamPattern(TEMPLATES.aiResult));
    expect(S3_PATTERNS.planningResult).toBe('projects/*/ai/*/result.json');
  });

  it('evaluationReport equals toIamPattern of its single template', () => {
    // The flat template tracks the contracts' exported segment template (IR-020).
    expect(EVALUATION_REPORT_TEMPLATE).toBe(renderTemplate(EVALUATION_REPORT_KEY_TEMPLATE));
    expect(S3_PATTERNS.evaluationReport).toBe(toIamPattern(EVALUATION_REPORT_TEMPLATE));
    expect(S3_PATTERNS.evaluationReport).toBe('projects/*/ai/evaluations/*/report.json');
  });

  // Each Self_Cleanup key lives under its owning area's literal directory. The
  // comparison result nests under the comparison wildcard; the planning result
  // under the AI request wildcard; the evaluation report under the literal
  // `ai/evaluations/` directory, not the AI request wildcard (hence its own
  // pattern rather than reuse of `ai`).
  it('each Self_Cleanup pattern nests under its owning area directory', () => {
    expect(S3_PATTERNS.comparisonResult.startsWith(`${S3_PATTERNS.comparison}/`)).toBe(true);
    expect(S3_PATTERNS.planningResult.startsWith(`${S3_PATTERNS.ai}/`)).toBe(true);
    expect(S3_PATTERNS.evaluationReport.startsWith('projects/*/ai/')).toBe(true);
    expect(S3_PATTERNS.evaluationReport.startsWith(`${S3_PATTERNS.ai}/`)).toBe(false);
  });
});

describe('S3_PATTERNS transit catalog (DC-47)', () => {
  it('transitCatalogDisplay equals toIamPattern of the display templates', () => {
    expect(S3_PATTERNS.transitCatalogDisplay).toBe('transit/catalogs/*/display/*');
    for (const kind of ['transitCatalogRoutesDisplay', 'transitCatalogTerminalsDisplay'] as const) {
      expect(IAM[kind].startsWith('transit/catalogs/*/display/')).toBe(true);
    }
  });
  it('transitCatalogManifest equals toIamPattern of the manifest template', () => {
    expect(S3_PATTERNS.transitCatalogManifest).toBe(IAM.transitCatalogManifest);
    expect(S3_PATTERNS.transitCatalogManifest).toBe('transit/catalogs/*/manifest.json');
  });
});

describe('S3_PATTERNS transit catalog network-prep reads (IR-044)', () => {
  it.each([
    ['transitCatalogOriginalRoutes', 'transit/catalogs/*/original/routes.geojson'],
    ['transitStopCatalogManifest', 'transit/stop-catalogs/*/manifest.json'],
    ['transitStopCatalogStops', 'transit/stop-catalogs/*/stops.geojson'],
  ] as const)('%s equals toIamPattern of its template', (kind, pattern) => {
    expect(S3_PATTERNS[kind]).toBe(IAM[kind]);
    expect(S3_PATTERNS[kind]).toBe(pattern);
  });
});
