// A tiny, safe Markdown renderer for assistant replies. Supported: paragraphs, **bold**, *italic*,
// `inline code`, "-", "*" and "+" bullet lists, "1." numbered lists, and single line breaks.
// Everything else (HTML, links, images, headings, tables) stays as literal text. The output is
// built as React elements, so React escapes every string; nothing is parsed as HTML and
// `dangerouslySetInnerHTML` is never used.
import { Fragment, type ReactElement, type ReactNode } from 'react';
export type Inline =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'strong' | 'em'; readonly children: readonly Inline[] }
  | { readonly kind: 'code'; readonly text: string };
export type Block =
  | { readonly kind: 'p'; readonly lines: readonly (readonly Inline[])[] }
  | { readonly kind: 'ul' | 'ol'; readonly items: readonly (readonly Inline[])[] };
const MAX_DEPTH = 4;
/** Parses inline markup. Unclosed markers stay literal. */
export function parseInline(src: string, depth = 0): Inline[] {
  const out: Inline[] = [];
  let buf = '';
  const flush = (): void => {
    if (buf !== '') out.push({ kind: 'text', text: buf });
    buf = '';
  };
  let i = 0;
  while (i < src.length) {
    const ch = src[i] as string;
    if (ch === '`') {
      const end = src.indexOf('`', i + 1);
      if (end > i + 1) {
        flush();
        out.push({ kind: 'code', text: src.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
    } else if (ch === '*' && depth < MAX_DEPTH) {
      const strong = src.startsWith('**', i);
      const mark = strong ? '**' : '*';
      const end = src.indexOf(mark, i + mark.length);
      const inner = end > 0 ? src.slice(i + mark.length, end) : '';
      if (end > 0 && inner.trim() !== '' && inner === inner.trim()) {
        flush();
        out.push({ kind: strong ? 'strong' : 'em', children: parseInline(inner, depth + 1) });
        i = end + mark.length;
        continue;
      }
    }
    buf += ch;
    i += 1;
  }
  flush();
  return out;
}
const BULLET = /^\s{0,3}[-*+]\s+(.*)$/;
const NUMBERED = /^\s{0,3}\d{1,9}[.)]\s+(.*)$/;
/** Parses block structure line by line. Blank lines separate blocks. */
export function parseMarkdown(src: string): Block[] {
  const blocks: Block[] = [];
  let para: Inline[][] = [];
  let list: { kind: 'ul' | 'ol'; items: Inline[][] } | null = null;
  const endPara = (): void => {
    if (para.length > 0) blocks.push({ kind: 'p', lines: para });
    para = [];
  };
  const endList = (): void => {
    if (list !== null) blocks.push(list);
    list = null;
  };
  for (const line of src.replace(/\r\n?/g, '\n').split('\n')) {
    if (line.trim() === '') {
      endPara();
      endList();
      continue;
    }
    const bullet = BULLET.exec(line);
    const numbered = bullet === null ? NUMBERED.exec(line) : null;
    const match = bullet ?? numbered;
    if (match !== null) {
      const kind = bullet === null ? 'ol' : 'ul';
      endPara();
      if (list !== null && list.kind !== kind) endList();
      list ??= { kind, items: [] };
      list.items.push(parseInline((match[1] as string).trim()));
    } else if (list !== null && /^\s{2,}\S/.test(line)) {
      // A continuation line of the last list item.
      const last = list.items.pop() ?? [];
      list.items.push([...last, { kind: 'text', text: ' ' }, ...parseInline(line.trim())]);
    } else {
      endList();
      para.push(parseInline(line.trim()));
    }
  }
  endPara();
  endList();
  return blocks;
}
function renderInline(nodes: readonly Inline[]): ReactNode {
  return nodes.map((node, index) => {
    switch (node.kind) {
      case 'text':
        return <Fragment key={index}>{node.text}</Fragment>;
      case 'strong':
        return <strong key={index}>{renderInline(node.children)}</strong>;
      case 'em':
        return <em key={index}>{renderInline(node.children)}</em>;
      case 'code':
        return (
          <code key={index} className="rounded bg-sunken px-1 py-0.5 font-mono text-[0.9em]">
            {node.text}
          </code>
        );
    }
  });
}
export function Markdown({ text }: { readonly text: string }): ReactElement {
  return (
    <div className="max-w-[70ch] break-words" data-markdown="">
      {parseMarkdown(text).map((block, index) => {
        if (block.kind === 'p') {
          return (
            <p key={index} className="m-0 mb-2 leading-relaxed last:mb-0">
              {block.lines.map((line, n) => (
                <Fragment key={n}>
                  {n > 0 ? <br /> : null}
                  {renderInline(line)}
                </Fragment>
              ))}
            </p>
          );
        }
        const List = block.kind;
        return (
          <List
            key={index}
            className={`m-0 mb-2 pl-5 leading-relaxed last:mb-0 ${block.kind === 'ul' ? 'list-disc' : 'list-decimal'}`}
          >
            {block.items.map((item, n) => (
              <li key={n}>{renderInline(item)}</li>
            ))}
          </List>
        );
      })}
    </div>
  );
}
