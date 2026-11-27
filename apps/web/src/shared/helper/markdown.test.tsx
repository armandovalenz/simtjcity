import { renderToStaticMarkup } from 'react-dom/server';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { Markdown, parseMarkdown } from './markdown';
const ALLOWED_TAGS = new Set(['DIV', 'P', 'STRONG', 'EM', 'CODE', 'UL', 'OL', 'LI', 'BR']);
function renderToDom(text: string): HTMLElement {
  const host = document.createElement('div');
  host.innerHTML = renderToStaticMarkup(<Markdown text={text} />);
  return host;
}
describe('Markdown', () => {
  it('renders bold, italic, inline code, lists and line breaks', () => {
    const host = renderToDom(
      'Hello **bold** and *it* and `code`\nnext line\n\n- one\n- two\n\n1. first\n2. second',
    );
    expect(host.querySelector('strong')?.textContent).toBe('bold');
    expect(host.querySelector('em')?.textContent).toBe('it');
    expect(host.querySelector('code')?.textContent).toBe('code');
    expect(host.querySelectorAll('p br')).toHaveLength(1);
    expect(host.querySelectorAll('ul > li')).toHaveLength(2);
    expect(host.querySelectorAll('ol > li')).toHaveLength(2);
  });
  it('keeps unclosed markers, links, headings and HTML as literal text', () => {
    const src = '# Title\n**open [a](http://x.test) <img src=x onerror=alert(1)>';
    const host = renderToDom(src);
    expect(host.querySelector('a, img, script, h1')).toBeNull();
    expect(host.textContent).toContain('# Title');
    expect(host.textContent).toContain('**open [a](http://x.test) <img src=x onerror=alert(1)>');
  });
  it('limits line length for readability', () => {
    expect(renderToStaticMarkup(<Markdown text="x" />)).toContain('max-w-[70ch]');
  });
  it('returns no blocks for blank input', () => {
    expect(parseMarkdown(' \n\n')).toEqual([]);
  });
  // Property 1: the output never contains HTML or attributes taken from the input.
  // Validates: product rule, AI replies are untrusted text.
  it('Property 1: never outputs an element outside the allowlist or any input attribute', () => {
    const markup = fc.stringMatching(/^[a-z<>"'=/&*`\-+.0-9() \n[\]#!:;@]{0,120}$/);
    const html = fc
      .tuple(
        fc.constantFrom('<script>', '<img src=x onerror=1>', '<a href="javascript:1">', '</p>'),
        markup,
      )
      .map(([tag, rest]) => `${tag}${rest}`);
    fc.assert(
      fc.property(fc.oneof(fc.string(), markup, html), (input) => {
        const host = renderToDom(input);
        for (const el of host.querySelectorAll('*')) {
          expect(ALLOWED_TAGS.has(el.tagName)).toBe(true);
          const attrs = [...el.attributes].map((a) => a.name);
          expect(attrs.every((a) => a === 'class' || a === 'data-markdown')).toBe(true);
        }
        // The "<" of the input survives as text, never as a tag.
        if (input.includes('<script>')) expect(host.querySelector('script')).toBeNull();
      }),
    );
  });
});
