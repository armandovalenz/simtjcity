// `lib/config.ts` — configuration loading and the `ConfigError` type.
//
// `loadConfig` turns CDK context (`-c key=value` and the committed
// `context.environments.<env>` block) plus the process environment into a deeply
// frozen `InfraConfig`. Every stack receives this object and never calls
// `tryGetContext` itself (design mechanism 1). All validation lives here; rules
// run in the order of the design "CDK context keys" table and the first failure
// throws a `ConfigError` whose message is exactly `SIMTJ_CONFIG_<KIND>: <key>`
// and never carries the rejected value (so a mistyped secret cannot reach CI
// logs).

import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve as resolvePath } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  EMAIL_PATTERN,
  MAX_RUN_DURATION_SECONDS,
  TRANSIT_CATALOG_VERSION_PATTERN,
  TRANSIT_STOP_CATALOG_VERSION_PATTERN,
} from '@simtj/contracts';

import type { LimitName } from './limits.js';
import { resolveLimits } from './limits.js';
import { envPrefix as envPrefixFor, lowerPrefix as lowerPrefixFor } from './naming.js';
import { PERMISSIONS, lintPermissions } from './permissions.js';
import { parseRegister } from './register.js';

/** The two deploy Environments (design `InfraConfig`). */
export type EnvName = 'dev' | 'demo';

/**
 * Every spec that can request an IAM grant, as named in
 * `.kiro/steering/structure.md`'s path-ownership table (19.5). A
 * `PermissionEntry.requestingSpec` must be one of these, and `PLATFORM` grants
 * (own logs, construct-added statements) carry no spec.
 */
export const OWNER_SPECS = [
  'data-contracts',
  'infrastructure-security',
  'geospatial-persistence',
  '2d-editor',
  'simulation-lifecycle',
  'realtime-mqtt',
  '3d-playback',
  'ai-planning-agent',
  'ai-evaluation-agent',
  'repo-scaffold',
  'web-shell-auth',
  'synthetic-demand',
  'scenario-comparison',
  'spin-agent-delegation',
  'integrated-e2e',
] as const;

/** A spec that owns a path and can request a grant (19.5). */
export type OwnerSpec = (typeof OWNER_SPECS)[number];

/**
 * The single error type every `loadConfig` rule and the pure resolvers throw.
 *
 * `message` is exactly `SIMTJ_CONFIG_${kind}: ${key}` and never contains the
 * rejected value, so a mistyped secret pasted into context cannot reach CI logs
 * (design `InfraConfig`, G-14, IS-15).
 */
export class ConfigError extends Error {
  readonly kind: 'INVALID' | 'MISSING';
  readonly key: string;

  constructor(kind: 'INVALID' | 'MISSING', key: string) {
    super(`SIMTJ_CONFIG_${kind}: ${key}`);
    this.name = 'ConfigError';
    this.kind = kind;
    this.key = key;
  }
}

/** A container-image digest, or the `UNSET` placeholder used before deploy. */
export type Digest = `sha256:${string}` | 'UNSET';

/**
 * A string that may be the explicit `'UNSET'` sentinel. The design's
 * `InfraConfig` publishes these fields as `string | 'UNSET'`; the literal is
 * kept as documentation of the sentinel even though TypeScript subsumes it into
 * `string`, so the redundant-constituent lint is disabled only here, once.
 */
// eslint-disable-next-line @typescript-eslint/no-redundant-type-constituents
export type MaybeUnset = string | 'UNSET';

/**
 * The resolved SES sender setup (design "CDK context keys", Auth_Stack
 * Ses_Identity). Exactly one of three modes:
 * - `DOMAIN_CREATE`: this app creates the SES domain identity; DKIM records are
 *   planned when a `sesHostedZoneId` is known.
 * - `DOMAIN_EXISTING`: the SES domain identity already exists (committed).
 * - `EMAIL_FALLBACK`: no domain, a single verified email address identity.
 */
export type SesMode =
  | { kind: 'DOMAIN_CREATE'; domain: string; localPart: string; hostedZoneId: MaybeUnset }
  | { kind: 'DOMAIN_EXISTING'; domain: string; localPart: string }
  | { kind: 'EMAIL_FALLBACK'; email: string };

