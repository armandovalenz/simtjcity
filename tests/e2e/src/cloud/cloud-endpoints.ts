import { z } from 'zod';

const RuntimeConfigSchema = z
  .object({
    apiBaseUrl: z.url(),
    iotEndpoint: z.string().min(1),
    envName: z.enum(['dev', 'demo']),
    fallbackMode: z.enum(['off', 'precomputed']),
  })
  .loose();

export const DevOutputsSchema = z
  .object({
    apiBaseUrl: z.url(),
    iotEndpoint: z.string().min(1),
    cognitoRegion: z.string().min(1),
    userPoolId: z.string().min(1),
    e2eClientId: z.string().min(1),
    webRuntimeConfig: RuntimeConfigSchema,
  })
  .strict();

export type CloudEndpoints = z.infer<typeof DevOutputsSchema>;

/** Pure. Throws `E2E_CLOUD_OUTPUTS_INVALID: <missing/invalid output names>`. */
export function parseDevOutputs(outputs: unknown): CloudEndpoints {
  const r = DevOutputsSchema.safeParse(outputs);
  if (r.success) return r.data;
  const names = [...new Set(r.error.issues.map((i) => String(i.path[0] ?? 'outputs')))].sort();
  throw new Error(`E2E_CLOUD_OUTPUTS_INVALID: ${names.join(',')}`);
}
