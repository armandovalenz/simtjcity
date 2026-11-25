import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { allPhrases, findPhrases, loadWordingLists, parseWordingList, wordingFailure } from './wording.js';

const repo = (p: string): string => readFileSync(fileURLToPath(new URL(`../../../../${p}`, import.meta.url)), 'utf8');

// @req REQ-INTEGRATED-E2E-04
describe('wording lists', () => {
  it('loads both committed lists and finds a banned and a winner phrase', () => {
    const l = loadWordingLists(repo);
    expect(findPhrases('The change will reduce delay.', allPhrases(l.banned))).toEqual(['will reduce']);
    expect(findPhrases('Candidate B is the WINNER', allPhrases(l.winner))).toEqual(['winner']);
    expect(wordingFailure('winner')).toBe('E2E_WORDING_FOUND: winner');
  });
  it('matches a Spanish phrase without accents', () => {
    expect(findPhrases('MEJORARA el flujo', allPhrases(loadWordingLists(repo).banned))).toEqual(['mejorará']);
    expect(findPhrases('Se mejorará el flujo', allPhrases(loadWordingLists(repo).banned))).toEqual(['mejorará']);
  });
  it('rejects a malformed list with E2E_WORDING_LIST_INVALID', () => {
    expect(() => parseWordingList({ 'en-US': [1] })).toThrow('E2E_WORDING_LIST_INVALID');
    expect(() => parseWordingList({})).toThrow('E2E_WORDING_LIST_INVALID');
  });
});
