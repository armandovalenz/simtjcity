export interface ReqTag {
  readonly reqId: string;
  readonly file: string;
  readonly line: number;
  readonly testName: string | null;
}

const REQ = /REQ-[A-Z0-9]+(?:-[A-Z0-9]+)*-\d{2}/;
const COMMENT = new RegExp(`^\\s*(?://|#)\\s*@req\\s+(${REQ.source})\\b`);
const TITLE = new RegExp(`@req\\s+(${REQ.source})`, 'g');
const ANNOTATION = new RegExp(`type:\\s*['"]req['"]\\s*,\\s*description:\\s*['"](${REQ.source})['"]`, 'g');
const TS_TEST = /\b(?:test|it)(?:\.[a-z]+)*\s*\(\s*(['"`])((?:\\.|(?!\1).)*)\1/;
const PY_TEST = /^\s*(?:async\s+)?def\s+(test_\w+)/;

/** Extracts every Req_Tag; a comment tag applies to the next `test(`/`it(`/`def test_` definition. */
export function extractReqTags(file: string, text: string): ReqTag[] {
  const lines = text.split('\n');
  const out: ReqTag[] = [];
  const findNext = (from: number): string | null => {
    for (let i = from; i < lines.length; i++) {
      const l = lines[i] as string;
      const t = TS_TEST.exec(l);
      if (t) return t[2] as string;
      const p = PY_TEST.exec(l);
      if (p) return p[1] as string;
    }
    return null;
  };
  lines.forEach((l, i) => {
    const c = COMMENT.exec(l);
    if (c) {
      out.push({ reqId: c[1] as string, file, line: i + 1, testName: findNext(i + 1) });
      return;
    }
    const t = TS_TEST.exec(l);
    if (t) {
      for (const m of (t[2] as string).matchAll(TITLE)) out.push({ reqId: m[1] as string, file, line: i + 1, testName: t[2] as string });
    }
    for (const m of l.matchAll(ANNOTATION)) out.push({ reqId: m[1] as string, file, line: i + 1, testName: findNext(i) });
  });
  return out;
}