/** The deeply frozen configuration every stack consumes (design `InfraConfig`). */
export interface InfraConfig {
  readonly env: EnvName;
  readonly envPrefix: `SimTJ-${'Dev' | 'Demo'}-`;
  readonly lowerPrefix: `simtj-${EnvName}-`;
  readonly region: string;
  /** `undefined` only when unresolved at synth (8.3). */
  readonly account: string | undefined;
  readonly web: {
    readonly domainName: string;
    readonly hostedZoneId: MaybeUnset;
    readonly hostedZoneName: string;
    readonly origins: readonly string[];
    readonly apiDomainName?: string;
    readonly authDomainName?: string;
    /**
     * Absolute path of the built SPA (`apps/web/dist`) to deploy; `undefined`
     * keeps the inline placeholder sources (offline synth, tests).
     */
    readonly distPath?: string;
  };
  readonly auth: {
    readonly domainPrefix: string;
    readonly callbackPath: string;
    readonly logoutPath: string;
    readonly refreshTokenValidityHours: number;
    /** `env === 'dev'` (design `InfraConfig`). */
    readonly e2eClient: boolean;
    /**
     * Dev-only web password sign-in (ADR-016). `true` only when the
     * `demoPasswordLogin` context key is set in `dev`; always `false` in `demo`.
     */
    readonly demoPasswordLogin: boolean;
  };
  readonly ses: {
    readonly mode: SesMode;
    readonly senderAddress: string;
    readonly requireProductionAccess: boolean;
    readonly dailySendAlarmThreshold: number;
    readonly emailSandbox: boolean;
  };
  readonly cost: { readonly monthlyBudgetUsd: number; readonly alertEmails: readonly string[] };
  readonly limits: Readonly<Record<LimitName, number>>;
  readonly bedrock: {
    readonly modelArns: readonly string[];
    readonly inferenceProfileId: string;
    /**
     * The AI Helper model grant: the inference-profile ARN plus the foundation-model ARNs it
     * routes to. Optional in the context so existing environments still load; the Agents_Stack
     * refuses to synthesize without it.
     */
    readonly helperModelArns?: readonly string[];
    /** The inference profile id parsed from `helperBedrockModelArns` (`HELPER_MODEL_ID`). */
    readonly helperInferenceProfileId?: string;
  };
  readonly images: {
    readonly sumo: Digest;
    readonly planning: Digest;
    readonly evaluation: Digest;
  };
  readonly compute: {
    readonly runTaskTimeoutSeconds: number;
    readonly sumoCpu: number;
    readonly sumoMemoryMiB: number;
    readonly prepCpu: number;
    readonly prepMemoryMiB: number;
    readonly projectDeleteTimeoutSeconds: number;
  };
  readonly tiles: {
    readonly styleUrl: string;
    readonly apiKey: MaybeUnset;
    readonly attribution: string;
    readonly terrainSourceUrl?: string;
  };
  readonly observability: {
    readonly tracing: boolean;
    readonly logLevel: 'INFO' | 'DEBUG';
    readonly retentionDays: 30 | 90;
  };
  /**
   * `true` (deploy workflow: `-c requireBuiltCode=true`) makes a missing Lambda
   * build output a synth error instead of an inline placeholder. Default `false`.
   */
  readonly requireBuiltCode: boolean;
  /**
   * Spín delegation flag (IR-049), passed to the `helper` function and the planning runtime (Agents_Stack) as
   * `SPIN_DELEGATION_ENABLED`. Context key `spinDelegationEnabled`; default `false`.
   */
  readonly spinDelegationEnabled: boolean;
  readonly removal: {
    readonly stateful: 'RETAIN' | 'DESTROY';
    readonly deletionProtection: boolean;
  };
  readonly githubRepo: string | undefined;
  /** GitHub numeric owner id (immutable OIDC subject); defined whenever `githubRepo` is. */
  readonly githubOwnerId: number | undefined;
  /** GitHub numeric repository id (immutable OIDC subject); defined whenever `githubRepo` is. */
  readonly githubRepoId: number | undefined;
  /** Published citywide transit catalog version (DC-47); undefined until one is published. */
  readonly transitCatalogVersion: string | undefined;
  /**
   * Published citywide transit stop catalog version (DC-48). Network prep injects catalog routes only
   * when this AND `transitCatalogVersion` are set; synth rejects exactly one of the two.
   */
  readonly transitStopCatalogVersion: string | undefined;
  readonly iotLoggingOwner: EnvName | 'none';
}

/** A reader over CDK context, satisfied by `app.node` and by test fixtures. */
export interface ContextReader {
  tryGetContext(key: string): unknown;
}

/**
 * Every context key `loadConfig` reads from the `environments.<env>` block or a
 * top-level `-c` override. `committed-config.test.ts` (task 3.12) asserts the
 * committed `cdk.json` carries no key outside this set, no `tileApiKey`, and no
 * key whose name contains `admin`.
 */
export const CONTEXT_KEYS = [
  'env',
  'region',
  'account',
  'devAccount',
  'demoAccount',
  'webDomainName',
  'webHostedZoneName',
  'webHostedZoneId',
  'webOrigins',
  'webDistPath',
  'apiDomainName',
  'authDomainName',
  'authDomainPrefix',
  'authCallbackPath',
  'authLogoutPath',
  'demoPasswordLogin',
  'refreshTokenValidityHours',
  'sesSenderDomain',
  'sesSenderLocalPart',
  'sesSenderEmail',
  'sesExistingIdentity',
  'sesHostedZoneId',
  'sesRequireProductionAccess',
  'sesDailySendAlarmThreshold',
  'emailSandbox',
  'monthlyBudgetUsd',
  'alertEmails',
  'bedrockModelArns',
  'helperBedrockModelArns',
  'sumoImageDigest',
  'planningImageDigest',
  'evaluationImageDigest',
  'runTaskTimeoutSeconds',
  'sumoCpu',
  'sumoMemoryMiB',
  'prepCpu',
  'prepMemoryMiB',
  'limits',
  'projectDeleteTimeoutSeconds',
  'tracing',
  'requireBuiltCode',
  'spinDelegationEnabled',
  'devLogLevel',
  'tileApiKey',
  'tileStyleUrl',
  'tileAttribution',
  'terrainSourceUrl',
  'githubRepo',
  'githubOwnerId',
  'githubRepoId',
  'transitCatalogVersion',
  'transitStopCatalogVersion',
  'iotLoggingOwner',
] as const;

/** A context key name `loadConfig` understands. */
export type ContextKey = (typeof CONTEXT_KEYS)[number];

// ---------------------------------------------------------------------------
// Resolution
// ---------------------------------------------------------------------------

/**
 * Resolve a single context key: a top-level `-c key=value` wins, then the
 * `environments[env][key]` block value, then `undefined`. A value given with
 * `-c` arrives as a string; a value from the committed block keeps its JSON type.
 */
function resolve(ctx: ContextReader, envBlock: Record<string, unknown>, key: ContextKey): unknown {
  const top = ctx.tryGetContext(key);
  if (top !== undefined && top !== null) return top;
  const fromBlock = envBlock[key];
  if (fromBlock !== undefined && fromBlock !== null) return fromBlock;
  return undefined;
}

