# apps/web/src/features/comparison

- **Owner:** `comparison-agent` (development agent), spec `scenario-comparison`.
- **Holds:** the baseline-versus-candidate comparison UI, provenance ("Source") and lineage.
- **Entry:** `index.tsx` (default export), mounted by the shell at `/projects/:projectId/comparisons/*`.
- **Layout:** `api/` endpoints and the `RunSource` port, `model/` pure models, `views/` components,
  `testing/` test-only helpers.
- **Blocked, not faked:** the Report_Panel (waits for the CR-13 evaluation contracts) and the
  production `RunSource` (waits for the run and scenario page contracts, G-08). See
  `contract-prerequisites.test.ts` and the Notes of `.kiro/specs/scenario-comparison/tasks.md`.

Do not import from sibling feature directories.
