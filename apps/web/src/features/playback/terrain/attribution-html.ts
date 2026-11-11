// Terrain attribution (Requirement 14.18). The source `attribution` is an HTML string from the tile
// provider. Only text and `https` links survive; tags, attributes, scripts and other schemes are
// dropped, and the result is rendered as React text and `<a>` elements, never as raw HTML.
export type AttributionSegment =
  { kind: 'text'; text: string } | { kind: 'link'; text: string; href: string };

const ENTITIES: Readonly<Record<string, string>> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&nbsp;': ' ',
};

function decode(text: string): string {
  return text.replace(/&(?:amp|lt|gt|quot|#39|nbsp);/g, (m) => ENTITIES[m] ?? m);
}

function stripTags(text: string): string {
  return decode(text.replace(/<[^>]*>/g, ''));
}

function safeHttps(href: string): string | null {
  try {
    const url = new URL(decode(href));
    return url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

export function parseAttributionHtml(html: string): AttributionSegment[] {
  const out: AttributionSegment[] = [];
  const link = /<a\b[^>]*?href\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>([\s\S]*?)<\/a\s*>/gi;
  let last = 0;
  for (let m = link.exec(html); m !== null; m = link.exec(html)) {
    const before = stripTags(html.slice(last, m.index));
    if (before.trim() !== '') out.push({ kind: 'text', text: before });
    const label = stripTags(m[3] ?? '');
    const href = safeHttps(m[1] ?? m[2] ?? '');
    if (label.trim() !== '') {
      out.push(href === null ? { kind: 'text', text: label } : { kind: 'link', text: label, href });
    }
    last = m.index + m[0].length;
  }
  const rest = stripTags(html.slice(last));
  if (rest.trim() !== '') out.push({ kind: 'text', text: rest });
  return out;
}
