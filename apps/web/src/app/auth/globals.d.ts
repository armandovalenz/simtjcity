// Build-time defines (vite.config.ts) and the Session_Hook window handle (Requirement 16).

declare const __SIMTJ_TEST_BUILD__: boolean;
declare const __SIMTJ_E2E_CLIENT_ID__: string;

interface Window {
  __simtjSessionHook?: {
    establish(tokens: {
      idToken: string;
      accessToken: string;
      refreshToken: string;
    }): { ok: true } | { ok: false; reason: string };
  };
}
