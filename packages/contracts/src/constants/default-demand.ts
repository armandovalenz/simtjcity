// Default synthetic demand constants (D-15, DC-43; synthetic-demand Requirement 16,
// geospatial-persistence Requirement 30). Decision D-15 gives every READY network revision a default
// zone set and a default synthetic demand revision built by the system, with no user action.
//
// Every volume of a default demand comes from one versioned table of assumptions
// (`DEFAULT_ASSUMPTIONS` in `packages/demand`). Its version string is the constant below. The same
// network revision and the same version give byte-identical artifacts, so any change to any
// assumption value requires a new version string.

/**
 * The version of the default-demand assumptions table. The proposed values are hypotheses the
 * product owner approved as written on 2026-11-18; they are not measurements.
 *
 * It stays `default-demand-1.0.0` until `packages/demand` owns the `1.1.0` table: a build labeled
 * `1.1.0` that still carried the `1.0.0` volumes would mislabel a hypothesis (DC-44). When that
 * task lands, a one-line contracts change sets this constant to
 * `DEFAULT_DEMAND_ASSUMPTIONS_VERSION_NEXT`.
 */
export const DEFAULT_DEMAND_ASSUMPTIONS_VERSION = 'default-demand-1.0.0';
/**
 * The next assumptions table, `default-demand-1.1.0` (3d-sumo-scene Requirement 14, DC-44): the
 * default class split gains motorcycles (87/5/8 passenger/motorcycle/truck, a hypothesis, synthetic).
 * `ASSUMPTIONS_VERSION_PATTERN` accepts both versions, so a document or fixture carrying either is
 * valid. Nothing builds under this version until `packages/demand` has its table.
 */
export const DEFAULT_DEMAND_ASSUMPTIONS_VERSION_NEXT = 'default-demand-1.1.0';

/** The `seed` of every default demand revision (D-15: "`seed` 42"). Part of the assumptions table. */
export const DEFAULT_DEMAND_SEED = 42;

/**
 * The `origin` of a zone set revision or a demand revision: `DEFAULT` for one the system built under
 * D-15, `USER` for one an Admin created under D-14. A stored document without `origin` is `USER`.
 */
export const DEMAND_ORIGINS = Object.freeze(['DEFAULT', 'USER'] as const);

export type DemandOrigin = (typeof DEMAND_ORIGINS)[number];

/**
 * The system actor: the `createdBy` of a zone set revision and a demand build the system creates
 * under D-15. It is the nil UUID, a reserved value that Cognito never issues as a `sub`, so every
 * existing `createdBy` (a user `sub`) stays valid and no field changes type (DC-43). A document has
 * this `createdBy` exactly when its `origin` is `DEFAULT`.
 */
export const SYSTEM_ACTOR_ID = '00000000-0000-0000-0000-000000000000';

/** `default-demand-` followed by a `MAJOR.MINOR.PATCH` number triple, e.g. `default-demand-1.0.0`. */
export const ASSUMPTIONS_VERSION_PATTERN = /^default-demand-[0-9]+\.[0-9]+\.[0-9]+$/;
