// In-memory response cache (Requirements 1.13, 2.5, 7.6, 17.20, 18.15, 19.22).
// Keys hold the user `sub` only, never an email, name or username.

const SEP = '\u241F'; // ␟

export function cacheKey(userSub: string, method: string, url: string): string {
  return `${userSub}${SEP}${method}${SEP}${url}`;
}

const UNCACHEABLE_PATH = /^\/admin(\/|\?|$)|\/members(\/|\?|$)/;

/** Only GET endpoints flagged `cache: true`; `/admin/**` and `/members` are never stored. */
export function isCacheable(method: string, path: string, cacheFlag: boolean | undefined): boolean {
  return method === 'GET' && cacheFlag === true && !UNCACHEABLE_PATH.test(path);
}

export interface ResponseCache<T> {
  get(key: string): T | undefined;
  set(key: string, value: T): void;
  /** Removes every entry whose URL starts with `pathPrefix`, for every user. */
  invalidate(pathPrefix: string): void;
  clear(): void;
  readonly size: number;
}

export function createResponseCache<T>(): ResponseCache<T> {
  const entries = new Map<string, T>();
  return {
    get: (key) => entries.get(key),
    set: (key, value) => {
      entries.set(key, value);
    },
    invalidate: (pathPrefix) => {
      for (const key of [...entries.keys()]) {
        const url = key.split(SEP)[2] ?? '';
        if (url.startsWith(pathPrefix)) entries.delete(key);
      }
    },
    clear: () => {
      entries.clear();
    },
    get size() {
      return entries.size;
    },
  };
}
