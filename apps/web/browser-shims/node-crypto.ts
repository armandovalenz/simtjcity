// Browser stand-in for `node:crypto`. `@simtj/contracts` re-exports `canonical-json.js` from its
// main entry, and that file imports `createHash` from `node:crypto`; a browser cannot load it.
// The shell never calls `canonicalJson` or `sha256Hex` (run fingerprints are computed server
// side), so a call fails loudly instead of returning a wrong digest.
// Remove once `@simtj/contracts` has a browser-safe entry (gap CONTRACTS-NODE-CRYPTO).
export function createHash(): never {
  throw new Error('node:crypto is not available in the browser');
}
