// "@simtj/scenario-engine/testing": fast-check generators for the engine's own tests and for
// downstream suites (ai-planning-agent, services/api). fast-check is an optional peer dependency
// of this subpath only. Shared shapes come from "@simtj/contracts/testing" and are not
// redeclared here; Network_Context is not a contract shape, so its generators live here.
export {
  TEST_NETWORK_REVISION_ID,
  arbConsistentArtifacts,
  arbNetworkContext,
  arbSampledSubNetwork,
  indexOf,
  type ConsistentArtifacts,
} from './network.js';
export {
  applySequence,
  arbEditActionFor,
  arbEditSequence,
  arbInvalidEditFor,
  arbPatchSetFor,
  counterOpIds,
  emptyPatchSetFor,
  type InvalidEdit,
} from './edits.js';
export { arbDefectivePatchSetFor, type Defect, type ExpectedIssue } from './defects.js';
export { contextSnapshot } from './snapshot.js';
export { withPermutation } from './permute.js';
export { arbAnyInputFor, arbPatchSetLikeFor } from './messy.js';
export { smallNetworkContext } from './small-network.js';
