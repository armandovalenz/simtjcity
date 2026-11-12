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
