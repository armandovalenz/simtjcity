# apps/web/src/shared

- **Owner:** `web-shell-agent` (development agent), spec `web-shell-auth`.
- **Holds:** cross-feature UI, hooks, logging and map setup.

`src/shared/index.ts` is the only import surface for Feature_Modules. Features must not
import any other file under `src/shared/`, and `src/shared/` must not import `src/app/`
or `src/features/`.

Shared path: changes follow the serialized-merge rule in `.kiro/steering/structure.md`.
