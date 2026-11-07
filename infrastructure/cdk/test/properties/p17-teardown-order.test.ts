// Feature: infrastructure-security, Property 17: Teardown order is reverse dependency order
//
// Property 17 (design "Correctness Properties"; Requirements 17.2, 17.3, 17.6):
// For any acyclic CDK cloud-assembly manifest containing per-Environment stacks
// for `dev` and `demo` plus the account-scoped `SimTJ-Shared-CiAccess`,
// `teardownOrder(manifest, { env, includeDemo, includeShared })`:
//   - returns only the target Environment's `SimTJ-<Env>-*` stacks, plus
//     `SimTJ-Shared-CiAccess` exactly when `includeShared` is true, and never a
//     stack of the other Environment nor any non-stack artifact (17.6);
//   - returns `[]` for `env === 'demo'` without `includeDemo` (the demo safety
//     gate, 17.3);
//   - orders the result in reverse dependency order: for every dependency edge
//     A → B (A depends on B) where both are in the returned set, A precedes B,
//     so dependents are torn down before the dependencies they rest on (17.2).
//
// The target set, the gate and the order are re-derived here independently from
// the generated manifest; the test never reuses the implementation's own logic.
//
// The generator builds a synthetic cloud-assembly manifest as a random DAG: a
// bounded list of `aws:cloudformation:stack` artifacts where each artifact may
// only depend on earlier-generated artifacts, which makes a cycle impossible by
// construction. Stacks are drawn across both Environments (`SimTJ-Dev-*`,
// `SimTJ-Demo-*`), optionally include `SimTJ-Shared-CiAccess`, and are mixed
// with non-stack artifacts (assets, tree) as noise so the target-set filter and
// the stack-type filter are both exercised.
//
// Validates: Requirements 17.2, 17.3, 17.6

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

type TeardownEnv = 'dev' | 'demo';

interface ManifestArtifact {
  type?: string;
  displayName?: string;
  properties?: { stackName?: string };
  dependencies?: string[];
}

interface CloudAssemblyManifest {
  artifacts: Record<string, ManifestArtifact>;
}

interface TeardownOptions {
  env: TeardownEnv;
  includeDemo?: boolean;
  includeShared?: boolean;
}

type TeardownOrderFn = (manifest: CloudAssemblyManifest, options: TeardownOptions) => string[];

// The repo pins no `.d.ts` for `scripts/lib/stack-order.mjs` and the CDK
// tsconfig has `allowJs` off, so a static import of the `.mjs` would fail
// typecheck with TS7016. Resolving the specifier to a URL href keeps the exact
// relative path to `scripts/lib/stack-order.mjs` from `test/properties/` while
// giving the function a locally declared type instead of an implicit `any`.
const moduleHref = new URL('../../../../scripts/lib/stack-order.mjs', import.meta.url).href;
const { teardownOrder } = (await import(moduleHref)) as { teardownOrder: TeardownOrderFn };

const STACK_TYPE = 'aws:cloudformation:stack';
const SHARED_CI_ACCESS_STACK = 'SimTJ-Shared-CiAccess';

/** The mixed-case Env_Prefix, re-derived from the naming rule without importing it. */
function envPrefix(env: TeardownEnv): string {
  return env === 'dev' ? 'SimTJ-Dev-' : 'SimTJ-Demo-';
}

/**
 * Independent reference for the target set (17.6): a physical name belongs to
 * the returned set when it is a `SimTJ-<Env>-*` stack of the target Environment,
 * or it is `SimTJ-Shared-CiAccess` and `includeShared` is true.
 */
function inTargetSet(stackName: string, env: TeardownEnv, includeShared: boolean): boolean {
  if (stackName === SHARED_CI_ACCESS_STACK) return includeShared;
  return stackName.startsWith(envPrefix(env));
}

// One generated artifact: a stack in one of the two Environments, the shared
// stack, or a non-stack artifact (noise). The physical name is carried in
// `properties.stackName`, matching the real manifest shape.
type ArtifactKind =
  | { kind: 'dev'; suffix: string }
  | { kind: 'demo'; suffix: string }
  | { kind: 'shared' }
  | { kind: 'asset'; suffix: string };

