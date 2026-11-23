// useTransitCatalog: lazy loader for the transit reference catalog (routes and terminals).
// Nothing is requested until `enabled` is true. A loaded catalog is cached for the page session,
// keyed by `catalogVersion`. Presigned URLs are never logged or stored beyond the call, and the S3
// fetch sends no credentials and no custom headers (same rule as the editor's artifact fetch).
import { useCallback, useEffect, useRef, useState } from 'react';
import { useApiClient } from '../api/use-api-client';
import type { ApiClient } from '../api/api-client';
import { useLogger } from '../logging/use-logger';
import type { ClientLogger } from '../logging/types';
import { transitCatalogArtifact } from './transit-endpoints';
import {
  listOperators,
  MAX_TRANSIT_FILE_BYTES,
  parseTransitRoutes,
  parseTransitTerminals,
  type ParsedTransitFile,
  type TransitCatalogRole,
  type TransitCollection,
  type TransitParseResult,
  type TransitRouteFeature,
  type TransitTerminalFeature,
} from './transit-data';

export type TransitCatalogStatus = 'idle' | 'loading' | 'ready' | 'unavailable' | 'error';

export interface TransitCatalogData {
  catalogVersion: string;
  attribution: string;
  license: string | null;
  routes: TransitCollection<TransitRouteFeature>;
  /** `null` when the terminals file could not be loaded or did not match the routes version. */
  terminals: TransitCollection<TransitTerminalFeature> | null;
  operators: string[];
  skippedRoutes: number;
  skippedTerminals: number;
}

export interface UseTransitCatalogState {
  status: TransitCatalogStatus;
  data: TransitCatalogData | null;
}
export interface UseTransitCatalog extends UseTransitCatalogState {
  /** Starts a new load after `error`. No effect in other states. */
  retry: () => void;
}
export interface UseTransitCatalogOptions {
  enabled: boolean;
  /** Defaults to `globalThis.fetch`. For tests. */
  fetchFn?: typeof fetch;
  /** Defaults to `Date.now`. For tests. */
  now?: () => number;
}

/** A URL this close to expiry is replaced before use. */
export const EXPIRY_SKEW_MS = 10_000;

const cache = new Map<string, TransitCatalogData>();
let latestVersion: string | null = null;
let inflight: Promise<LoadOutcome> | null = null;

/** Clears the session cache. For tests and sign-out. */
export function resetTransitCatalogCache(): void {
  cache.clear();
  latestVersion = null;
  inflight = null;
}

type LoadOutcome =
  { kind: 'ready'; data: TransitCatalogData } | { kind: 'unavailable' } | { kind: 'error' };

type FileOutcome<F> =
  { kind: 'ok'; file: ParsedTransitFile<F> } | { kind: 'unavailable' } | { kind: 'error' };

async function downloadFile<F>(
  role: TransitCatalogRole,
  parse: (bytes: ArrayBuffer) => TransitParseResult<F>,
  deps: { client: ApiClient; fetchFn: typeof fetch; now: () => number; logger: ClientLogger },
): Promise<FileOutcome<F>> {
  // Attempt 0 may find an expired URL (a clock gap or a late fetch); attempt 1 uses a fresh one.
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const presigned = await deps.client.send(transitCatalogArtifact, { params: { role } });
    if (!presigned.ok) {
      const code = presigned.error.envelope.code;
      // 503: no catalog configured. 404: file missing. Either way the layer is unavailable.
      if (code === 'SERVICE_UNAVAILABLE' || code === 'NOT_FOUND') return { kind: 'unavailable' };
      return { kind: 'error' };
    }
    const expiresAt = Date.parse(presigned.data.expiresAt);
    if (attempt === 0 && !(expiresAt - deps.now() > EXPIRY_SKEW_MS)) continue;
    let response: Response;
    try {
      response = await deps.fetchFn(presigned.data.url, { credentials: 'omit', method: 'GET' });
    } catch {
      return { kind: 'error' };
    }
    // S3 answers 403 for an expired or invalid signature.
    if (attempt === 0 && (response.status === 403 || response.status === 401)) continue;
    if (!response.ok) return { kind: 'error' };
    const declared = Number(response.headers.get('content-length') ?? '0');
    if (Number.isFinite(declared) && declared > MAX_TRANSIT_FILE_BYTES) {
      deps.logger.warn('transit.catalog.rejected', { failureCategory: 'TOO_LARGE', role });
      return { kind: 'error' };
    }
    let bytes: ArrayBuffer;
    try {
      bytes = await response.arrayBuffer();
    } catch {
      return { kind: 'error' };
    }
    const parsed = parse(bytes);
    if (!parsed.ok) {
      deps.logger.warn('transit.catalog.rejected', {
        failureCategory: parsed.reason === 'tooLarge' ? 'TOO_LARGE' : 'MALFORMED',
        role,
      });
      return { kind: 'error' };
    }
    return { kind: 'ok', file: parsed.value };
  }
  return { kind: 'error' };
}

