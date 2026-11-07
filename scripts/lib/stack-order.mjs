// Pure teardown-order planner for `scripts/teardown.sh` (Requirement 17.2, 17.3, 17.6; Property 17).
//
// `teardownOrder` reads a parsed CDK cloud-assembly manifest and returns the
// physical names of the stacks to delete, in REVERSE dependency order: a stack
// is deleted only after every stack that depends on it is already gone. It is a
// pure function — no file I/O — so the fast-check property test (task 25.3) can
// feed it synthetic manifests. `teardownOrderFromFile` is a thin wrapper that
// reads `cdk.out/manifest.json` and delegates. Uses only Node built-ins.

import { readFileSync } from 'node:fs';

/** The cloud-assembly artifact type for a CloudFormation stack. */
const STACK_ARTIFACT_TYPE = 'aws:cloudformation:stack';

/** The account-scoped shared stack, included only with `includeShared` (17.6). */
const SHARED_CI_ACCESS_STACK = 'SimTJ-Shared-CiAccess';

/**
 * The mixed-case Env_Prefix for an Environment: `SimTJ-Dev-` / `SimTJ-Demo-`.
 * Mirrors `infrastructure/cdk/lib/naming.ts` without importing across packages.
 * @param {'dev' | 'demo'} env
 * @returns {string}
 */
function envPrefix(env) {
  const title = env === 'dev' ? 'Dev' : 'Demo';
  return `SimTJ-${title}-`;
}

/**
 * The physical stack name of a CloudFormation-stack artifact, preferring the
 * explicit `properties.stackName` and falling back to `displayName` then the
 * artifact id.
 * @param {string} artifactId
 * @param {{ properties?: { stackName?: unknown }, displayName?: unknown }} artifact
 * @returns {string}
 */
function physicalStackName(artifactId, artifact) {
  const fromProps = artifact.properties?.stackName;
  if (typeof fromProps === 'string' && fromProps.length > 0) return fromProps;
  if (typeof artifact.displayName === 'string' && artifact.displayName.length > 0) {
    return artifact.displayName;
  }
  return artifactId;
}

/**
 * Decides whether a stack with the given physical name belongs to the target
 * set for `env`: the `SimTJ-<Env>-*` stacks, plus `SimTJ-Shared-CiAccess` only
 * when `includeShared` is true. The shared stack is never an env stack, so its
 * account-scoped name is matched explicitly rather than by prefix.
 * @param {string} stackName
 * @param {'dev' | 'demo'} env
 * @param {boolean} includeShared
 * @returns {boolean}
 */
function isInTargetSet(stackName, env, includeShared) {
  if (stackName === SHARED_CI_ACCESS_STACK) return includeShared;
  return stackName.startsWith(envPrefix(env));
}

/**
 * Returns the physical names of the stacks to tear down for an Environment, in
 * reverse dependency order (dependents first, dependencies last), derived from
 * a parsed CDK cloud-assembly manifest.
 *
 * Manifest shape (CDK `cdk.out/manifest.json`): `manifest.artifacts` is a map
 * of artifact id → artifact. A CloudFormation stack has
 * `type === 'aws:cloudformation:stack'`, a physical name in
 * `properties.stackName` (or `displayName`), and a `dependencies` array of the
 * artifact ids it depends on. Non-stack artifacts (assets, the tree, dependency
 * markers) and dependency edges to artifacts outside the returned set are
 * ignored; ordering respects only the dependency edges among the returned
 * stacks.
 *
 * Semantics:
 * - Target set: the `SimTJ-<Env>-*` stacks; `SimTJ-Shared-CiAccess` is included
 *   only when `includeShared` is true (Requirement 17.6).
 * - Demo safety gate: when `env === 'demo'` and `includeDemo` is not true, the
 *   function returns an empty array so the Teardown_Script deletes nothing
 *   (Requirement 17.3). `dev` has no such gate.
 * - Order: reverse topological order of the "A depends on B" graph — every
 *   dependent appears before its dependencies. Ties are broken by stack name so
 *   the order is deterministic and reproducible (Property 17). A stack whose
 *   dependencies all fall outside the returned set (e.g. the independent shared
 *   stack) is placed by the same deterministic tie-break.
 *
 * @param {{ artifacts?: Record<string, { type?: string, displayName?: string,
 *   properties?: { stackName?: string }, dependencies?: string[] }> }} manifest
 *   The parsed cloud-assembly manifest.
 * @param {{ env: 'dev' | 'demo', includeDemo?: boolean, includeShared?: boolean }} options
 * @returns {string[]} Physical stack names in reverse dependency order.
 */
