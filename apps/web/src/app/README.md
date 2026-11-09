# apps/web/src/app

- **Owner:** `web-shell-agent` (development agent), spec `web-shell-auth`.
- **Holds:** routing, providers, auth and the layout shell.

Shared path: changes follow the serialized-merge rule in `.kiro/steering/structure.md`.
Feature_Modules are loaded only through `import()` from `src/app/features/registry.ts`.