/** The `environments[env]` object from context, or `{}` when absent. */
function readEnvBlock(ctx: ContextReader, env: EnvName): Record<string, unknown> {
  const environments = ctx.tryGetContext('environments');
  if (environments === undefined || environments === null) return {};
  if (typeof environments !== 'object' || Array.isArray(environments)) return {};
  const block = (environments as Record<string, unknown>)[env];
  if (block === undefined || block === null) return {};
  if (typeof block !== 'object' || Array.isArray(block)) return {};
  return block as Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// Typed coercion helpers — every failure is a ConfigError whose message is just
// the key, never the rejected value.
// ---------------------------------------------------------------------------

/** Coerce to a string, or throw `INVALID: key`. Accepts only a non-empty string. */
function asString(raw: unknown, key: string): string {
  if (typeof raw !== 'string' || raw.length === 0) throw new ConfigError('INVALID', key);
  return raw;
}

/** Coerce to a boolean. Accepts `true`/`false` and the strings `"true"`/`"false"`. */
function asBoolean(raw: unknown, key: string, fallback: boolean): boolean {
  if (raw === undefined) return fallback;
  if (typeof raw === 'boolean') return raw;
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  throw new ConfigError('INVALID', key);
}

/** Coerce to a finite number (accepting a numeric string from `-c`), or throw. */
function asNumber(raw: unknown, key: string): number {
  const value = typeof raw === 'string' ? Number(raw) : raw;
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new ConfigError('INVALID', key);
  return value;
}

/** Coerce to an integer in `[min, max]`, or throw `INVALID: key`. */
function asIntInRange(raw: unknown, key: string, min: number, max: number): number {
  const value = asNumber(raw, key);
  if (!Number.isInteger(value) || value < min || value > max) throw new ConfigError('INVALID', key);
  return value;
}

/**
 * Coerce to a `string[]`. A value given with `-c` arrives as a JSON string and
 * is parsed; a committed value is already an array. Anything else throws
 * `INVALID: key`.
 */
function asStringArray(raw: unknown, key: string): string[] {
  let value = raw;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      throw new ConfigError('INVALID', key);
    }
  }
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
    throw new ConfigError('INVALID', key);
  }
  return value as string[];
}

// ---------------------------------------------------------------------------
// Pattern helpers
// ---------------------------------------------------------------------------

/** A lowercase DNS name of at least two labels (`forkork.com`, `dev.x.forkork.com`). */
const DNS_NAME = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;
/** A Route 53 hosted zone ID: `Z` then 1..31 uppercase letters or digits. */
const HOSTED_ZONE_ID = /^Z[A-Z0-9]{1,31}$/;
/** A Cognito user-pool-domain prefix: lowercase DNS label, 1..63 chars. */
const AUTH_DOMAIN_PREFIX = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
/** A SES sender local part: 1..64 of `[a-z0-9._-]`, alphanumeric at both ends. */
const SES_LOCAL_PART = /^[a-z0-9]([a-z0-9._-]{0,62}[a-z0-9])?$/;
/** A twelve-digit AWS account number. */
const ACCOUNT_ID = /^[0-9]{12}$/;
/** A container-image digest: `sha256:` then exactly 64 lowercase hex characters. */
const SHA256_DIGEST = /^sha256:[0-9a-f]{64}$/;
/** A `<owner>/<repo>` GitHub slug. */
const GITHUB_REPO = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;

/** Is `child` a strict subdomain of `parent` (`a.forkork.com` under `forkork.com`)? */
function isStrictSubdomain(child: string, parent: string): boolean {
  return child.length > parent.length && child.endsWith(`.${parent}`);
}

// ---------------------------------------------------------------------------
// loadConfig
// ---------------------------------------------------------------------------

/**
 * Build the frozen `InfraConfig` from CDK context and the process environment.
 *
 * Rules run in the order of the design "CDK context keys" table; the first
 * failure throws a `ConfigError`. The returned object is deeply frozen, so no
 * stack can mutate shared configuration.
 */
