// Token_Store (Requirements 1.9, 2.4): a closure. Never placed in React state, the bus, a URL or
// any storage API, and empty after a reload.

export interface TokenSet {
  idToken: string;
  accessToken: string;
  refreshToken: string;
}

export interface TokenStore {
  get(): Readonly<TokenSet> | null;
  set(tokens: TokenSet): void;
  clear(): void;
}

export function createTokenStore(): TokenStore {
  let held: Readonly<TokenSet> | null = null;
  return {
    get: () => held,
    set: (tokens) => {
      held = Object.freeze({ ...tokens });
    },
    clear: () => {
      held = null;
    },
  };
}
