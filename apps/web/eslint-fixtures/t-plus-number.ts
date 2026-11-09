// Must fail: a catalog string concatenated with a number.
declare function t(key: string): string;
declare const count: number;

export const label = t('items') + count;
