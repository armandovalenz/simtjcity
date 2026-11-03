// `lib/aspects/tags.ts` — the `TagAspect` that stamps the standard tag set on
// every taggable resource.
//
// Requirement 5 criterion 4 / Requirement 19 criterion 3: every resource carries
// `simtj:env`, `simtj:stack` and `simtj:owner-spec`. The owner-spec is the
// provenance tag — it answers "which spec owns the runtime code this resource
// serves?" — and it comes from the nearest construct that recorded `ownerSpec`
// metadata (the seam `SimtjStack` writes under `OWNER_SPEC_METADATA_KEY`),
// falling back to `infrastructure-security` for platform stacks that own no
// runtime code.
//
// This is a CDK `IAspect`, applied once across the whole app in `bin/app.ts`
// (design "Aspects applied in bin/app.ts"), not inside `SimtjStack`. Keeping it
// out of the base class is deliberate: the base class and the aspects land in
// separate tasks, and the aspect reads the metadata seam rather than sharing
// state with the stack.
//
// Tagging writes directly to each node's `TagManager` (`TagManager.of(node)`),
// which CDK renders onto the resource and propagates to taggable children.
// Applying the aspect per-construct lets each resource pick up the owner-spec of
// the nearest `ownerSpec`-bearing scope — a feature stack nested differently
// from a platform stack still gets the right provenance.
//
// It deliberately does NOT use `Tags.of(node).add(...)`. Under CDK aspect
// stabilization (the default from aws-cdk-lib 2.172), `Tags.of().add()` is
// implemented by ADDING a `Tag` aspect to the node, which bumps the app's
// aspect-tree revision on every call. The stabilization loop re-invokes aspects
// until that revision stops changing, so an app-level tagging aspect that added
// a fresh `Tag` aspect for every one of the hundreds of taggable nodes would
// never let the revision settle and would trip CDK's `PossibleInfiniteLoop`
// guard. Writing straight to the `TagManager` sets the same tag values without
// registering any aspect, so the tree reaches a fixed point on the first pass.

import { Stack, TagManager, type IAspect } from 'aws-cdk-lib';
import type { IConstruct } from 'constructs';

import { OWNER_SPEC_METADATA_KEY } from '../constructs/simtj-stack.js';

/** The three standard tag keys (design "Standard tags"). */
export const TAG_ENV = 'simtj:env' as const;
export const TAG_STACK = 'simtj:stack' as const;
export const TAG_OWNER_SPEC = 'simtj:owner-spec' as const;

/**
 * The `TagManager` priority for every standard tag. 100 is the priority a
 * `Tags.of(scope).add(...)` tag carries by default, so writing the standard tags
 * at the manager level keeps the same precedence ordering against any
 * resource-local tags set elsewhere.
 */
const TAG_PRIORITY = 100 as const;

/**
 * The owner-spec used for platform stacks that own no runtime code (the base
 * constructs, the network, storage, metadata, cost, observability and CI-access
 * stacks). Requirement 19 criterion 3 names this exact fallback.
 */
export const DEFAULT_OWNER_SPEC = 'infrastructure-security' as const;

/** Props for the `TagAspect`. */
export interface TagAspectProps {
  /**
   * The value of the `simtj:env` tag. `dev` or `demo` for the per-Environment
   * stacks; `shared` for the account-scoped CI_Access_Stack (design "Standard
   * tags"). `bin/app.ts` passes `cfg.env` for the Environment stacks and
   * `'shared'` for `CiAccess`.
   */
  readonly env: string;
}

/**
 * Stamps `simtj:env`, `simtj:stack` and `simtj:owner-spec` on every taggable
 * resource in the scopes it visits.
 *
 * `simtj:env` is the fixed value passed in props. `simtj:stack` is the enclosing
 * stack's name. `simtj:owner-spec` is read from the nearest construct carrying
 * `OWNER_SPEC_METADATA_KEY` metadata (set by `SimtjStack` when a stack declares
 * `ownerSpec`), defaulting to `infrastructure-security` when no ancestor
 * declares one.
 */
export class TagAspect implements IAspect {
  private readonly env: string;

  constructor(props: TagAspectProps) {
    this.env = props.env;
  }

  visit(node: IConstruct): void {
    // Write directly to the node's `TagManager` rather than `Tags.of().add()`.
    // `TagManager.of` returns the manager for a V1 or V2 taggable, or
    // `undefined` for a non-taggable node (the App, a CfnOutput, …), which we
    // skip. `setTag` mutates the manager in place with no aspect registration,
    // so it never bumps the aspect-tree revision and the stabilization loop
    // converges. A `TagManager`-level priority of 100 matches the default of a
    // `Tags.of().add()` tag, so precedence against any resource-local tag is
    // unchanged. Re-visiting a node on a later pass just re-sets the same
    // values, which is idempotent.
    const manager = TagManager.of(node);
    if (manager === undefined) return;

    manager.setTag(TAG_ENV, this.env, TAG_PRIORITY);

    const stack = this.stackOf(node);
    if (stack !== undefined) {
      manager.setTag(TAG_STACK, stack.stackName, TAG_PRIORITY);
    }

    manager.setTag(TAG_OWNER_SPEC, nearestOwnerSpec(node), TAG_PRIORITY);
  }

  /** The enclosing stack, or `undefined` for a node outside any stack (e.g. the App). */
  private stackOf(node: IConstruct): Stack | undefined {
    try {
      return Stack.of(node);
    } catch {
      return undefined;
    }
  }
}

/**
 * Walk from `node` up to the root, returning the `ownerSpec` recorded by the
 * nearest ancestor (or `node` itself) under `OWNER_SPEC_METADATA_KEY`. Returns
 * `DEFAULT_OWNER_SPEC` when no ancestor recorded one — the platform-stack case
 * (Requirement 19 criterion 3).
 */
export function nearestOwnerSpec(node: IConstruct): string {
  let current: IConstruct | undefined = node;
  while (current !== undefined) {
    const entry = current.node.metadata.find((m) => m.type === OWNER_SPEC_METADATA_KEY);
    if (entry !== undefined && typeof entry.data === 'string' && entry.data.length > 0) {
      return entry.data;
    }
    current = current.node.scope;
  }
  return DEFAULT_OWNER_SPEC;
}
