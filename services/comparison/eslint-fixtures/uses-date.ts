// Lint fixture: must fail no-restricted-syntax (clock read in a pure folder).
export const stamp = (): number => new Date().getTime() + Date.now();