async function loadCatalog(deps: {
  client: ApiClient;
  fetchFn: typeof fetch;
  now: () => number;
  logger: ClientLogger;
}): Promise<LoadOutcome> {
  const [routes, terminals] = await Promise.all([
    downloadFile<TransitRouteFeature>('transitRoutes', parseTransitRoutes, deps),
    downloadFile<TransitTerminalFeature>('transitTerminals', parseTransitTerminals, deps),
  ]);
  if (routes.kind !== 'ok') return { kind: routes.kind };
  let terminalCollection: TransitCollection<TransitTerminalFeature> | null = null;
  let skippedTerminals = 0;
  if (terminals.kind === 'ok') {
    if (terminals.file.catalogVersion === routes.file.catalogVersion) {
      terminalCollection = terminals.file.collection;
      skippedTerminals = terminals.file.skipped;
    } else {
      deps.logger.warn('transit.catalog.versionMismatch', { failureCategory: 'VERSION_MISMATCH' });
    }
  }
  const data: TransitCatalogData = {
    catalogVersion: routes.file.catalogVersion,
    attribution: routes.file.attribution,
    license: routes.file.license,
    routes: routes.file.collection,
    terminals: terminalCollection,
    operators: listOperators(routes.file.collection.features, terminalCollection?.features ?? []),
    skippedRoutes: routes.file.skipped,
    skippedTerminals,
  };
  if (data.skippedRoutes + data.skippedTerminals > 0) {
    deps.logger.warn('transit.catalog.skippedFeatures', {
      catalogVersion: data.catalogVersion,
      skippedRoutes: data.skippedRoutes,
      skippedTerminals: data.skippedTerminals,
    });
  }
  cache.set(data.catalogVersion, data);
  latestVersion = data.catalogVersion;
  return { kind: 'ready', data };
}

function cachedState(): UseTransitCatalogState | null {
  const hit = latestVersion === null ? undefined : cache.get(latestVersion);
  return hit === undefined ? null : { status: 'ready', data: hit };
}

export function useTransitCatalog(options: UseTransitCatalogOptions): UseTransitCatalog {
  const { enabled } = options;
  const client = useApiClient();
  const logger = useLogger();
  const [state, setState] = useState<UseTransitCatalogState>(
    () => cachedState() ?? { status: 'idle', data: null },
  );
  const [attemptCounter, setAttemptCounter] = useState(0);
  const fetchRef = useRef(options.fetchFn);
  const nowRef = useRef(options.now);
  fetchRef.current = options.fetchFn;
  nowRef.current = options.now;

  useEffect(() => {
    if (!enabled) return undefined;
    const hit = cachedState();
    if (hit !== null) {
      setState(hit);
      return undefined;
    }
    let cancelled = false;
    setState({ status: 'loading', data: null });
    inflight ??= loadCatalog({
      client,
      fetchFn: fetchRef.current ?? ((...args) => globalThis.fetch(...args)),
      now: nowRef.current ?? Date.now,
      logger,
    }).finally(() => {
      inflight = null;
    });
    void inflight.then((outcome) => {
      if (cancelled) return;
      if (outcome.kind === 'ready') setState({ status: 'ready', data: outcome.data });
      else setState({ status: outcome.kind, data: null });
    });
    return () => {
      cancelled = true;
    };
  }, [enabled, client, logger, attemptCounter]);

  const retry = useCallback(() => {
    setAttemptCounter((n) => n + 1);
  }, []);

  return { ...state, retry };
}
