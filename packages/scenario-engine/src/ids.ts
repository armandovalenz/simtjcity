// Generated IDs (4.1). Randomness and the operation ID source are injected so the engine
// stays deterministic under test (testing.md).
export interface OpIdSource {
  next(): string;
}

const ROUTE_ID_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';
const ROUTE_ID_SUFFIX_LENGTH = 8;
const MAX_DRAWS = 10_000;

/**
 * `route-` plus 8 characters of `[a-z0-9]`, redrawn on collision. `taken` includes every base
 * `routeId`, so a new ID never collides with an `osm-route-` ID. `random` returns [0, 1).
 */
export function newRouteId(taken: ReadonlySet<string>, random: () => number): string {
  for (let draw = 0; draw < MAX_DRAWS; draw += 1) {
    let suffix = '';
    for (let i = 0; i < ROUTE_ID_SUFFIX_LENGTH; i += 1) {
      const position = Math.min(
        ROUTE_ID_ALPHABET.length - 1,
        Math.max(0, Math.floor(random() * ROUTE_ID_ALPHABET.length)),
      );
      suffix += ROUTE_ID_ALPHABET.charAt(position);
    }
    const id = `route-${suffix}`;
    if (!taken.has(id)) return id;
  }
  throw new Error('newRouteId: random source produced only taken IDs');
}
