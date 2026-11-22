import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSpeechThrottle } from './speech-throttle';

describe('speech throttle (scenario-setup-ux R13.17)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('speaks the first text at once and at most once per 500 ms after that', () => {
    const spoken: string[] = [];
    const t = createSpeechThrottle((s) => spoken.push(s));
    t.push('a');
    t.push('b');
    t.push('c');
    expect(spoken).toEqual(['a']);
    vi.advanceTimersByTime(499);
    expect(spoken).toEqual(['a']);
    vi.advanceTimersByTime(1);
    expect(spoken).toEqual(['a', 'c']);
    vi.advanceTimersByTime(500);
    expect(spoken).toEqual(['a', 'c']);
    t.dispose();
  });

  it('never drops the last text and ignores a repeat of the last one', () => {
    const spoken: string[] = [];
    const t = createSpeechThrottle((s) => spoken.push(s));
    t.push('a');
    t.push('a');
    vi.advanceTimersByTime(500);
    t.push('b');
    expect(spoken).toEqual(['a', 'b']);
    t.push('c');
    vi.advanceTimersByTime(2000);
    expect(spoken).toEqual(['a', 'b', 'c']);
    t.dispose();
  });

  it('dispose drops a queued text', () => {
    const spoken: string[] = [];
    const t = createSpeechThrottle((s) => spoken.push(s));
    t.push('a');
    t.push('b');
    t.dispose();
    vi.advanceTimersByTime(2000);
    expect(spoken).toEqual(['a']);
  });
});