export function teardownOrder(manifest, { env, includeDemo = false, includeShared = false }) {
  if (env !== 'dev' && env !== 'demo') {
    throw new RangeError(`env must be "dev" or "demo", received "${String(env)}"`);
  }

  // Demo safety gate (17.3): without an explicit opt-in, delete nothing.
  if (env === 'demo' && includeDemo !== true) return [];

  const artifacts =
    manifest && typeof manifest.artifacts === 'object' && manifest.artifacts !== null
      ? manifest.artifacts
      : {};

  // Collect the stack artifacts: artifact id → physical name, for every
  // CloudFormation-stack artifact in the manifest.
  /** @type {Map<string, string>} */
  const nameByArtifactId = new Map();
  for (const [artifactId, artifact] of Object.entries(artifacts)) {
    if (!artifact || artifact.type !== STACK_ARTIFACT_TYPE) continue;
    nameByArtifactId.set(artifactId, physicalStackName(artifactId, artifact));
  }

  // The returned set: stack names in the target Environment (plus shared when
  // requested). A name may appear once even if two artifacts claim it.
  /** @type {Set<string>} */
  const targetNames = new Set();
  for (const name of nameByArtifactId.values()) {
    if (isInTargetSet(name, env, includeShared)) targetNames.add(name);
  }
  if (targetNames.size === 0) return [];

  // Dependency edges among the returned stacks only: dependsOn maps a stack
  // name to the set of in-set stack names it depends on. Edges to artifacts
  // outside the returned set (shared/other-env stacks, assets) are dropped.
  /** @type {Map<string, Set<string>>} */
  const dependsOn = new Map();
  for (const name of targetNames) dependsOn.set(name, new Set());

  for (const [artifactId, artifact] of Object.entries(artifacts)) {
    if (!artifact || artifact.type !== STACK_ARTIFACT_TYPE) continue;
    const name = nameByArtifactId.get(artifactId);
    if (name === undefined || !targetNames.has(name)) continue;
    const deps = Array.isArray(artifact.dependencies) ? artifact.dependencies : [];
    const edges = dependsOn.get(name);
    for (const depId of deps) {
      const depName = nameByArtifactId.get(depId);
      if (depName !== undefined && depName !== name && targetNames.has(depName)) {
        edges.add(depName);
      }
    }
  }

  // Deterministic reverse-topological order. We emit dependencies-last by
  // producing a stable *dependency* order (a stack appears after everything it
  // depends on) and then reversing it, so dependents come first. Visiting
  // nodes in sorted order and reversing yields a deterministic tie-break.
  const sortedNames = [...targetNames].sort();
  /** @type {string[]} */
  const dependencyOrder = [];
  /** @type {Set<string>} */
  const visited = new Set();
  /** @type {Set<string>} */
  const onStack = new Set();

  /** @param {string} name */
  const visit = (name) => {
    if (visited.has(name)) return;
    if (onStack.has(name)) {
      // A dependency cycle is impossible in a valid CDK assembly; refuse rather
      // than emit a meaningless order.
      throw new Error(`dependency cycle detected at stack "${name}"`);
    }
    onStack.add(name);
    const deps = dependsOn.get(name) ?? new Set();
    for (const dep of [...deps].sort()) visit(dep);
    onStack.delete(name);
    visited.add(name);
    dependencyOrder.push(name);
  };

  for (const name of sortedNames) visit(name);

  // `dependencyOrder` lists each stack after its dependencies (deploy order).
  // Teardown is the reverse: dependents first, dependencies last.
  return dependencyOrder.reverse();
}

/**
 * Reads and parses a CDK cloud-assembly manifest from `manifestPath` and
 * delegates to {@link teardownOrder}. The only I/O in this module.
 *
 * @param {string} manifestPath Path to `cdk.out/manifest.json`.
 * @param {{ env: 'dev' | 'demo', includeDemo?: boolean, includeShared?: boolean }} options
 * @returns {string[]} Physical stack names in reverse dependency order.
 */
export function teardownOrderFromFile(manifestPath, options) {
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  return teardownOrder(manifest, options);
}