export function loadConfig(
  ctx: ContextReader,
  procEnv: Readonly<Record<string, string | undefined>>,
): InfraConfig {
  // env
  const envRaw = ctx.tryGetContext('env');
  if (envRaw !== 'dev' && envRaw !== 'demo') throw new ConfigError('INVALID', 'env');
  const env: EnvName = envRaw;

  const block = readEnvBlock(ctx, env);
  const get = (key: ContextKey): unknown => resolve(ctx, block, key);

  // region: -c region, then CDK_DEFAULT_REGION, then AWS_REGION.
  const regionRaw = get('region') ?? procEnv['CDK_DEFAULT_REGION'] ?? procEnv['AWS_REGION'];
  if (typeof regionRaw !== 'string' || regionRaw.length === 0) {
    throw new ConfigError('MISSING', 'region');
  }
  const region = regionRaw;

  // account: -c account, then CDK_DEFAULT_ACCOUNT. May stay undefined for synth.
  const accountRaw = get('account') ?? procEnv['CDK_DEFAULT_ACCOUNT'];
  let account: string | undefined;
  if (accountRaw === undefined || accountRaw === '') {
    account = undefined;
  } else {
    if (typeof accountRaw !== 'string' || !ACCOUNT_ID.test(accountRaw)) {
      throw new ConfigError('INVALID', 'account');
    }
    account = accountRaw;
  }

  // devAccount / demoAccount: when both are set and account is resolved, the
  // account must match the one named for this env.
  const devAccount = optionalAccount(get('devAccount'), 'devAccount');
  const demoAccount = optionalAccount(get('demoAccount'), 'demoAccount');
  if (account !== undefined) {
    const expected = env === 'dev' ? devAccount : demoAccount;
    if (expected !== undefined && expected !== account) {
      throw new ConfigError('INVALID', 'account');
    }
  }

  // webHostedZoneName (needed before subdomain checks below).
  const hostedZoneNameRaw = get('webHostedZoneName') ?? 'forkork.com';
  const hostedZoneName = asString(hostedZoneNameRaw, 'webHostedZoneName');
  if (!DNS_NAME.test(hostedZoneName)) throw new ConfigError('INVALID', 'webHostedZoneName');

  // webDomainName: lowercase DNS name, a strict subdomain of the zone, and
  // distinct across the two env blocks.
  const webDomainName = asString(get('webDomainName'), 'webDomainName');
  if (!DNS_NAME.test(webDomainName) || !isStrictSubdomain(webDomainName, hostedZoneName)) {
    throw new ConfigError('INVALID', 'webDomainName');
  }
  assertDistinctWebDomain(ctx, webDomainName);

  // sesHostedZoneId (resolved early: webHostedZoneId defaults to it).
  const sesHostedZoneId = optionalHostedZoneId(get('sesHostedZoneId'), 'sesHostedZoneId');

  // webHostedZoneId: default to sesHostedZoneId, else 'UNSET'.
  const webHostedZoneIdRaw = get('webHostedZoneId');
  let webHostedZoneId: MaybeUnset;
  if (webHostedZoneIdRaw === undefined) {
    webHostedZoneId = sesHostedZoneId ?? 'UNSET';
  } else {
    const value = asString(webHostedZoneIdRaw, 'webHostedZoneId');
    if (value === 'UNSET') {
      webHostedZoneId = sesHostedZoneId ?? 'UNSET';
    } else {
      if (!HOSTED_ZONE_ID.test(value)) throw new ConfigError('INVALID', 'webHostedZoneId');
      webHostedZoneId = value;
    }
  }

  // webOrigins: exactly the allowed list.
  const origins = resolveWebOrigins(get('webOrigins'), env, webDomainName);

  // webDistPath: optional built-SPA directory; must exist and hold index.html.
  const distPath = resolveWebDistPath(get('webDistPath'));

  // apiDomainName / authDomainName (P1): strict subdomains when set.
  const apiDomainName = optionalSubdomain(get('apiDomainName'), 'apiDomainName', hostedZoneName);
  const authDomainName = optionalSubdomain(get('authDomainName'), 'authDomainName', hostedZoneName);

  // authDomainPrefix: lowercase label, no cognito/aws/amazon substring.
  const authDomainPrefixRaw = get('authDomainPrefix') ?? `simtj-${env}-auth`;
  const authDomainPrefix = asString(authDomainPrefixRaw, 'authDomainPrefix');
  if (!AUTH_DOMAIN_PREFIX.test(authDomainPrefix) || /aws|amazon|cognito/.test(authDomainPrefix)) {
    throw new ConfigError('INVALID', 'authDomainPrefix');
  }

  // authCallbackPath / authLogoutPath.
  const callbackPath = resolveAuthPath(
    get('authCallbackPath'),
    'authCallbackPath',
    '/auth/callback',
  );
  const logoutPath = resolveAuthPath(get('authLogoutPath'), 'authLogoutPath', '/signed-out');

  // refreshTokenValidityHours: integer 1..720.
  const refreshTokenValidityHours =
    get('refreshTokenValidityHours') === undefined
      ? 12
      : asIntInRange(get('refreshTokenValidityHours'), 'refreshTokenValidityHours', 1, 720);

  // SES: resolve to exactly one mode and the sender address.
  const { mode: sesMode, senderAddress } = resolveSes(get, env, sesHostedZoneId);

  const requireProductionAccess = asBoolean(
    get('sesRequireProductionAccess'),
    'sesRequireProductionAccess',
    false,
  );
  const dailySendAlarmThreshold =
    get('sesDailySendAlarmThreshold') === undefined
      ? 160
      : asIntInRange(
          get('sesDailySendAlarmThreshold'),
          'sesDailySendAlarmThreshold',
          1,
          Number.MAX_SAFE_INTEGER,
        );
  const emailSandbox = asBoolean(get('emailSandbox'), 'emailSandbox', true);
  // demoPasswordLogin: dev-only (ADR-016); rejected outside dev.
  const demoPasswordLogin = asBoolean(get('demoPasswordLogin'), 'demoPasswordLogin', false);
  if (demoPasswordLogin && env !== 'dev') throw new ConfigError('INVALID', 'demoPasswordLogin');

  // Budget and alert emails.
  const budgetRaw = get('monthlyBudgetUsd');
  if (budgetRaw === undefined) throw new ConfigError('MISSING', 'monthlyBudgetUsd');
  const monthlyBudgetUsd = asNumber(budgetRaw, 'monthlyBudgetUsd');
  if (monthlyBudgetUsd <= 0) throw new ConfigError('INVALID', 'monthlyBudgetUsd');

  const alertEmails = resolveAlertEmails(get('alertEmails'));

  // Bedrock model ARNs and the derived inference profile ID.
  const { modelArns, inferenceProfileId } = resolveBedrock(get('bedrockModelArns'));
  const helperRaw = get('helperBedrockModelArns');
  const helper =
    helperRaw === undefined ? undefined : resolveBedrock(helperRaw, 'helperBedrockModelArns');

  // Image digests.
  const images = {
    sumo: resolveDigest(get('sumoImageDigest'), 'sumoImageDigest'),
    planning: resolveDigest(get('planningImageDigest'), 'planningImageDigest'),
    evaluation: resolveDigest(get('evaluationImageDigest'), 'evaluationImageDigest'),
  } as const;

  // Compute.
  const runTaskTimeoutSeconds =
    get('runTaskTimeoutSeconds') === undefined
      ? 3_600
      : asIntInRange(
          get('runTaskTimeoutSeconds'),
          'runTaskTimeoutSeconds',
          300,
          MAX_RUN_TASK_TIMEOUT,
        );

  const sumoCpu = resolveFargateCpu(get('sumoCpu'), 'sumoCpu', 2_048);
  const sumoMemoryMiB = resolveFargateMemory(get('sumoMemoryMiB'), 'sumoMemoryMiB', sumoCpu, 4_096);
  const prepCpu = resolveFargateCpu(get('prepCpu'), 'prepCpu', 1_024);
  const prepMemoryMiB = resolveFargateMemory(get('prepMemoryMiB'), 'prepMemoryMiB', prepCpu, 4_096);

  const projectDeleteTimeoutSeconds =
    get('projectDeleteTimeoutSeconds') === undefined
      ? 900
      : asIntInRange(get('projectDeleteTimeoutSeconds'), 'projectDeleteTimeoutSeconds', 60, 900);

  // Limits: resolveLimits, then the IS-15 cross-field rule.
  const limits = resolveLimits(get('limits'));
  if (limits.maxProjectDeletionSeconds > projectDeleteTimeoutSeconds) {
    throw new ConfigError('INVALID', 'limits.maxProjectDeletionSeconds');
  }

  // Observability.
  const tracing = asBoolean(get('tracing'), 'tracing', false);
  const requireBuiltCode = asBoolean(get('requireBuiltCode'), 'requireBuiltCode', false);
  const spinDelegationEnabled = asBoolean(
    get('spinDelegationEnabled'),
    'spinDelegationEnabled',
    false,
  );
  const logLevel = resolveLogLevel(get('devLogLevel'), env);

  // Tiles.
  const tileApiKey = resolveTileApiKey(get('tileApiKey'));
  const tileStyleUrl = asString(get('tileStyleUrl'), 'tileStyleUrl');
  if (!tileStyleUrl.startsWith('https://')) throw new ConfigError('INVALID', 'tileStyleUrl');
  const tileAttribution = asString(get('tileAttribution'), 'tileAttribution');
  const terrainSourceUrl = resolveTerrainSourceUrl(get('terrainSourceUrl'));

  // githubRepo.
  const githubRepoRaw = get('githubRepo');
  let githubRepo: string | undefined;
  if (githubRepoRaw === undefined) {
    githubRepo = undefined;
  } else {
    const value = asString(githubRepoRaw, 'githubRepo');
    if (!GITHUB_REPO.test(value)) throw new ConfigError('INVALID', 'githubRepo');
    githubRepo = value;
  }
  // githubOwnerId / githubRepoId: positive integers, required with githubRepo.
  const positiveId = (key: string, raw: unknown): number | undefined => {
    if (raw === undefined) {
      if (githubRepo !== undefined) throw new ConfigError('MISSING', key);
      return undefined;
    }
    return asIntInRange(raw, key, 1, Number.MAX_SAFE_INTEGER);
  };
  const githubOwnerId = positiveId('githubOwnerId', get('githubOwnerId'));
  const githubRepoId = positiveId('githubRepoId', get('githubRepoId'));

  // transitCatalogVersion: optional; a malformed value fails synth.
  const transitCatalogVersionRaw = get('transitCatalogVersion');
  let transitCatalogVersion: string | undefined;
  if (transitCatalogVersionRaw !== undefined) {
    const value = asString(transitCatalogVersionRaw, 'transitCatalogVersion');
    if (!TRANSIT_CATALOG_VERSION_PATTERN.test(value)) {
      throw new ConfigError('INVALID', 'transitCatalogVersion');
    }
    transitCatalogVersion = value;
  }
  // transitStopCatalogVersion: optional; malformed fails synth. Network prep exits 2 when only one
  // of the two catalog versions is set, so a lone value fails synth instead of failing every run.
  const transitStopCatalogVersionRaw = get('transitStopCatalogVersion');
  let transitStopCatalogVersion: string | undefined;
  if (transitStopCatalogVersionRaw !== undefined) {
    const value = asString(transitStopCatalogVersionRaw, 'transitStopCatalogVersion');
    if (!TRANSIT_STOP_CATALOG_VERSION_PATTERN.test(value)) {
      throw new ConfigError('INVALID', 'transitStopCatalogVersion');
    }
    transitStopCatalogVersion = value;
  }
  if ((transitCatalogVersion === undefined) !== (transitStopCatalogVersion === undefined)) {
    throw new ConfigError('INVALID', 'transitStopCatalogVersion');
  }
  // iotLoggingOwner.
  const iotLoggingOwnerRaw = get('iotLoggingOwner') ?? 'demo';
  if (
    iotLoggingOwnerRaw !== 'dev' &&
    iotLoggingOwnerRaw !== 'demo' &&
    iotLoggingOwnerRaw !== 'none'
  ) {
    throw new ConfigError('INVALID', 'iotLoggingOwner');
  }
  const iotLoggingOwner: EnvName | 'none' = iotLoggingOwnerRaw;

  // Derived fields.
  const retentionDays: 30 | 90 = env === 'demo' ? 90 : 30;
  const removal =
    env === 'demo'
      ? { stateful: 'RETAIN' as const, deletionProtection: true }
      : { stateful: 'DESTROY' as const, deletionProtection: false };

  const config: InfraConfig = {
    env,
    envPrefix: envPrefixFor(env) as `SimTJ-${'Dev' | 'Demo'}-`,
    lowerPrefix: lowerPrefixFor(env) as `simtj-${EnvName}-`,
    region,
    account,
    web: {
      domainName: webDomainName,
      hostedZoneId: webHostedZoneId,
      hostedZoneName,
      origins,
      ...(distPath !== undefined ? { distPath } : {}),
      ...(apiDomainName !== undefined ? { apiDomainName } : {}),
      ...(authDomainName !== undefined ? { authDomainName } : {}),
    },
    auth: {
      domainPrefix: authDomainPrefix,
      callbackPath,
      logoutPath,
      refreshTokenValidityHours,
      e2eClient: env === 'dev',
      demoPasswordLogin,
    },
    ses: {
      mode: sesMode,
      senderAddress,
      requireProductionAccess,
      dailySendAlarmThreshold,
      emailSandbox,
    },
    cost: { monthlyBudgetUsd, alertEmails },
    limits,
    bedrock: {
      modelArns,
      inferenceProfileId,
      ...(helper === undefined
        ? {}
        : {
            helperModelArns: helper.modelArns,
            helperInferenceProfileId: helper.inferenceProfileId,
          }),
    },
    images,
    compute: {
      runTaskTimeoutSeconds,
      sumoCpu,
      sumoMemoryMiB,
      prepCpu,
      prepMemoryMiB,
      projectDeleteTimeoutSeconds,
    },
    tiles: {
      styleUrl: tileStyleUrl,
      apiKey: tileApiKey,
      attribution: tileAttribution,
      ...(terrainSourceUrl !== undefined ? { terrainSourceUrl } : {}),
    },
    observability: { tracing, logLevel, retentionDays },
    requireBuiltCode,
    spinDelegationEnabled,
    removal,
    githubRepo,
    githubOwnerId,
    githubRepoId,
    transitCatalogVersion,
    transitStopCatalogVersion,
    iotLoggingOwner,
  };

  // The permission table must satisfy every IAM lint rule (design "Lint rules",
  // task 4.4). The `REGISTERED` rule (19.5) is given the ids of the committed
  // Request_Register rows, so an entry whose `requestId` has no row is a
  // violation. A violation is a configuration error, not a value error, so no
  // offending action or resource reaches the message.
  const registerIds = readRegisterIds();
  if (lintPermissions(PERMISSIONS, config, registerIds).length > 0) {
    throw new ConfigError('INVALID', 'permissions');
  }

  return deepFreeze(config);
}

