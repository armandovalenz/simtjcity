# apps/web/src/features/comparison

- **Owner:** `comparison-agent` (development agent), spec `scenario-comparison`.
- **Holds:** the baseline-versus-candidate comparison UI, provenance ("Source") and lineage.
- **Entry:** `index.tsx` (default export), mounted by the shell at `/projects/:projectId/comparisons/*`.
- **Layout:** `api/` endpoints and the `RunSource` port, `model/` pure models, `report-panel/`, `views/` components,
  `testing/` test-only helpers.
- **Report_Panel:** `report-panel/` (pure state, view and request models, endpoints) and its views.
  It reads the AI evaluation API, which is not built yet; tests use scripted fakes labelled as such.
- **Run selection:** `api/run-source.ts` builds the production `RunSource` on the existing
  `GET /projects/{projectId}/scenarios` and `GET /scenarios/{scenarioId}/runs` routes.
  Do not import from sibling feature directories.
