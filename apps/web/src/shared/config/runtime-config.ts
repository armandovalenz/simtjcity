// Runtime_Config (Requirement 13): strict schema, pure parser, loader and React provider.
import { createContext, createElement, useContext, type ReactElement, type ReactNode } from 'react';
import { z } from 'zod';
import type { ClientLogger } from '../logging/types';

export const MAX_CONFIG_BYTES = 16 * 1024;

const isHttpsUrl = (value: string): boolean => {
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
};

const httpsUrl = z.string().refine(isHttpsUrl, { message: 'must be an https: URL' });

export const RuntimeConfigSchema = z
  .object({
    envName: z.enum(['dev', 'demo']),
    apiBaseUrl: httpsUrl.refine((v) => !/[?#]/.test(v) && !v.endsWith('/'), {
      message: 'no query, fragment or trailing slash',
    }),
    cognitoRegion: z.string().regex(/^[a-z]{2}(-[a-z]+)+-\d$/),
    cognitoUserPoolId: z.string().regex(/^[a-z]{2}(-[a-z]+)+-\d_[A-Za-z0-9]+$/),
    cognitoClientId: z.string().regex(/^[A-Za-z0-9]{1,128}$/),
    cognitoDomain: httpsUrl.refine((v) => /^https:\/\/[^/?#]+\/?$/.test(v), {
      message: 'path "/" only, no query or fragment',
    }),
    iotEndpoint: z.string().regex(/^[a-z0-9-]+\.iot\.[a-z0-9-]+\.amazonaws\.com$/),
    tileStyleUrl: httpsUrl,
    tileApiKey: z
      .string()
      .regex(/^[A-Za-z0-9]{8,128}$/)
      .refine((v) => v !== 'UNSET', { message: 'tileApiKey is not set' }),
    tileAttribution: z.string().min(1).max(500),
    fallbackMode: z.enum(['off', 'precomputed']),
    emailSandbox: z.boolean(),
    /** Dev-only demo password sign-in (exception to D-03). Absent means false. */
    demoPasswordLogin: z.boolean().optional(),
    terrainSourceUrl: httpsUrl.optional(),
  })
  .strict()
  .refine((c) => c.cognitoUserPoolId.startsWith(`${c.cognitoRegion}_`), {
    message: 'cognitoUserPoolId must start with the cognitoRegion prefix',
    path: ['cognitoUserPoolId'],
  });

export type RuntimeConfig = z.infer<typeof RuntimeConfigSchema>;
export type ConfigLoadResult =
  { ok: true; config: RuntimeConfig } | { ok: false; category: 'CONFIG_INVALID' };

const INVALID: ConfigLoadResult = { ok: false, category: 'CONFIG_INVALID' };

/** Pure. Never echoes the input (it holds `tileApiKey`). */
export function parseRuntimeConfig(input: unknown): ConfigLoadResult {
  const parsed = RuntimeConfigSchema.safeParse(input);
  return parsed.success ? { ok: true, config: parsed.data } : INVALID;
}

export interface LoadRuntimeConfigOptions {
  readonly logger?: ClientLogger;
  /** Defaults to `location.origin`. */
  readonly origin?: string;
}

/**
 * Fetches `/config.json` from the page origin. Any non-200 status, network error, body over
 * 16 KiB, invalid JSON or schema failure returns `CONFIG_INVALID`. Only the category and the HTTP
 * status are logged, never the body (13.3, 13.5).
 */
export async function loadRuntimeConfig(
  fetchFn: typeof fetch,
  options: LoadRuntimeConfigOptions = {},
): Promise<ConfigLoadResult> {
  const fail = (status?: number): ConfigLoadResult => {
    options.logger?.error('config.load.failed', {
      failureCategory: 'CONFIG_INVALID',
      ...(status === undefined ? {} : { httpStatus: status }),
    });
    return INVALID;
  };
  let response: Response;
  try {
    const origin = options.origin ?? location.origin;
    response = await fetchFn(new URL('/config.json', origin), {
      cache: 'no-store',
      credentials: 'same-origin',
    });
  } catch {
    return fail();
  }
  if (response.status !== 200) return fail(response.status);
  let text: string;
  try {
    text = await response.text();
  } catch {
    return fail(response.status);
  }
  if (new TextEncoder().encode(text).length > MAX_CONFIG_BYTES) return fail(response.status);
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return fail(response.status);
  }
  const result = parseRuntimeConfig(json);
  return result.ok ? result : fail(response.status);
}

const RuntimeConfigContext = createContext<RuntimeConfig | null>(null);

export function RuntimeConfigProvider(props: {
  config: RuntimeConfig;
  children?: ReactNode;
}): ReactElement {
  return createElement(RuntimeConfigContext.Provider, { value: props.config }, props.children);
}

/** Throws outside the provider. */
export function useRuntimeConfig(): RuntimeConfig {
  const config = useContext(RuntimeConfigContext);
  if (config === null)
    throw new Error('useRuntimeConfig must be used inside RuntimeConfigProvider');
  return config;
}