// A short component name for a stack's physical name. The artifact index is
// always appended after it, so uniqueness never depends on the suffix itself.
const nameSuffix: fc.Arbitrary<string> = fc.constantFrom('Api', 'Data', 'Sim', 'Web', 'Agents');

const artifactKind: fc.Arbitrary<ArtifactKind> = fc.oneof(
  fc.record({ kind: fc.constant('dev' as const), suffix: nameSuffix }),
  fc.record({ kind: fc.constant('demo' as const), suffix: nameSuffix }),
  fc.record({ kind: fc.constant('shared' as const) }),
  fc.record({ kind: fc.constant('asset' as const), suffix: nameSuffix }),
);

interface GeneratedArtifact {
  artifactId: string;
  artifact: ManifestArtifact;
  /** Physical stack name for stack artifacts; undefined for non-stack noise. */
  stackName: string | undefined;
}

/**
 * A synthetic cloud-assembly manifest built as a DAG. The i-th artifact may only
 * depend on artifacts with index < i, so the dependency graph is acyclic by
 * construction. `dependsOnIndices` selects, per artifact, a subset of earlier
 * indices (via inclusion flags over the full earlier range) to depend on.
 */
const manifestArb: fc.Arbitrary<CloudAssemblyManifest> = fc
  .array(
    fc.record({
      kind: artifactKind,
      // One inclusion flag per possible earlier artifact (index 0..7). Only the
      // flags below this artifact's own index are consulted, keeping the graph
      // acyclic regardless of how many flags are drawn.
      depFlags: fc.array(fc.boolean(), { minLength: 0, maxLength: 8 }),
    }),
    { minLength: 1, maxLength: 8 },
  )
  .map((specs) => {
    // Physical stack names are globally unique in a real cloud assembly, and
    // `teardownOrder` keys its dependency graph by physical name. Env-stack
    // names already carry the artifact index, so they are unique; the shared
    // stack has one fixed name, so only the first `shared` spec becomes the
    // shared stack and any later `shared` spec falls back to a unique Dev stack.
    // That preserves both-Environment and noise coverage while keeping every
    // physical name distinct — so the generated graph stays acyclic after the
    // by-name collapse, matching what CDK actually emits.
    let sharedEmitted = false;
    const generated: GeneratedArtifact[] = specs.map((spec, index) => {
      const artifactId = `art-${String(index)}`;
      if (spec.kind.kind === 'asset') {
        return {
          artifactId,
          stackName: undefined,
          artifact: { type: 'aws:cdk:asset', displayName: `asset-${String(index)}` },
        };
      }
      let stackName: string;
      if (spec.kind.kind === 'shared') {
        if (sharedEmitted) {
          stackName = `SimTJ-Dev-Shared${String(index)}`;
        } else {
          sharedEmitted = true;
          stackName = SHARED_CI_ACCESS_STACK;
        }
      } else if (spec.kind.kind === 'dev') {
        stackName = `SimTJ-Dev-${spec.kind.suffix}${String(index)}`;
      } else {
        stackName = `SimTJ-Demo-${spec.kind.suffix}${String(index)}`;
      }
      return {
        artifactId,
        stackName,
        artifact: { type: STACK_TYPE, properties: { stackName }, dependencies: [] },
      };
    });

    // Wire dependencies: artifact i depends on earlier artifact j when its j-th
    // flag is set. Edges may point at stacks or at noise artifacts; the function
    // under test must ignore edges to artifacts outside the returned set.
    generated.forEach((g, index) => {
      if (g.artifact.type !== STACK_TYPE) return;
      const flags = specs[index]?.depFlags ?? [];
      const deps: string[] = [];
      for (let j = 0; j < index; j += 1) {
        if (flags[j] === true) {
          const target = generated[j];
          if (target !== undefined) deps.push(target.artifactId);
        }
      }
      g.artifact.dependencies = deps;
    });

    const artifacts: Record<string, ManifestArtifact> = {};
    for (const g of generated) artifacts[g.artifactId] = g.artifact;
    return { artifacts };
  });

