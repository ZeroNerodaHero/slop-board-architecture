import { wrapMark } from './about-blocks.ts';
import { httpUrl, markFinder, MD_MAX } from './markdown.ts';

const SIZE_OPEN = /^\{(?:xs|sm|lg|xl|2xl)\|/;
const KEPT_SIZE_OPEN = /(?<!\\)\\(?=\{(?:xs|sm|lg|xl|2xl)\|)/g;
const LINK = /^\[([\s\S]*)\]\(((?:[^()\s]|\([^()\s]*\))+)\)$/;
const TWICE_LINKED = /^([^[]*\]\()\[([^\]\s]+)\]\(\2\)\)/;
const LETTER = /[\p{N}\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}]/u;
const MARKS: Record<string, string> = { '<strong>': '**', '<em>': '*', '<s>': '~~', '<u>': '__' };

const ENCLOSED = /^(?:\(\)|\[\]|\{\}|<>|«»|»«|‹›|›‹|“”|„[“”]|‘’|‚[‘’]|「」|『』|（）|【】|([^\p{L}\p{M}\p{N}\s*_~])\1)$/u;
const LONE_STAR = /\p{N}(?:[.,][-–])? ?[\p{Sc}%]?$|(?:^|\s)[:;=]-?$/u;
const OPENING = '([{（【「『';
const CLOSING = ')]}）】」』';

type Mark = { open: string; inner: string; close: string };

const unmatched = (words: Iterable<string>, up: string, down: string) => {
  let left = 0;
  for (const c of words) left = Math.max(0, left + (up.includes(c) ? 1 : down.includes(c) ? -1 : 0));
  return left > 0;
};
const leftOpen = (words: string) => unmatched(words, OPENING, CLOSING);
const leftClosed = (words: string) => unmatched([...words].reverse(), CLOSING, OPENING);

function isNote(s: string, from: number, to: number, mark: string, inner: string): boolean {
  const before = s.slice(s.lastIndexOf('\n', from - 1) + 1, from);
  const after = s.slice(to).split('\n', 1)[0] ?? '';
  const [first, last] = [inner.slice(0, inner.indexOf('\n')), inner.slice(inner.lastIndexOf('\n') + 1)];
  const [open, close] = [(before.at(-1) ?? '') + inner[0], inner.at(-1) + (after[0] ?? '')];
  if (ENCLOSED.test(open) || ENCLOSED.test(close) || (open.length > 1 && open === close) || (mark === '*' && LONE_STAR.test(last))) return true;
  return (leftOpen(before) && leftClosed(first)) || (leftClosed(after) && leftOpen(last));
}

function markOf(s: string, from: number, to: number, html: string): Mark | null {
  const all = s.slice(from, to);
  const size = SIZE_OPEN.exec(all)?.[0];
  if (size) return { open: size, inner: all.slice(size.length, -1), close: '}' };
  if (all.startsWith('[')) {
    const [, inner = '', address = ''] = LINK.exec(all) ?? [];
    return httpUrl(address) ? { open: '[', inner, close: `](${address})` } : null;
  }
  const mark = MARKS[/^<[a-z]+>/.exec(html)?.[0] ?? ''];
  if (!mark || !all.startsWith(mark)) return null;
  const beside = [s[from - 1] ?? '', s[to] ?? ''];
  if (beside.some((c) => c === mark[0] || LETTER.test(c))) return null;
  const inner = all.slice(mark.length, -mark.length);
  if (!/^.*[^\s*_~].*\n/.test(inner) || !/\n.*[^\s*_~].*$/.test(inner)) return null;
  return isNote(s, from, to, mark, inner) ? null : { open: mark, inner, close: mark };
}

function mended(s: string, depth = 0): string {
  const whole = markFinder(s, depth);
  let out = '';
  let start = -1;
  let row = whole;
  for (let i = 0; i < s.length;) {
    const from = i ? s.lastIndexOf('\n', i - 1) + 1 : 0;
    if (from !== start) {
      start = from;
      row = markFinder(s.slice(from).split('\n', 1)[0] ?? '', depth);
    }
    const own = s[i] === '\\' && s[i + 1] !== '\n' ? i + 2 : start + (row(i - start)?.[1] ?? 0);
    if (own > i) {
      out += s.slice(i, own);
      i = own;
      continue;
    }
    const [html, end] = whole(i) ?? ['', i];
    const mark = s.slice(i, end).includes('\n') ? markOf(s, i, end, html) : null;
    if (!mark || /\\(?:\n|$)/.test(mark.inner)) {
      out += s[i];
      i += 1;
      continue;
    }
    out += mended(mark.inner, depth + 1)
      .split('\n')
      .map((line) => wrapMark(mark.open, line, mark.close))
      .join('\n');
    i = end;
  }
  return out;
}

function opened(line: string): string {
  let out = line.replace(TWICE_LINKED, '$1$2)');
  const kept = [...out.matchAll(KEPT_SIZE_OPEN)].reverse();
  for (const { index } of kept) {
    const rest = out.slice(index + 1);
    if (!markFinder(rest)(0)) out = out.slice(0, index) + rest;
  }
  return out;
}

type Row = { at: number; before: string; words: string; after: string };
type Kind = { kind: string; row: Omit<Row, 'at'> } | null;

function kindOf(line: string, inHead: boolean): Kind {
  const head = /^(#{1,6} +)(.*\S)$/.exec(line);
  if (head) return { kind: (head[1] ?? '').trim(), row: { before: head[1] ?? '', words: head[2] ?? '', after: '' } };
  const quote = /^(> ?)(.*\S)$/.exec(line);
  if (quote) return { kind: '>', row: { before: quote[1] ?? '', words: quote[2] ?? '', after: '' } };
  if (/^(?:[-*+]|\d{1,3}[.)]) /.test(line)) return null;
  const bold = inHead ? /^\*\*(.+)\*\*$/.exec(line) : null;
  if (bold) return { kind: 'bold', row: { before: '**', words: bold[1] ?? '', after: '**' } };
  return { kind: 'p', row: { before: '', words: line, after: '' } };
}

export function mendMarks(md: string): string {
  if (!/[*_~[{][^]*[\r\n]/.test(md)) return md;
  const lines = md.replace(/\r\n?/g, '\n').split('\n');
  let kind = '';
  let rows: Row[] = [];
  let changed = false;
  const flush = () => {
    if (rows.length > 1) {
      const was = rows.map((r) => opened(r.words)).join('\n');
      const now = mended(was);
      if (now !== was) {
        changed = true;
        now.split('\n').forEach((words, i) => {
          const r = rows[i];
          if (r) lines[r.at] = r.after && words !== r.words ? rows[0]?.before + words : r.before + words + r.after;
        });
      }
    }
    rows = [];
    kind = '';
  };
  lines.forEach((raw, at) => {
    const line = raw.trim();
    const inHead = kind.startsWith('#');
    if (!line) {
      if (!inHead) flush();
      return;
    }
    const next = kindOf(line, inHead);
    if (next?.kind !== kind && !(inHead && next?.kind === 'bold')) {
      flush();
      kind = next?.kind ?? '';
    }
    if (next) rows.push({ at, ...next.row });
  });
  flush();
  const out = lines.join('\n');
  return changed && out.length <= MD_MAX ? out : md;
}