// ---------------------------------------------------------------------------
// Request_Register (19.1, 19.5)
// ---------------------------------------------------------------------------

/**
 * The committed Request_Register lives at the package root, `REQUESTS.md`
 * (design "Repository layout"). This module is `lib/config.ts` under the TS
 * sources and `dist/lib/config.js` after a build, and synth runs the compiled
 * form, so the file is found by walking up from this module's directory until a
 * `REQUESTS.md` sits beside a `package.json` (the package root). Reading a
 * committed file needs no credentials and is deterministic.
 */
function resolveRegisterPath(): string {
  let dir = dirname(fileURLToPath(import.meta.url));
  // Bound the walk; the package root is at most a few levels up in either layout.
  for (let i = 0; i < 6; i += 1) {
    const candidate = join(dir, 'REQUESTS.md');
    if (existsSync(candidate) && existsSync(join(dir, 'package.json'))) {
      return candidate;
    }
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  // Not found: surface as a permissions configuration error (leaks no value).
  throw new ConfigError('INVALID', 'permissions');
}

/**
 * Read and parse the Request_Register, returning the set of its row ids for the
 * `REGISTERED` lint rule (19.5). A malformed register is a configuration error:
 * `parseRegister`'s `RegisterFormatError` is turned into
 * `ConfigError('INVALID', 'permissions')` so synth fails clearly and no cell
 * contents reach the message.
 */
function readRegisterIds(): ReadonlySet<string> {
  const path = resolveRegisterPath();
  const markdown = readFileSync(path, 'utf8');
  try {
    const rows = parseRegister(markdown);
    return new Set(rows.map((row) => row.requestId));
  } catch {
    throw new ConfigError('INVALID', 'permissions');
  }
}

// ---------------------------------------------------------------------------
// Per-key resolvers
// ---------------------------------------------------------------------------

/** Upper bound of `runTaskTimeoutSeconds`: `MAX_RUN_DURATION_SECONDS + 3600`. */
const MAX_RUN_TASK_TIMEOUT = MAX_RUN_DURATION_SECONDS + 3_600;

/**
 * Resolve the optional `webDistPath`: an existing directory containing
 * `index.html`, returned as an absolute path. `UNSET` (the workflow placeholder)
 * counts as unset. Anything else is `INVALID: webDistPath`.
 */
function resolveWebDistPath(raw: unknown): string | undefined {
  if (raw === undefined) return undefined;
  const value = asString(raw, 'webDistPath');
  if (value === 'UNSET') return undefined;
  const abs = resolvePath(value);
  try {
    if (!statSync(abs).isDirectory() || !statSync(join(abs, 'index.html')).isFile()) {
      throw new ConfigError('INVALID', 'webDistPath');
    }
  } catch {
    throw new ConfigError('INVALID', 'webDistPath');
  }
  return abs;
}

/** Validate an optional 12-digit account id. */
function optionalAccount(raw: unknown, key: string): string | undefined {
  if (raw === undefined) return undefined;
  const value = asString(raw, key);
  if (!ACCOUNT_ID.test(value)) throw new ConfigError('INVALID', key);
  return value;
}

/** Validate an optional hosted zone id. */
function optionalHostedZoneId(raw: unknown, key: string): string | undefined {
  if (raw === undefined) return undefined;
  const value = asString(raw, key);
  // `UNSET` is the workflow's placeholder for an unset optional variable.
  if (value === 'UNSET') return undefined;
  if (!HOSTED_ZONE_ID.test(value)) throw new ConfigError('INVALID', key);
  return value;
}

/** Validate an optional strict-subdomain name (P1 domain keys). */
function optionalSubdomain(raw: unknown, key: string, zone: string): string | undefined {
  if (raw === undefined) return undefined;
  const value = asString(raw, key);
  if (!DNS_NAME.test(value) || !isStrictSubdomain(value, zone)) {
    throw new ConfigError('INVALID', key);
  }
  return value;
}

/**
 * Resolve `webOrigins` to exactly the allowed set: `https://<webDomainName>`,
 * plus `http://localhost:5173` in `dev` only. A `*`, a `demo` block with an
 * `http`/localhost origin, or any other set is `INVALID: webOrigins`.
 */
export function resolveWebOrigins(
  raw: unknown,
  env: EnvName,
  webDomainName: string,
): readonly string[] {
  if (raw === undefined) throw new ConfigError('MISSING', 'webOrigins');
  const origins = asStringArray(raw, 'webOrigins');
  validateWebOrigins(origins, env, webDomainName);
  return Object.freeze([...origins]);
}

/**
 * Throw `INVALID: webOrigins` unless `origins` is exactly the allowed list for
 * `env`: `https://<webDomainName>` and, in `dev` only, `http://localhost:5173`.
 * In `demo`, no `http` scheme and no localhost origin is permitted.
 */
export function validateWebOrigins(
  origins: readonly string[],
  env: EnvName,
  webDomainName: string,
): void {
  for (const origin of origins) {
    if (origin.includes('*')) throw new ConfigError('INVALID', 'webOrigins');
    if (env === 'demo' && (origin.startsWith('http://') || origin.includes('localhost'))) {
      throw new ConfigError('INVALID', 'webOrigins');
    }
  }
  const expected =
    env === 'dev'
      ? [`https://${webDomainName}`, 'http://localhost:5173']
      : [`https://${webDomainName}`];
  if (!sameSet(origins, expected)) throw new ConfigError('INVALID', 'webOrigins');
}

/** Resolve one auth path: must start with `/`, no `//`, `?`, `#` or whitespace. */
function resolveAuthPath(raw: unknown, key: string, fallback: string): string {
  if (raw === undefined) return fallback;
  const value = asString(raw, key);
  if (
    !value.startsWith('/') ||
    value.includes('//') ||
    value.includes('?') ||
    value.includes('#') ||
    /\s/.test(value)
  ) {
    throw new ConfigError('INVALID', key);
  }
  return value;
}

/**
 * Resolve the SES sender configuration to exactly one `SesMode` and the sender
 * address (design "CDK context keys" SES rows, Auth_Stack Ses_Identity).
 *
 * When a `sesSenderDomain` is set, the sender address is
 * `<sesSenderLocalPart>@<domain>` and the mode is `DOMAIN_EXISTING` (when
 * `sesExistingIdentity`) or `DOMAIN_CREATE` (otherwise, carrying the hosted zone
 * id used to plan DKIM records). With no domain, a verified `sesSenderEmail` is
 * required and the mode is `EMAIL_FALLBACK`.
 */
export function resolveSes(
  get: (key: ContextKey) => unknown,
  env: EnvName,
  sesHostedZoneId: string | undefined,
): { mode: SesMode; senderAddress: string } {
  const domainRaw = get('sesSenderDomain');

  if (domainRaw !== undefined) {
    const domain = asString(domainRaw, 'sesSenderDomain');
    if (!DNS_NAME.test(domain)) throw new ConfigError('INVALID', 'sesSenderDomain');

    const localPartRaw = get('sesSenderLocalPart') ?? 'noreply';
    const localPart = asString(localPartRaw, 'sesSenderLocalPart');
    if (localPart.length > 64 || !SES_LOCAL_PART.test(localPart)) {
      throw new ConfigError('INVALID', 'sesSenderLocalPart');
    }

    const existing = asBoolean(get('sesExistingIdentity'), 'sesExistingIdentity', false);
    const senderAddress = `${localPart}@${domain}`;
    const mode: SesMode = existing
      ? { kind: 'DOMAIN_EXISTING', domain, localPart }
      : { kind: 'DOMAIN_CREATE', domain, localPart, hostedZoneId: sesHostedZoneId ?? 'UNSET' };
    return { mode, senderAddress };
  }

  // No domain: require a verified email address identity.
  const emailRaw = get('sesSenderEmail');
  if (emailRaw === undefined) throw new ConfigError('MISSING', 'sesSenderEmail');
  const email = asString(emailRaw, 'sesSenderEmail');
  if (!EMAIL_PATTERN.test(email)) throw new ConfigError('INVALID', 'sesSenderEmail');
  return { mode: { kind: 'EMAIL_FALLBACK', email }, senderAddress: email };
}

/** Resolve the required non-empty list of alert emails (contracts `Email`). */
function resolveAlertEmails(raw: unknown): readonly string[] {
  if (raw === undefined) throw new ConfigError('MISSING', 'alertEmails');
  const emails = asStringArray(raw, 'alertEmails');
  if (emails.length === 0) throw new ConfigError('MISSING', 'alertEmails');
  for (const email of emails) {
    if (!EMAIL_PATTERN.test(email)) throw new ConfigError('INVALID', 'alertEmails');
  }
  return Object.freeze([...emails]);
}

/**
 * Resolve `bedrockModelArns` and derive the inference profile id. The list must
 * be non-empty, free of `*`/`?`, and carry at least one `inference-profile/`
 * ARN; the profile id is the resource suffix of the first such ARN.
 */
export function resolveBedrock(
  raw: unknown,
  key: 'bedrockModelArns' | 'helperBedrockModelArns' = 'bedrockModelArns',
): {
  modelArns: readonly string[];
  inferenceProfileId: string;
} {
  if (raw === undefined) throw new ConfigError('INVALID', key);
  const arns = asStringArray(raw, key);
  if (arns.length === 0) throw new ConfigError('INVALID', key);

  let inferenceProfileId: string | undefined;
  for (const arn of arns) {
    if (arn.includes('*') || arn.includes('?')) throw new ConfigError('INVALID', key);
    const marker = 'inference-profile/';
    const at = arn.indexOf(marker);
    if (at !== -1 && inferenceProfileId === undefined) {
      const id = arn.slice(at + marker.length);
      if (id.length > 0) inferenceProfileId = id;
    }
  }
  if (inferenceProfileId === undefined) throw new ConfigError('INVALID', key);
  return { modelArns: Object.freeze([...arns]), inferenceProfileId };
}

/** Resolve an image digest: `sha256:<64 hex>` or the `UNSET` default. */
function resolveDigest(raw: unknown, key: string): Digest {
  if (raw === undefined) return 'UNSET';
  const value = asString(raw, key);
  if (value === 'UNSET') return 'UNSET';
  if (!SHA256_DIGEST.test(value)) throw new ConfigError('INVALID', key);
  return value as Digest;
}

/** Valid Fargate CPU units (ARM64 Fargate), capped by the design at 4096. */
const FARGATE_CPU = new Set([256, 512, 1_024, 2_048, 4_096]);

/** Resolve a Fargate CPU value: a valid unit, at most 4096. */
function resolveFargateCpu(raw: unknown, key: string, fallback: number): number {
  if (raw === undefined) return fallback;
  const value = asNumber(raw, key);
  if (!Number.isInteger(value) || value > 4_096 || !FARGATE_CPU.has(value)) {
    throw new ConfigError('INVALID', key);
  }
  return value;
}

/**
 * Resolve a Fargate memory value (MiB): at most 16384, and a valid pairing with
 * the chosen CPU per the Fargate task-size matrix.
 */
function resolveFargateMemory(raw: unknown, key: string, cpu: number, fallback: number): number {
  const value = raw === undefined ? fallback : asNumber(raw, key);
  if (!Number.isInteger(value) || value > 16_384) throw new ConfigError('INVALID', key);
  if (!isValidFargatePair(cpu, value)) throw new ConfigError('INVALID', key);
  return value;
}

/** Is `(cpu, memoryMiB)` a valid Fargate task-size pair? */
function isValidFargatePair(cpu: number, memoryMiB: number): boolean {
  switch (cpu) {
    case 256:
      return [512, 1_024, 2_048].includes(memoryMiB);
    case 512:
      return memoryMiB >= 1_024 && memoryMiB <= 4_096 && memoryMiB % 1_024 === 0;
    case 1_024:
      return memoryMiB >= 2_048 && memoryMiB <= 8_192 && memoryMiB % 1_024 === 0;
    case 2_048:
      return memoryMiB >= 4_096 && memoryMiB <= 16_384 && memoryMiB % 1_024 === 0;
    case 4_096:
      return memoryMiB >= 8_192 && memoryMiB <= 16_384 && memoryMiB % 1_024 === 0;
    default:
      return false;
  }
}

/** Resolve the dev log level; ignored in `demo` (always `INFO` there). */
function resolveLogLevel(raw: unknown, env: EnvName): 'INFO' | 'DEBUG' {
  if (env === 'demo') return 'INFO';
  if (raw === undefined) return 'DEBUG';
  if (raw !== 'INFO' && raw !== 'DEBUG') throw new ConfigError('INVALID', 'devLogLevel');
  return raw;
}

/** Resolve the tile API key: defaults to `UNSET`, never committed in `cdk.json`. */
function resolveTileApiKey(raw: unknown): MaybeUnset {
  if (raw === undefined) return 'UNSET';
  return asString(raw, 'tileApiKey');
}

/**
 * Resolve the optional terrain source URL. When set, it must be an absolute URL
 * whose scheme is exactly `https` (case-insensitive), with a non-empty host, no
 * whitespace and no embedded credentials. `new URL` does the parsing.
 */
export function resolveTerrainSourceUrl(raw: unknown): string | undefined {
  if (raw === undefined) return undefined;
  const value = asString(raw, 'terrainSourceUrl');
  if (/\s/.test(value)) throw new ConfigError('INVALID', 'terrainSourceUrl');
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new ConfigError('INVALID', 'terrainSourceUrl');
  }
  if (
    url.protocol !== 'https:' ||
    url.hostname.length === 0 ||
    url.username.length > 0 ||
    url.password.length > 0
  ) {
    throw new ConfigError('INVALID', 'terrainSourceUrl');
  }
  return value;
}

