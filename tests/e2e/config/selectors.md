# Approved `data-testid` allowances (A-05)

Everything else is located with `getByRole` and a Message_Catalog accessible name.

| testid | Owner | Why |
|---|---|---|
| `map-canvas` | `map-editor-agent` | A WebGL canvas has no accessible name to locate it by (R-WS-1 allowance, PROPOSED). |
| `playback-canvas` | `3d-agent` | Same reason for the 3D replay canvas (PROPOSED). |

Status: PROPOSED. Neither testid exists in `apps/web` yet; specs that need them stay unwritten until the owners add them.
