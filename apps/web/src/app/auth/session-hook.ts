// Session_Hook (Requirement 16). Reached only through the guarded import in `test-build.ts`, which
// Rollup drops when `__SIMTJ_TEST_BUILD__` is false (16.2). Nothing at runtime can enable it (16.7).
import type { AuthModule } from './auth-module';

/** Installs `window.__simtjSessionHook`. `establish` validates against the E2E_Client_ID (A-01). */
export function installSessionHook(
  auth: Pick<AuthModule, 'establishSession'>,
  target: Window = window,
): void {
  target.__simtjSessionHook = {
    establish: (tokens) => {
      const result = auth.establishSession(tokens, {
        clientId: __SIMTJ_E2E_CLIENT_ID__,
        origin: 'sessionHook',
      });
      return result.ok ? { ok: true } : { ok: false, reason: result.reason };
    },
  };
}
