import { AxisAlignedBoxSchema } from '@simtj/contracts';
import { z } from 'zod';

const SERVICES_REPLACED = [
  'S3', 'DynamoDB', 'Step Functions', 'ECS Fargate', 'IoT Core', 'Cognito', 'Lambda',
  'API Gateway', 'SSM Parameter Store', 'Bedrock AgentCore',
] as const;
export const SUBSTITUTE_NAMES = [
  'minio', 'dynamodb-local', 'sfn-fake', 'runner-bridge', 'iot-fake',
  'identity-fake', 'lambda-host', 'apigw-fake', 'ssm-fake', 'agentcore-fake',
] as const;

const Position = z.tuple([z.number(), z.number()]);

/** Approximate area of a lon/lat box in km² (equirectangular, adequate for a 4 km² cap). */
export function boxAreaKm2(ring: readonly (readonly [number, number])[]): number {
  const lons = ring.map((p) => p[0]);
  const lats = ring.map((p) => p[1]);
  const midLat = ((Math.min(...lats) + Math.max(...lats)) / 2) * (Math.PI / 180);
  const w = (Math.max(...lons) - Math.min(...lons)) * 111.32 * Math.cos(midLat);
  const h = (Math.max(...lats) - Math.min(...lats)) * 110.574;
  return w * h;
}

const SliceBox = z
  .object({ type: z.literal('Polygon'), coordinates: z.array(z.array(Position)).length(1) })
  .strict()
  .superRefine((v, ctx) => {
    if (!AxisAlignedBoxSchema.safeParse(v).success) {
      ctx.addIssue({ code: 'custom', message: 'not an axis-aligned box' });
      return;
    }
    const ring = v.coordinates[0] ?? [];
    if (boxAreaKm2(ring) >= 4) ctx.addIssue({ code: 'custom', message: 'box must be under 4 km²' });
  });

export const SliceConfigSchema = z
  .object({
    studyArea: z.object({ name: z.string().min(1), box: z.array(Position).min(5) }).strict(),
    operation: z.discriminatedUnion('type', [
      z.object({ type: z.literal('REVERSE_DIRECTION'), edgeId: z.string().min(1) }).strict(),
      z
        .object({
          type: z.literal('SET_SIGNAL_PHASE'),
          junctionId: z.string().min(1),
          phaseId: z.string().min(1),
          durationSeconds: z.number().int().positive(),
        })
        .strict(),
    ]),
    seed: z.number().int().nonnegative(),
    alternateSeed: z.number().int().nonnegative(),
    durationSeconds: z.number().int().positive(),
    checkSimTimeSeconds: z.number().int().nonnegative(),
    demand: z
      .object({
        zoneSetFile: z.string().min(1),
        inputs: z.object({ trafficInputs: z.array(z.unknown()), odMatrix: z.array(z.unknown()) }).loose(),
      })
      .strict(),
    // null = not provided yet (R-GEO-1 blocker: the fixture network has no transit stops).
    expected: z.object({ networkRevisionIdSource: z.literal('api') }).strict().optional(),
    failedRun: z
      .object({ routeId: z.string().min(1), disconnectedStopIds: z.array(z.string().min(1)).min(2) })
      .strict()
      .nullable(),
  })
  .strict()
  .superRefine((v, ctx) => {
    const r = SliceBox.safeParse({ type: 'Polygon', coordinates: [v.studyArea.box] });
    if (!r.success) ctx.addIssue({ code: 'custom', path: ['studyArea', 'box'], message: r.error.issues[0]?.message ?? 'invalid box' });
    if (v.checkSimTimeSeconds >= v.durationSeconds) ctx.addIssue({ code: 'custom', path: ['checkSimTimeSeconds'], message: 'must be inside the run' });
  });
export type SliceConfig = z.infer<typeof SliceConfigSchema>;

const SubstituteSchema = z
  .object({
    name: z.enum(SUBSTITUTE_NAMES),
    kind: z.enum(['emulator', 'contract-fake']),
    replaces: z.enum(SERVICES_REPLACED),
    version: z.string().min(1),
    image: z.string().regex(/@sha256:[0-9a-f]{64}$/).optional(),
    source: z.string().optional(),
    model: z.string().optional(),
    dependsOn: z.array(z.object({ package: z.string(), version: z.string() }).strict()).optional(),
  })
  .strict();

export const SubstituteManifestSchema = z
  .object({ manifestVersion: z.literal(1), substitutes: z.array(SubstituteSchema) })
  .strict()
  .superRefine((m, ctx) => {
    const names = m.substitutes.map((s) => s.name).sort();
    if (JSON.stringify(names) !== JSON.stringify([...SUBSTITUTE_NAMES].sort())) {
      ctx.addIssue({ code: 'custom', message: 'substitute names must be exactly the ten of A-21' });
    }
    const rep = m.substitutes.map((s) => s.replaces).sort();
    if (JSON.stringify(rep) !== JSON.stringify([...SERVICES_REPLACED].sort())) {
      ctx.addIssue({ code: 'custom', message: 'replaces must cover exactly the ten services of 1.3' });
    }
    for (const s of m.substitutes) {
      if (s.kind === 'emulator' && s.image === undefined) ctx.addIssue({ code: 'custom', message: `${s.name}: emulator needs a digest-pinned image` });
    }
  });
export type SubstituteManifest = z.infer<typeof SubstituteManifestSchema>;

const Port = z.number().int().min(1024).max(65535);
export const LocalConfigSchema = z
  .object({
    configVersion: z.literal(1),
    region: z.string().min(1),
    ports: z.record(z.string(), Port),
    images: z.object({
      minio: z.string().regex(/@sha256:[0-9a-f]{64}$/),
      'dynamodb-local': z.string().regex(/@sha256:[0-9a-f]{64}$/),
      'sumo-runner': z.string().regex(/@sha256:[0-9a-f]{64}$/).nullable(),
    }),
    buckets: z.object({ artifact: z.string().min(3), web: z.string().min(3) }).strict(),
    projectTimeoutsSeconds: z.object({ slice: z.number().int(), paths: z.number().int(), cleanup: z.number().int() }).strict(),
    demandBuildBoundSeconds: z.object({ local: z.literal(900), cloud: z.literal(1800) }).strict(),
    runBoundSeconds: z.object({ local: z.literal(900), cloud: z.literal(2700) }).strict(),
    cleanupDeletionBoundSeconds: z.literal(1200),
  })
  .strict()
  .refine((c) => !/(secret|password|token|key)/i.test(JSON.stringify(Object.keys(c))), { message: 'no secrets in local config' });
export type LocalConfig = z.infer<typeof LocalConfigSchema>;
