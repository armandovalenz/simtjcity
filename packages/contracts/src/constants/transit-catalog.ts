// Transit catalog version id (DC-47). A citywide, immutable, content-addressed
// reference dataset: `transit-catalog-` followed by 12 lowercase hex digits (a
// content-hash prefix). No `latest`, no dates. Mirrored to Python through the
// generated constants.
export const TRANSIT_CATALOG_VERSION_PATTERN = /^transit-catalog-[0-9a-f]{12}$/;
// Transit stop catalog version id (DC-48). A citywide, immutable, content-addressed set of
// synthetic stops placed along the ORIGINAL drawn line of each catalog route:
// `transit-stops-` followed by 12 lowercase hex digits. Mirrored to Python through the
// generated constants.
export const TRANSIT_STOP_CATALOG_VERSION_PATTERN = /^transit-stops-[0-9a-f]{12}$/;
// A catalog route id (`catalogRouteId` of the transit catalog): letters, digits, `_` and `-`,
// so it is safe inside a SUMO id and an S3 key without escaping (DC-48).
export const CATALOG_ROUTE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
// A stop-catalog stop id: `cstop-<routeKey>-<nnn>`. `routeKey` is the catalog route id and `nnn`
// is the zero-padded stop sequence (3 to 6 digits). Whether the id embeds the feature's own
// `routeId` and `sequence` is a producer rule, not enforced here (DC-48).
export const CATALOG_STOP_ID_PATTERN = /^cstop-[A-Za-z0-9][A-Za-z0-9_-]{0,63}-[0-9]{3,6}$/;
// The `routeId` a catalog route carries once injected as a BASE transit route of a network
// revision: `catalog-route-<catalogRouteId>` (DC-48).
export const CATALOG_BASE_ROUTE_ID_PATTERN = /^catalog-route-[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
