/** NFD, strip combining marks, NFC, casefold, collapse whitespace. */
export function normalizeForMatch(s: string): string {
  return s
    .normalize('NFD')
    .replace(/\p{Mn}/gu, '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/\s+/gu, ' ')
    .trim();
}

/** Returns each listed phrase found as a whole-word sequence in the text. */
export function findPhrases(text: string, phrases: readonly string[]): string[] {
  const hay = ` ${normalizeForMatch(text).replace(/[^\p{L}\p{N}]+/gu, ' ')} `;
  return phrases.filter((p) => {
    const n = normalizeForMatch(p).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    return n !== '' && hay.includes(` ${n} `);
  });
}

export const wordingFailure = (phrase: string): string => `E2E_WORDING_FOUND: ${phrase}`;

export type WordingLists = Readonly<Record<string, readonly string[]>>;

/** Parses a locale -> phrases wording file (Banned_Wording_List / Winner_Wording_List). */
export function parseWordingList(json: unknown): WordingLists {
  if (typeof json !== 'object' || json === null || Array.isArray(json)) throw new Error('E2E_WORDING_LIST_INVALID');
  const out: Record<string, string[]> = {};
  for (const [locale, v] of Object.entries(json)) {
    if (!Array.isArray(v) || v.some((p) => typeof p !== 'string' || p.trim() === '')) throw new Error('E2E_WORDING_LIST_INVALID');
    out[locale] = v as string[];
  }
  if (Object.keys(out).length === 0) throw new Error('E2E_WORDING_LIST_INVALID');
  return out;
}

/** Phrases of every locale, flattened and de-duplicated (a phrase in any locale is a finding). */
export function allPhrases(l: WordingLists): string[] {
  return [...new Set(Object.values(l).flat())];
}

/** Injected reader keeps this module free of node:fs. Paths are relative to the repository root. */
export const WORDING_FILES = {
  banned: 'packages/contracts/fixtures/wording/banned-wording.json',
  winner: 'packages/contracts/fixtures/wording/winner-wording.json',
} as const;

export function loadWordingLists(readText: (repoRelativePath: string) => string): { banned: WordingLists; winner: WordingLists } {
  return {
    banned: parseWordingList(JSON.parse(readText(WORDING_FILES.banned))),
    winner: parseWordingList(JSON.parse(readText(WORDING_FILES.winner))),
  };
}
