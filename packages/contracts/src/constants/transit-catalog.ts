// Transit catalog version id (DC-47). A citywide, immutable, content-addressed
// reference dataset: `transit-catalog-` followed by 12 lowercase hex digits (a
// content-hash prefix). No `latest`, no dates. Mirrored to Python through the
// generated constants.
export const TRANSIT_CATALOG_VERSION_PATTERN = /^transit-catalog-[0-9a-f]{12}$/;
