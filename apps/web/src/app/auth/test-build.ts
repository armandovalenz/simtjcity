// The only import of the Session_Hook. `__SIMTJ_TEST_BUILD__` is a build-time constant.
import type { AuthModule } from './auth-module';

export function maybeInstallSessionHook(auth: AuthModule): void {
  if (__SIMTJ_TEST_BUILD__) {
    void import('./session-hook').then((m) => {
      m.installSessionHook(auth);
    });
  }
}
