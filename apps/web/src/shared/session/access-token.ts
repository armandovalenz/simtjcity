// `getAccessToken()` delegates to the Auth_Module, which `src/app/` registers at bootstrap.
// Feature_Modules (the realtime reconnect) never see the Token_Store.
type AccessTokenSource = () => Promise<string>;

let source: AccessTokenSource | null = null;

/** `src/app/` only. Pass `null` to uninstall (tests). */
export function installAccessTokenSource(next: AccessTokenSource | null): void {
  source = next;
}

export function getAccessToken(): Promise<string> {
  if (source === null) return Promise.reject(new Error('The Auth_Module is not installed.'));
  return source();
}