// ---------------------------------------------------------------------------
// Small pure helpers
// ---------------------------------------------------------------------------

/** Do two string lists hold exactly the same elements (order-independent)? */
function sameSet(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const sa = new Set(a);
  if (sa.size !== b.length) return false;
  return b.every((item) => sa.has(item));
}

/**
 * Throw `INVALID: webDomainName` if the other env block declares the same
 * `webDomainName` (the two Environments must have distinct web domains).
 */
function assertDistinctWebDomain(ctx: ContextReader, webDomainName: string): void {
  const environments = ctx.tryGetContext('environments');
  if (environments === undefined || environments === null || typeof environments !== 'object') {
    return;
  }
  const envs = environments as Record<string, unknown>;
  const names: string[] = [];
  for (const key of ['dev', 'demo'] as const) {
    const blockValue = envs[key];
    if (blockValue !== null && typeof blockValue === 'object' && !Array.isArray(blockValue)) {
      const name = (blockValue as Record<string, unknown>)['webDomainName'];
      if (typeof name === 'string') names.push(name);
    }
  }
  // A collision only matters when both blocks declare the same domain.
  if (names.filter((name) => name === webDomainName).length > 1) {
    throw new ConfigError('INVALID', 'webDomainName');
  }
}

/** Recursively freeze an object and everything reachable from it. */
function deepFreeze<T>(value: T): T {
  if (value !== null && (typeof value === 'object' || typeof value === 'function')) {
    for (const key of Object.getOwnPropertyNames(value)) {
      deepFreeze((value as Record<string, unknown>)[key]);
    }
    Object.freeze(value);
  }
  return value;
}
