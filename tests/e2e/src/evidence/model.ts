import { z } from 'zod';

export const E2E_RUN_ID_PATTERN = /^e2e-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export const MeasurementSchema = z.union([
  z.object({ value: z.number(), unit: z.string().min(1) }).strict(),
  z.object({ value: z.null(), reason: z.string().min(1) }).strict(),
]);

const DeletionStatus = z.enum(['DELETING', 'DELETED', 'FAILED']).nullable();
const TestStatusSchema = z.enum(['passed', 'failed', 'skipped', 'flaky', 'quarantined']);

export const EvidenceCleanupSchema = z
  .object({
    deleted: z.array(z.string()),
    swept: z.array(z.string()),
    stranded: z.array(z.object({ projectId: z.string(), code: z.string(), lastStatus: DeletionStatus }).strict()),
    projects: z.array(z.object({ projectId: z.string(), state: z.string(), code: z.string().nullable(), lastStatus: DeletionStatus }).strict()),
    resweep: z.array(z.object({ projectId: z.string(), sourceE2eRunIds: z.array(z.string()) }).strict()),
    resweepSource: z
      .object({ reports: z.number().int(), invalid: z.number().int(), reason: z.literal('PRIOR_EVIDENCE_UNAVAILABLE').nullable() })
      .strict()
      .nullable(),
    deletionBound: z.object({ boundSeconds: z.number(), maxProjectDeletionSeconds: MeasurementSchema }).strict(),
    noncurrentVersions: z.record(z.string(), z.number()).nullable(),
  })
  .strict();
export type EvidenceCleanup = z.infer<typeof EvidenceCleanupSchema>;

export const EvidenceSchema = z
  .object({
    evidenceVersion: z.literal(1),
    e2eRunId: z.string().regex(E2E_RUN_ID_PATTERN),
    mode: z.enum(['local-fixture', 'cloud']),
    environment: z.enum(['local', 'dev']),
    commitSha: z.string().min(1),
    startedAt: z.string().min(1),
    endedAt: z.string().min(1),
    g6: z.object({ verdict: z.enum(['MET', 'NOT_MET']), reasons: z.array(z.string()) }).strict(),
    approvedBy: z.string().nullable(),
    versions: z.record(z.string(), z.string().nullable()),
    substitutes: z.array(
      z.object({ name: z.string(), replaces: z.string(), version: z.string(), calls: z.record(z.string(), z.number()) }).strict(),
    ),
    slice: z.record(z.string(), z.union([z.string(), z.number()])).nullable(),
    tests: z.array(
      z
        .object({
          testId: z.string(),
          project: z.string(),
          status: TestStatusSchema,
          reason: z.string().nullable(),
          attempts: z.array(z.string()),
          reqIds: z.array(z.string()),
          owner: z.string().optional(),
        })
        .strict(),
    ),
    measurements: z.record(z.string(), z.unknown()),
    demand: z.array(
      z
        .object({ projectId: z.string(), zoneSetRevisionId: z.string(), demandBuildId: z.string(), demandRevisionId: z.string(), buildSeconds: MeasurementSchema })
        .strict(),
    ),
    cost: z.record(z.string(), z.unknown()).nullable(),
    rbacMatrix: z.record(z.string(), z.unknown()).nullable(),
    isolationChecks: z.array(z.object({ check: z.string(), level: z.enum(['network', 'handler-level']) }).strict()),
    a11y: z.object({ violations: z.array(z.object({ view: z.string(), ruleId: z.string(), impact: z.string().nullable(), targets: z.array(z.string()) }).strict()) }).strict(),
    cleanup: EvidenceCleanupSchema.nullable(),
    manualChecks: z.array(z.object({ check: z.string(), status: z.literal('manual'), verifier: z.string(), date: z.string() }).strict()),
    attachments: z.array(z.object({ kind: z.enum(['screenshot', 'video', 'trace']), path: z.string() }).strict()),
    redactions: z.number().int().nonnegative(),
  })
  .strict();
export type Evidence = z.infer<typeof EvidenceSchema>;
