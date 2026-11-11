// SHA-256 over the stored (still compressed) bytes (8.4, A-03). `crypto.subtle` is available in
// secure contexts and in workers; the result is `sha256:` plus lowercase hex like the manifest.
export async function sha256Checksum(bytes: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  let hex = '';
  for (const byte of new Uint8Array(digest)) hex += byte.toString(16).padStart(2, '0');
  return `sha256:${hex}`;
}
