// Overpass source adapter. One query, one request per attempt, injectable HTTP and sleep.
// Overpass API usage policy: identify the client, keep requests few, back off on 429/5xx.
import { GeoValidationError } from '../../errors.js';
import { TRANSIT_MODES, type BBox, type OverpassResponse, type TransitMode } from './types.js';

/** Approximate Tijuana municipality extent [west, south, east, north]. Not an official boundary. */
export const DEFAULT_TIJUANA_BBOX: BBox = [-117.13, 32.38, -116.6, 32.56];
export const DEFAULT_OVERPASS_URL = 'https://overpass-api.de/api/interpreter';
export const DEFAULT_USER_AGENT =
  'simtj-city-transit-import/0.1 (traffic simulation research; +https://github.com/armandovalenz/simtjcity)';

export interface HttpRequest {
  readonly url: string;
  readonly method: 'POST';
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
  readonly timeoutMs: number;
}
export interface HttpResponse {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly text: string;
}
/** Injected transport. Rejects on network error or timeout. Tests pass a fake; never the live network. */
export type HttpClient = (request: HttpRequest) => Promise<HttpResponse>;

export interface OverpassOptions {
  readonly http: HttpClient;
  readonly bbox?: BBox;
  readonly modes?: readonly TransitMode[];
  readonly url?: string;
  readonly userAgent?: string;
  /** Overpass server-side timeout, seconds. */
  readonly serverTimeoutSeconds?: number;
  readonly requestTimeoutMs?: number;
  /** Total attempts including the first. */
  readonly maxAttempts?: number;
  readonly baseDelayMs?: number;
  readonly maxDelayMs?: number;
  readonly sleep?: (ms: number) => Promise<void>;
}

export function validateBBox(bbox: BBox): void {
  const [w, s, e, n] = bbox;
  if (![w, s, e, n].every(Number.isFinite)) {
    throw new GeoValidationError('bbox values must be finite numbers', '/bbox');
  }
  if (w < -180 || e > 180 || s < -90 || n > 90 || w >= e || s >= n) {
    throw new GeoValidationError(
      'bbox must be [west, south, east, north] with west < east and south < north',
      '/bbox',
    );
  }
}

/** Builds the single Overpass QL query. Overpass order is (south, west, north, east). */
export function buildQuery(
  bbox: BBox,
  modes: readonly TransitMode[] = TRANSIT_MODES,
  serverTimeoutSeconds = 180,
): string {
  validateBBox(bbox);
  if (modes.length === 0 || !modes.every((m) => (TRANSIT_MODES as readonly string[]).includes(m))) {
    throw new GeoValidationError(
      'modes must be a non-empty subset of the supported transit modes',
      '/modes',
    );
  }
  const [w, s, e, n] = bbox;
  return [
    `[out:json][timeout:${String(serverTimeoutSeconds)}];`,
    `rel["type"="route"]["route"~"^(${modes.join('|')})$"](${String(s)},${String(w)},${String(n)},${String(e)})->.r;`,
    '.r out geom;',
    'node(r.r)->.n;',
    '.n out body;',
  ].join('\n');
}

export class OverpassError extends Error {
  readonly code: 'OVERPASS_FAILED' | 'OVERPASS_BAD_RESPONSE';
  readonly retryable: boolean;
  constructor(code: OverpassError['code'], message: string, retryable: boolean) {
    super(message);
    this.name = 'OverpassError';
    this.code = code;
    this.retryable = retryable;
  }
}

const RETRYABLE_STATUS = new Set([429, 502, 503, 504]);

/** Overpass answers 200 with a `remark` when it ran out of time or memory; the elements are partial. */
function parseResponse(text: string): OverpassResponse {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new OverpassError('OVERPASS_BAD_RESPONSE', 'response is not JSON', true);
  }
  const doc = json as { elements?: unknown; remark?: unknown } | null;
  if (typeof doc !== 'object' || doc === null || !Array.isArray(doc.elements)) {
    throw new OverpassError('OVERPASS_BAD_RESPONSE', 'response has no elements array', false);
  }
  if (typeof doc.remark === 'string' && /runtime error|timed out|out of memory/i.test(doc.remark)) {
    throw new OverpassError('OVERPASS_BAD_RESPONSE', `server remark: ${doc.remark}`, true);
  }
  return doc as OverpassResponse;
}

function retryAfterMs(headers: Readonly<Record<string, string>>): number | undefined {
  const raw = Object.entries(headers).find(([k]) => k.toLowerCase() === 'retry-after')?.[1];
  const seconds = raw === undefined ? NaN : Number(raw);
  return Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : undefined;
}

/** Fetches route relations and their stop nodes. Retries with exponential backoff; never loops unbounded. */
export async function fetchTransitRoutes(options: OverpassOptions): Promise<OverpassResponse> {
  const maxAttempts = Math.min(Math.max(options.maxAttempts ?? 3, 1), 5);
  const baseDelay = options.baseDelayMs ?? 5_000;
  const maxDelay = options.maxDelayMs ?? 60_000;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const query = buildQuery(
    options.bbox ?? DEFAULT_TIJUANA_BBOX,
    options.modes ?? TRANSIT_MODES,
    options.serverTimeoutSeconds ?? 180,
  );
  const request: HttpRequest = {
    url: options.url ?? DEFAULT_OVERPASS_URL,
    method: 'POST',
    headers: {
      'User-Agent': options.userAgent ?? DEFAULT_USER_AGENT,
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: `data=${encodeURIComponent(query)}`,
    timeoutMs: options.requestTimeoutMs ?? 200_000,
  };

  let last: OverpassError | undefined;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    let wait: number | undefined;
    try {
      const res = await options.http(request);
      if (res.status === 200) return parseResponse(res.text);
      const retryable = RETRYABLE_STATUS.has(res.status);
      last = new OverpassError('OVERPASS_FAILED', `HTTP ${String(res.status)}`, retryable);
      wait = retryAfterMs(res.headers);
    } catch (error) {
      if (error instanceof OverpassError) last = error;
      else last = new OverpassError('OVERPASS_FAILED', 'network error or timeout', true);
    }
    if (!last.retryable || attempt === maxAttempts) break;
    const backoff = Math.min(baseDelay * 2 ** (attempt - 1), maxDelay);
    await sleep(Math.min(Math.max(wait ?? 0, backoff), maxDelay));
  }
  throw last as OverpassError;
}
