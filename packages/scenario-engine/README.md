# @simtj/scenario-engine

Pure patch set model, apply/undo and validation for SimTJ City. Shared by the 2D editor, the
Version_Service, the Approval_Endpoint and the planning agent's tools. No DOM, network, file
system or AWS access (enforced by lint). Shared shapes come from `@simtj/contracts`; the roads
schema comes from `@simtj/geospatial`.

## `validatePatchSet`

```ts
function validatePatchSet(patchSet: unknown, networkContext: NetworkContext): ValidationResult;

interface ValidationResult {
  valid: boolean; // true when no ERROR issue exists (warnings do not block)
  issues: readonly ValidationIssue[];
  truncated: boolean;
}

interface ValidationIssue {
  code: IssueCode;
  severity: 'ERROR' | 'WARNING';
  message: string;
  opId?: string; // the operation the issue belongs to
  relatedOpIds?: readonly string[]; // only on CONFLICTING_OPERATIONS
  affectedIds: readonly string[]; // edgeId / junctionId / routeId values involved
}
```

It is pure and total: bad input yields issues, never a throw. Reference, target and conflict
errors stop the run before the signal, topology and transit steps, so one unknown edge yields
one issue rather than a cascade.

## Network_Context

`buildNetworkContext(networkIdIndex, roads)` returns `{ ok: true, context }` or
`{ ok: false, error }`. The context holds `edges`, `junctions` (with signal phases) and the
transit route definitions of one network revision. Edge and junction IDs are meaningful only
inside that `networkRevisionId`.

### Twin pair rule

An edge `E` and its opposite `-E` are a twin pair when both exist in the network. A direction
operation targets the canonical edge of the pair. `TWO_WAY` on a lone edge `E` while a non-twin
`-E` exists is `INVALID_OPERATION_TARGET` with `affectedIds` `[E, -E]`.

## Issue codes

| Code                        | Severity | Meaning                                                                |
| --------------------------- | -------- | ---------------------------------------------------------------------- |
| `VALIDATION_ERROR`          | ERROR    | The patch set or an operation fails its contract schema.               |
| `NETWORK_REVISION_MISMATCH` | ERROR    | `baseNetworkRevisionId` differs from the context.                      |
| `UNKNOWN_REFERENCE`         | ERROR    | An edge, junction or route reference does not resolve.                 |
| `INVALID_OPERATION_TARGET`  | ERROR    | The reference resolves but cannot take the operation.                  |
| `CONFLICTING_OPERATIONS`    | ERROR    | Operations contradict each other; carries `relatedOpIds`.              |
| `SIGNAL_CYCLE_OUT_OF_RANGE` | ERROR    | An edited junction's cycle is outside 30 to 300 s and not grandfathered. |
| `SIGNAL_CYCLE_STILL_OUT_OF_RANGE` | WARNING | The cycle is outside 30 to 300 s but no worse than the network's own cycle. |
| `TOPOLOGY_DEAD_END`         | ERROR    | The effective network creates a dead end.                              |
| `TRANSIT_ROUTE_UNROUTABLE`  | ERROR    | A transit route stop order is not routable in the permitted direction. |
| `TRIPS_MAY_REROUTE`         | WARNING  | A direction change can invalidate routes through the edge.             |

## `./testing`

`@simtj/scenario-engine/testing` exports fast-check generators (`fast-check` is an optional peer
dependency of this subpath only): `arbNetworkContext`, `arbConsistentArtifacts`,
`arbSampledSubNetwork`, `arbEditActionFor`, `arbEditSequence`, `arbInvalidEditFor`,
`arbPatchSetFor`, `arbDefectivePatchSetFor`, `arbAnyInputFor`, `arbPatchSetLikeFor`, plus
helpers `applySequence`, `counterOpIds`, `emptyPatchSetFor`, `contextSnapshot`,
`withPermutation`, `indexOf`, `smallNetworkContext`, `TEST_NETWORK_REVISION_ID`.

## Performance

See [PERFORMANCE.md](./PERFORMANCE.md). Targets there are hypotheses until a measured number is
recorded.
