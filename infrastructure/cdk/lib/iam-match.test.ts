import { describe, expect, it } from 'vitest';
import { iamGlobMatch } from './iam-match.js';

describe('iamGlobMatch', () => {
  it('matches a literal pattern against an equal value', () => {
    expect(iamGlobMatch('projects/abc/runs', 'projects/abc/runs')).toBe(true);
  });

  it('rejects a literal pattern against a different value', () => {
    expect(iamGlobMatch('projects/abc', 'projects/abcd')).toBe(false);
  });

  describe('* wildcard', () => {
    it('matches any sequence of characters', () => {
      expect(iamGlobMatch('projects/*/runs', 'projects/prj-1/runs')).toBe(true);
      expect(iamGlobMatch('projects/*/runs', 'projects/a/b/c/runs')).toBe(true);
    });

    it('matches the empty sequence', () => {
      expect(iamGlobMatch('projects/*', 'projects/')).toBe(true);
      expect(iamGlobMatch('a*b', 'ab')).toBe(true);
    });

    it('matches multiple wildcards', () => {
      expect(iamGlobMatch('a*c*e', 'abcde')).toBe(true);
      expect(iamGlobMatch('*', '')).toBe(true);
      expect(iamGlobMatch('*', 'anything at all')).toBe(true);
    });
  });

  describe('? wildcard', () => {
    it('matches exactly one character', () => {
      expect(iamGlobMatch('run-?', 'run-1')).toBe(true);
      expect(iamGlobMatch('run-?', 'run-ab')).toBe(false);
      expect(iamGlobMatch('run-?', 'run-')).toBe(false);
    });

    it('matches any single character, including a newline', () => {
      expect(iamGlobMatch('a?b', 'a\nb')).toBe(true);
      expect(iamGlobMatch('a?b', 'axb')).toBe(true);
    });
  });

  describe('regex metacharacters are literal', () => {
    it('treats . as a literal dot', () => {
      expect(iamGlobMatch('a.b', 'a.b')).toBe(true);
      expect(iamGlobMatch('a.b', 'axb')).toBe(false);
    });

    it('treats brackets, parens and other metachars as literals', () => {
      expect(iamGlobMatch('a[b]c', 'a[b]c')).toBe(true);
      expect(iamGlobMatch('a(b)c', 'a(b)c')).toBe(true);
      expect(iamGlobMatch('a+b', 'a+b')).toBe(true);
      expect(iamGlobMatch('a^b$', 'a^b$')).toBe(true);
      expect(iamGlobMatch('a\\b', 'a\\b')).toBe(true);
      expect(iamGlobMatch('a{2}', 'a{2}')).toBe(true);
    });

    it('does not interpret a literal . as a wildcard', () => {
      expect(iamGlobMatch('a.c', 'abc')).toBe(false);
    });
  });

  it('matches an ARN-shaped IoT topic pattern', () => {
    const pattern = 'topic/simtj/dev/projects/*/runs/*';
    expect(iamGlobMatch(pattern, 'topic/simtj/dev/projects/prj-1/runs/run-1/status')).toBe(true);
    expect(iamGlobMatch(pattern, 'topic/simtj/demo/projects/prj-1/runs/run-1')).toBe(false);
  });

  it('matches across newlines for * (dotAll)', () => {
    expect(iamGlobMatch('a*b', 'a\nb')).toBe(true);
  });
});
