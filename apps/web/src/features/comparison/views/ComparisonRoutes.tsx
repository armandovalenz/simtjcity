// Nested routes under the shell mount `/projects/:projectId/comparisons/*` (G-03). The list (with
// the Run_Picker when the Role holds `comparison.create`) is the index; the detail is `:comparisonId`.
import type { ReactElement } from 'react';
import { Route, Routes } from 'react-router';
import type { RunSource } from '../api/run-source';
import { ComparisonDetail } from './ComparisonDetail';
import { ComparisonList } from './ComparisonList';
import { RunPicker } from './RunPicker';

export interface ComparisonRoutesProps {
  readonly projectId: string;
  /** `null` until the scenario and run page contracts exist (G-08). */
  readonly runSource: RunSource | null;
}

export function ComparisonRoutes({ projectId, runSource }: ComparisonRoutesProps): ReactElement {
  return (
    <Routes>
      <Route
        index
        element={
          <div className="space-y-6">
            <RunPicker projectId={projectId} source={runSource} />
            <ComparisonList projectId={projectId} />
          </div>
        }
      />
      <Route path=":comparisonId" element={<ComparisonDetail projectId={projectId} />} />
    </Routes>
  );
}
