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

## Adding and removing a signal

`ADD_TRAFFIC_SIGNAL` and `REMOVE_TRAFFIC_SIGNAL` (contracts DC-56, `PatchSet` 1.1.0) take a
`junctionId` and nothing else. In the `EffectiveNetwork`, `signalized` is the set of junctions with
a signal, and `phaseDurations` holds phases only for signals whose phases are known.

- **ADD** puts the junction in `signalized` with no `phaseDurations` entry. The engine does not
  reproduce netconvert's default program, so the phases are unknown until the simulator generates
  them, and `SET_SIGNAL_PHASE` at that junction in the same patch set is
  `INVALID_OPERATION_TARGET`. Phases become editable in a later scenario version, against a
  network revision that contains the signal.
- **REMOVE** takes the junction out of `signalized` and drops its phases. The cycle check does not
  run there.
- Base rules: ADD needs a junction with no signal in the base revision, REMOVE needs one with a
  signal. Anything else is `INVALID_OPERATION_TARGET`; an unknown junction is `UNKNOWN_REFERENCE`.
- A `SET_SIGNAL_PHASE` at a junction removed in the same patch set is `CONFLICTING_OPERATIONS`
  with the junction in `affectedIds` and the removal in `relatedOpIds`. The contract's target keys
  do not relate the two, so this is the only guard.
- `applyEdit` actions `addSignal` and `removeSignal` cancel a pending opposite operation, and
  `removeSignal` drops that junction's phase edits. Undo restores them exactly. New
  `EditRejection` reasons: `ALREADY_SIGNALIZED`, `NO_SIGNAL`, `SIGNAL_REMOVED`, `SIGNAL_PROGRAM_RESET`, `GROUP_PHASES_PENDING`.
- **Joined signals.** `NetworkContext.signalProgramIds` (optional, `withSignalPrograms`) maps each
  signalized junction to its `tlsId` from `NetworkGeometry`. Junctions sharing a `tlsId` form a
  group (`signalGroupMates`). `REMOVE_TRAFFIC_SIGNAL` on one member is valid; the remaining members
  get a regenerated default program, so their phases are unknown until the run
  (`resetSignalJunctionIds`). A `SET_SIGNAL_PHASE` at such a member in the same patch set is
  `CONFLICTING_OPERATIONS` (runner: `SIGNAL_CONFLICT`), with both junctions in `affectedIds` and
  the removal in `relatedOpIds`. Without `signalProgramIds` no group is known and nothing is
  flagged. `applyEdit` mirrors this: `removeSignal` is rejected with `GROUP_PHASES_PENDING` while
  a group mate has phase edits, and `setSignalPhase` at a reset member with `SIGNAL_PROGRAM_RESET`.
- No new issue code: the editor and the contracts error table share the existing ten.

## Issue codes

| Code                        | Severity | Meaning                                                                |
| --------------------------- | -------- | ---------------------------------------------------------------------- |
| `VALIDATION_ERROR`          | ERROR    | The patch set or an operation fails its contract schema.               |
| `NETWORK_REVISION_MISMATCH` | ERROR    | `baseNetworkRevisionId` differs from the context.                      |
| `UNKNOWN_REFERENCE`         | ERROR    | An edge, junction or route reference does not resolve.                 |
| `INVALID_OPERATION_TARGET`  | ERROR    | The reference resolves but cannot take the operation, including `ADD_TRAFFIC_SIGNAL` on a base signal, `REMOVE_TRAFFIC_SIGNAL` where the base has none, and `SET_SIGNAL_PHASE` on a junction added in the same patch set. |
| `CONFLICTING_OPERATIONS`    | ERROR    | Operations contradict each other; carries `relatedOpIds`. Includes a `SET_SIGNAL_PHASE` at a junction whose signal the patch set removes. |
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