const options = fc.record({
  env: fc.constantFrom<TeardownEnv>('dev', 'demo'),
  includeDemo: fc.boolean(),
  includeShared: fc.boolean(),
});

/**
 * The physical stack names present in the manifest, keyed by artifact id, and
 * the dependency edges among those stacks (by physical name). Re-derives from
 * the raw manifest what the reference checks need, independently of the function
 * under test.
 */
function stackGraph(manifest: CloudAssemblyManifest): {
  nameById: Map<string, string>;
  depsByName: Map<string, Set<string>>;
} {
  const nameById = new Map<string, string>();
  for (const [id, artifact] of Object.entries(manifest.artifacts)) {
    if (artifact.type === STACK_TYPE && typeof artifact.properties?.stackName === 'string') {
      nameById.set(id, artifact.properties.stackName);
    }
  }
  const depsByName = new Map<string, Set<string>>();
  for (const [id, artifact] of Object.entries(manifest.artifacts)) {
    if (artifact.type !== STACK_TYPE) continue;
    const name = nameById.get(id);
    if (name === undefined) continue;
    const set = depsByName.get(name) ?? new Set<string>();
    for (const depId of artifact.dependencies ?? []) {
      const depName = nameById.get(depId);
      if (depName !== undefined && depName !== name) set.add(depName);
    }
    depsByName.set(name, set);
  }
  return { nameById, depsByName };
}

describe('Feature: infrastructure-security', () => {
  it('Property 17: Teardown order is reverse dependency order (Validates: Requirements 17.2, 17.3, 17.6)', () => {
    fc.assert(
      fc.property(manifestArb, options, (manifest, opts) => {
        const result = teardownOrder(manifest, opts);

        // Demo safety gate (17.3): demo without an explicit opt-in deletes
        // nothing, whatever the manifest holds.
        if (opts.env === 'demo' && !opts.includeDemo) {
          expect(result).toEqual([]);
          return;
        }

        const { nameById, depsByName } = stackGraph(manifest);

        // The expected target set, re-derived independently (17.6). A physical
        // name may be claimed by more than one artifact, so the expected set is
        // de-duplicated the same way the function returns one entry per name.
        const expectedSet = new Set<string>();
        for (const name of nameById.values()) {
          if (inTargetSet(name, opts.env, opts.includeShared)) expectedSet.add(name);
        }

        // Target-set correctness (17.6): the returned set equals the expected
        // set exactly — no other-Environment stack, no non-stack artifact name.
        expect(new Set(result)).toEqual(expectedSet);

        // Completeness / permutation: no missing entry and no duplicate.
        expect(result.length).toBe(expectedSet.size);
        expect(new Set(result).size).toBe(result.length);
        for (const name of result) {
          expect(inTargetSet(name, opts.env, opts.includeShared)).toBe(true);
        }

        // Reverse dependency order (17.2): for every edge A → B (A depends on B)
        // with both in the returned set, A precedes B in the output.
        const position = new Map<string, number>();
        result.forEach((name, index) => position.set(name, index));
        for (const [name, deps] of depsByName) {
          if (!expectedSet.has(name)) continue;
          const dependentIndex = position.get(name);
          if (dependentIndex === undefined) continue;
          for (const dep of deps) {
            if (!expectedSet.has(dep)) continue;
            const dependencyIndex = position.get(dep);
            expect(dependencyIndex).not.toBeUndefined();
            // Dependent before its dependency: tear down what rests on B before B.
            expect(dependentIndex).toBeLessThan(dependencyIndex as number);
          }
        }

        // Determinism: the same manifest and options yield an identical array,
        // so the tie-break is stable and the dry run matches the execute run.
        expect(teardownOrder(manifest, opts)).toEqual(result);
      }),
    );
  });
});
