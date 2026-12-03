// The only comparison file that knows the shell's Spín API (`useHelperContext` and
// `useHelperDelegationPort` from the `shared` barrel). Without a HelperBridgeProvider both hooks do
// nothing, so the feature renders the same in isolation and in tests. Renders nothing.
import { useMemo, type ReactElement } from 'react';
import type { ComparisonResult } from '@simtj/contracts';
import {
  useHelperContext,
  useHelperDelegationPort,
  type HelperContextValue,
  type HelperDelegationPort,
} from '../../../shared/helper';
import { comparisonPath, deriveComparisonHelperContext } from './helper-adapter-logic';

const NO_CONTEXT: HelperContextValue = {};

/** Mount where the displayed comparison is known. Registers Helper context and the result link. */
export function ComparisonHelperAdapter(props: {
  readonly projectId: string;
  readonly result: ComparisonResult;
}): ReactElement | null {
  const { projectId, result } = props;
  const context = deriveComparisonHelperContext(result);
  useHelperContext(context === null ? NO_CONTEXT : context);
  const port = useMemo<HelperDelegationPort>(
    () => ({
      // The report of an evaluation request opens on its comparison, where the report panel shows it.
      resultHref(ref) {
        return ref.target === 'evaluation' && ref.comparisonId !== undefined
          ? comparisonPath(projectId, ref.comparisonId)
          : null;
      },
    }),
    [projectId],
  );
  useHelperDelegationPort(port);
  return null;
}
