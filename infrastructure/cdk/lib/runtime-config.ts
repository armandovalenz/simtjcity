/**
 * Pure planner for the Runtime_Config document (`/config.json`).
 *
 * The Web_Stack writes `/config.json` into the Web_Bucket at deploy time from
 * stack outputs (Requirement 21.16). This module holds the pure shaping of that
 * object; the stack resolves the output-derived values and passes them in.
 *
 * IS-8 fixes the field names, which follow `web-shell-auth`'s Runtime_Config:
 * `envName`, `apiBaseUrl`, `cognitoRegion`, `cognitoUserPoolId`,
 * `cognitoClientId`, `cognitoDomain`, `iotEndpoint`, `tileStyleUrl`,
 * `tileApiKey`, `tileAttribution`, `fallbackMode`, `emailSandbox`, and the
 * optional `terrainSourceUrl`. There is deliberately no `apiUrl` key — writing
 * both `apiUrl` and `apiBaseUrl` would fail a strict schema (IS-8).
 *
 * Two fields are derived here rather than passed verbatim (design "Runtime_Config
 * document", Requirements 21.23 and 21.24):
 * - `apiBaseUrl` is `https://<apiDomainName>` when the P1 custom domain is set,
 *   otherwise the execute-api base URL the caller supplies.
 * - `cognitoDomain` is `https://<authDomainName>` when the P1 custom domain is
 *   set, otherwise `https://<authDomainPrefix>.auth.<region>.amazoncognito.com`.
 *
 * `cognitoRegion` is the resolved deploy region.
 */

import type { InfraConfig } from './config.js';

/** The `fallbackMode` value written at deploy: `off` in `dev`, the Fallback_Flag in `demo`. */
export type FallbackMode = 'off' | 'precomputed';

/**
 * The output-derived values the Web_Stack resolves at synth/deploy and hands to
 * `buildRuntimeConfig`. Everything else comes from the frozen `InfraConfig`.
 */
export interface RuntimeConfigInputs {
  /**
   * The execute-api base URL of the HTTP API default stage. Used as `apiBaseUrl`
   * only when no `apiDomainName` custom domain is configured; otherwise
   * `https://<apiDomainName>` wins (21.23).
   */
  executeApiBaseUrl: string;
  /** Cognito User Pool id (Auth_Stack output). */
  cognitoUserPoolId: string;
  /** Cognito Public_Client id (Auth_Stack output). */
  cognitoClientId: string;
  /** AWS IoT Core ATS endpoint address (`IotEndpoint` custom resource). */
  iotEndpoint: string;
  /** The `fallbackMode` value at deploy: `off` in `dev`, the Fallback_Flag in `demo` (A-40). */
  fallbackMode: FallbackMode;
}

/**
 * The Runtime_Config object written to `/config.json`. Exactly the IS-8 field
 * set; `terrainSourceUrl` is present only when the context key is set.
 */
export interface RuntimeConfig {
  envName: string;
  apiBaseUrl: string;
  cognitoRegion: string;
  cognitoUserPoolId: string;
  cognitoClientId: string;
  cognitoDomain: string;
  iotEndpoint: string;
  tileStyleUrl: string;
  tileApiKey: string;
  tileAttribution: string;
  fallbackMode: FallbackMode;
  emailSandbox: boolean;
  /** Present only when `cfg.tiles.terrainSourceUrl` is set (21.16, 21.26). */
  terrainSourceUrl?: string;
  /** Present (`true`) only when `cfg.auth.demoPasswordLogin` is set, dev only (ADR-016). */
  demoPasswordLogin?: true;
}

/**
 * Build the Runtime_Config object for one Environment.
 *
 * Pure and deterministic: the output depends only on the arguments.
 *
 * - The result has exactly the IS-8 keys, and `terrainSourceUrl` only when
 *   `cfg.tiles.terrainSourceUrl` is set. There is no `apiUrl` key.
 * - `cognitoRegion` is the resolved deploy region (`cfg.region`).
 * - `apiBaseUrl` is `https://<apiDomainName>` when `cfg.web.apiDomainName` is
 *   set, otherwise the supplied execute-api base URL (21.23).
 * - `cognitoDomain` is `https://<authDomainName>` when `cfg.web.authDomainName`
 *   is set, otherwise
 *   `https://<cfg.auth.domainPrefix>.auth.<cfg.region>.amazoncognito.com` (21.24).
 */
export function buildRuntimeConfig(cfg: InfraConfig, inputs: RuntimeConfigInputs): RuntimeConfig {
  const apiBaseUrl =
    cfg.web.apiDomainName !== undefined
      ? `https://${cfg.web.apiDomainName}`
      : inputs.executeApiBaseUrl;

  const cognitoDomain =
    cfg.web.authDomainName !== undefined
      ? `https://${cfg.web.authDomainName}`
      : `https://${cfg.auth.domainPrefix}.auth.${cfg.region}.amazoncognito.com`;

  const config: RuntimeConfig = {
    envName: cfg.env,
    apiBaseUrl,
    cognitoRegion: cfg.region,
    cognitoUserPoolId: inputs.cognitoUserPoolId,
    cognitoClientId: inputs.cognitoClientId,
    cognitoDomain,
    iotEndpoint: inputs.iotEndpoint,
    tileStyleUrl: cfg.tiles.styleUrl,
    tileApiKey: cfg.tiles.apiKey,
    tileAttribution: cfg.tiles.attribution,
    fallbackMode: inputs.fallbackMode,
    emailSandbox: cfg.ses.emailSandbox,
  };

  if (cfg.tiles.terrainSourceUrl !== undefined) {
    config.terrainSourceUrl = cfg.tiles.terrainSourceUrl;
  }

  if (cfg.auth.demoPasswordLogin) {
    config.demoPasswordLogin = true;
  }
  return config;
}
