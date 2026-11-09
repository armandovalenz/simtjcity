// Tile API key handling (Requirement 8.1). The key is added to MapTiler hosts only.
const KEYED_HOST = 'api.maptiler.com';

export function isTileKeyHost(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && parsed.hostname === KEYED_HOST;
  } catch {
    return false;
  }
}

/** Pure. Sets `key` on `api.maptiler.com` URLs; every other URL is returned unchanged. */
export function withTileKey(url: string, key: string): string {
  if (!isTileKeyHost(url)) return url;
  const parsed = new URL(url);
  parsed.searchParams.set('key', key);
  return parsed.toString();
}

/** Like `withTileKey`, but leaves a URL that already carries a `key` untouched. */
export function addMissingTileKey(url: string, key: string): string {
  if (!isTileKeyHost(url)) return url;
  return new URL(url).searchParams.has('key') ? url : withTileKey(url, key);
}
