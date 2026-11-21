export const CLOUD_HOST_SUFFIXES = ['.amazonaws.com', '.amazoncognito.com'] as const;

export function isCloudHost(host: string): boolean {
  let h = host.trim().toLowerCase();
  h = h.replace(/:\d+$/, '').replace(/\.$/, '');
  return CLOUD_HOST_SUFFIXES.some((s) => h.endsWith(s));
}
